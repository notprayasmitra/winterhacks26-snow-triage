"""Generate APPROXIMATE region masks from hand-picked lon/lat vertices.

These are rough hand-drawn polygons, NOT official administrative boundaries. Every output feature carries
``approximate: true``. Swap in FAO GAUL level-2 polygons later by replacing the GeoJSON files; nothing else changes.

Usage: ``uv run python -m network.make_masks``
"""

from __future__ import annotations

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "data" / "regions"

# (lon, lat) vertices, open ring (closed automatically). Reference areas are the official district areas.
VERTICES: dict[str, list[tuple[float, float]]] = {
    "kullu": [  # ~5,500 km2
        (77.00, 31.65),
        (77.20, 31.45),
        (77.45, 31.45),
        (77.72, 31.65),
        (77.68, 31.95),
        (77.50, 32.20),
        (77.25, 32.38),
        (77.05, 32.15),
    ],
    "lahaul_spiti": [  # ~13,800 km2
        (77.20, 32.40),
        (77.15, 32.80),
        (77.50, 33.00),
        (78.00, 32.95),
        (78.45, 32.75),
        (78.75, 32.40),
        (78.70, 32.05),
        (78.40, 31.85),
        (78.00, 31.90),
        (77.80, 32.10),
        (77.60, 32.30),
        (77.40, 32.37),
    ],
    "kinnaur": [  # ~6,400 km2
        (77.80, 31.50),
        (77.80, 31.85),
        (78.00, 31.90),
        (78.40, 31.85),
        (78.75, 31.85),
        (78.90, 31.60),
        (78.80, 31.30),
        (78.45, 31.20),
        (78.10, 31.25),
        (77.85, 31.30),
    ],
    "shimla": [  # ~5,100 km2
        (76.98, 31.20),
        (77.05, 31.48),
        (77.35, 31.52),
        (77.75, 31.48),
        (78.02, 31.30),
        (78.05, 31.08),
        (77.75, 30.95),
        (77.40, 30.90),
        (77.12, 31.00),
    ],
    "manali": [  # Manali town/tehsil area, a sub-region of Kullu
        (77.05, 32.10),
        (77.30, 32.10),
        (77.35, 32.30),
        (77.25, 32.37),
        (77.10, 32.30),
    ],
}

NAMES = {
    "kullu": "Kullu",
    "lahaul_spiti": "Lahaul and Spiti",
    "kinnaur": "Kinnaur",
    "shimla": "Shimla",
    "manali": "Manali",
}


def approx_area_km2(ring: list[tuple[float, float]]) -> float:
    """Shoelace area on an equirectangular projection; good enough for a sanity check."""
    lat0 = math.radians(sum(lat for _, lat in ring) / len(ring))
    kx, ky = 111.32 * math.cos(lat0), 110.57
    pts = [(lon * kx, lat * ky) for lon, lat in ring]
    s = sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1], strict=True))
    return abs(s) / 2


def feature_collection(slug: str) -> dict:
    ring = [*VERTICES[slug], VERTICES[slug][0]]
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "name": NAMES[slug],
                    "slug": slug,
                    "approximate": True,
                    "note": "Hand-drawn from lon/lat vertices; not an official boundary.",
                },
                "geometry": {"type": "Polygon", "coordinates": [[list(p) for p in ring]]},
            }
        ],
    }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for slug in VERTICES:
        path = OUT_DIR / f"{slug}.geojson"
        path.write_text(json.dumps(feature_collection(slug), indent=2) + "\n")
        print(f"{path.relative_to(ROOT)}  ~{approx_area_km2(VERTICES[slug]):,.0f} km2")


if __name__ == "__main__":
    main()
