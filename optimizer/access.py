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
