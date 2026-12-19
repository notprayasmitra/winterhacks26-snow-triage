# gee/

Google Earth Engine export. Pulls ERA5-Land hourly snowfall (`snowfall_hourly`, m water equivalent), averages it
over each region mask, sums it to 6-hour blocks and writes **local CSVs** to `data/raw/snowfall/` (no Drive).

```bash
uv sync --extra gee
# smoke test (2 days, one region):
uv run python -m gee.export_snowfall --regions kullu --start 2024-01-01 --end 2024-01-03
# full run (5 regions x 3 winters, resumable):
uv run python -m gee.export_snowfall
```

Reanalysis, not satellite observation. Blocks are aligned to UTC. The MODIS MOD10A1 cross-check is not written yet.
See `SETUP.md` for authentication.
