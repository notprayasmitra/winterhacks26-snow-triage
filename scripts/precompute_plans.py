"""Precompute the Python optimizer's plan for every replayed storm on the 4-district network.

Writes data/scenarios/hp_districts_plans.json.gz, a list of
``{storm_end, crews, shift_hours, plan}`` where ``plan`` is exactly what POST /plan returns.
The /map page plays these back instantly, with no API call and no 10 to 30 s optimizer wait.
The web build copies the file to public/scenarios/hp_districts_plans.gzip.json.

Usage: ``uv run python scripts/precompute_plans.py`` (about 2 minutes)
"""

from __future__ import annotations

import gzip
import json
import time
from pathlib import Path
from typing import Any

from backend.handlers.plan import lambda_handler

ROOT = Path(__file__).resolve().parents[1]
SCENARIO_ID = "hp_districts"
STORMS = ROOT / f"data/scenarios/{SCENARIO_ID}_storms.json.gz"
OUT = ROOT / f"data/scenarios/{SCENARIO_ID}_plans.json.gz"
CREWS = 20
SHIFT_HOURS = 72


def plan_storm(storm: dict[str, Any], crews: int, shift_hours: float) -> dict[str, Any]:
    """Run the plan handler for one storm's closures and clearance times."""
    body = {
        "scenario_id": SCENARIO_ID,
        "closed_road_ids": storm["closed"],
        "crews": crews,
        "shift_hours": shift_hours,
        "clearance_hours_by_road": storm["hours"],
    }
    response = lambda_handler({"body": json.dumps(body)}, None)
    if response["statusCode"] != 200:
        raise RuntimeError(f"plan failed for {storm['end']}: {response['body'][:300]}")
    plan: dict[str, Any] = json.loads(response["body"])
    # The client already has the per-road clearance hours from the storms file.
    plan.get("meta", {}).pop("clearance_hours_by_road", None)
    return plan


def main() -> None:
    storms: list[dict[str, Any]] = json.loads(gzip.decompress(STORMS.read_bytes()))
    out = []
    for storm in storms:
        start = time.perf_counter()
        plan = plan_storm(storm, CREWS, SHIFT_HOURS)
        engine = plan.get("meta", {}).get("engine")
        print(f"{storm['end'][:10]}: {len(storm['closed'])} roads, {engine}, {time.perf_counter() - start:.1f} s")
        out.append({"storm_end": storm["end"], "crews": CREWS, "shift_hours": SHIFT_HOURS, "plan": plan})
    OUT.write_bytes(gzip.compress(json.dumps(out, separators=(",", ":")).encode(), 9))
    print(f"wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
