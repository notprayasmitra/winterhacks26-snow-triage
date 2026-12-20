"""Public entry point: baseline vs optimised recovery plan for one scenario."""

from __future__ import annotations

from typing import Any

from .network import build_network
from .schedule import _fmt, evaluate, schedule

ASSUMPTIONS = [
    "Crews are identical and can reach any closed road; travel between jobs is ignored.",
    "Clearance hours, crews required and village populations are simulated assumptions unless "
    "the scenario says otherwise.",
    "A job only starts if it can finish inside the planning horizon.",
    "A village has access when it can reach a hospital AND a supply centre over open roads.",
]


def plan_one(
    scenario: dict[str, Any],
    closed_road_ids: list[str],
    crews: int,
    shift_hours: float,
    strategy: str,
    baseline: str = "highway_class",
    crews_by_region: dict[str, int] | None = None,
) -> dict[str, Any]:
    net = build_network(scenario, closed_road_ids)
    jobs, deferred = schedule(net, crews, shift_hours, strategy, baseline, crews_by_region)
    steps, metrics, timeline = evaluate(net, jobs, shift_hours)
    return {
        "steps": steps,
        "metrics": metrics,
        "timeline": timeline,
        "deferred_road_ids": deferred,
    }


def run_plan(
    scenario: dict[str, Any],
    closed_road_ids: list[str],
    crews: int,
    shift_hours: float = 24,
    baseline: str = "highway_class",
    crews_by_region: dict[str, int] | None = None,
) -> dict[str, Any]:
    """Compare a naive baseline with the optimised plan.

    Called by ``backend/handlers/plan.py`` (``POST /plan``). ``baseline`` is ``"highway_class"`` (most important
    road class first) or ``"report_order"`` (the order roads appear in ``closed_road_ids``).

    ``crews_by_region`` ({district id: crews}) switches to district crew pools: a crew only clears roads in its
    own district, and ``crews`` becomes the sum of the pools.
    """
    if crews_by_region:
        if any(not isinstance(n, int) or n < 0 for n in crews_by_region.values()):
            raise ValueError("crews_by_region values must be non-negative integers")
        crews = sum(crews_by_region.values())
    if crews < 1:
        raise ValueError("crews must be >= 1")
    if shift_hours <= 0:
        raise ValueError("shift_hours must be > 0")
    base = plan_one(
        scenario, closed_road_ids, crews, shift_hours, "baseline", baseline, crews_by_region
    )
    opt = plan_one(
        scenario, closed_road_ids, crews, shift_hours, "optimized", baseline, crews_by_region
    )
    bm, om = base["metrics"], opt["metrics"]
    unknown = build_network(scenario, closed_road_ids).unknown_road_ids
    return {
        "baseline": base,
        "optimized": opt,
        "comparison": {
            "crew_hours_saved": _fmt(bm["total_crew_hours"] - om["total_crew_hours"]),
            "pop_hours_of_access_gained": _fmt(
                bm["pop_hours_without_access"] - om["pop_hours_without_access"]
            ),
            "hours_to_full_access_saved": _fmt(
                bm["time_to_full_access_hrs"] - om["time_to_full_access_hrs"]
            ),
            "mean_hours_to_hospital_saved": _fmt(
                bm["mean_hours_to_hospital"] - om["mean_hours_to_hospital"]
            ),
        },
        "meta": {
            "engine": "optimizer",
            "scenario_id": scenario.get("scenario_id"),
            "crews": crews,
            "shift_hours": _fmt(shift_hours),
            "closed_road_count": len(closed_road_ids),
            "unknown_road_ids": unknown,
            "baseline_mode": baseline,
            "is_simulated": True,
            "crews_by_region": crews_by_region or None,
            "assumptions": (
                [
                    "Crews work only in their own district (district crew pools); travel within a "
                    "district is ignored.",
                    *ASSUMPTIONS[1:],
                ]
                if crews_by_region
                else ASSUMPTIONS
            ),
        },
    }
