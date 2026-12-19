# Changelog

All notable changes to this project. Newest first. Format: [Keep a Changelog](https://keepachangelog.com/).
Agents: read this file after every `git pull`/`fetch`/merge or branch switch, and add an entry for every change you make.

## [Unreleased]

### Added (Frontend — `feat/frontend`)
- `web/` now includes a React, TypeScript and MapLibre dashboard with interactive road editing, scenario selection, crew and shift controls, strategy playback, recovery metrics, CSV export and a bulletin form.
- Vite runs the repository's Python scenarios and plan handlers locally. Configure `VITE_API_BASE_URL` or `VITE_API_URL` to use the deployed scenarios, plan and Bedrock bulletin endpoints. Without AWS, bulletin matching is limited to explicit road IDs in the browser demo.
- Added a bundled terrain layer, historical monthly ERA5-Land totals from the five tracked CSVs, a browser simulation for offline demos and tests comparing it with the Python fallback. See `web/README.md` for setup and source credits.

### Added (Backend / AWS — `feat/aws-backend`)
- `backend/template.yaml` and `backend/requirements.txt`: AWS SAM app defining API Gateway (wildcard CORS `*` + `4XX`/`5XX` CORS gateway responses), three Python 3.12 Lambda functions (`POST /plan`, `GET /scenarios`, `POST /parse-bulletin`), DynamoDB table `SnowRecoveryScenarios` (`PAY_PER_REQUEST`), S3 bucket `snow-closure-bulletins-${AWS::AccountId}-${AWS::Region}`, EventBridge `rate(1 hour)` schedule rule, and least-privilege IAM for DynamoDB, S3, and Bedrock (`bedrock:InvokeModel`).
- `backend/handlers/plan.py` (`POST /plan`): validates `{scenario_id, closed_road_ids, crews, shift_hours}` and delegates to `optimizer.run_plan(scenario=..., closed_road_ids=..., crews=..., shift_hours=...)` when implemented, returning `{"baseline": {"steps": [...], "metrics": {...}}, "optimized": {"steps": [...], "metrics": {...}}}`. Includes a built-in pure-Python graph fallback simulator (highway-first baseline vs marginal pop-per-crew-hour with Dijkstra bridge lookahead) so `/plan` works immediately before `optimizer/` merges. Handles optional `name: null` OSM edges safely.
- `backend/handlers/scenarios.py` (`GET /scenarios`): reads saved scenarios from DynamoDB (or single scenario via `?scenario_id=...`) and auto-seeds `himachal_dec18` if DynamoDB is empty.
- `backend/handlers/parse_bulletin.py` (`POST /parse-bulletin` + hourly EventBridge rule): archives raw bulletins to S3, calls Amazon Bedrock Runtime `converse()` (`amazon.nova-lite-v1:0`, grounded against the scenario's edge catalog), updates edge `status` and `clearance_hours` in DynamoDB, and processes any unread bulletins under `s3://<bucket>/inbox/` on the hourly schedule.
- `backend/handlers/common.py` and `backend/handlers/default_scenario.py`: shared CORS helpers, `float`/`Decimal` DynamoDB conversion, and built-in `himachal_dec18` network (`R1`–`R22`, simulated population/clearance assumptions flagged `synthetic: true`).
- `backend/architecture.md` and `backend/README.md`: Mermaid + ASCII architecture diagrams, AWS resource summary, SAM deploy commands, and `curl` verification guide.
- `tests/test_backend.py`: 10 offline unit tests (mocked DynamoDB/S3/Bedrock) covering all endpoints, EventBridge inbox runs, `optimizer.run_plan` delegation, `Decimal` roundtrips, and SAM YAML validation.
- `STRUCTURE.md`: updated `backend/` description.

### Added (Data & Geo)
- `network/build.py`: builds a per-region road graph plus villages, hospitals and supply centres from OpenStreetMap (OSMnx); writes `data/processed/<slug>_network.json` (readable without osmnx). Missing population and supply depots are filled with placeholders flagged `synthetic`. Elevation is not yet included.
- `network/make_masks.py` and `data/regions/*.geojson`: five approximate hand-drawn region masks (Kullu, Lahaul and Spiti, Kinnaur, Shimla, Manali), flagged `approximate: true`. Areas are within about 10% of official, except Lahaul and Spiti (about 10% under).
- `gee/export_snowfall.py`: exports region-mean ERA5-Land `snowfall_hourly`, summed to 6-hour blocks (UTC), to local CSV in `data/raw/snowfall/`. Resumable. Run for all five regions and winters 2023-24 to 2025-26 (1,816 rows per region, no gaps). Reanalysis, not satellite observation.
- `gee` optional extra (`earthengine-api`) and `GEE_PROJECT` in `.env.example`.
- `SETUP.md` (fresh-clone setup), `STRUCTURE.md` (file map), `CHANGELOG.md`.
- `tests/test_gee_helpers.py`: block and winter logic, mask validity.
- Placeholder READMEs in `web/`, `scripts/`, `backend/`.

### Changed
- `.gitignore`: `data/raw/snowfall/*.csv` (5 files, about 540 KB) is now tracked so teammates get the Earth Engine snowfall data; the rest of `data/raw/` and `data/processed/` stay ignored.
- `config/regions.yaml`: added Shimla and Manali (Manali is a sub-region of Kullu); winters reduced from four to three (2023-24, 2024-25, 2025-26); added `snowfall_step: 6h`.
- Ruff: ignore `E501`; pytest `pythonpath = ["."]`.
- `CLAUDE.md`: no commits or pushes unless the user asks; `gee/` is no longer off-limits; changelog rule.
- `docs/data-sources.md`: masks are approximate; snowfall is 6-hourly sums.

## Milestone 1 — scaffold (commits `40c7cee` and the commit after it)
- uv project (Python 3.12), ruff, pytest, pre-commit, `.gitignore`, `.env.example`, `config/regions.yaml`, `CLAUDE.md`, README with data-honesty table and status, docs stubs, empty package skeletons.
