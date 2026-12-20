"""Build a statewide scenario from a local OSM extract (no Overpass, no osmnx).

Why: osmnx needs hundreds of Overpass queries for a whole state. Instead, clip a Geofabrik extract once
with ``ogr2ogr`` (see ``--help``) and build the graph from the resulting GeoJSON files in a minute or two.

Pipeline: split ways at junctions -> simple graph -> largest component -> snap places/facilities to the
nearest node -> prune dead ends that serve nobody -> contract degree-2 chains -> assign districts.

Output: ``data/scenarios/<scenario_id>.json.gz`` in the web/backend scenario shape (nodes, edges, villages,
hospitals, supply, regions) plus optional per-edge ``path`` polylines for drawing real road shapes.

HONESTY: populations missing from OSM are SYNTHETIC placeholders by place type; supply depots missing in a
district are ASSUMED (most populous settlement); clearance hours, crew needs and the default closure set are
ASSUMPTIONS (no elevation or snowfall is used here). All are flagged in the output.

Usage: ``uv run python -m network.from_extract``
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import random
import re
import subprocess
from collections import defaultdict
from collections.abc import Callable
from datetime import UTC, datetime
from itertools import pairwise
from pathlib import Path
from typing import Any

import networkx as nx
import yaml

from network.build import PLACE_POP, haversine_m, synthetic_population

ROOT = Path(__file__).resolve().parents[1]
SCENARIO_ID = "himachal_statewide"
CLASS_RANK = [
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
]
# Hours of clearance per km and crews needed, by road class. ASSUMPTIONS, not measurements.
HOURS_PER_KM = {"trunk": 0.5, "primary": 0.6, "secondary": 0.8, "tertiary": 1.0}
DEFAULT_HOURS_PER_KM = 1.2
# Illustrative storm exposure per district (0-1) used only to pick a default closure set. ASSUMPTION.
EXPOSURE = {
    "Lahul & Spiti": 0.9,
    "Kinnaur": 0.75,
    "Chamba": 0.6,
    "Kullu": 0.55,
    "Shimla": 0.45,
    "Mandi": 0.25,
    "Kangra": 0.15,
    "Sirmaur": 0.15,
    "Solan": 0.08,
    "Bilaspur": 0.03,
    "Hamirpur": 0.02,
    "Una": 0.0,
}
Coord = tuple[float, float]


def key(lon: float, lat: float) -> Coord:
    return (round(lon, 6), round(lat, 6))


def tag_dict(other_tags: str | None) -> dict[str, str]:
    """Parse GDAL's ``other_tags`` hstore string: ``"a"=>"b","c"=>"d"``."""
    return dict(re.findall(r'"((?:[^"\\]|\\.)*)"=>"((?:[^"\\]|\\.)*)"', other_tags or ""))


def line_parts(geom: dict[str, Any]) -> list[list[Coord]]:
    if geom["type"] == "LineString":
        return [[key(x, y) for x, y, *_ in geom["coordinates"]]]
    if geom["type"] == "MultiLineString":
        return [[key(x, y) for x, y, *_ in part] for part in geom["coordinates"]]
    return []


def path_length(coords: list[Coord]) -> float:
    return sum(haversine_m(a[0], a[1], b[0], b[1]) for a, b in pairwise(coords))


def split_ways(ways: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Cut each way into segments between junction vertices (shared by two ways, or a way end)."""
    uses: dict[Coord, int] = defaultdict(int)
    for w in ways:
        for c in set(w["coords"]):
            uses[c] += 1
    segments: list[dict[str, Any]] = []
    for w in ways:
        coords = w["coords"]
        if len(coords) < 2:
            continue
        start = 0
        for i in range(1, len(coords)):
            if i == len(coords) - 1 or uses[coords[i]] > 1:
                part = coords[start : i + 1]
                if part[0] != part[-1]:
                    segments.append({**w, "coords": part, "length_m": path_length(part)})
                start = i
    return segments


def simplify(coords: list[Coord], tol_m: float) -> list[Coord]:
    """Douglas-Peucker in a local metric frame; keeps both endpoints."""
    if len(coords) <= 2:
        return coords
    lat0 = math.radians(coords[0][1])
    pts = [(x * math.cos(lat0) * 111320.0, y * 110570.0) for x, y in coords]
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = pts[a], pts[b]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy) or 1.0
        far, at = 0.0, -1
        for i in range(a + 1, b):
            d = abs(dy * (pts[i][0] - ax) - dx * (pts[i][1] - ay)) / norm
            if d > far:
                far, at = d, i
        if far > tol_m and at > 0:
            keep[at] = True
            stack += [(a, at), (at, b)]
    return [c for c, k in zip(coords, keep, strict=True) if k]


def build_graph(segments: list[dict[str, Any]]) -> nx.Graph:
    g: nx.Graph = nx.Graph()
    for s in segments:
        u, v = s["coords"][0], s["coords"][-1]
        old = g.get_edge_data(u, v)
        if old and old["length_m"] <= s["length_m"]:
            continue  # parallel roads between the same junctions: keep the shorter
        g.add_edge(
            u,
            v,
            length_m=s["length_m"],
            highway=s["highway"],
            name=s.get("name"),
            ref=s.get("ref"),
            path=s["coords"],
        )
    return g


def largest_component(g: nx.Graph) -> nx.Graph:
    return g.subgraph(max(nx.connected_components(g), key=len)).copy()


class Grid:
    """Tiny spatial hash for nearest-node lookups."""

    def __init__(self, points: list[Coord], cell: float = 0.02) -> None:
        self.cell = cell
        self.cells: dict[tuple[int, int], list[Coord]] = defaultdict(list)
        for p in points:
            self.cells[self.at(p)].append(p)

    def at(self, p: Coord) -> tuple[int, int]:
        return (int(p[0] // self.cell), int(p[1] // self.cell))

    def nearest(self, p: Coord, max_m: float) -> Coord | None:
        cx, cy = self.at(p)
        reach = max(1, math.ceil(max_m / (self.cell * 100000)))
        best, dist = None, max_m
        for dx in range(-reach, reach + 1):
            for dy in range(-reach, reach + 1):
                for q in self.cells.get((cx + dx, cy + dy), ()):
                    d = haversine_m(p[0], p[1], q[0], q[1])
                    if d <= dist:
                        best, dist = q, d
        return best


def prune_dead_ends(g: nx.Graph, keep: set[Coord]) -> int:
    """Remove leaf nodes that serve no settlement or facility, repeatedly. Returns nodes removed."""
    stack = [n for n in g if g.degree(n) <= 1 and n not in keep]
    removed = 0
    while stack:
        n = stack.pop()
        if n not in g or n in keep or g.degree(n) > 1:
            continue
        nbrs = list(g[n])
        g.remove_node(n)
        removed += 1
        stack += [m for m in nbrs if g.degree(m) <= 1 and m not in keep]
    return removed


def contract_chains(g: nx.Graph, keep: set[Coord]) -> int:
    """Merge degree-2 nodes that carry nothing into a single edge. Returns nodes removed."""
    removed = 0
    for n in list(g):
        if n not in g or n in keep or g.degree(n) != 2:
            continue
        a, b = list(g[n])
        if a == b:
            continue
        ea, eb = g[n][a], g[n][b]
        main = ea if ea["length_m"] >= eb["length_m"] else eb
        first = ea["path"] if ea["path"][0] == a else ea["path"][::-1]  # a -> n
        second = eb["path"] if eb["path"][0] == n else eb["path"][::-1]  # n -> b
        merged = {
            "length_m": ea["length_m"] + eb["length_m"],
            "highway": main["highway"],
            "name": main.get("name"),
            "ref": main.get("ref"),
            "path": first + second[1:],
        }
        g.remove_node(n)
        removed += 1
        old = g.get_edge_data(a, b)
        if not old or old["length_m"] > merged["length_m"]:
            g.add_edge(a, b, **merged)
    return removed


def in_ring(x: float, y: float, ring: list[list[float]]) -> bool:
    inside = False
    j = len(ring) - 1
    for i, (xi, yi, *_) in enumerate(ring):
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


class Districts:
    def __init__(self, features: list[dict[str, Any]]) -> None:
        self.items: list[
            tuple[str, tuple[float, float, float, float], list[list[list[float]]]]
        ] = []
        for f in features:
            geom = f["geometry"]
            polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
            rings = [r for p in polys for r in p]
            xs = [c[0] for r in rings for c in r]
            ys = [c[1] for r in rings for c in r]
            self.items.append(
                (f["properties"]["shapeName"], (min(xs), min(ys), max(xs), max(ys)), polys)
            )

    def find(self, lon: float, lat: float) -> str | None:
        for name, (x0, y0, x1, y1), polys in self.items:
            if x0 <= lon <= x1 and y0 <= lat <= y1:
                for rings in polys:
                    if sum(in_ring(lon, lat, r) for r in rings) % 2 == 1:
                        return name
        return None


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.lower().replace("&", "and")).strip("_")


def clearance(length_m: float, highway: str, rng: random.Random) -> tuple[float, int]:
    hours = (
        (length_m / 1000)
        * HOURS_PER_KM.get(highway, DEFAULT_HOURS_PER_KM)
        * (0.8 + 0.4 * rng.random())
    )
    return round(min(24.0, max(1.0, hours)) * 2) / 2, 2 if highway in ("trunk", "primary") else 1


def centroid(geom: dict[str, Any]) -> Coord | None:
    if geom["type"] == "Point":
        return key(*geom["coordinates"][:2])
    polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    ring = polys[0][0]
    return key(sum(c[0] for c in ring) / len(ring), sum(c[1] for c in ring) / len(ring))


def assign_population(
    villages: list[dict[str, Any]],
    cells: list[tuple[float, float, float]],
    inside: Callable[[float, float], bool],
    max_m: float = 10000.0,
) -> tuple[float, float]:
    """Give each population cell (lon, lat, people) to its nearest settlement within ``max_m``.

    Cells outside the study area (``inside`` false) are ignored. Returns (people assigned, people unassigned).
    """
    at: dict[Coord, list[int]] = defaultdict(list)
    for i, v in enumerate(villages):
        at[key(v["lon"], v["lat"])].append(i)
    grid = Grid(list(at), cell=0.05)
    totals = [0.0] * len(villages)
    assigned = unassigned = 0.0
    for lon, lat, people in cells:
        if people <= 0 or not inside(lon, lat):
            continue
        near = grid.nearest(key(lon, lat), max_m)
        if near is None:
            unassigned += people
            continue
        share = people / len(at[near])
        for i in at[near]:
            totals[i] += share
        assigned += people
    for v, total in zip(villages, totals, strict=True):
        v["population"] = round(total)
        v["population_source"] = "worldpop_2020_1km"
        v["synthetic"] = False
    return assigned, unassigned


def read_xyz(path: Path) -> list[tuple[float, float, float]]:
    """``gdal_translate -of XYZ`` output: one ``lon lat value`` line per raster cell."""
    out = []
    for line in path.read_text().splitlines():
        x, y, v = line.split()
        if float(v) > 0:
            out.append((float(x), float(y), float(v)))
    return out


def terrarium_sampler(tif: Path) -> Callable[[list[Coord]], list[float]]:
    """Elevation in metres from a Terrarium-encoded RGB GeoTIFF (``R*256 + G + B/256 - 32768``)."""

    def sample(points: list[Coord]) -> list[float]:
        stdin = "\n".join(f"{x} {y}" for x, y in points) + "\n"
        res = subprocess.run(
            ["gdallocationinfo", "-valonly", "-wgs84", str(tif)],
            input=stdin,
            capture_output=True,
            text=True,
            check=True,
        )
        vals = [line for line in res.stdout.splitlines() if line.strip()]
        if len(vals) != 3 * len(points):
            raise RuntimeError(f"expected {3 * len(points)} band values, got {len(vals)}")
        rgb = [float(v) for v in vals]
        return [
            round(rgb[i] * 256 + rgb[i + 1] + rgb[i + 2] / 256 - 32768)
            for i in range(0, len(rgb), 3)
        ]

    return sample


def fill_regions(edges: list[dict[str, Any]]) -> int:
    """Give edges outside every district polygon (border slivers) the district of a neighbouring edge."""
    missing = [e for e in edges if not e["region"]]
    changed = True
    while missing and changed:
        at: dict[str, str] = {}
        for e in edges:
            if e["region"]:
                at.setdefault(e["u"], e["region"])
                at.setdefault(e["v"], e["region"])
        changed = False
        for e in missing:
            e["region"] = at.get(e["u"]) or at.get(e["v"])
            changed = changed or bool(e["region"])
        missing = [e for e in missing if not e["region"]]
    return len(missing)


def build(
    roads: list[dict[str, Any]],
    places: list[dict[str, Any]],
    facilities: list[dict[str, Any]],
    districts: list[dict[str, Any]],
    *,
    seed: int = 42,
    snap_m: float = 2000.0,
    path_tol_m: float | None = 40.0,
    min_class: str = "residential",
    population_cells: list[tuple[float, float, float]] | None = None,
    elevation: Callable[[list[Coord]], list[float]] | None = None,
    clip: bool = False,
    region_ids: dict[str, str] | None = None,
    region_names: dict[str, str] | None = None,
    scenario_id: str = SCENARIO_ID,
    title: str = "Himachal Pradesh · statewide (OSM roads)",
) -> dict[str, Any]:
    """``clip`` keeps only roads, places and facilities inside ``districts`` (for a district subset).
    ``region_ids``/``region_names`` map a boundary ``shapeName`` to the id and label used in the output."""
    rng = random.Random(seed)
    notes: list[str] = []
    dist = Districts(districts)
    allowed = set(CLASS_RANK[: CLASS_RANK.index(min_class) + 1])
    ways = []
    for f in roads:
        p = f["properties"]
        if p.get("highway") not in allowed:
            continue
        t = tag_dict(p.get("other_tags"))
        for part in line_parts(f["geometry"]):
            ways.append(
                {
                    "coords": part,
                    "highway": p["highway"],
                    "name": p.get("name") or t.get("name"),
                    "ref": t.get("ref"),
                }
            )
    segments = split_ways(ways)
    if clip:
        segments = [
            sg for sg in segments if dist.find(*sg["coords"][len(sg["coords"]) // 2]) is not None
        ]
        places = [f for f in places if (c := centroid(f["geometry"])) and dist.find(*c)]
        facilities = [f for f in facilities if (c := centroid(f["geometry"])) and dist.find(*c)]
    g = largest_component(build_graph(segments))
    notes.append(
        f"Roads: {len(ways)} OSM ways, largest connected component {g.number_of_nodes()} junctions."
    )
    grid = Grid(list(g.nodes))

    villages: list[dict[str, Any]] = []
    dropped = 0
    for f in places:
        p = f["properties"]
        name = p.get("name")
        if not name or p.get("place") not in PLACE_POP:
            continue
        at = centroid(f["geometry"])
        node = at and grid.nearest(at, snap_m)
        if not node or not at:
            dropped += 1
            continue
        pop = None
        raw = tag_dict(p.get("other_tags")).get("population", "").replace(",", "")
        if raw.isdigit() and int(raw) > 0:
            pop = int(raw)
        villages.append(
            {
                "osm_id": p.get("osm_id"),
                "name": name,
                "node": node,
                "lon": at[0],
                "lat": at[1],
                "place": p["place"],
                "population": pop or synthetic_population(p["place"], rng),
                "population_source": "osm" if pop else "synthetic",
                "synthetic": pop is None,
            }
        )
    notes.append(
        f"Places: {len(villages)} snapped within {snap_m:.0f} m of a road, {dropped} dropped (too far)."
    )

    hospitals: list[dict[str, Any]] = []
    supply: list[dict[str, Any]] = []
    for f in facilities:
        p = f["properties"]
        t = tag_dict(p.get("other_tags"))
        at = centroid(f["geometry"])
        node = at and grid.nearest(at, snap_m)
        if not node or not at:
            continue
        is_hospital = t.get("amenity") == "hospital" or t.get("healthcare") == "hospital"
        is_supply = t.get("amenity") == "marketplace" or t.get("shop") in (
            "supermarket",
            "wholesale",
        )
        if not (is_hospital or is_supply):
            continue
        row = {
            "osm_id": p.get("osm_id") or p.get("osm_way_id"),
            "name": p.get("name") or t.get("name") or ("Hospital" if is_hospital else "Market"),
            "node": node,
            "lon": at[0],
            "lat": at[1],
            "kind": "hospital" if is_hospital else (t.get("shop") or t.get("amenity", "")),
            "synthetic": False,
        }
        (hospitals if is_hospital else supply).append(row)

    for item in villages + hospitals + supply:
        item["region"] = dist.find(item["lon"], item["lat"])
    if population_cells is not None:
        assigned, unassigned = assign_population(
            villages, population_cells, lambda x, y: dist.find(x, y) is not None
        )
        notes.append(
            f"Population: WorldPop 2020 1 km (UN-adjusted) split to nearest settlement; "
            f"{assigned:,.0f} people assigned, {unassigned:,.0f} more than 10 km from any settlement."
        )
    # Every district needs a depot or its whole population reads as isolated even with all roads open.
    by_region: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for v in villages:
        if v["region"]:
            by_region[v["region"]].append(v)
    have = {s["region"] for s in supply}
    for name, items in sorted(by_region.items()):
        if name not in have:
            top = max(items, key=lambda v: v["population"])
            supply.append(
                {
                    "osm_id": None,
                    "name": f"{top['name']} (assumed depot)",
                    "node": top["node"],
                    "lon": top["lon"],
                    "lat": top["lat"],
                    "kind": "assumed depot",
                    "synthetic": True,
                    "region": name,
                }
            )
            notes.append(
                f"{name}: no OSM supply centre; most populous settlement ASSUMED as depot."
            )
    if not hospitals:
        notes.append("No OSM hospitals found; none were invented.")

    keep = {i["node"] for i in villages + hospitals + supply}
    pruned = prune_dead_ends(g, keep)
    contracted = contract_chains(g, keep)
    notes.append(f"Pruned {pruned} dead-end junctions and contracted {contracted} chain nodes.")

    ids = {n: f"n{i}" for i, n in enumerate(sorted(g.nodes), 1)}
    named: dict[str, str] = {}
    for v in sorted(villages, key=lambda v: -v["population"]):
        named.setdefault(ids.get(v["node"], ""), v["name"])
    nodes = {
        ids[n]: {"lon": n[0], "lat": n[1], **({"name": named[ids[n]]} if ids[n] in named else {})}
        for n in g.nodes
    }
    edges = []
    for i, (u, v, d) in enumerate(sorted(g.edges(data=True)), 1):
        hours, crews = clearance(d["length_m"], d["highway"], rng)
        mid = d["path"][len(d["path"]) // 2]
        e: dict[str, Any] = {
            "id": f"E{i}",
            "u": ids[u],
            "v": ids[v],
            "length_m": round(d["length_m"]),
            "highway": d["highway"],
            "region": dist.find(*mid),
            "clearance_hours": hours,
            "crews_required": crews,
        }
        if d.get("name"):
            e["name"] = d["name"]
        if d.get("ref"):
            e["ref"] = d["ref"]
        if path_tol_m is not None:
            inner = simplify(d["path"], path_tol_m)[1:-1]
            if inner:
                # The stored path may run v -> u; drawing expects u -> path -> v.
                inner = inner if d["path"][0] == u else inner[::-1]
                e["path"] = [[round(x, 4), round(y, 4)] for x, y in inner]
        e["_samples"] = [u, *d["path"][1:-1], v]
        edges.append(e)
    if elevation is not None:
        flat = [p for e in edges for p in e["_samples"]]
        heights = iter(elevation(flat))
        for e in edges:
            # The highest point decides whether a road snows shut (passes, ridges).
            e["elevation_m"] = max(next(heights) for _ in e["_samples"])
        notes.append(
            "Road elevation: highest point along each road, Mapzen Terrarium tiles (zoom 11)."
        )
    for e in edges:
        del e["_samples"]
    fill_regions(edges)

    # Illustrative default closure set (ASSUMPTION): exposure-weighted, minor roads more likely than trunks.
    closed = [
        e["id"]
        for e in edges
        if rng.random()
        < EXPOSURE.get(e["region"] or "", 0)
        * (0.05 if e["highway"] in ("trunk", "primary") else 0.1)
    ]
    names = sorted({e["region"] for e in edges if e["region"]})
    rid = {n: (region_ids or {}).get(n) or slug(n) for n in names}
    regions = [
        {
            "id": rid[n],
            "name": (region_names or {}).get(n) or n.replace("Lahul & Spiti", "Lahaul and Spiti"),
        }
        for n in names
    ]

    def clean(items: list[dict[str, Any]], prefix: str) -> list[dict[str, Any]]:
        out = []
        for i, it in enumerate(items, 1):
            if it["node"] not in ids:
                continue
            out.append(
                {
                    **{k: v for k, v in it.items() if k not in ("osm_id", "node", "region")},
                    "id": f"{prefix}{i}",
                    "node": ids[it["node"]],
                    "region": rid.get(it["region"] or ""),
                }
            )
        return out

    return {
        "scenario_id": scenario_id,
        "name": title,
        "description": (
            "Real OpenStreetMap roads and settlements for the whole state"
            + (
                ", WorldPop 2020 populations"
                if population_cells is not None
                else ", placeholder populations"
            )
            + (" and road elevations." if elevation is not None else ".")
            + " Clearance times and crew needs are assumptions; the closure set is illustrative."
        ),
        "default_crews": 30,
        "default_shift_hours": 72,
        "default_closed_road_ids": closed,
        "nodes": nodes,
        "edges": [{**e, "region": rid.get(e["region"] or "")} for e in edges],
        "villages": clean(villages, "V"),
        "hospitals": clean(hospitals, "H"),
        "supply": clean(supply, "S"),
        "regions": regions,
        "meta": {
            "is_simulated": True,
            "source": "OpenStreetMap via Geofabrik extract; districts: geoBoundaries ADM2",
            "built_at": datetime.now(UTC).isoformat(timespec="seconds"),
            "notes": notes,
            "assumptions": [
                (
                    "Populations are WorldPop 2020 1 km estimates split to the nearest settlement, not census counts."
                    if population_cells is not None
                    else "Populations without an OSM tag are synthetic placeholders by place type."
                ),
                "Clearance hours and crew needs are class-and-length assumptions.",
                "The default closure set is illustrative (district exposure weights are assumptions).",
            ],
        },
    }


def load(path: Path) -> list[dict[str, Any]]:
    return json.loads(path.read_text())["features"]


def load_facilities(paths: list[Path]) -> list[dict[str, Any]]:
    return [f for p in paths for f in load(p)]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--roads", type=Path, default=ROOT / "data/processed/hp_roads.geojson")
    ap.add_argument("--places", type=Path, default=ROOT / "data/processed/hp_places.geojson")
    ap.add_argument(
        "--facilities",
        type=Path,
        nargs="*",
        default=[
            ROOT / "data/processed/hp_facilities_pts.geojson",
            ROOT / "data/processed/hp_facilities_poly.geojson",
        ],
    )
    ap.add_argument(
        "--districts", type=Path, default=ROOT / "data/raw/boundaries/hp_districts.geojson"
    )
    ap.add_argument(
        "--out",
        type=Path,
        default=None,
        help="default data/scenarios/<id>.json.gz; a .gz path writes gzip (what the backend and web app load)",
    )
    ap.add_argument("--min-class", default="residential", choices=CLASS_RANK)
    ap.add_argument(
        "--no-paths", action="store_true", help="omit per-edge road shapes (smaller file)"
    )
    ap.add_argument(
        "--path-tol-m",
        type=float,
        default=None,
        help="road shape simplification tolerance in m (default 40 for districts, 150 for the state)",
    )
    ap.add_argument("--snap-m", type=float, default=2000.0)
    ap.add_argument(
        "--population",
        type=Path,
        default=ROOT / "data/processed/hp_worldpop_1km.xyz",
        help="WorldPop XYZ grid (lon lat people); skipped if missing",
    )
    ap.add_argument(
        "--terrain",
        type=Path,
        default=ROOT / "data/raw/terrain/hp_terrarium_z11.tif",
        help="Terrarium RGB GeoTIFF for road elevation; skipped if missing",
    )
    ap.add_argument(
        "--scope",
        choices=["config", "state"],
        default="config",
        help="config: districts with a `boundary` in config/regions.yaml (default); state: all 12",
    )
    args = ap.parse_args()
    population = read_xyz(args.population) if args.population.exists() else None
    elevation = terrarium_sampler(args.terrain) if args.terrain.exists() else None
    everything = load(args.districts)
    common: dict[str, Any] = {
        "snap_m": args.snap_m,
        "path_tol_m": None
        if args.no_paths
        else args.path_tol_m or (150.0 if args.scope == "state" else 40.0),
        "min_class": args.min_class,
        "population_cells": population,
        "elevation": elevation,
    }
    if args.scope == "state":
        districts = [f for f in everything if f["properties"]["shapeName"] in EXPOSURE]
        data = build(
            load(args.roads),
            load(args.places),
            load_facilities(args.facilities),
            districts,
            **common,
        )
        out = args.out or ROOT / f"data/scenarios/{SCENARIO_ID}.json.gz"
    else:
        cfg = yaml.safe_load((ROOT / "config/regions.yaml").read_text())
        chosen = [r for r in cfg["regions"] if r.get("boundary") and not r.get("parent")]
        by_boundary = {r["boundary"]: r for r in chosen}
        districts = [f for f in everything if f["properties"]["shapeName"] in by_boundary]
        missing = set(by_boundary) - {f["properties"]["shapeName"] for f in districts}
        if missing:
            raise SystemExit(f"No boundary polygon for {sorted(missing)} in {args.districts}")
        sc = cfg["district_scenario"]
        labels = [r["name"] for r in chosen]
        data = build(
            load(args.roads),
            load(args.places),
            load_facilities(args.facilities),
            districts,
            clip=True,
            region_ids={b: r["slug"] for b, r in by_boundary.items()},
            region_names={b: r["name"] for b, r in by_boundary.items()},
            scenario_id=sc["id"],
            title=f"{', '.join(labels[:-1])} and {labels[-1]}" if len(labels) > 1 else labels[0],
            **common,
        )
        data["default_crews"] = sc.get("default_crews", data["default_crews"])
        data["default_shift_hours"] = sc.get("default_shift_hours", data["default_shift_hours"])
        out = args.out or ROOT / f"data/scenarios/{sc['id']}.json.gz"
    args.out = out
    args.out.parent.mkdir(parents=True, exist_ok=True)
    body = json.dumps(data, separators=(",", ":")).encode()
    args.out.write_bytes(gzip.compress(body, 9, mtime=0) if args.out.suffix == ".gz" else body)
    print(
        f"nodes={len(data['nodes'])} edges={len(data['edges'])} villages={len(data['villages'])} "
        f"hospitals={len(data['hospitals'])} supply={len(data['supply'])} closed={len(data['default_closed_road_ids'])} "
        f"-> {args.out} ({args.out.stat().st_size / 1e6:.2f} MB, {len(body) / 1e6:.1f} MB raw)"
    )
    for n in data["meta"]["notes"]:
        print(" -", n)


if __name__ == "__main__":
    main()
