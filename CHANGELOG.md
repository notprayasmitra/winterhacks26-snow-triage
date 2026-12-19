# Changelog

All notable changes to this project. Newest first. Format: [Keep a Changelog](https://keepachangelog.com/).
Agents: read this file after every `git pull`/`fetch`/merge or branch switch, and add an entry for every change you make.

## [Unreleased]

### Added
- `network/build.py`: builds a per-region road graph plus villages, hospitals and supply centres from OpenStreetMap (OSMnx); writes `data/processed/<slug>_network.json` (readable without osmnx). Missing population and supply depots are filled with placeholders flagged `synthetic`. Elevation is not yet included.
- `network/make_masks.py` and `data/regions/*.geojson`: five approximate hand-drawn region masks (Kullu, Lahaul and Spiti, Kinnaur, Shimla, Manali), flagged `approximate: true`. Areas are within about 10% of official, except Lahaul and Spiti (about 10% under).
- `gee/export_snowfall.py`: exports region-mean ERA5-Land `snowfall_hourly`, summed to 6-hour blocks (UTC), to local CSV in `data/raw/snowfall/`. Resumable. Run for all five regions and winters 2023-24 to 2025-26 (1,816 rows per region, no gaps). Reanalysis, not satellite observation.
- `gee` optional extra (`earthengine-api`) and `GEE_PROJECT` in `.env.example`.
- `SETUP.md` (fresh-clone setup), `STRUCTURE.md` (file map), `CHANGELOG.md`.
- `tests/test_gee_helpers.py`: block and winter logic, mask validity.
- Placeholder READMEs in `web/`, `scripts/`, `backend/`.

### Changed
- `config/regions.yaml`: added Shimla and Manali (Manali is a sub-region of Kullu); winters reduced from four to three (2023-24, 2024-25, 2025-26); added `snowfall_step: 6h`.
- Ruff: ignore `E501`; pytest `pythonpath = ["."]`.
- `CLAUDE.md`: no commits or pushes unless the user asks; `gee/` is no longer off-limits; changelog rule.
- `docs/data-sources.md`: masks are approximate; snowfall is 6-hourly sums.

## Milestone 1 — scaffold (commits `40c7cee` and the commit after it)
- uv project (Python 3.12), ruff, pytest, pre-commit, `.gitignore`, `.env.example`, `config/regions.yaml`, `CLAUDE.md`, README with data-honesty table and status, docs stubs, empty package skeletons.
