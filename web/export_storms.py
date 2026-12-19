"""Regenerate the dashboard presets with the same inputs as simulation.compare."""

import json
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent
sys.path.insert(0, str(WEB.parent))

from backend.handlers.default_scenario import build_default_scenario  # noqa: E402
from simulation.scenarios import historical  # noqa: E402
from simulation.snowfall import storm_catalogue  # noqa: E402


def export() -> list[dict]:
    storms = storm_catalogue(["manali", "lahaul_spiti"])
    if not storms or any(storm.source != "era5-land" for storm in storms):
        raise RuntimeError("Missing ERA5-Land inputs. Refusing to export placeholder storms.")
    return [
        {
            "end": item.storm.end_utc,
            "mm": item.storm.total_mm_we,
            "closed": item.closed_road_ids,
            "hours": {e["id"]: e["clearance_hours"] for e in item.scenario["edges"]},
        }
        for item in historical(build_default_scenario(), storms)
    ]


if __name__ == "__main__":
    output = json.dumps(export(), indent=2) + "\n"
    if "--check" in sys.argv:
        if (WEB / "src/storms.json").read_text() != output:
            raise SystemExit("Outdated storm presets. Run python web/export_storms.py")
    else:
        (WEB / "src/storms.json").write_text(output, encoding="utf-8")
