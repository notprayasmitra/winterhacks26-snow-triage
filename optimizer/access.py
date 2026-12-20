"""Who has access, given a set of reopened roads.

A village is *served* when it can reach at least one hospital AND at least one supply centre over open roads.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass

from .network import RecoveryNetwork, UnionFind


@dataclass(frozen=True)
class AccessState:
    served_population: int
    served_blocks: frozenset[str]
    hospital_blocks: frozenset[str]  # blocks that can reach a hospital (supply not required)


def access(net: RecoveryNetwork, reopened: Iterable[str]) -> AccessState:
    uf = UnionFind(list(net.blocks))
    for rid in reopened:
        road = net.closed[rid]
        uf.union(road.u, road.v)
    groups: dict[str, list[str]] = {}
    for bid in net.blocks:
        groups.setdefault(uf.find(bid), []).append(bid)

    served: set[str] = set()
    with_hospital: set[str] = set()
    pop = 0
    for members in groups.values():
        has_h = any(net.blocks[b].hospital for b in members)
        has_s = any(net.blocks[b].supply for b in members)
        if has_h:
            with_hospital.update(members)
        if has_h and has_s:
            served.update(members)
            pop += sum(net.blocks[b].population for b in members)
    return AccessState(pop, frozenset(served), frozenset(with_hospital))


def served_population(net: RecoveryNetwork, reopened: Iterable[str]) -> int:
    return access(net, reopened).served_population


class AccessBase:
    """Gain of reopening extra roads on top of a fixed reopened set, without rebuilding connectivity.

    Build once per decision; :meth:`gain` then only merges the few components the extra roads touch. It
    returns exactly ``served_population(net, reopened | extra) - served_population(net, reopened)``.
    """

    def __init__(self, net: RecoveryNetwork, reopened: Iterable[str]) -> None:
        self.net = net
        self.uf = UnionFind(list(net.blocks))
        for rid in reopened:
            road = net.closed[rid]
            self.uf.union(road.u, road.v)
        # component root -> [population, has hospital, has supply]
        self.comp: dict[str, list] = {}
        for bid, blk in net.blocks.items():
            c = self.comp.setdefault(self.uf.find(bid), [0, False, False])
            c[0] += blk.population
            c[1] = c[1] or blk.hospital
            c[2] = c[2] or blk.supply
        self.served_population = sum(c[0] for c in self.comp.values() if c[1] and c[2])

    def gain(self, extra: Iterable[str]) -> int:
        parent: dict[str, str] = {}

        def find(x: str) -> str:
            parent.setdefault(x, x)
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x

        for rid in extra:
            road = self.net.closed[rid]
            ra, rb = find(self.uf.find(road.u)), find(self.uf.find(road.v))
            if ra != rb:
                parent[rb] = ra
        # group the touched components, comparing served population after the merge with before
        groups: dict[str, list] = {}
        for root in list(parent):
            c = self.comp[root]
            g = groups.setdefault(find(root), [0, False, False, 0])
            g[0] += c[0]
            g[1] = g[1] or c[1]
            g[2] = g[2] or c[2]
            if c[1] and c[2]:
                g[3] += c[0]
        return sum((g[0] if g[1] and g[2] else 0) - g[3] for g in groups.values())


class AccessTracker:
    """Access as roads open one at a time; :meth:`open` costs only the two components it merges.

    After any sequence of :meth:`open` calls, ``served_population``, ``served_blocks`` and ``hospital_blocks``
    equal those of ``access(net, opened)``.
    """

    def __init__(self, net: RecoveryNetwork) -> None:
        self.net = net
        self.root: dict[str, str] = {b: b for b in net.blocks}
        # root -> [population, has hospital, has supply, members]
        self.comp: dict[str, list] = {
            b: [blk.population, blk.hospital, blk.supply, [b]] for b, blk in net.blocks.items()
        }
        self.served_blocks: set[str] = {b for b, c in self.comp.items() if c[1] and c[2]}
        self.hospital_blocks: set[str] = {b for b, c in self.comp.items() if c[1]}
        self.served_population = sum(self.comp[b][0] for b in self.served_blocks)
        self.last_hospital: list[str] = []

    def open(self, rid: str) -> set[str]:
        """Reopen one road; returns the blocks that became served (``last_hospital``: that reached a hospital)."""
        self.last_hospital: list[str] = []
        road = self.net.closed[rid]
        ra, rb = self.root[road.u], self.root[road.v]
        if ra == rb:
            return set()
        a, b = self.comp[ra], self.comp[rb]
        if len(a[3]) < len(b[3]):
            ra, rb, a, b = rb, ra, b, a
        del self.comp[rb]
        newly: set[str] = set()
        merged_h, merged_s = a[1] or b[1], a[2] or b[2]
        for part in (a, b):
            if merged_h and not part[1]:
                self.hospital_blocks.update(part[3])
                self.last_hospital.extend(part[3])
            if merged_h and merged_s and not (part[1] and part[2]):
                newly.update(part[3])
                self.served_population += part[0]
        self.served_blocks |= newly
        for m in b[3]:
            self.root[m] = ra
        a[0] += b[0]
        a[1], a[2] = merged_h, merged_s
        a[3].extend(b[3])
        return newly
