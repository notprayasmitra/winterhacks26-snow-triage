"""Build and cache a road network + facilities per region from OpenStreetMap.

Output per region: ``data/processed/<slug>_network.json`` (plain JSON, no osmnx needed to read it, so Lambdas
and the optimizer can load it with NetworkX alone). Schema:

    nodes:      {id: {lon, lat}}
    edges:      [{id, u, v, length_m, highway, name, ref}]           (undirected, one edge per node pair)
    villages:   [{id, name, node, lon, lat, population, population_source, place, synthetic}]
    hospitals:  [{id, name, node, lon, lat, kind, synthetic}]
    supply:     [{id, name, node, lon, lat, kind, synthetic}]
    meta:       {region, source, built_at, notes[]}

HONESTY: OSM often lacks population and supply-centre tags in this area. Missing values are filled with
SYNTHETIC placeholders (flagged ``synthetic: true`` / ``population_source: "synthetic"``). Replace population
with WorldPop/Census later.

Usage: ``uv run python -m network.build --regions manali``  (needs ``--extra osm``)
"""

from __future__ import annotations

import argparse
import json
import math
import random
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import networkx as nx
import yaml

ROOT = Path(__file__).resolve().parents[1]

# Placeholder population by OSM place type (clearly synthetic; replaced by WorldPop/Census later).
PLACE_POP = {"city": 20000, "town": 5000, "village": 400, "hamlet": 80, "suburb": 1500}
SUPPLY_TAGS = {"amenity": ["marketplace"], "shop": ["supermarket", "department_store", "wholesale"]}
HOSPITAL_TAGS = {"amenity": ["hospital"], "healthcare": ["hospital"]}


# ---- pure helpers (unit-tested) ----------------------------------------------------------------------


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = (
        math.sin((p2 - p1) / 2) ** 2
        + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    )
    return 2 * 6371000 * math.asin(math.sqrt(a))


def nearest_node(graph: nx.Graph, lon: float, lat: float) -> Any:
    """Brute-force nearest graph node (fine for a few thousand nodes x a few hundred points)."""
    return min(
        graph.nodes,
        key=lambda n: (
            (graph.nodes[n]["lon"] - lon) ** 2 + ((graph.nodes[n]["lat"] - lat) * 1.0) ** 2
        ),
    )


def synthetic_population(place: str, rng: random.Random) -> int:
    base = PLACE_POP.get(place, 100)
    return max(10, round(base * rng.uniform(0.5, 1.5)))


def parse_population(raw: Any) -> int | None:
    try:
        v = int(float(str(raw).replace(",", "").strip()))
    except (TypeError, ValueError):
        return None
    return v if v > 0 else None


def pick_synthetic_supply(villages: list[dict], need: int) -> list[dict]:
    """If OSM has too few supply centres, designate the most populous settlements (flagged synthetic)."""
    top = sorted(villages, key=lambda v: -v["population"])[:need]
    return [
        {
            "id": f"supply-syn-{v['id']}",
            "name": f"{v['name']} (assumed depot)",
            "node": v["node"],
            "lon": v["lon"],
            "lat": v["lat"],
            "kind": "assumed_depot",
            "synthetic": True,
        }
        for v in top
    ]


def build_simple_graph(edges: list[dict], nodes: dict[Any, dict]) -> nx.Graph:
    """Undirected simple graph; for parallel edges keep the shortest."""
    g = nx.Graph()
    for n, d in nodes.items():
        g.add_node(n, **d)
    for e in edges:
        u, v = e["u"], e["v"]
        if u == v:
            continue
        if g.has_edge(u, v) and g[u][v]["length_m"] <= e["length_m"]:
            continue
        g.add_edge(u, v, **{k: e[k] for k in ("length_m", "highway", "name", "ref")})
    return g


# ---- OSM side ---------------------------------------------------------------------------------------


def _first(x: Any) -> Any:
    return x[0] if isinstance(x, list) else x


def _point(geom: Any) -> tuple[float, float]:
    p = geom if geom.geom_type == "Point" else geom.representative_point()
    return float(p.x), float(p.y)


def fetch_graph(polygon: Any, road_classes: list[str]) -> tuple[list[dict], dict[Any, dict]]:
    import osmnx as ox

    flt = f'["highway"~"{"|".join(road_classes)}"]'
    mg = ox.graph_from_polygon(polygon, custom_filter=flt, simplify=True, retain_all=False)
    nodes = {n: {"lon": d["x"], "lat": d["y"]} for n, d in mg.nodes(data=True)}
    edges = [
        {
            "u": u,
            "v": v,
            "length_m": float(d.get("length", 0.0)),
            "highway": _first(d.get("highway", "unclassified")),
            "name": _first(d.get("name")),
            "ref": _first(d.get("ref")),
        }
        for u, v, d in mg.edges(data=True)
    ]
    return edges, nodes


def fetch_features(polygon: Any, tags: dict) -> Any:
    import osmnx as ox

    try:
        return ox.features_from_polygon(polygon, tags)
    except Exception as exc:  # osmnx raises when nothing matches
        print(f"  no features for {tags}: {exc}")
        return None


def build_region(region: dict, road_classes: list[str], seed: int = 42) -> dict:
    import osmnx as ox
    from shapely.geometry import shape

    ox.settings.use_cache = True
    ox.settings.cache_folder = str(ROOT / "data" / "raw" / "osm_cache")
    ox.settings.requests_timeout = 600

    gj = json.loads((ROOT / "data" / "regions" / region["mask"]).read_text())
    polygon = shape(gj["features"][0]["geometry"])
    rng = random.Random(seed)
    notes: list[str] = ["Region mask is approximate (hand-drawn)."]

    print(f"[{region['slug']}] downloading roads ...", flush=True)
    edges, nodes = fetch_graph(polygon, road_classes)
    g = build_simple_graph(edges, nodes)
    comp = max(nx.connected_components(g), key=len)
    dropped = g.number_of_nodes() - len(comp)
    g = g.subgraph(comp).copy()
    if dropped:
        notes.append(f"Dropped {dropped} nodes outside the largest connected component.")

    print(f"[{region['slug']}] downloading places, hospitals, supply ...", flush=True)
    villages: list[dict] = []
    places = fetch_features(polygon, {"place": list(PLACE_POP)})
    if places is not None:
        for (kind, osmid), row in places.iterrows():
            name = row.get("name")
            if not isinstance(name, str):
                continue
            lon, lat = _point(row.geometry)
            pop = parse_population(row.get("population"))
            place = str(row.get("place"))
            villages.append(
                {
                    "id": f"{kind[0]}{osmid}",
                    "name": name,
                    "node": nearest_node(g, lon, lat),
                    "lon": lon,
                    "lat": lat,
                    "place": place,
                    "population": pop or synthetic_population(place, rng),
                    "population_source": "osm" if pop else "synthetic",
                    "synthetic": pop is None,
                }
            )

    def facilities(tags: dict, kind_cols: list[str], prefix: str) -> list[dict]:
        df = fetch_features(polygon, tags)
        out: list[dict] = []
        if df is None:
            return out
        for (kind, osmid), row in df.iterrows():
            lon, lat = _point(row.geometry)
            label = next((str(row[c]) for c in kind_cols if isinstance(row.get(c), str)), prefix)
            name = row.get("name") if isinstance(row.get("name"), str) else f"{label} {osmid}"
            out.append(
                {
                    "id": f"{prefix}{kind[0]}{osmid}",
                    "name": name,
                    "node": nearest_node(g, lon, lat),
                    "lon": lon,
                    "lat": lat,
                    "kind": label,
                    "synthetic": False,
                }
            )
        return out

    hospitals = facilities(HOSPITAL_TAGS, ["amenity", "healthcare"], "hosp-")
    supply = facilities(SUPPLY_TAGS, ["amenity", "shop"], "supply-")

    if not villages:
        notes.append("No named OSM places found.")
    if len(supply) < 2 and villages:
        supply += pick_synthetic_supply(villages, 2 - len(supply))
        notes.append(
            "Fewer than 2 OSM supply centres: most populous settlements used as ASSUMED depots."
        )
    if not hospitals:
        notes.append("No OSM hospitals found in this mask; none were invented.")

    used = {n for n in (v["node"] for v in villages + hospitals + supply)}
    return {
        "nodes": {str(n): {"lon": d["lon"], "lat": d["lat"]} for n, d in g.nodes(data=True)},
        "edges": [
            {
                "id": f"{u}-{v}",
                "u": str(u),
                "v": str(v),
                **{k: d[k] for k in ("length_m", "highway", "name", "ref")},
            }
            for u, v, d in g.edges(data=True)
        ],
        "villages": [{**v, "node": str(v["node"])} for v in villages],
        "hospitals": [{**h, "node": str(h["node"])} for h in hospitals],
        "supply": [{**s, "node": str(s["node"])} for s in supply],
        "meta": {
            "region": region["slug"],
            "source": "OpenStreetMap via OSMnx",
            "built_at": datetime.now(UTC).isoformat(timespec="seconds"),
            "road_classes": road_classes,
            "facility_nodes": len(used),
            "notes": notes,
        },
    }


def main() -> None:
    cfg = yaml.safe_load((ROOT / "config" / "regions.yaml").read_text())
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--regions", nargs="*", help="slugs (default: all)")
    ap.add_argument("--force", action="store_true", help="rebuild even if cached")
    args = ap.parse_args()
    out_dir = ROOT / cfg["network"]["cache_dir"]
    out_dir.mkdir(parents=True, exist_ok=True)
    for region in cfg["regions"]:
        if args.regions and region["slug"] not in args.regions:
            continue
        out = out_dir / f"{region['slug']}_network.json"
        if out.exists() and not args.force:
            print(f"[{region['slug']}] cached: {out.name}")
            continue
        data = build_region(region, cfg["network"]["road_classes"])
        out.write_text(json.dumps(data))
        print(
            f"[{region['slug']}] nodes={len(data['nodes'])} edges={len(data['edges'])} "
            f"villages={len(data['villages'])} hospitals={len(data['hospitals'])} "
            f"supply={len(data['supply'])} -> {out.name}"
        )


if __name__ == "__main__":
    main()
