"""The committed OSM scenarios (district network and whole state) plan end to end with the real optimizer."""

from __future__ import annotations

import gzip
import json
from pathlib import Path

import pytest
import yaml

from backend.handlers.common import load_bundled_scenario
from optimizer import run_plan
from optimizer.access import served_population
from optimizer.network import build_network
from simulation.statewide import apply_default, replay, snowline_factor

ROOT = Path(__file__).resolve().parents[1]


def _load(sid: str) -> dict:
    data = load_bundled_scenario(sid)
    assert data is not None, "run: uv run python -m network.from_extract (and simulation.statewide)"
    return data


@pytest.fixture(scope="module")
def statewide() -> dict:
    return _load("himachal_statewide")


@pytest.fixture(scope="module")
def districts() -> dict:
    return _load("hp_districts")


@pytest.fixture(scope="module")
def storms() -> list[dict]:
    return json.loads(
        gzip.decompress((ROOT / "data/scenarios/hp_districts_storms.json.gz").read_bytes())
    )


@pytest.mark.parametrize("sid", ["himachal_statewide", "hp_districts"])
def test_everyone_served_when_all_roads_open(sid: str) -> None:
    scenario = _load(sid)
    net = build_network(scenario, [])
    assert served_population(net, []) == sum(v["population"] for v in scenario["villages"])
    assert all(e["region"] and "elevation_m" in e for e in scenario["edges"])


def test_statewide_optimized_beats_highway_first(statewide: dict) -> None:
    plan = run_plan(statewide, statewide["default_closed_road_ids"], crews=30, shift_hours=72)
    base, opt = plan["baseline"]["metrics"], plan["optimized"]["metrics"]
    assert opt["total_reconnected_pop"] == base["total_reconnected_pop"] > 0
    assert opt["time_to_full_access_hrs"] < base["time_to_full_access_hrs"]
    assert opt["total_crew_hours"] < base["total_crew_hours"]


def test_statewide_assumptions_are_flagged(statewide: dict) -> None:
    assert statewide["meta"]["is_simulated"] and statewide["meta"]["assumptions"]
    assumed = [s for s in statewide["supply"] if s["synthetic"]]
    assert assumed and all("assumed" in s["name"] for s in assumed)
    assert all(v.get("population_source") == "worldpop_2020_1km" for v in statewide["villages"])


def test_district_scenario_follows_regions_config(districts: dict) -> None:
    cfg = yaml.safe_load((ROOT / "config/regions.yaml").read_text())
    wanted = {r["slug"] for r in cfg["regions"] if r.get("boundary") and not r.get("parent")}
    assert districts["scenario_id"] == cfg["district_scenario"]["id"]
    assert {r["id"] for r in districts["regions"]} == wanted
    for key in ("villages", "hospitals", "supply"):
        assert {x["region"] for x in districts[key]} <= wanted
    assert {x["region"] for x in districts["supply"]} == wanted  # every district has a depot


def test_district_default_is_a_real_storm(districts: dict, storms: list[dict]) -> None:
    storm = districts["meta"]["default_storm"]
    match = [s for s in storms if s["end"] == storm["end"]]
    assert match and sorted(match[0]["closed"]) == sorted(districts["default_closed_road_ids"])
    assert any("ERA5-Land" in a for a in districts["meta"]["assumptions"])
    assert all(s["closed"] and s["mm_by_series"] for s in storms)


def test_district_storm_plan_beats_highway_first(districts: dict) -> None:
    plan = run_plan(districts, districts["default_closed_road_ids"], crews=20, shift_hours=72)
    base, opt = plan["baseline"]["metrics"], plan["optimized"]["metrics"]
    assert opt["newly_reconnected_pop"] > base["newly_reconnected_pop"]
    assert opt["access_auc_pct"] > base["access_auc_pct"]


def test_district_pool_without_crews_defers_its_roads(districts: dict) -> None:
    closed = districts["default_closed_road_ids"]
    region = {e["id"]: e["region"] for e in districts["edges"]}
    lahaul = {r for r in closed if region[r] == "lahaul_spiti"}
    pools = {"kullu": 3, "shimla": 3, "kinnaur": 2, "lahaul_spiti": 0}
    plan = run_plan(districts, closed, crews=8, shift_hours=12, crews_by_region=pools)
    for k in ("baseline", "optimized"):
        assert not {s["road_id"] for s in plan[k]["steps"]} & lahaul
        assert lahaul <= set(plan[k]["deferred_road_ids"])


def test_snowline_keeps_valley_roads_open() -> None:
    assert snowline_factor(800) == 0 and snowline_factor(2500) == 1
    sc = {
        "edges": [
            {"id": "low", "region": "kullu", "elevation_m": 900, "length_m": 1000},
            {"id": "high", "region": "kullu", "elevation_m": 3900, "length_m": 1000},
        ]
    }
    closed, hours = replay(sc, {"kullu": 200.0}, seed=1)
    assert closed == ["high"] and hours["high"] > 0
    full = {
        "edges": [{"id": "high", "clearance_hours": 1.0}],
        "meta": {"assumptions": ["The default closure set is illustrative."]},
    }
    apply_default(
        full, {"end": "2025-02-28T00:00:00", "mm": 80.0, "closed": closed, "hours": hours}
    )
    assert full["default_closed_road_ids"] == ["high"]
    assert full["edges"][0]["clearance_hours"] == hours["high"]
    assert full["meta"]["assumptions"][-1].startswith(
        "Default closures replay the real ERA5-Land storm"
    )
