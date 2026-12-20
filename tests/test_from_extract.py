"""Statewide scenario builder: pure helpers and a tiny end-to-end build."""

from __future__ import annotations

import gzip
import json
from pathlib import Path

import networkx as nx

from backend.handlers.common import load_bundled_scenario, load_scenario_or_default
from network.from_extract import (
    Districts,
    Grid,
    build,
    build_graph,
    contract_chains,
    prune_dead_ends,
    simplify,
    split_ways,
    tag_dict,
)


def way(coords: list[tuple[float, float]], highway: str = "tertiary") -> dict:
    return {"coords": coords, "highway": highway, "name": None, "ref": None}


def test_tag_dict_parses_gdal_other_tags() -> None:
    t = tag_dict('"population"=>"1,200","name"=>"A \\"B\\"","ref"=>"NH5"')
    assert t["population"] == "1,200" and t["ref"] == "NH5" and t["name"] == 'A \\"B\\"'
    assert tag_dict(None) == {}


def test_split_ways_cuts_at_shared_vertices_only() -> None:
    a = way([(0, 0), (0.001, 0), (0.002, 0), (0.003, 0)])
    b = way([(0.002, 0), (0.002, 0.001)])  # touches a at (0.002, 0)
    segs = split_ways([a, b])
    ends = sorted((s["coords"][0], s["coords"][-1]) for s in segs)
    assert ends == [((0, 0), (0.002, 0)), ((0.002, 0), (0.002, 0.001)), ((0.002, 0), (0.003, 0))]
    assert all(s["length_m"] > 0 for s in segs)


def test_prune_and_contract_keep_served_nodes_and_total_length() -> None:
    # hub - m - far (chain), plus a useless spur hub - s1 - s2
    segs = [
        {**way([(0, 0), (0.01, 0)]), "length_m": 1000.0},
        {**way([(0.01, 0), (0.02, 0)]), "length_m": 1000.0},
        {**way([(0, 0), (0, 0.01)]), "length_m": 500.0},
        {**way([(0, 0.01), (0, 0.02)]), "length_m": 500.0},
    ]
    g = build_graph(segs)
    keep = {(0, 0), (0.02, 0)}
    assert prune_dead_ends(g, keep) == 2  # s2 then s1
    assert contract_chains(g, keep) == 1  # the middle node
    assert g.number_of_nodes() == 2
    ((_, _, d),) = g.edges(data=True)
    assert d["length_m"] == 2000.0 and d["path"][0] in ((0, 0), (0.02, 0))


def test_grid_nearest_respects_max_distance() -> None:
    grid = Grid([(77.0, 31.0), (77.5, 31.5)])
    assert grid.nearest((77.001, 31.0), 500) == (77.0, 31.0)
    assert grid.nearest((77.1, 31.1), 500) is None


def test_simplify_drops_collinear_points_but_keeps_corners() -> None:
    line = [(0.0, 0.0), (0.001, 0.0), (0.002, 0.0), (0.002, 0.002)]
    assert simplify(line, 10) == [(0.0, 0.0), (0.002, 0.0), (0.002, 0.002)]


def _square(name: str, x0: float, y0: float, x1: float, y1: float) -> dict:
    ring = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]
    return {
        "properties": {"shapeName": name},
        "geometry": {"type": "Polygon", "coordinates": [ring]},
    }


def test_districts_point_in_polygon() -> None:
    d = Districts([_square("Una", 0, 0, 1, 1), _square("Kullu", 1, 0, 2, 1)])
    assert d.find(0.5, 0.5) == "Una" and d.find(1.5, 0.5) == "Kullu" and d.find(5, 5) is None


def test_build_end_to_end_tiny_state() -> None:
    def line(pts: list[tuple[float, float]], hw: str) -> dict:
        return {
            "properties": {"highway": hw},
            "geometry": {"type": "LineString", "coordinates": [list(p) for p in pts]},
        }

    roads = [
        line([(0.00, 0.0), (0.01, 0.0), (0.02, 0.0)], "trunk"),
        line([(0.01, 0.0), (0.01, 0.01)], "tertiary"),  # junction at (0.01, 0)
        line([(0.5, 0.5), (0.51, 0.5)], "tertiary"),  # island: dropped as not the largest component
    ]

    def point(x: float, y: float, **p: str) -> dict:
        return {"properties": p, "geometry": {"type": "Point", "coordinates": [x, y]}}

    places = [
        point(0.0, 0.0, name="Alpha", place="town", osm_id="1"),
        point(
            0.01, 0.01, name="Beta", place="village", osm_id="2", other_tags='"population"=>"250"'
        ),
        point(0.5, 0.5, name="Island", place="village", osm_id="3"),
    ]
    facilities = [point(0.02, 0.0, name="Clinic", osm_id="4", other_tags='"amenity"=>"hospital"')]
    data = build(roads, places, facilities, [_square("Una", -1, -1, 1, 1)], snap_m=500)
    assert [v["name"] for v in data["villages"]] == [
        "Alpha",
        "Beta",
    ]  # island place too far from the road
    beta = next(v for v in data["villages"] if v["name"] == "Beta")
    assert (
        beta["population"] == 250 and beta["population_source"] == "osm" and not beta["synthetic"]
    )
    assert next(v for v in data["villages"] if v["name"] == "Alpha")["synthetic"]
    assert len(data["hospitals"]) == 1
    assert (
        data["supply"][0]["synthetic"] and "assumed" in data["supply"][0]["name"]
    )  # no OSM depot: flagged
    assert [r["id"] for r in data["regions"]] == ["una"]
    ids = set(data["nodes"])
    assert all(e["u"] in ids and e["v"] in ids for e in data["edges"])
    # With every road open, the whole tiny state is served.
    g = nx.Graph([(e["u"], e["v"]) for e in data["edges"]])
    assert nx.number_connected_components(g) == 1


def test_bundled_scenario_loads_without_dynamodb(tmp_path: Path, monkeypatch) -> None:
    folder = tmp_path / "scenarios"
    folder.mkdir()
    payload = {"scenario_id": "tiny_test", "nodes": {}, "edges": []}
    (folder / "tiny_test.json.gz").write_bytes(gzip.compress(json.dumps(payload).encode()))
    monkeypatch.setenv("SCENARIO_DATA_DIR", str(folder))
    monkeypatch.delenv("SCENARIOS_TABLE", raising=False)
    load_bundled_scenario.cache_clear()
    assert load_scenario_or_default("tiny_test") == (payload, "bundled_file")
    assert load_scenario_or_default("nope") == (None, "not_found")
    assert load_bundled_scenario("../tiny_test") is None  # no path traversal
    load_bundled_scenario.cache_clear()


def test_fill_regions_borrows_from_neighbouring_roads() -> None:
    from network.from_extract import fill_regions

    edges = [
        {"u": "a", "v": "b", "region": "Kullu"},
        {"u": "b", "v": "c", "region": None},
        {"u": "c", "v": "d", "region": None},
        {"u": "x", "v": "y", "region": None},  # isolated: nothing to borrow from
    ]
    assert fill_regions(edges) == 1
    assert [e["region"] for e in edges] == ["Kullu", "Kullu", "Kullu", None]


def test_road_shapes_run_from_u_to_v() -> None:
    """Regression: half the drawn shapes ran v -> u, so lines doubled back with long straight jumps."""

    def line(pts: list[tuple[float, float]]) -> dict:
        return {
            "properties": {"highway": "tertiary"},
            "geometry": {"type": "LineString", "coordinates": [list(p) for p in pts]},
        }

    def point(x: float, y: float, **p: str) -> dict:
        return {"properties": p, "geometry": {"type": "Point", "coordinates": [x, y]}}

    zig = [(0.0, 0.0), (0.01, 0.02), (0.02, 0.0), (0.03, 0.02), (0.04, 0.0)]
    roads = [line(zig), line([(0.08, 0.0), (0.07, 0.02), (0.06, 0.0), (0.05, 0.02), (0.04, 0.0)])]
    places = [point(0.0, 0.0, name="W", place="town"), point(0.08, 0.0, name="E", place="town")]
    facilities = [point(0.04, 0.0, name="Clinic", other_tags='"amenity"=>"hospital"')]
    data = build(roads, places, facilities, [_square("Una", -1, -1, 1, 1)], path_tol_m=10)
    nodes = data["nodes"]
    shaped = [e for e in data["edges"] if e.get("path")]
    assert shaped
    for e in shaped:
        u, v = nodes[e["u"]], nodes[e["v"]]
        first, last = e["path"][0], e["path"][-1]
        d = lambda p, n: (p[0] - n["lon"]) ** 2 + (p[1] - n["lat"]) ** 2  # noqa: E731
        assert d(first, u) < d(first, v) and d(last, v) < d(last, u)
