# Data sources

What is real, what is simulated, and where it lives.

| Data | Source | Status | Real / simulated |
|---|---|---|---|
| Snowfall | ERA5-Land hourly (`ECMWF/ERA5_LAND/HOURLY`, `snowfall_hourly`, m w.e.), Nov to Mar of 2023-24, 2024-25 and 2025-26, region-mean per mask, via Earth Engine (`gee/export_snowfall.py`). Summed to 6-hour blocks (UTC). `data/raw/snowfall/*.csv`, 1,816 rows per region, no gaps | **done, committed** | **real reanalysis** (~9 km grid), not direct observation |
| Storm catalogue | Peaks of the rolling 72 h total of the Manali + Lahaul-Spiti series, 5 days apart, at least 20 mm w.e. (`simulation/snowfall.py`). 15 storms; largest 135 mm w.e. ending 28 Feb 2025 | done | derived from real data |
| Demo road network `himachal_dec18` | 22 road corridors (NH-03, NH-505, Atal Tunnel approaches, Pattan Valley), 18 settlements, 2 hospitals, 2 supply depots (`backend/handlers/default_scenario.py`) | done | real corridor names, approximate coordinates and altitudes |
| Statewide road network `himachal_statewide` | ~19,200 road segments, 15,300 junctions, 13,400 settlements, 374 hospitals, 12 districts (`data/scenarios/himachal_statewide.json.gz`, built by `network/from_extract.py` from the Geofabrik India Northern Zone extract and geoBoundaries ADM2) | done | roads, places and hospitals are **real OSM**; populations (13,267 of 13,359), assumed depots in 4 districts, clearance hours, crew needs and the default closure set are **simulated assumptions** |
| Village populations | Values in `himachal_dec18` | done | **simulated assumptions** (`synthetic: true`) |
| Region masks | Hand-drawn from lon/lat vertices (`network/make_masks.py`); replaceable by FAO GAUL level 2 | done | **approximate**, area within ~10% of official |
| Closures | Simulated per storm: probability rises with storm size and road altitude (`simulation/scenarios.py`). At run time, closures can come from SEOC report text via Bedrock (`POST /parse-bulletin`) | simulation done; Bedrock path untested against real AWS | **simulated** (or extracted from text) |
| Clearance times, crews | Simulated from road length, altitude and storm size | done | **simulated assumptions**; no public source |
| Situation report text | `tests/fixtures/bulletins/` | 3 fixtures | **illustrative**, written by the team, not real reports |
| Snow cover cross-check | MODIS MOD10A1 | not started | would be observed |
| Population (real) | Census 2011 village data or WorldPop | not started | would be real |
| OSM roads for all 5 regions | OpenStreetMap via OSMnx (`network/build.py`) | dropped for the demo; Overpass too slow for district-scale queries | would be real |

## Simulation assumptions (`simulation/scenarios.py`)
- Orographic factor: local snow = storm total x `clip(1 + (elevation - 2500 m) / 1500 m, 0.3, 2.5)`.
- Closure probability: logistic in local snow, 50 % at 30 mm w.e. (about 30 cm of fresh snow).
- Clearance hours: `0.5 + length_km x local_snow_cm / 120`, times U(0.8, 1.25) noise, capped at 48 h.
- 1 mm water equivalent is treated as about 1 cm of fresh snow (density ~100 kg/m3).
- Crews are identical and can reach any closed road; travel between jobs is ignored.

## Rebuilding the district and statewide scenarios

```sh
curl -L -o data/raw/osm/northern-zone-latest.osm.pbf https://download.geofabrik.de/asia/india/northern-zone-latest.osm.pbf   # ~216 MB
ogr2ogr -f GeoJSON data/processed/hp_roads.geojson data/raw/osm/northern-zone-latest.osm.pbf lines \
  -clipsrc web/public/himachal.json -where "highway IN ('motorway','trunk','primary','secondary','tertiary','unclassified','residential')"
ogr2ogr -f GeoJSON data/processed/hp_places.geojson data/raw/osm/northern-zone-latest.osm.pbf points \
  -clipsrc web/public/himachal.json -where "place IN ('city','town','village','hamlet','suburb')"
# hospitals, clinics, markets: points and multipolygons layers filtered on other_tags -> hp_facilities_pts / hp_facilities_poly .geojson
# districts: geoBoundaries IND ADM2 filtered with -spat 75.6 30.4 79.0 33.2 -> data/raw/boundaries/hp_districts.geojson
# population: WorldPop 2020 1 km UN-adjusted (ind_ppp_2020_1km_UNadj.tif) clipped to HP
gdal_translate -of XYZ -projwin 75.55 33.2 79.05 30.35 data/raw/worldpop/ind_ppp_2020_1km_UNadj.tif data/processed/hp_worldpop_1km.xyz
# elevation: Mapzen Terrarium tiles (AWS Open Data) at zoom 11 through a GDAL_WMS TMS file
gdal_translate -of GTiff -co COMPRESS=DEFLATE -projwin_srs EPSG:4326 -projwin 75.55 33.2 79.05 30.35 data/raw/terrain/terrarium.xml data/raw/terrain/hp_terrarium_z11.tif
uv run python -m network.from_extract                    # districts with a `boundary` in config/regions.yaml -> hp_districts
uv run python -m simulation.statewide --default-storm 5  # replay ERA5-Land storms; storm 5 becomes the default closures
uv run python -m network.from_extract --scope state      # optional: all 12 districts -> himachal_statewide
uv run python scripts/district_outlines.py               # district borders and labels for the map -> web/public/districts.json
```

**Adding a district (scaling out):** add a `boundary:` (geoBoundaries `shapeName`) to its entry in
`config/regions.yaml`, give it its own ERA5-Land series in `data/raw/snowfall/<slug>_snowfall_6h.csv`
(otherwise `simulation/statewide.py` maps it to a neighbour, an assumption), then rerun the two commands above.

| Field | Source | Status |
|---|---|---|
| Roads, settlements, hospitals, shops | OpenStreetMap (Geofabrik Northern Zone) | Real |
| District of each road and place | geoBoundaries ADM2 (point in polygon) | Real; roads outside every polygon borrow a neighbour's |
| Population per settlement | WorldPop 2020 1 km, each cell to the nearest settlement within 10 km | Estimate, not census |
| Road elevation | Highest Terrarium z11 sample along the road | Real (about 70 m pixels) |
| Storm size and date | ERA5-Land 72 h totals per district series | Real |
| Which roads close, clearance hours, crews needed | `simulation/scenarios.py` altitude model + snowline ramp 1,200 to 1,800 m | Simulated assumption |
| Depots in districts without an OSM shop or market | Most populous settlement | Assumed, flagged `synthetic` |

The Himachal outline in `web/public/himachal.json` is simplified, so a few border roads may be clipped or kept slightly off.
