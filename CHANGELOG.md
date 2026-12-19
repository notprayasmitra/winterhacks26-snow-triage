# Changelog

All notable changes to this project. Newest first. Format: [Keep a Changelog](https://keepachangelog.com/).
Agents: read this file after every `git pull`/`fetch`/merge or branch switch, and add an entry for every change you make.

## [Unreleased]

### Added (Optimiser, simulation, backend packaging, docs)
- `optimizer/`: `run_plan(scenario, closed_road_ids, crews, shift_hours, baseline="highway_class")`, the function `/plan` already calls. Contracts open roads with union-find, defines access as reaching a hospital AND a supply centre, simulates crews over time, and compares a baseline (`highway_class` or `report_order`) with the optimised policy (greedy people-per-crew-hour over single roads plus cheapest-path lookahead bundles; bundles that cannot finish in the horizon are skipped; useless roads deferred). Response keeps the existing `baseline`/`optimized` → `steps`/`metrics` shape and adds `timeline`, `deferred_road_ids`, per-step `villages_reconnected` and `reason`, extra metrics (`access_auc_pct`, `mean_hours_to_hospital`, `pop_hours_without_access`, ...), a `comparison` block and `meta.assumptions`.
- `simulation/`: storm catalogue from the committed ERA5-Land CSVs (`snowfall.py`), closure and clearance-time model from storm size and road altitude (`scenarios.py`, all assumptions), comparison runner (`compare.py`, `uv run python -m simulation.compare --plot`) and figure (`plot.py` → `docs/img/comparison.png`). Result: optimised beats both baselines on access-over-time in all 636 runs (212 scenarios × 2/3/5 crews).
- `backend/template.yaml`: `OptimizerLayer` (built by `backend/layers/optimizer/Makefile`) attached to `PlanFunction`, so the deployed `/plan` runs the real optimiser instead of the fallback (previously `optimizer/` was outside the Lambda package). `MapApiKey` (Amazon Location Service API key for map tiles) with `MapApiKeyName` and `MapStyleUrl` outputs. Verified with `sam validate --lint`, `sam build` and `sam local invoke PlanFunction` (returns `engine: optimizer`). Not deployed.
- `backend/events/plan.json`: sample event for `sam local invoke`.
- `tests/fixtures/bulletins/`: three ILLUSTRATIVE situation-report texts (not real reports) with expected extractions; `scripts/eval_bulletins.py` scores Bedrock against them (needs AWS).
- Tests: `tests/test_optimizer.py` (incl. "minor road beats highway" and lookahead), `tests/test_simulation.py`, `tests/test_bulletin_fixtures.py`. 32 tests pass.
- Docs: `docs/architecture.md` (system diagram), `docs/writeup.md` (draft with results), `docs/data-sources.md` (real vs simulated, simulation assumptions), README (results, status), SETUP (simulation, SAM build/local/deploy, Location key), STRUCTURE, CLAUDE.md commands.

### Added (local test stack, NOT yet verified end to end)
- `scripts/local_stack.sh up|down|status`: DynamoDB Local (port 18000) + `sam local start-api` (port 3100; 3000 is often taken) on a private Docker network, no AWS account needed. Bedrock and S3 are not covered locally. First attempt revealed that SAM's `--env-vars` only overrides variables declared in the template, so `DYNAMODB_ENDPOINT_URL` was added (below). Not yet re-run after that fix; paused until the frontend is integrated.
- `backend/handlers/common.py`: `get_scenarios_table()` honours optional `DYNAMODB_ENDPOINT_URL` (empty in AWS; local testing only). `backend/template.yaml` declares it empty in `Globals`.

### Removed
- Local OSM downloads and cache (gitignored; never committed). OSM networks dropped for the demo; `network/build.py` kept.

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
