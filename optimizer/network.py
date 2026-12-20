"""Scenario -> contracted recovery network.

A *scenario* is the plain-dict format shared with ``backend/`` (see ``backend/handlers/default_scenario.py``):
``nodes``, ``edges`` (``id, u, v, highway, clearance_hours, crews_required, ...``), ``villages`` (``node,
population``), ``hospitals`` (``node``) and ``supply`` (``node``).

Only closed roads can change during a plan, so we collapse every component of the always-open roads into a single
*block* once (union-find). All later reachability questions run on this much smaller block graph.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

DEFAULT_CLEARANCE_HOURS = 2.0  # assumption used when a road has no estimate
DEFAULT_CREWS_REQUIRED = 1

HIGHWAY_PRIORITY: dict[str, int] = {
    "motorway": 0,
    "trunk": 1,
    "primary": 2,
    "secondary": 3,
    "tertiary": 4,
    "unclassified": 5,
    "residential": 6,
}


class UnionFind:
    def __init__(self, items: list[str] | None = None) -> None:
        self.parent: dict[str, str] = {}
        for x in items or []:
            self.parent[x] = x

    def find(self, x: str) -> str:
        parent = self.parent
        parent.setdefault(x, x)
        root = x
        while parent[root] != root:
            root = parent[root]
        while parent[x] != root:  # path compression
            parent[x], x = root, parent[x]
        return root

    def union(self, a: str, b: str) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.parent[rb] = ra


@dataclass(frozen=True)
class Road:
    id: str
    name: str
    u: str  # block id
    v: str  # block id
    highway: str
    length_m: float
    clearance_hours: float
    crews_required: int
    region: str = ""  # district id; used for district crew pools


@dataclass
class Block:
    """A set of graph nodes that stay mutually connected throughout the plan."""

    id: str
    population: int = 0
    villages: list[str] = field(default_factory=list)
    hospital: bool = False
    supply: bool = False


@dataclass
class RecoveryNetwork:
    blocks: dict[str, Block]
    closed: dict[str, Road]  # road id -> road, in the order given
    total_population: int
    unknown_road_ids: list[str]

    def duration_and_crews(self, road_id: str, crews: int) -> tuple[float, int]:
        """Hours and crews to clear a road. Fewer crews than required take proportionately longer."""
        road = self.closed[road_id]
        hours = max(0.5, road.clearance_hours)
        if crews >= road.crews_required:
            return hours, road.crews_required
        return hours * road.crews_required / crews, crews

    def crew_hours(self, road_id: str, crews: int) -> float:
        hours, used = self.duration_and_crews(road_id, crews)
        return hours * used


def _num(value: Any, default: float) -> float:
    try:
        out = float(value)
    except (TypeError, ValueError):
        return default
    return out if out > 0 else default


def build_network(scenario: dict[str, Any], closed_road_ids: list[str]) -> RecoveryNetwork:
    edges = [e for e in scenario.get("edges", []) if e.get("u") != e.get("v")]
    by_id = {str(e["id"]): e for e in edges}
    closed_ids = [rid for rid in dict.fromkeys(closed_road_ids) if rid in by_id]
    unknown = [rid for rid in closed_road_ids if rid not in by_id]
    closed_set = set(closed_ids)

    nodes = [str(n) for n in scenario.get("nodes", {})]
    uf = UnionFind(nodes)
    for e in edges:
        uf.find(str(e["u"]))
        uf.find(str(e["v"]))
        if str(e["id"]) not in closed_set:
            uf.union(str(e["u"]), str(e["v"]))

    blocks: dict[str, Block] = {}

    def block_of(node: Any) -> Block:
        root = uf.find(str(node))
        return blocks.setdefault(root, Block(id=root))

    for node in list(uf.parent):
        block_of(node)
    total = 0
    for v in scenario.get("villages", []):
        pop = int(_num(v.get("population"), 0))
        b = block_of(v["node"])
        b.population += pop
        b.villages.append(str(v.get("name") or v.get("id") or v["node"]))
        total += pop
    for h in scenario.get("hospitals", []):
        block_of(h["node"]).hospital = True
    for s in scenario.get("supply", []):
        block_of(s["node"]).supply = True

    closed: dict[str, Road] = {}
    for rid in closed_ids:
        e = by_id[rid]
        closed[rid] = Road(
            id=rid,
            name=str(e.get("name") or e.get("ref") or rid),
            u=uf.find(str(e["u"])),
            v=uf.find(str(e["v"])),
            highway=str(e.get("highway") or "unclassified"),
            length_m=_num(e.get("length_m"), 0.0),
            clearance_hours=_num(e.get("clearance_hours"), DEFAULT_CLEARANCE_HOURS),
            crews_required=max(1, int(_num(e.get("crews_required"), DEFAULT_CREWS_REQUIRED))),
            region=str(e.get("region") or ""),
        )
    return RecoveryNetwork(
        blocks=blocks, closed=closed, total_population=total, unknown_road_ids=unknown
    )
