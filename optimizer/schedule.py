"""Event-driven crew scheduler and plan metrics.

Assumptions (stated in every plan's ``meta.assumptions``):
* crews are identical and can reach any closed road (travel time between jobs is ignored);
* a road needing ``crews_required`` crews takes proportionately longer if fewer crews exist in total;
* a job is only started if it can finish inside the planning horizon (``shift_hours``);
* a road counts as open the moment its job finishes.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .access import access, served_population
from .network import RecoveryNetwork
from .policies import baseline_order, best_move

EPS = 1e-9


@dataclass(frozen=True)
class Job:
    road_id: str
    start: float
    end: float
    crews: int
    reason: str


def _fmt(x: float) -> int | float:
    r = round(x, 2)
    return int(r) if float(r).is_integer() else r


def _start(net: RecoveryNetwork, rid: str, now: float, crew_free: list[float], crews: int) -> Job:
    hours, used = net.duration_and_crews(rid, crews)
    end = now + hours
    assigned = 0
    for i, t in enumerate(crew_free):
        if t <= now + EPS:
            crew_free[i] = end
            assigned += 1
            if assigned == used:
                break
    return Job(rid, now, end, used, "")


def schedule(
    net: RecoveryNetwork,
    crews: int,
    horizon: float,
    strategy: str,
    baseline: str = "highway_class",
) -> tuple[list[Job], list[str]]:
    """Return (jobs, deferred road ids). ``strategy`` is 'baseline' or 'optimized'."""
    crew_free = [0.0] * crews
    now = 0.0
    jobs: list[Job] = []
    committed: set[str] = set()
    remaining = set(net.closed)
    order = baseline_order(net, baseline) if strategy == "baseline" else []
    queue: list[str] = []
    queue_reason = ""
    exhausted = False  # optimiser found nothing more worth clearing

    def fits(rid: str) -> bool:
        return now + net.duration_and_crews(rid, crews)[0] <= horizon + EPS

    while remaining:
        free = sum(1 for t in crew_free if t <= now + EPS)
        started: Job | None = None

        if strategy == "baseline":
            order = [r for r in order if r in remaining and fits(r)]
            if order and free >= net.duration_and_crews(order[0], crews)[1]:
                rid = order[0]
                started = _start(net, rid, now, crew_free, crews)
                started = Job(rid, started.start, started.end, started.crews, "baseline order")
            elif not order:
                break
        else:
            queue = [r for r in queue if r in remaining and fits(r)]
            if not queue and not exhausted and free > 0:
                cands = {r for r in remaining if fits(r)}
                move = best_move(net, committed, cands, crews, horizon - now)
                if move is None:
                    exhausted = True
                else:
                    queue = list(move.roads)
                    if len(move.roads) == 1:
                        queue_reason = f"reconnects {move.gain:,} people"
                    else:
                        queue_reason = (
                            f"with {', '.join(move.roads)}: together reconnect {move.gain:,} people"
                        )
            for rid in queue:
                if free >= net.duration_and_crews(rid, crews)[1]:
                    job = _start(net, rid, now, crew_free, crews)
                    started = Job(rid, job.start, job.end, job.crews, queue_reason)
                    break
            if exhausted and not queue:
                break

        if started is not None:
            jobs.append(started)
            remaining.discard(started.road_id)
            committed.add(started.road_id)
            continue

        future = sorted(t for t in crew_free if t > now + EPS)
        if not future:
            break
        now = future[0]
        if now >= horizon - EPS:
            break

    return jobs, sorted(remaining)


def evaluate(
    net: RecoveryNetwork, jobs: list[Job], horizon: float
) -> tuple[list[dict[str, Any]], dict[str, Any], list[dict[str, Any]]]:
    """Steps (by completion time), metrics and an access timeline for one plan."""
    target = served_population(net, net.closed)
    opened: set[str] = set()
    state = access(net, opened)
    initial = state.served_population
    hospital_time: dict[str, float] = dict.fromkeys(state.hospital_blocks, 0.0)
    timeline = [{"hour": 0, "connected_pop": initial}]
    steps: list[dict[str, Any]] = []
    area = 0.0
    last_t, last_pop = 0.0, initial
    full_access: float | None = 0.0 if initial >= target else None
    crew_hours = 0.0

    for i, job in enumerate(sorted(jobs, key=lambda j: (j.end, j.start, j.road_id)), start=1):
        opened.add(job.road_id)
        before = state.served_blocks
        state = access(net, opened)
        for b in state.hospital_blocks:
            hospital_time.setdefault(b, job.end)
        area += last_pop * (job.end - last_t)
        newly = state.served_population - last_pop
        last_t, last_pop = job.end, state.served_population
        crew_hours += (job.end - job.start) * job.crews
        if full_access is None and last_pop >= target:
            full_access = job.end
        reconnected = sorted(
            v for b in state.served_blocks - before for v in net.blocks[b].villages
        )
        steps.append(
            {
                "step": i,
                "road_id": job.road_id,
                "road_name": net.closed[job.road_id].name,
                "highway": net.closed[job.road_id].highway,
                "start_hour": _fmt(job.start),
                "end_hour": _fmt(job.end),
                "crews_used": job.crews,
                "newly_connected_pop": newly,
                "cumulative_connected_pop": last_pop,
                "villages_reconnected": reconnected,
                "reason": job.reason,
            }
        )
        timeline.append({"hour": _fmt(job.end), "connected_pop": last_pop})
    area += last_pop * max(0.0, horizon - last_t)

    cut_off = [
        b for b, blk in net.blocks.items() if blk.population > 0 and hospital_time.get(b) != 0.0
    ]
    cut_pop = sum(net.blocks[b].population for b in cut_off)
    waited = sum(net.blocks[b].population * hospital_time.get(b, horizon) for b in cut_off)
    never = sum(net.blocks[b].population for b in cut_off if b not in hospital_time)

    metrics = {
        "total_reconnected_pop": last_pop,
        "newly_reconnected_pop": last_pop - initial,
        "initial_connected_pop": initial,
        "reachable_target_pop": target,
        "time_to_full_access_hrs": _fmt(
            full_access if full_access is not None else max(horizon, last_t)
        ),
        "full_access_achieved": full_access is not None,
        "total_crew_hours": _fmt(crew_hours),
        "roads_cleared": len(jobs),
        "access_auc_pct": _fmt(100 * area / (target * horizon)) if target and horizon else 100,
        "pop_hours_without_access": _fmt(target * horizon - area),
        "mean_hours_to_hospital": _fmt(waited / cut_pop) if cut_pop else 0,
        "pop_without_hospital_at_end": never,
    }
    return steps, metrics, timeline
