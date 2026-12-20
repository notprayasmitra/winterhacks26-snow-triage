"""Fetch real road shapes for the demo scenario's 22 roads from OpenStreetMap (via OSRM).

The scenario defines each road only by its two end places. This asks the public OSRM router for
the driving route between them, optionally through hand-picked waypoints (e.g. to keep the Rohtang
road on the pass rather than through the Atal Tunnel), and writes `web/src/roadGeometry.json`.
The web map draws blocked/open/cleared roads along these shapes instead of schematic curves.

Run from the repo root:  python scripts/road_geometry.py
Route data © OpenStreetMap contributors (ODbL), routed by the OSRM demo server.
"""

from __future__ import annotations

import json
import math
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCENARIO = ROOT / "web" / "src" / "scenario.json"
OUT = ROOT / "web" / "src" / "roadGeometry.json"
OSRM = "https://router.project-osrm.org/route/v1/driving/"

# Extra (lat, lon) waypoints that force the intended corridor where the shortest route differs.
VIA: dict[str, list[tuple[float, float]]] = {}


def route(points: list[tuple[float, float]]) -> tuple[list[list[float]], float]:
    coords = ";".join(f"{lon:.5f},{lat:.5f}" for lat, lon in points)
    url = f"{OSRM}{coords}?overview=full&geometries=geojson"
    req = urllib.request.Request(url, headers={"User-Agent": "snow-triage-demo/1.0"})
    with urllib.request.urlopen(req, timeout=30) as res:
        data = json.load(res)
    if data.get("code") != "Ok":
        raise RuntimeError(f"OSRM: {data.get('code')} {data.get('message', '')}")
    r = data["routes"][0]
    return r["geometry"]["coordinates"], r["distance"]


def simplify(points: list[list[float]], tol: float = 0.0001) -> list[list[float]]:
    """Douglas-Peucker in degrees (0.0001 deg is about 10 m): keeps bends, drops redundant points."""
    if len(points) < 3:
        return points
    (x1, y1), (x2, y2) = points[0], points[-1]
    dx, dy = x2 - x1, y2 - y1
    norm = math.hypot(dx, dy) or 1e-12
    far, idx = 0.0, 0
    for i, (x, y) in enumerate(points[1:-1], 1):
        d = (
            abs(dy * x - dx * y + x2 * y1 - y2 * x1) / norm
            if (dx or dy)
            else math.hypot(x - x1, y - y1)
        )
        if d > far:
            far, idx = d, i
    if far <= tol:
        return [points[0], points[-1]]
    return simplify(points[: idx + 1], tol)[:-1] + simplify(points[idx:], tol)


def gap_m(a: tuple[float, float], lon_lat: list[float]) -> float:
    """Distance in metres from a (lat, lon) node to a [lon, lat] route end (equirectangular)."""
    lat = math.radians(a[0])
    dx = math.radians(lon_lat[0] - a[1]) * math.cos(lat)
    dy = math.radians(lon_lat[1] - a[0])
    return 6_371_000 * math.hypot(dx, dy)


def main() -> None:
    s = json.loads(SCENARIO.read_text())
    out = {"source": "OpenStreetMap contributors (ODbL), routed with OSRM", "roads": {}}
    print(f"{'road':4} {'scenario km':>11} {'osm km':>7} {'ratio':>6} {'snap u/v m':>11}  name")
    for e in s["edges"]:
        u, v = s["nodes"][e["u"]], s["nodes"][e["v"]]
        a, b = (u["lat"], u["lon"]), (v["lat"], v["lon"])
        coords, dist = route([a, *VIA.get(e["id"], []), b])
        coords = [[round(x, 5), round(y, 5)] for x, y in simplify(coords)]
        ratio = dist / e["length_m"] if e.get("length_m") else float("nan")
        snaps = gap_m(a, coords[0]), gap_m(b, coords[-1])
        flag = "  <-- check" if not 0.6 <= ratio <= 1.6 or max(snaps) > 1500 else ""
        print(
            f"{e['id']:4} {e['length_m'] / 1000:11.1f} {dist / 1000:7.1f} {ratio:6.2f} "
            f"{snaps[0]:5.0f}/{snaps[1]:<5.0f}  {e.get('name', '')}{flag}"
        )
        out["roads"][e["id"]] = {"u": e["u"], "v": e["v"], "coordinates": coords}
        time.sleep(1.1)  # be polite to the public demo server
    OUT.write_text(json.dumps(out, separators=(",", ":")) + "\n")
    print(f"wrote {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
