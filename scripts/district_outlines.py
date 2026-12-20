"""Write web/public/districts.json: simplified Himachal district outlines plus one label point each.

Source: geoBoundaries IND ADM2 (data/raw/boundaries/hp_districts.geojson, see docs/data-sources.md).
Served as .json because Amplify's single-page-app rewrite answers .geojson URLs with index.html.

Usage: ``uv run python scripts/district_outlines.py``
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from network.from_extract import EXPOSURE, simplify

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "data/raw/boundaries/hp_districts.geojson"
OUT = ROOT / "web/public/districts.json"
NAMES = {"Lahul & Spiti": "Lahaul and Spiti"}
TOL_M = 300.0


def ring_area_centroid(ring: list[list[float]]) -> tuple[float, float, float]:
    a = cx = cy = 0.0
    for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1], strict=True):
        cross = x0 * y1 - x1 * y0
        a += cross
        cx += (x0 + x1) * cross
        cy += (y0 + y1) * cross
    if not a:
        return 0.0, ring[0][0], ring[0][1]
    return a / 2, cx / (3 * a), cy / (3 * a)


def simplify_ring(ring: list[tuple[float, float]], tol_m: float) -> list[tuple[float, float]]:
    """Douglas-Peucker for a closed ring: split at the vertex farthest from the start, simplify both halves."""
    x0, y0 = ring[0]
    k = max(range(len(ring)), key=lambda i: (ring[i][0] - x0) ** 2 + (ring[i][1] - y0) ** 2)
    if k == 0:
        return ring
    return simplify(ring[: k + 1], tol_m)[:-1] + simplify(ring[k:], tol_m)


def in_himachal(geom: dict[str, Any]) -> bool:
    polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    xs = [c[0] for p in polys for c in p[0]]
    ys = [c[1] for p in polys for c in p[0]]
    cx, cy = sum(xs) / len(xs), sum(ys) / len(ys)
    return 75.5 < cx < 79.1 and 30.3 < cy < 33.3  # Bilaspur and Hamirpur also exist in other states


def main() -> None:
    features: list[dict[str, Any]] = []
    for f in json.loads(SRC.read_text())["features"]:
        raw, geom = f["properties"]["shapeName"], f["geometry"]
        if raw not in EXPOSURE or not in_himachal(geom):
            continue
        name = NAMES.get(raw, raw)
        polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
        out = []
        for poly in polys:
            rings = []
            for ring in poly:
                pts = simplify_ring([(c[0], c[1]) for c in ring], TOL_M)
                if len(pts) >= 4:
                    rings.append([[round(x, 4), round(y, 4)] for x, y in pts])
            if rings:
                out.append(rings)
        biggest = max(out, key=lambda p: abs(ring_area_centroid(p[0])[0]))
        _, lx, ly = ring_area_centroid(biggest[0])
        features.append(
            {
                "type": "Feature",
                "properties": {"name": name},
                "geometry": {"type": "MultiPolygon", "coordinates": out},
            }
        )
        features.append(
            {
                "type": "Feature",
                "properties": {"name": name, "label": True},
                "geometry": {"type": "Point", "coordinates": [round(lx, 4), round(ly, 4)]},
            }
        )
    names = sorted({f["properties"]["name"] for f in features})
    assert len(names) == 12, names
    OUT.write_text(
        json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":"))
    )
    print(f"{len(names)} districts -> {OUT} ({OUT.stat().st_size / 1e3:.0f} kB)")


if __name__ == "__main__":
    main()
