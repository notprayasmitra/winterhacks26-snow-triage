"""POST /plan Lambda handler — road recovery sequence comparison (Baseline vs Optimized).

Delegates to pure-Python ``optimizer.run_plan(...)`` when available, and includes a
built-in graph-based fallback simulator so the endpoint works immediately before
``optimizer/`` is merged.
"""

from __future__ import annotations

import heapq
import inspect
import sys
from collections import deque
from pathlib import Path
from typing import Any

from .common import (
    DEFAULT_SCENARIO_ID,
    is_preflight,
    json_response,
    load_scenario_or_default,
    parse_json_body,
)

HIGHWAY_PRIORITY: dict[str, int] = {
    "motorway": 0,
    "trunk": 1,
    "primary": 2,
    "secondary": 3,
    "tertiary": 4,
    "unclassified": 5,
    "residential": 6,
}


def _try_import_optimizer() -> Any | None:
    """Import ``optimizer`` if it exposes ``run_plan``, checking repo root if local."""
    repo_root = Path(__file__).resolve().parents[2]
    if str(repo_root) not in sys.path:
        sys.path.insert(0, str(repo_root))

    try:
        import optimizer  # type: ignore[import-not-found]
    except ImportError:
        return None

    run_plan = getattr(optimizer, "run_plan", None)
    if callable(run_plan):
        return run_plan

    try:
        from optimizer import planner  # type: ignore[attr-defined]

        nested = getattr(planner, "run_plan", None)
        if callable(nested):
            return nested
    except ImportError:
        pass
    return None


def _call_external_optimizer(
    run_plan_fn: Any,
    scenario: dict[str, Any],
    closed_road_ids: list[str],
    crews: int,
    shift_hours: float,
    crews_by_region: dict[str, int] | None = None,
) -> dict[str, Any] | None:
    """Invoke Krrish's optimizer.run_plan if implemented and compatible."""
    try:
        sig = inspect.signature(run_plan_fn)
        params = sig.parameters
        kwargs: dict[str, Any] = {}
        if "scenario" in params:
            kwargs["scenario"] = scenario
        elif "network" in params:
            kwargs["network"] = scenario
        if "closed_road_ids" in params:
            kwargs["closed_road_ids"] = closed_road_ids
        if "crews" in params:
            kwargs["crews"] = crews
        if "shift_hours" in params:
            kwargs["shift_hours"] = shift_hours
        if crews_by_region and "crews_by_region" in params:
            kwargs["crews_by_region"] = crews_by_region

        result = (
            run_plan_fn(**kwargs)
            if kwargs
            else run_plan_fn(scenario, closed_road_ids, crews, shift_hours)
        )
    except NotImplementedError:
        return None

    if isinstance(result, dict) and "baseline" in result and "optimized" in result:
        return result
    return None


def _connected_population(scenario: dict[str, Any], open_edge_ids: set[str]) -> int:
    """Return total population with a path over open edges to >=1 hospital AND >=1 supply."""
    adj: dict[str, list[str]] = {node_id: [] for node_id in scenario.get("nodes", {})}
    for edge in scenario.get("edges", []):
        if edge["id"] in open_edge_ids:
            u, v = edge["u"], edge["v"]
            adj.setdefault(u, []).append(v)
            adj.setdefault(v, []).append(u)

    hospital_nodes = {h["node"] for h in scenario.get("hospitals", [])}
    supply_nodes = {s["node"] for s in scenario.get("supply", [])}
    villages_by_node: dict[str, int] = {}
    for village in scenario.get("villages", []):
        node_id = village["node"]
        villages_by_node[node_id] = villages_by_node.get(node_id, 0) + int(
            village.get("population", 0)
        )

    visited: set[str] = set()
    connected_pop = 0

    for start_node in adj:
        if start_node in visited:
            continue
        component: set[str] = set()
        queue = deque([start_node])
        visited.add(start_node)
        while queue:
            cur = queue.popleft()
            component.add(cur)
            for nxt in adj.get(cur, []):
                if nxt not in visited:
                    visited.add(nxt)
                    queue.append(nxt)

        if (component & hospital_nodes) and (component & supply_nodes):
            connected_pop += sum(villages_by_node.get(n, 0) for n in component)

    return connected_pop


def _effective_duration_and_crews(
    edge: dict[str, Any],
    total_crews: int,
) -> tuple[float, int]:
    """Compute (duration_hours, crews_used) clamping required crews to available crews."""
    base_hours = max(0.5, float(edge.get("clearance_hours", 2)))
    required = max(1, int(edge.get("crews_required", 1)))
    if total_crews >= required:
        return base_hours, required
    # Fewer crews than nominal take proportionately longer.
    scaled_hours = round(base_hours * (required / total_crews), 2)
    return scaled_hours, total_crews


def _lookahead_bridge_scores(
    scenario: dict[str, Any],
    effective_open_ids: set[str],
    candidate_ids: set[str],
    total_crews: int,
) -> dict[str, float]:
    """Estimate multi-hop pop-per-crew-hour unlocked via each closed road using Dijkstra."""
    adj: dict[str, list[tuple[str, str, float]]] = {
        node_id: [] for node_id in scenario.get("nodes", {})
    }
    for edge in scenario.get("edges", []):
        eid = edge["id"]
        if eid in effective_open_ids:
            cost = 0.0
        elif eid in candidate_ids:
            dur, crews_used = _effective_duration_and_crews(edge, total_crews)
            cost = dur * crews_used
        else:
            continue
        adj.setdefault(edge["u"], []).append((edge["v"], eid, cost))
        adj.setdefault(edge["v"], []).append((edge["u"], eid, cost))

    hospital_nodes = {h["node"] for h in scenario.get("hospitals", [])}
    supply_nodes = {s["node"] for s in scenario.get("supply", [])}

    # Find nodes already served by both a hospital and a supply centre.
    visited: set[str] = set()
    served_nodes: set[str] = set()
    for node_id in adj:
        if node_id in visited:
            continue
        comp: set[str] = set()
        queue = deque([node_id])
        visited.add(node_id)
        while queue:
            cur = queue.popleft()
            comp.add(cur)
            for nxt, _, cost in adj.get(cur, []):
                if cost == 0.0 and nxt not in visited:
                    visited.add(nxt)
                    queue.append(nxt)
        if (comp & hospital_nodes) and (comp & supply_nodes):
            served_nodes.update(comp)

    if not served_nodes:
        return {}

    # Multi-source Dijkstra from all served nodes to reach unserved village nodes.
    dist: dict[str, float] = {n: 0.0 for n in served_nodes}
    first_closed: dict[str, str | None] = {n: None for n in served_nodes}
    pq: list[tuple[float, str]] = [(0.0, n) for n in served_nodes]
    heapq.heapify(pq)

    while pq:
        d, u = heapq.heappop(pq)
        if d > dist.get(u, float("inf")):
            continue
        for v, eid, cost in adj.get(u, []):
            nd = d + cost
            if nd < dist.get(v, float("inf")):
                dist[v] = nd
                first_closed[v] = (
                    first_closed[u]
                    if first_closed[u] is not None
                    else (eid if cost > 0.0 else None)
                )
                heapq.heappush(pq, (nd, v))

    # Aggregate best pop/crew-hour contribution credited to each first closed road on a path.
    scores: dict[str, float] = {}
    for village in scenario.get("villages", []):
        node_id = village["node"]
        if node_id in served_nodes:
            continue
        bridge_eid = first_closed.get(node_id)
        total_cost = dist.get(node_id, float("inf"))
        pop = int(village.get("population", 0))
        if bridge_eid and 0.0 < total_cost < float("inf") and pop > 0:
            scores[bridge_eid] = scores.get(bridge_eid, 0.0) + (pop / total_cost)

    return scores


def _choose_next_edge(
    strategy: str,
    scenario: dict[str, Any],
    edges_by_id: dict[str, dict[str, Any]],
    runnable_ids: list[str],
    effective_open_ids: set[str],
    candidate_ids: set[str],
    total_crews: int,
) -> str:
    """Select the next road to start clearing under 'baseline' or 'optimized'."""
    if strategy == "baseline":
        # Naive highway-first: prioritize highest road class (trunk -> primary -> ...),
        # breaking ties by longest clearance/length (major mountain passes first).
        return min(
            runnable_ids,
            key=lambda eid: (
                HIGHWAY_PRIORITY.get(str(edges_by_id[eid].get("highway", "unclassified")), 9),
                -float(edges_by_id[eid].get("clearance_hours", 0)),
                -float(edges_by_id[eid].get("length_m", 0)),
                eid,
            ),
        )

    # Optimized: maximize immediate population reconnected per crew-hour + bridge lookahead.
    base_pop = _connected_population(scenario, effective_open_ids)
    bridge_scores = _lookahead_bridge_scores(
        scenario, effective_open_ids, candidate_ids, total_crews
    )

    def score_edge(eid: str) -> tuple[float, float, float, str]:
        edge = edges_by_id[eid]
        dur, crews_used = _effective_duration_and_crews(edge, total_crews)
        crew_hrs = dur * crews_used
        direct_gain = _connected_population(scenario, effective_open_ids | {eid}) - base_pop
        direct_rate = direct_gain / crew_hrs
        lookahead_rate = bridge_scores.get(eid, 0.0)
        # Prefer immediate population reconnection, while lookahead breaks 0-gain ties cleanly.
        combined = direct_rate + 0.35 * lookahead_rate
        return (-combined, -direct_rate, crew_hrs, eid)

    return min(runnable_ids, key=score_edge)


def _format_hour(value: float) -> int | float:
    rounded = round(value, 2)
    return int(rounded) if rounded.is_integer() else rounded


def _simulate_strategy(
    strategy: str,
    scenario: dict[str, Any],
    closed_road_ids: list[str],
    crews: int,
    shift_hours: float,
) -> dict[str, Any]:
    """Simulate parallel crew clearance for either 'baseline' or 'optimized'."""
    edges_by_id = {e["id"]: e for e in scenario.get("edges", [])}
    valid_closed = [eid for eid in closed_road_ids if eid in edges_by_id]
    closed_set = set(valid_closed)
    all_edge_ids = set(edges_by_id)
    currently_open = all_edge_ids - closed_set
    effective_open = set(currently_open)  # includes roads already assigned to crews

    total_target_pop = _connected_population(scenario, all_edge_ids)
    current_pop = _connected_population(scenario, currently_open)
    initial_pop = current_pop

    unassigned = set(valid_closed)
    crew_free_at = [0.0] * crews
    # Active tasks: (end_hour, start_hour, crews_used, edge_id)
    in_progress: list[tuple[float, float, int, str]] = []
    completed_events: list[tuple[float, float, int, str]] = []
    now = 0.0

    # Precompute strict highway-first order for the naive baseline.
    baseline_queue = sorted(
        valid_closed,
        key=lambda eid: (
            HIGHWAY_PRIORITY.get(str(edges_by_id[eid].get("highway", "unclassified")), 9),
            -float(edges_by_id[eid].get("clearance_hours", 0)),
            -float(edges_by_id[eid].get("length_m", 0)),
            eid,
        ),
    )

    def release_finished_up_to(limit_t: float) -> None:
        nonlocal in_progress
        still_running: list[tuple[float, float, int, str]] = []
        for task in in_progress:
            if task[0] <= limit_t + 1e-9:
                completed_events.append(task)
            else:
                still_running.append(task)
        in_progress = still_running

    while unassigned:
        release_finished_up_to(now)

        # In the optimized plan, stop dispatching redundant passes once all villages are reached.
        if (
            strategy == "optimized"
            and _connected_population(scenario, effective_open) >= total_target_pop
        ):
            break

        free_crews = sum(1 for t in crew_free_at if t <= now + 1e-9)
        chosen: str | None = None
        any_fits_shift = False

        if strategy == "baseline":
            # Strict highway-first queue: clear the top-priority highway next if it fits shift.
            baseline_queue = [eid for eid in baseline_queue if eid in unassigned]
            for eid in baseline_queue:
                dur, req_crews = _effective_duration_and_crews(edges_by_id[eid], crews)
                if now + dur <= shift_hours + 1e-9:
                    any_fits_shift = True
                    if req_crews <= free_crews:
                        chosen = eid
                    break  # Wait for crews for the head-of-line highway rather than skipping it.
        else:
            runnable: list[str] = []
            for eid in sorted(unassigned):
                dur, req_crews = _effective_duration_and_crews(edges_by_id[eid], crews)
                if now + dur <= shift_hours + 1e-9:
                    any_fits_shift = True
                    if req_crews <= free_crews:
                        runnable.append(eid)

            if runnable:
                chosen = _choose_next_edge(
                    strategy=strategy,
                    scenario=scenario,
                    edges_by_id=edges_by_id,
                    runnable_ids=runnable,
                    effective_open_ids=effective_open,
                    candidate_ids=unassigned,
                    total_crews=crews,
                )

        if chosen is not None:
            dur, req_crews = _effective_duration_and_crews(edges_by_id[chosen], crews)
            end_hr = round(now + dur, 4)

            assigned = 0
            for idx, free_t in enumerate(crew_free_at):
                if free_t <= now + 1e-9:
                    crew_free_at[idx] = end_hr
                    assigned += 1
                    if assigned == req_crews:
                        break

            unassigned.remove(chosen)
            effective_open.add(chosen)
            in_progress.append((end_hr, now, req_crews, chosen))
            continue

        if not any_fits_shift and not in_progress:
            break

        # Advance clock to next crew completion.
        future_times = [t for t in crew_free_at if t > now + 1e-9]
        if not future_times:
            break
        now = min(future_times)
        if now >= shift_hours - 1e-9 and not in_progress:
            break

    release_finished_up_to(shift_hours + 1e-9)
    completed_events.sort(key=lambda item: (item[0], item[1], item[3]))

    steps: list[dict[str, Any]] = []
    total_crew_hours = 0.0
    full_access_time: float | None = 0.0 if current_pop >= total_target_pop else None

    for idx, (end_hr, start_hr, crews_used, eid) in enumerate(completed_events, start=1):
        currently_open.add(eid)
        new_pop = _connected_population(scenario, currently_open)
        newly_connected = max(0, new_pop - current_pop)
        current_pop = new_pop
        total_crew_hours += (end_hr - start_hr) * crews_used

        if full_access_time is None and current_pop >= total_target_pop:
            full_access_time = end_hr

        steps.append(
            {
                "step": idx,
                "road_id": eid,
                "road_name": edges_by_id[eid].get("name") or edges_by_id[eid].get("ref") or eid,
                "start_hour": _format_hour(start_hr),
                "end_hour": _format_hour(end_hr),
                "crews_used": crews_used,
                "newly_connected_pop": newly_connected,
                "cumulative_connected_pop": current_pop,
            }
        )

    last_end = completed_events[-1][0] if completed_events else 0.0
    metrics = {
        "total_reconnected_pop": current_pop,
        "time_to_full_access_hrs": _format_hour(
            full_access_time if full_access_time is not None else max(shift_hours, last_end)
        ),
        "total_crew_hours": _format_hour(total_crew_hours),
    }

    return {
        "steps": steps,
        "metrics": metrics,
        "_summary": {
            "initial_connected_pop": initial_pop,
            "newly_reconnected_pop": max(0, current_pop - initial_pop),
            "target_total_pop": total_target_pop,
            "full_access_achieved": current_pop >= total_target_pop,
        },
    }


def run_fallback_plan(
    scenario: dict[str, Any],
    closed_road_ids: list[str],
    crews: int,
    shift_hours: float,
) -> dict[str, Any]:
    """Compute Baseline vs Optimized recovery plans using the built-in graph simulator."""
    baseline_full = _simulate_strategy("baseline", scenario, closed_road_ids, crews, shift_hours)
    optimized_full = _simulate_strategy("optimized", scenario, closed_road_ids, crews, shift_hours)

    return {
        "baseline": {
            "steps": baseline_full["steps"],
            "metrics": baseline_full["metrics"],
        },
        "optimized": {
            "steps": optimized_full["steps"],
            "metrics": optimized_full["metrics"],
        },
        "meta": {
            "scenario_id": scenario.get("scenario_id", DEFAULT_SCENARIO_ID),
            "crews": crews,
            "shift_hours": _format_hour(shift_hours),
            "closed_road_count": len(closed_road_ids),
            "engine": "builtin_fallback_simulator",
            "is_simulated": True,
            "baseline_summary": baseline_full["_summary"],
            "optimized_summary": optimized_full["_summary"],
        },
    }


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    """AWS Lambda entry point for POST /plan."""
    if is_preflight(event):
        return json_response(200, {"ok": True})

    try:
        body = parse_json_body(event)
    except (ValueError, Exception) as exc:
        return json_response(400, {"error": f"Invalid JSON request body: {exc}"})

    scenario_id = str(body.get("scenario_id") or DEFAULT_SCENARIO_ID).strip()
    scenario, scenario_source = load_scenario_or_default(scenario_id)
    if scenario is None:
        return json_response(
            404,
            {"error": f"Scenario '{scenario_id}' not found in DynamoDB."},
        )

    raw_closed = body.get("closed_road_ids")
    if raw_closed is None:
        closed_road_ids = [
            e["id"] for e in scenario.get("edges", []) if e.get("status") == "blocked"
        ] or list(scenario.get("default_closed_road_ids", []))
    elif isinstance(raw_closed, list) and all(isinstance(x, str) for x in raw_closed):
        # Preserve request order while deduplicating.
        closed_road_ids = list(dict.fromkeys(raw_closed))
    else:
        return json_response(
            400,
            {"error": "'closed_road_ids' must be a list of road ID strings."},
        )

    try:
        crews = int(body.get("crews", scenario.get("default_crews", 3)))
        shift_hours = float(body.get("shift_hours", scenario.get("default_shift_hours", 24)))
    except (TypeError, ValueError):
        return json_response(
            400,
            {"error": "'crews' must be an integer and 'shift_hours' must be numeric."},
        )

    # Statewide plans with district crew pools need more crews than the small demo.
    if crews < 1 or crews > 500:
        return json_response(400, {"error": "'crews' must be between 1 and 500."})
    crews_by_region = body.get("crews_by_region")
    if crews_by_region is not None:
        if (
            not isinstance(crews_by_region, dict)
            or not crews_by_region
            or any(
                not isinstance(k, str) or type(v) is not int or not 0 <= v <= 200
                for k, v in crews_by_region.items()
            )
            or not 1 <= sum(crews_by_region.values()) <= 500
        ):
            return json_response(
                400,
                {"error": "crews_by_region must map district IDs to 0-200 crews (total 1-500)."},
            )
        crews = sum(crews_by_region.values())
    if shift_hours <= 0 or shift_hours > 168:
        return json_response(400, {"error": "'shift_hours' must be between 0 and 168."})

    # Storm simulations and local what-if edits have their own road durations.
    # Apply them only to this request, never to the stored bulletin or the base graph.
    overrides = body.get("clearance_hours_by_road", {})
    known_ids = {edge["id"] for edge in scenario["edges"]}
    if not isinstance(overrides, dict) or any(
        road_id not in known_ids or type(hours) not in (int, float) or not 0 < hours <= 168
        for road_id, hours in overrides.items()
    ):
        return json_response(
            400,
            {"error": "clearance_hours_by_road must map known road IDs to hours in (0, 168]."},
        )
    if overrides:
        scenario = {
            **scenario,
            "edges": [
                {**edge, "clearance_hours": overrides[edge["id"]]}
                if edge["id"] in overrides
                else edge
                for edge in scenario["edges"]
            ],
        }

    external_run_plan = _try_import_optimizer()
    if external_run_plan is not None:
        external_result = _call_external_optimizer(
            external_run_plan, scenario, closed_road_ids, crews, shift_hours, crews_by_region
        )
        if external_result is not None:
            meta = external_result.setdefault("meta", {})
            if isinstance(meta, dict):
                meta.setdefault("scenario_id", scenario_id)
                meta.setdefault("scenario_source", scenario_source)
                meta.setdefault("engine", "optimizer")
                if overrides:
                    meta["clearance_hours_by_road"] = overrides
            return json_response(200, external_result)

    result = run_fallback_plan(scenario, closed_road_ids, crews, shift_hours)
    result["meta"]["scenario_source"] = scenario_source
    if overrides:
        result["meta"]["clearance_hours_by_road"] = overrides
    return json_response(200, result)
