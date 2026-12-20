# Changelog

All notable changes to this project. Newest first. Format: [Keep a Changelog](https://keepachangelog.com/).
Agents: read this file after every `git pull`/`fetch`/merge or branch switch, and add an entry for every change you make.

## [Unreleased]

### Added (Frontend — statewide scale, branch `feat/statewide-scalable-ui`)
- **GPU map for large networks.** Above 400 roads (`LARGE` in `web/src/model.ts`), `Network.tsx` stops drawing the SVG overlay and uses MapLibre layers from the new `web/src/mapLayers.ts`. Roads get a width per road class. Blocked, clearing and restored roads go on a separate layer. Settlements cluster (a cluster turns red if any settlement in it is isolated). Hospitals and depots are canvas icons, and stand-alone health centres appear at zoom 8.5 and closer. Clicks, hover and the selection outline work through the map. Picking a road zooms to it. The small demo keeps the SVG overlay unchanged, and so do browsers without WebGL 2.
- **Regions.** Scenarios can include `regions: [{id, name, parent?}]`, and roads and places can include a `region` field. Both are optional, so existing scenarios are unaffected. A new **Regions** panel (`web/src/Regions.tsx`) ranks districts by people cut off, with blocked roads and isolated settlements per district. It updates during plan playback, and its zoom button fits the map to that district.
- **Road list at scale.** The Roads menu filters by status (all, blocked or open) and by region, shows at most 60 results and reports the total. The closures control can close N random roads in a chosen region.
- **Paged plan lists.** The clearance sequence and deferred roads render 50 at a time with a "Show more" button.
- **Synthetic statewide stress test** (`web/src/synthetic.ts`). A deterministic, generated network for all 12 districts. By default it has 2,500 settlements and about 2,800 roads. `?stress=N` changes the size (200–20,000) and opens it directly. It is also listed under Scenario → Scale testing. **Everything in it except the district names is generated.** The UI labels it as synthetic, and it never goes to the API.
- **Fast browser planner** (`web/src/fastplan.ts`). Offline plans for networks above 400 roads use greedy people-reconnected-per-crew-hour scoring on a union-find. It plans about 2,800 roads in under 0.1 s and about 13,000 in about 0.5 s. Engine `browser_fast` is labelled "Browser heuristic for large networks" and is **not the Python optimizer**. The existing demo simulator still handles the 22-road scenario.
- `web/tests/scale.test.ts`: tests that the synthetic network is deterministic, region totals match state totals, road search is capped and fast-plan results are consistent with `access()`.

### Changed (Frontend)
- **Dashboard and Recovery plan are now distinct pages.** Dashboard = situation now: blocked roads, people affected, isolated villages and crews; scenario controls; regions table; a compact **Plan preview** (headline numbers for both strategies with a "View recovery plan" button, `PlanPreview` in `Results.tsx`); snowfall. Recovery plan = proposed outcome: cards for people reconnected (at the scrubbed hour, out of the plan total), time to full access, crew-hours and roads still blocked; the map with clearance sequence and timeline; the full comparison chart and metrics table. Regions and snowfall are dashboard-only. The "Edit scenario" link and crew/shift summary moved from below the plan into the page header, which gets a green accent bar in plan view. The old "Crews working" card is gone. Not visually checked in a browser yet (typecheck and tests pass).
- **Smoother plan playback.** Playback now advances with `requestAnimationFrame` by elapsed time (a full shift plays in 20 s, `PLAY_MS` in `main.tsx`) instead of a 75 ms interval that moved the slider in visible 0.1 h jumps. Road and access state is recomputed only when a job starts or ends, not on every frame, the map is memoized, and the clearance list sort is cached. The slider is continuous (`step="any"`), shows a green progress fill, and the clock uses fixed-width digits.
- **Timeline milestones.** The slider has tick marks at every road completion (up to 60 steps) and clickable diamond markers for first people reconnected, half reconnected and full access, with matching chips under the slider.
- **Blocked roads left at shift end are now explained.** The plan view says how many roads stay blocked and why: the optimized plan stops once every settlement reaches a hospital and a supply centre (by design), and otherwise the shift runs out. On the demo (15 closed, 3 crews, 24 h) the optimized plan clears 11 roads and defers 4, and Highway first clears only 5 before the shift ends.
- Local Vite adapter limits raised for statewide payloads: request body 4 MB (was 64 KB), Python timeout 60 s (was 10 s), response buffer 64 MB. Client timeouts: `/scenarios` 30 s (was 10 s), `/plan` 60 s (was 45 s).

### Added (CI/CD — Amplify Auto-Deploy)
- `amplify.yml`: root AWS Amplify Hosting build spec (Node 22 via `nvm`, `cd web && npm ci && npm run build`, `web/dist` artifact, and `VITE_API_BASE_URL`, `VITE_MAP_STYLE_URL`, `VITE_MAP_API_KEY` defaults for `snow-triage-backend` in `us-east-1`).
- `.github/workflows/deploy-amplify.yml`: GitHub Actions workflow triggered on `push` to `main` (`web/**`, `data/raw/snowfall/**`, `amplify.yml`, workflow file) and `workflow_dispatch` to build `web/dist` and deploy to Amplify app `dlmckian1dwdo` (`main` branch).
- `STRUCTURE.md`: documented `amplify.yml` and `.github/workflows/deploy-amplify.yml`.

### Changed (Frontend)
- The top bar is now a sticky left sidebar (270px) on screens 961px and wider (brand, Dashboard and Recovery plan nav, then backend mode and the ? help button on one row, and Export). Below 961px it stays a stacked top bar. Added a `.shell` wrapper in `web/src/main.tsx` and an override block at the end of `web/src/style.css`.
- Map: the default basemap is now OpenStreetMap raster tiles covering the whole world (zoom out to see India), with a dashed Himachal Pradesh outline (`web/public/himachal.geojson`, geoBoundaries ADM1 simplified, DataMeet source, CC BY 2.5 IN). If tiles fail to load (offline), the map falls back to the bundled relief image, which keeps the outline. Map layers menu now has a Basemap choice: Standard (OSM), Topographic (OpenTopoMap, contours/hillshade) and Satellite (Esri World Imagery). The initial view is still fitted to the road network. A custom `VITE_MAP_STYLE_URL` still takes priority.
- Stat cards (Roads blocked, People affected, Isolated villages, Available crews) are more compact on screens 761px and wider: shorter, smaller numbers and icons, tighter gaps.

### Removed (Frontend)
- Removed the Bulletins button, dialog and its state from the dashboard (`web/src/main.tsx`), and the bulletin wording in the About dialog. The `/parse-bulletin` handler, `api.bulletin`, `applyBulletin` and `parseDemo` are left in place (still covered by tests) but are no longer reachable from the UI.

### Integrated (Frontend with optimizer and simulation)
- The dashboard uses optimizer timelines, access metrics, deferred roads, restored villages and bundled-road explanations. The CSV includes both strategies and the active engine.
- Added 12 ERA5-Land storm presets generated by `web/export_storms.py` with the simulation package. The optional `POST /plan` field `clearance_hours_by_road` applies storm or local bulletin durations to one plan without updating DynamoDB. Older clients can omit it.
- Local bulletin matching now keeps the Python optimizer active. Added SAM Local port 3100 support, optional Amazon Location key handling, fallback warnings and contract tests. See `web/README.md` for configuration.

### Added (Frontend — `feat/frontend`)
- `web/` now includes a React, TypeScript and MapLibre dashboard with interactive road editing, scenario selection, crew and shift controls, strategy playback, recovery metrics, CSV export and a bulletin form.
- Vite runs the repository's Python scenarios and plan handlers locally. Configure `VITE_API_BASE_URL` or `VITE_API_URL` to use the deployed scenarios, plan and Bedrock bulletin endpoints. Without AWS, bulletin matching is limited to explicit road IDs in the browser demo.
- Added a bundled terrain layer, historical monthly ERA5-Land totals from the five tracked CSVs, a browser simulation for offline demos and tests comparing it with the Python fallback. See `web/README.md` for setup and source credits.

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
