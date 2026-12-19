"""Export region-mean ERA5-Land snowfall, summed to N-hour blocks, to LOCAL CSV files (no Drive/GCS).

Source: ECMWF/ERA5_LAND/HOURLY, band ``snowfall_hourly`` (metres of water equivalent per hour).
This is REANALYSIS, not satellite observation. Native grid ~0.1 deg (~9 km); we reduce at 11,132 m.
Each output value = mean over the region mask of (sum of the hourly values in the block).
Blocks are aligned to 00/06/12/18 UTC (= 05:30/11:30/17:30/23:30 IST).

Usage (from repo root):
    uv run python -m gee.export_snowfall                    # all regions x all winters in config
    uv run python -m gee.export_snowfall --regions kullu --start 2024-01-01 --end 2024-01-03   # smoke test

Output: data/raw/snowfall/<slug>_snowfall_<step>.csv  (resumable: already-written blocks are skipped).
Needs the ``gee`` extra and an authenticated Earth Engine account; project id from --project or $GEE_PROJECT.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[1]
DATASET = "ECMWF/ERA5_LAND/HOURLY"
BAND = "snowfall_hourly"
SCALE_M = 11132
FIELDS = ["region", "winter", "timestamp_utc", "snowfall_m_we", "hours_in_block"]


# ---- pure helpers (unit-tested; no Earth Engine needed) -------------------------------------------------


def parse_step(step: str) -> int:
    """'6h' -> 6."""
    if not step.endswith("h") or not step[:-1].isdigit() or 24 % int(step[:-1]):
        raise ValueError(f"step must be like '6h' and divide 24 evenly, got {step!r}")
    return int(step[:-1])


def winter_bounds(winter: str) -> tuple[datetime, datetime]:
    """'2023-24' -> (2023-11-01 00:00 UTC, 2024-04-01 00:00 UTC exclusive): Nov-Mar."""
    y = int(winter[:4])
    return datetime(y, 11, 1, tzinfo=UTC), datetime(y + 1, 4, 1, tzinfo=UTC)


def winter_of(ts: datetime) -> str:
    y = ts.year if ts.month >= 11 else ts.year - 1
    return f"{y}-{(y + 1) % 100:02d}"


def month_chunks(start: datetime, end: datetime) -> list[tuple[datetime, datetime]]:
    """Split [start, end) at month boundaries so each Earth Engine request stays small."""
    out, cur = [], start
    while cur < end:
        nxt = datetime(cur.year + (cur.month == 12), cur.month % 12 + 1, 1, tzinfo=UTC)
        out.append((cur, min(nxt, end)))
        cur = nxt
    return out


def block_starts(start: datetime, end: datetime, step_h: int) -> list[datetime]:
    n = int((end - start) / timedelta(hours=step_h))
    return [start + timedelta(hours=step_h * i) for i in range(n)]


def load_dotenv(path: Path) -> None:
    """Minimal .env reader (KEY=VALUE); does not override existing environment."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.split(" #")[0].strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            if v.strip():
                os.environ.setdefault(k.strip(), v.strip())


# ---- Earth Engine side ------------------------------------------------------------------------------


def _retry(fn: Any, tries: int = 4) -> Any:
    for i in range(tries):
        try:
            return fn()
        except Exception as exc:
            if i == tries - 1:
                raise
            wait = 5 * 2**i
            print(f"  retry in {wait}s after: {exc}")
            time.sleep(wait)


def fetch_chunk(ee: Any, geom: Any, start: datetime, end: datetime, step_h: int) -> list[dict]:
    step_ms = step_h * 3_600_000
    t0, t1 = int(start.timestamp() * 1000), int(end.timestamp() * 1000)
    ic = ee.ImageCollection(DATASET).select(BAND)

    def per_block(t: Any) -> Any:
        t = ee.Number(t)
        window = ic.filterDate(ee.Date(t), ee.Date(t.add(step_ms)))
        total = window.sum().rename("sf")
        mean = total.reduceRegion(ee.Reducer.mean(), geom, SCALE_M, maxPixels=1e9)
        return ee.Feature(None, {"t": t, "sf": mean.get("sf"), "n": window.size()})

    starts = ee.List.sequence(t0, t1 - 1, step_ms)
    fc = ee.FeatureCollection(starts.map(per_block))
    return _retry(lambda: fc.getInfo())["features"]


def region_geometry(ee: Any, mask: Path) -> Any:
    gj = json.loads(mask.read_text())
    return ee.Geometry(gj["features"][0]["geometry"], None, False)


def existing_stamps(path: Path) -> set[str]:
    if not path.exists():
        return set()
    with path.open() as f:
        return {r["timestamp_utc"] for r in csv.DictReader(f)}


def export_region(
    ee: Any, region: dict, windows: list[tuple[datetime, datetime]], step: str, out_dir: Path
) -> None:
    step_h = parse_step(step)
    slug = region["slug"]
    out = out_dir / f"{slug}_snowfall_{step}.csv"
    done = existing_stamps(out)
    geom = region_geometry(ee, ROOT / "data" / "regions" / region["mask"])
    out.parent.mkdir(parents=True, exist_ok=True)
    new_file = not out.exists()
    with out.open("a", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        if new_file:
            w.writeheader()
        for ws, we in windows:
            for a, b in month_chunks(ws, we):
                wanted = {s.strftime("%Y-%m-%dT%H:%M:%SZ") for s in block_starts(a, b, step_h)}
                if wanted <= done:
                    continue
                print(f"[{slug}] {a:%Y-%m-%d} -> {b:%Y-%m-%d}", flush=True)
                for feat in fetch_chunk(ee, geom, a, b, step_h):
                    p = feat["properties"]
                    ts = datetime.fromtimestamp(p["t"] / 1000, tz=UTC)
                    stamp = ts.strftime("%Y-%m-%dT%H:%M:%SZ")
                    if stamp in done:
                        continue
                    if p.get("sf") is None or p["n"] != step_h:
                        print(f"  WARN {stamp}: {p['n']} of {step_h} hours, value={p.get('sf')}")
                    w.writerow(
                        {
                            "region": slug,
                            "winter": winter_of(ts),
                            "timestamp_utc": stamp,
                            "snowfall_m_we": "" if p.get("sf") is None else p["sf"],
                            "hours_in_block": p["n"],
                        }
                    )
                f.flush()


def main() -> None:
    load_dotenv(ROOT / ".env")
    cfg = yaml.safe_load((ROOT / "config" / "regions.yaml").read_text())
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--regions", nargs="*", help="slugs (default: all in config)")
    ap.add_argument("--winters", nargs="*", default=cfg["winters"])
    ap.add_argument("--start", help="override: YYYY-MM-DD (UTC), use with --end for a smoke test")
    ap.add_argument("--end", help="override: YYYY-MM-DD exclusive")
    ap.add_argument("--step", default=cfg.get("snowfall_step", "6h"))
    ap.add_argument("--out", type=Path, default=ROOT / "data" / "raw" / "snowfall")
    ap.add_argument("--project", default=os.environ.get("GEE_PROJECT"))
    args = ap.parse_args()
    if not args.project:
        ap.error("set GEE_PROJECT in .env or pass --project")

    import ee  # lazy: keeps the pure helpers importable without the gee extra

    ee.Initialize(project=args.project)
    if args.start and args.end:
        s = datetime.fromisoformat(args.start).replace(tzinfo=UTC)
        e = datetime.fromisoformat(args.end).replace(tzinfo=UTC)
        windows = [(s, e)]
    else:
        windows = [winter_bounds(w) for w in args.winters]
    for region in cfg["regions"]:
        if args.regions and region["slug"] not in args.regions:
            continue
        export_region(ee, region, windows, args.step, args.out)
    print("done ->", args.out)


if __name__ == "__main__":
    main()
