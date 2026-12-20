"""Optimizer tests on tiny hand-made graphs."""

from __future__ import annotations

from typing import Any

from backend.handlers.default_scenario import DEFAULT_CLOSED_ROAD_IDS, build_default_scenario
from optimizer import run_plan
from optimizer.access import served_population
from optimizer.network import build_network


def _scenario(
    edges: list[tuple[str, str, str, str, float]],
    villages: dict[str, int],
    hub: str = "TOWN",
) -> dict[str, Any]:
    """edges: (id, u, v, highway, clearance_hours). Hospital and supply both sit at ``hub``."""
    nodes = {n for e in edges for n in (e[1], e[2])} | set(villages) | {hub}
    return {
        "scenario_id": "test",
        "nodes": {n: {"lon": 0.0, "lat": 0.0} for n in sorted(nodes)},
        "edges": [
            {"id": i, "u": u, "v": v, "highway": h, "clearance_hours": c, "crews_required": 1}
            for i, u, v, h, c in edges
        ],
        "villages": [{"node": n, "name": n, "population": p} for n, p in villages.items()],
        "hospitals": [{"node": hub}],
        "supply": [{"node": hub}],
    }


def minor_vs_highway() -> dict[str, Any]:
    """Highway TOWN-X-Y is blocked twice: clearing HW1 alone reconnects nobody, because HW2 (very long) also
    blocks it. A 2-hour minor road MR reconnects a valley of five villages (VA..VE) linked by open lanes."""
    edges = [
        ("HW1", "TOWN", "X", "trunk", 3),
        ("HW2", "X", "Y", "trunk", 30),
        ("MR", "TOWN", "VA", "tertiary", 2),
        ("L1", "VA", "VB", "unclassified", 1),  # L1..L4 stay open
        ("L2", "VB", "VC", "unclassified", 1),
        ("L3", "VC", "VD", "unclassified", 1),
        ("L4", "VD", "VE", "unclassified", 1),
    ]
    villages = {f"V{c}": 300 for c in "ABCDE"} | {"Y": 3000, "TOWN": 5000}
    return _scenario(edges, villages)


def test_minor_road_beats_highway() -> None:
    plan = run_plan(minor_vs_highway(), ["HW1", "HW2", "MR"], crews=1, shift_hours=24)
    base, opt = plan["baseline"], plan["optimized"]

    assert base["steps"][0]["road_id"] == "HW1"
    assert base["steps"][0]["newly_connected_pop"] == 0  # highway alone achieves nothing
    assert opt["steps"][0]["road_id"] == "MR"
    assert opt["steps"][0]["newly_connected_pop"] == 1500  # five villages x 300
    assert opt["metrics"]["access_auc_pct"] > base["metrics"]["access_auc_pct"]
    assert opt["metrics"]["mean_hours_to_hospital"] < base["metrics"]["mean_hours_to_hospital"]


def test_lookahead_clears_two_roads_that_only_help_together() -> None:
    # B1+B2 in series reach a 2,000-person village (each alone: 0 gain). S reaches 100 people.
    edges = [
        ("B1", "TOWN", "M", "tertiary", 1),
        ("B2", "M", "BIG", "tertiary", 1),
        ("S", "TOWN", "SMALL", "trunk", 1),
    ]
    sc = _scenario(edges, {"BIG": 2000, "SMALL": 100, "TOWN": 1000})
    opt = run_plan(sc, ["S", "B1", "B2"], crews=1, shift_hours=24)["optimized"]
    first_two = {s["road_id"] for s in opt["steps"][:2]}
    assert first_two == {"B1", "B2"}
    assert opt["steps"][1]["newly_connected_pop"] == 2000


def test_useless_roads_are_deferred_not_cleared() -> None:
    edges = [("USEFUL", "TOWN", "V", "tertiary", 1), ("DEAD_END", "TOWN", "EMPTY", "trunk", 5)]
    plan = run_plan(_scenario(edges, {"V": 500}), ["USEFUL", "DEAD_END"], crews=1, shift_hours=24)
    assert plan["optimized"]["deferred_road_ids"] == ["DEAD_END"]
    assert (
        plan["optimized"]["metrics"]["total_crew_hours"]
        < plan["baseline"]["metrics"]["total_crew_hours"]
    )


def test_parallel_crews_and_horizon() -> None:
    edges = [
        ("A", "TOWN", "V1", "tertiary", 4),
        ("B", "TOWN", "V2", "tertiary", 4),
        ("C", "TOWN", "V3", "tertiary", 50),
    ]
    sc = _scenario(edges, {"V1": 100, "V2": 100, "V3": 100})
    opt = run_plan(sc, ["A", "B", "C"], crews=2, shift_hours=24)["optimized"]
    assert [s["start_hour"] for s in opt["steps"]] == [0, 0]  # both crews start at once
    assert opt["deferred_road_ids"] == ["C"]  # 50 h job cannot finish in 24 h


def test_access_needs_hospital_and_supply() -> None:
    sc = _scenario([("R", "TOWN", "DEPOT", "tertiary", 1)], {"TOWN": 100})
    sc["supply"] = [{"node": "DEPOT"}]
    net = build_network(sc, ["R"])
    assert served_population(net, []) == 0
    assert served_population(net, ["R"]) == 100


def test_unknown_road_ids_are_reported() -> None:
    plan = run_plan(minor_vs_highway(), ["MR", "NOPE"], crews=1, shift_hours=24)
    assert plan["meta"]["unknown_road_ids"] == ["NOPE"]


def test_default_scenario_optimised_beats_baseline() -> None:
    sc = build_default_scenario()
    for crews in (1, 3, 5):
        plan = run_plan(sc, DEFAULT_CLOSED_ROAD_IDS, crews=crews, shift_hours=24)
        b, o = plan["baseline"]["metrics"], plan["optimized"]["metrics"]
        assert o["access_auc_pct"] > b["access_auc_pct"]
        assert o["total_crew_hours"] <= b["total_crew_hours"]
        assert o["mean_hours_to_hospital"] < b["mean_hours_to_hospital"]


def test_access_base_gain_matches_full_rebuild() -> None:
    """AccessBase.gain must equal a from-scratch access() on random reopened sets and road bundles."""
    import random

    from optimizer.access import AccessBase

    scenario = build_default_scenario()
    net = build_network(scenario, list(DEFAULT_CLOSED_ROAD_IDS))
    ids = sorted(net.closed)
    rng = random.Random(3)
    for _ in range(200):
        opened = set(rng.sample(ids, rng.randint(0, len(ids))))
        extra = rng.sample(ids, rng.randint(0, 5))  # may overlap opened: must not matter
        base = AccessBase(net, opened)
        assert base.served_population == served_population(net, opened)
        assert (
            base.gain(extra) == served_population(net, opened | set(extra)) - base.served_population
        )


def _two_districts() -> dict[str, Any]:
    """TOWN (hospital + depot) in district A. A1 is a road in A; B1 and B2 are in B, and B2 only helps after
    B1 is open (VB2 sits behind VB1)."""
    sc = _scenario(
        [
            ("A1", "TOWN", "VA", "tertiary", 2),
            ("B1", "TOWN", "VB1", "tertiary", 3),
            ("B2", "VB1", "VB2", "tertiary", 1),
        ],
        {"VA": 100, "VB1": 200, "VB2": 300},
    )
    for e in sc["edges"]:
        e["region"] = "a" if e["id"].startswith("A") else "b"
    return sc


def test_district_pools_keep_crews_in_their_district() -> None:
    sc = _two_districts()
    plan = run_plan(
        sc, ["A1", "B1", "B2"], crews=1, shift_hours=24, crews_by_region={"a": 1, "b": 1}
    )
    for k in ("baseline", "optimized"):
        steps = {s["road_id"]: s for s in plan[k]["steps"]}
        assert set(steps) == {"A1", "B1", "B2"}
        assert (
            steps["A1"]["start_hour"] == 0 and steps["B1"]["start_hour"] == 0
        )  # both pools work at once
        assert steps["B2"]["start_hour"] >= steps["B1"]["end_hour"] or k == "baseline"
    assert plan["meta"]["crews"] == 2 and plan["meta"]["crews_by_region"] == {"a": 1, "b": 1}
    assert "own district" in plan["meta"]["assumptions"][0]


def test_district_without_crews_defers_its_roads() -> None:
    plan = run_plan(
        _two_districts(), ["A1", "B1", "B2"], crews=1, shift_hours=24, crews_by_region={"a": 2}
    )
    for k in ("baseline", "optimized"):
        assert {s["road_id"] for s in plan[k]["steps"]} == {"A1"}
        assert set(plan[k]["deferred_road_ids"]) == {"B1", "B2"}


def test_single_pool_matches_shared_crews() -> None:
    sc = _two_districts()
    shared = run_plan(sc, ["A1", "B1", "B2"], crews=2, shift_hours=24)
    for k in ("baseline", "optimized"):
        assert shared[k]["steps"] == run_plan(sc, ["A1", "B1", "B2"], 2, 24)[k]["steps"]


def test_plan_handler_accepts_and_validates_crews_by_region() -> None:
    import json as _json

    from backend.handlers import plan as handler

    def call(body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        r = handler.lambda_handler({"httpMethod": "POST", "body": _json.dumps(body)}, None)
        return r["statusCode"], _json.loads(r["body"])

    closed = list(DEFAULT_CLOSED_ROAD_IDS)
    ok, body = call({"closed_road_ids": closed, "crews": 3, "crews_by_region": {"x": 2, "y": 1}})
    assert ok == 200 and body["meta"]["crews_by_region"] == {"x": 2, "y": 1}
    assert call({"closed_road_ids": closed, "crews_by_region": {"x": -1}})[0] == 400
    assert call({"closed_road_ids": closed, "crews_by_region": {"x": 0}})[0] == 400
    assert call({"closed_road_ids": closed, "crews": 120})[0] == 200
