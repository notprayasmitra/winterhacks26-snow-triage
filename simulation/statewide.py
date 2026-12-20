"""Historical storms replayed on the statewide network.

Storm dates and sizes are REAL (ERA5-Land 72 h totals from the regional CSVs). Which roads close and how long
they take to clear are SIMULATED with the same altitude model as :mod:`simulation.scenarios`. Districts without
their own ERA5 series use the nearest one (mapping below, an ASSUMPTION), and roads below an assumed
snowline never close.

Usage: ``uv run python -m simulation.statewide [--scenario hp_districts] [--default-storm N]``
(after ``network.from_extract`` with elevation). Writes ``data/scenarios/<id>_storms.json.gz`` and makes storm N
(0 = largest) the scenario's default closure set, with that storm's clearance hours.
"""

from __future__ import annotations

import argparse
import gzip
import json
import random
from pathlib import Path
from typing import Any

from .scenarios import DEFAULT_ELEVATION_M, clearance_hours, closure_probability
from .snowfall import WINDOW_BLOCKS, load_series, storm_catalogue

ROOT = Path(__file__).resolve().parents[1]
# District id (slug) -> ERA5 regional series. Districts listed after the first four borrow a neighbour.
SERIES = {
    "lahul_and_spiti": "lahaul_spiti",
    "kinnaur": "kinnaur",
    "kullu": "kullu",
    "shimla": "shimla",
    "chamba": "lahaul_spiti",  # Pangi and the upper Chamba ranges border Lahaul
    "kangra": "kullu",
    "mandi": "kullu",
    "hamirpur": "kullu",
    "bilaspur": "kullu",
    "una": "kullu",
    "solan": "shimla",
    "sirmaur": "shimla",
}
CATALOGUE_REGIONS = ["lahaul_spiti", "kinnaur", "kullu", "shimla"]
# Snowline (ASSUMPTION): the ERA5 series are high-valley averages, so they say nothing about the plains of
# Una or Bilaspur. Closure odds ramp from 0 at SNOWLINE_LOW_M to the full altitude model at SNOWLINE_HIGH_M.
SNOWLINE_LOW_M = 1200.0
SNOWLINE_HIGH_M = 1800.0


def snowline_factor(elev_m: float) -> float:
    return min(1.0, max(0.0, (elev_m - SNOWLINE_LOW_M) / (SNOWLINE_HIGH_M - SNOWLINE_LOW_M)))


def window_totals(end_utc: str, regions: list[str]) -> dict[str, float]:
    """72 h total (mm w.e.) ending at ``end_utc`` for each regional series."""
    out: dict[str, float] = {}
    for region in regions:
        series = load_series(region)
        idx = next((i for i, (t, _, _) in enumerate(series) if t == end_utc), None)
        if idx is None or idx < WINDOW_BLOCKS - 1:
            continue
        out[region] = round(sum(v for _, _, v in series[idx - WINDOW_BLOCKS + 1 : idx + 1]), 1)
    return out


def replay(
    scenario: dict[str, Any], storm_mm: dict[str, float], seed: int
) -> tuple[list[str], dict[str, float]]:
    """Closed road ids and their clearance hours for one storm. Deterministic for a seed."""
    rng = random.Random(seed)
    closed: list[str] = []
    hours: dict[str, float] = {}
    for e in scenario["edges"]:
        region = e.get("region") or ""
        mm = storm_mm.get(SERIES.get(region, region), 0.0)
        elev = float(e.get("elevation_m") or DEFAULT_ELEVATION_M)
        h = clearance_hours(mm, elev, float(e.get("length_m") or 1000), rng)
        if rng.random() < closure_probability(mm, elev) * snowline_factor(elev):
            closed.append(e["id"])
            hours[e["id"]] = max(0.5, h)
    return closed, hours


def series_for(scenario: dict[str, Any]) -> list[str]:
    """ERA5 series the scenario's districts use (their own, else the mapped neighbour)."""
    return sorted({SERIES.get(r["id"], r["id"]) for r in scenario.get("regions", [])})


def statewide_storms(scenario: dict[str, Any], top: int = 12) -> list[dict[str, Any]]:
    series = series_for(scenario)
    storms = [s for s in storm_catalogue(series) if s.source == "era5-land"][:top]
    if not storms:
        raise RuntimeError("No ERA5-Land storms found in data/raw/snowfall; refusing placeholders.")
    out = []
    for i, s in enumerate(storms):
        mm = window_totals(s.end_utc, series)
        closed, hours = replay(scenario, mm, seed=2000 + i)
        out.append(
            {
                "end": s.end_utc,
                "winter": s.winter,
                "mm": s.total_mm_we,  # mean over the scenario's series
                "mm_by_series": mm,
                "closed": closed,
                "hours": hours,
            }
        )
    return out


def apply_default(scenario: dict[str, Any], storm: dict[str, Any]) -> None:
    """Make one replayed storm the scenario's default closure set (in place)."""
    scenario["default_closed_road_ids"] = list(storm["closed"])
    for e in scenario["edges"]:
        if e["id"] in storm["hours"]:
            e["clearance_hours"] = storm["hours"][e["id"]]
    scenario["meta"]["default_storm"] = {"end": storm["end"], "mm": storm["mm"]}
    scenario["meta"]["assumptions"] = [
        a for a in scenario["meta"]["assumptions"] if not a.startswith("The default closure set")
    ] + [
        f"Default closures replay the real ERA5-Land storm ending {storm['end'][:10]} "
        f"({storm['mm']:.0f} mm w.e. in 72 h); which roads close and for how long is SIMULATED."
    ]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--scenario", default="hp_districts")
    ap.add_argument("--default-storm", type=int, default=None, help="index into the storm list")
    args = ap.parse_args()
    path = ROOT / f"data/scenarios/{args.scenario}.json.gz"
    scenario = json.loads(gzip.decompress(path.read_bytes()))
    if not any("elevation_m" in e for e in scenario["edges"]):
        raise SystemExit(
            "Scenario has no road elevations; rebuild with network.from_extract --terrain"
        )
    storms = statewide_storms(scenario)
    out = ROOT / f"data/scenarios/{args.scenario}_storms.json.gz"
    out.write_bytes(gzip.compress(json.dumps(storms, separators=(",", ":")).encode(), 9, mtime=0))
    for i, s in enumerate(storms):
        print(i, s["end"][:10], f"{s['mm']:6.1f} mm", f"{len(s['closed']):5d} roads closed")
    print(f"-> {out} ({out.stat().st_size / 1e3:.0f} kB)")
    if args.default_storm is not None:
        apply_default(scenario, storms[args.default_storm])
        body = json.dumps(scenario, separators=(",", ":")).encode()
        path.write_bytes(gzip.compress(body, 9, mtime=0))
        print(f"default closures <- storm {args.default_storm}; rewrote {path}")


if __name__ == "__main__":
    main()
