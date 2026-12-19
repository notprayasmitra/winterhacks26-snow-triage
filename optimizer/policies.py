"""Which closed road(s) to start next.

* Baselines: clear in report order, or by road importance class (highway first).
* Optimised: greedy marginal gain per crew-hour, with a lookahead for roads that only help once another road is
  also cleared. Lookahead candidates ("bundles") come from a cheapest-path search: open roads cost 0, closed roads
  cost their crew-hours. Every candidate's gain is then computed exactly with :func:`access.served_population`.
"""

from __future__ import annotations

import heapq
from dataclasses import dataclass

from .access import access, served_population
from .network import HIGHWAY_PRIORITY, RecoveryNetwork


@dataclass(frozen=True)
class Move:
    roads: tuple[str, ...]  # all roads needed for the gain; started longest-first
    gain: int  # population newly served once every road in the move is open
    crew_hours: float

    @property
    def rate(self) -> float:
        return self.gain / self.crew_hours if self.crew_hours > 0 else 0.0


def baseline_order(net: RecoveryNetwork, mode: str = "highway_class") -> list[str]:
    ids = list(net.closed)
    if mode == "report_order":
        return ids
    if mode != "highway_class":
        raise ValueError(f"unknown baseline {mode!r}")
    return sorted(
        ids,
        key=lambda rid: (
            HIGHWAY_PRIORITY.get(net.closed[rid].highway, 9),
            -net.closed[rid].clearance_hours,
            -net.closed[rid].length_m,
            rid,
        ),
    )


def _bundles(
    net: RecoveryNetwork, opened: set[str], candidates: set[str], crews: int
) -> list[tuple[str, ...]]:
    """Cheapest sets of closed roads linking each unserved village block to the served area."""
    state = access(net, opened)
    sources = set(state.served_blocks) or set(state.hospital_blocks)
    if not sources:
        return []
    adj: dict[str, list[tuple[str, str | None, float]]] = {b: [] for b in net.blocks}
    for rid, road in net.closed.items():
        if rid in opened:
            cost = 0.0
        elif rid in candidates:
            cost = net.crew_hours(rid, crews)
        else:
            continue
        tag = None if rid in opened else rid
        adj[road.u].append((road.v, tag, cost))
        adj[road.v].append((road.u, tag, cost))

    dist = dict.fromkeys(sources, 0.0)
    prev: dict[str, tuple[str, str | None]] = {}
    pq = [(0.0, b) for b in sources]
    heapq.heapify(pq)
    while pq:
        d, b = heapq.heappop(pq)
        if d > dist.get(b, float("inf")):
            continue
        for nb, tag, cost in adj[b]:
            nd = d + cost
            if nd < dist.get(nb, float("inf")) - 1e-12:
                dist[nb] = nd
                prev[nb] = (b, tag)
                heapq.heappush(pq, (nd, nb))

    targets = [
        b
        for b, blk in net.blocks.items()
        if b not in state.served_blocks
        and (blk.population > 0 or (not state.served_blocks and blk.supply))
    ]
    out: set[tuple[str, ...]] = set()
    for t in targets:
        if t not in prev:
            continue
        roads: list[str] = []
        cur = t
        while cur in prev:
            cur, tag = prev[cur]
            if tag is not None:
                roads.append(tag)
        if len(roads) >= 2:
            out.add(tuple(sorted(roads)))
    return sorted(out)


def best_move(
    net: RecoveryNetwork,
    opened: set[str],
    candidates: set[str],
    crews: int,
    time_left: float = float("inf"),
) -> Move | None:
    """Highest population-gain per crew-hour among single roads and lookahead bundles.

    A bundle is skipped if even with every crew on it (crew-hours / crews) it cannot finish in ``time_left``.
    """
    if not candidates:
        return None
    base = served_population(net, opened)
    moves: list[Move] = []
    for rid in sorted(candidates):
        gain = served_population(net, opened | {rid}) - base
        moves.append(Move((rid,), gain, net.crew_hours(rid, crews)))
    for bundle in _bundles(net, opened, candidates, crews):
        gain = served_population(net, opened | set(bundle)) - base
        cost = sum(net.crew_hours(r, crews) for r in bundle)
        if cost / crews > time_left + 1e-9:
            continue
        ordered = tuple(sorted(bundle, key=lambda r: (-net.crew_hours(r, crews), r)))
        moves.append(Move(ordered, gain, cost))
    useful = [m for m in moves if m.gain > 0]
    if not useful:
        return None
    return max(useful, key=lambda m: (m.rate, -m.crew_hours, -len(m.roads)))
