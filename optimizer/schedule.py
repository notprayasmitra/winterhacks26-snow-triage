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

from .access import AccessTracker, served_population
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


def crew_pools(
    net: RecoveryNetwork, crews: int, crews_by_region: dict[str, int] | None = None
) -> dict[str, tuple[int, set[str]]]:
    """Crew pools as {name: (crews, road ids)}. One shared pool unless crews are given per district.

    With district pools a crew only works roads in its own district. Roads in a district with no crews are
    never started (they end up deferred).
    """
    if not crews_by_region:
        return {"": (crews, set(net.closed))}
    pools = {r: (n, set[str]()) for r, n in crews_by_region.items() if n > 0}
    for rid, road in net.closed.items():
        if road.region in pools:
            pools[road.region][1].add(rid)
    return pools


def schedule(
    net: RecoveryNetwork,
    crews: int,
    horizon: float,
    strategy: str,
    baseline: str = "highway_class",
    crews_by_region: dict[str, int] | None = None,
) -> tuple[list[Job], list[str]]:
    """Return (jobs, deferred road ids). ``strategy`` is 'baseline' or 'optimized'.

    Each crew pool runs its own queue: the baseline order, or optimizer moves restricted to the pool's roads.
    A pool with nothing worth doing wakes up again whenever any job starts, because opening a road in one
    district can make a road in another worth clearing.
    """
    pools = crew_pools(net, crews, crews_by_region)
    size = {p: n for p, (n, _) in pools.items()}
    pool_of = {rid: p for p, (_, rids) in pools.items() for rid in rids}
    crew_free = {p: [0.0] * n for p, n in size.items()}
    now = 0.0
    jobs: list[Job] = []
    committed: set[str] = set()
    remaining = set(net.closed)
    full_order = baseline_order(net, baseline) if strategy == "baseline" else []
    order = {p: [r for r in full_order if pool_of.get(r) == p] for p in pools}
    queue: dict[str, list[str]] = {p: [] for p in pools}
    reason = dict.fromkeys(pools, "")
    done = dict.fromkeys(pools, False)  # baseline: order empty; optimized: nothing worth clearing

    def dur(rid: str) -> tuple[float, int]:
        return net.duration_and_crews(rid, size[pool_of[rid]])

    def fits(rid: str) -> bool:
        return now + dur(rid)[0] <= horizon + EPS

    while remaining:
        started: Job | None = None
        for p in sorted(pools):
            if done[p]:
                continue
            free = sum(1 for t in crew_free[p] if t <= now + EPS)
            if strategy == "baseline":
                order[p] = [r for r in order[p] if r in remaining and fits(r)]
                if not order[p]:
                    done[p] = True
                elif free >= dur(order[p][0])[1]:
                    rid = order[p][0]
                    job = _start(net, rid, now, crew_free[p], size[p])
                    started = Job(rid, job.start, job.end, job.crews, "baseline order")
            else:
                queue[p] = [r for r in queue[p] if r in remaining and fits(r)]
                if not queue[p] and free > 0:
                    cands = {r for r in remaining if pool_of.get(r) == p and fits(r)}
                    move = best_move(net, committed, cands, size[p], horizon - now)
                    if move is None:
                        done[p] = True
                        continue
                    queue[p] = list(move.roads)
                    if len(move.roads) == 1:
                        reason[p] = f"reconnects {move.gain:,} people"
                    else:
                        reason[p] = (
                            f"with {', '.join(move.roads)}: together reconnect {move.gain:,} people"
                        )
                for rid in queue[p]:
                    if free >= dur(rid)[1]:
                        job = _start(net, rid, now, crew_free[p], size[p])
                        started = Job(rid, job.start, job.end, job.crews, reason[p])
                        break
            if started is not None:
                break

        if started is not None:
            jobs.append(started)
            remaining.discard(started.road_id)
            committed.add(started.road_id)
            if strategy != "baseline":
                done = dict.fromkeys(pools, False)  # gains elsewhere may have changed
            continue
        if all(done.values()):
            break

        future = sorted(t for p in pools for t in crew_free[p] if t > now + EPS)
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
    state = AccessTracker(net)
    initial = state.served_population
    hospital_time: dict[str, float] = dict.fromkeys(state.hospital_blocks, 0.0)
    timeline = [{"hour": 0, "connected_pop": initial}]
    steps: list[dict[str, Any]] = []
    area = 0.0
    last_t, last_pop = 0.0, initial
    full_access: float | None = 0.0 if initial >= target else None
    crew_hours = 0.0

    for i, job in enumerate(sorted(jobs, key=lambda j: (j.end, j.start, j.road_id)), start=1):
        newly_served = state.open(job.road_id)
        for b in state.last_hospital:
            hospital_time.setdefault(b, job.end)
        area += last_pop * (job.end - last_t)
        newly = state.served_population - last_pop
        last_t, last_pop = job.end, state.served_population
        crew_hours += (job.end - job.start) * job.crews
        if full_access is None and last_pop >= target:
            full_access = job.end
        reconnected = sorted(v for b in newly_served for v in net.blocks[b].villages)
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
