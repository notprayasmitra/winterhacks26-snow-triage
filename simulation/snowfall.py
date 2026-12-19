"""Snowfall series and storm catalogue from the ERA5-Land exports in ``data/raw/snowfall/``.

Units: the CSVs hold metres of water equivalent per 6-hour block. We report millimetres w.e.; as a rule of thumb
1 mm w.e. is about 1 cm of fresh snow (density ~100 kg/m3, an assumption).
If a region's CSV is missing, a clearly labelled placeholder generator is used instead.
"""

from __future__ import annotations

import csv
import random
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SNOW_DIR = ROOT / "data" / "raw" / "snowfall"
WINDOW_BLOCKS = 12  # 12 x 6 h = 72 h storm window


@dataclass(frozen=True)
class Storm:
    end_utc: str  # end of the 72 h window
    winter: str
    total_mm_we: float  # 72 h accumulation, region mean
    source: str  # "era5-land" or "placeholder"


def load_series(region: str, step: str = "6h") -> list[tuple[str, str, float]]:
    """[(timestamp_utc, winter, mm_we)] for one region, sorted by time. Empty if the CSV is missing."""
    path = SNOW_DIR / f"{region}_snowfall_{step}.csv"
    if not path.exists():
        return []
    with path.open() as f:
        rows = [
            (r["timestamp_utc"], r["winter"], float(r["snowfall_m_we"] or 0.0) * 1000)
            for r in csv.DictReader(f)
        ]
    return sorted(rows)


def combined_series(regions: list[str]) -> list[tuple[str, str, float]]:
    """Mean of several regions' series on their common timestamps."""
    series = [dict((t, (w, v)) for t, w, v in load_series(r)) for r in regions]
    series = [s for s in series if s]
    if not series:
        return []
    common = sorted(set.intersection(*(set(s) for s in series)))
    return [(t, series[0][t][0], sum(s[t][1] for s in series) / len(series)) for t in common]


def find_storms(
    series: list[tuple[str, str, float]], min_total_mm: float = 20.0, min_gap_blocks: int = 20
) -> list[Storm]:
    """Peaks of the rolling 72 h total, at least ``min_gap_blocks`` (5 days) apart, largest first."""
    totals: list[tuple[float, int]] = []
    for i in range(WINDOW_BLOCKS - 1, len(series)):
        window = series[i - WINDOW_BLOCKS + 1 : i + 1]
        if window[0][1] != window[-1][1]:  # do not straddle two winters
            continue
        totals.append((sum(v for _, _, v in window), i))
    picked: list[int] = []
    for total, i in sorted(totals, reverse=True):
        if total < min_total_mm:
            break
        if all(abs(i - j) >= min_gap_blocks for j in picked):
            picked.append(i)
    by_index = dict((i, t) for t, i in totals)
    return [
        Storm(series[i][0], series[i][1], round(by_index[i], 1), "era5-land")
        for i in sorted(picked, key=lambda j: -by_index[j])
    ]


def placeholder_storms(n: int, seed: int = 0) -> list[Storm]:
    """PLACEHOLDER: gamma-distributed 72 h totals, used only when no ERA5 data is available."""
    rng = random.Random(seed)
    return [
        Storm(
            datetime(2025, 1, 1).isoformat() + "Z",
            "placeholder",
            round(rng.gammavariate(2.0, 18.0), 1),
            "placeholder",
        )
        for _ in range(n)
    ]


def storm_catalogue(regions: list[str]) -> list[Storm]:
    storms = find_storms(combined_series(regions))
    return storms or placeholder_storms(20)
