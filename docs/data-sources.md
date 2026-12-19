# Data sources

| Data | Source | Status | Real / simulated |
|---|---|---|---|
| Region masks | Hand-drawn from lon/lat vertices (`network/make_masks.py`); replaceable by FAO GAUL level 2 | done | **approximate**, area within ~10% of official |
| Roads, villages, hospitals, supply centres | OpenStreetMap via OSMnx | planned | real; synthetic fill-ins where tags are sparse (flagged) |
| Population | Census 2011 village data or WorldPop | planned | real (dated) |
| Snowfall | ERA5-Land hourly (`ECMWF/ERA5_LAND/HOURLY`, `snowfall_hourly`, m w.e.), Nov–Mar, winters 2023-24, 2024-25, 2025-26, per region mask, via Earth Engine. **Aggregated to 6-hourly sums** (`snowfall_step: 6h` in `config/regions.yaml`, about 600 steps per winter per region) | planned (`gee/`, owner-supplied) | **reanalysis**, not direct satellite observation |
| Snow cover cross-check | MODIS MOD10A1 | planned | observed |
| Closures | HPSDMA SEOC morning/evening situation reports, parsed by Bedrock | planned | real text; simulated closures until ingest works |
| Crews, clearance times | none public | — | **simulated assumptions** from length, altitude, snowfall |
