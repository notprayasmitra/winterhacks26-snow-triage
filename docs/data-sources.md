# Data sources

What is real, what is simulated, and where it lives.

| Data | Source | Status | Real / simulated |
|---|---|---|---|
| Snowfall | ERA5-Land hourly (`ECMWF/ERA5_LAND/HOURLY`, `snowfall_hourly`, m w.e.), Nov to Mar of 2023-24, 2024-25 and 2025-26, region-mean per mask, via Earth Engine (`gee/export_snowfall.py`). Summed to 6-hour blocks (UTC). `data/raw/snowfall/*.csv`, 1,816 rows per region, no gaps | **done, committed** | **real reanalysis** (~9 km grid), not direct observation |
| Storm catalogue | Peaks of the rolling 72 h total of the Manali + Lahaul-Spiti series, 5 days apart, at least 20 mm w.e. (`simulation/snowfall.py`). 15 storms; largest 135 mm w.e. ending 28 Feb 2025 | done | derived from real data |
| Demo road network `himachal_dec18` | 22 road corridors (NH-03, NH-505, Atal Tunnel approaches, Pattan Valley), 18 settlements, 2 hospitals, 2 supply depots (`backend/handlers/default_scenario.py`) | done | real corridor names, approximate coordinates and altitudes |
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
