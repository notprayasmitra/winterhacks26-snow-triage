# Snow Triage web dashboard

Run from a full checkout with Node 22.12+ and npm. The default development mode uses the project's Python environment (Python 3.12 recommended). Set `PYTHON` to the interpreter path if the command is not `python`.

```sh
cd web
npm ci
npm run dev
```

Open the URL printed by Vite. Select a road on the map or find it under **Roads** to block or reopen it. Change the crew count or shift duration and run optimization. The timeline compares highway-first clearance with the optimized schedule. Select a row to jump to a completion event. Export produces a CSV with both plans and their inputs.

## Data and backend modes

- **Local backend** is the default in development. A Vite-only adapter invokes the actual `backend.handlers.scenarios` and `backend.handlers.plan` handlers on demand. It runs without DynamoDB or Bedrock. The plan handler calls `optimizer.run_plan`. The dashboard warns if the backend uses its fallback instead. Open the mode label to see the active engine and assumptions.
- **API mode** uses the deployed backend. Set `VITE_API_BASE_URL` in `web/.env.local` or the build environment to the SAM stack's **ApiBaseUrl**, including its stage. The team's `VITE_API_URL` is also supported in the repo root or web environment. Restart Vite or rebuild after changing configuration. For the team's Docker test stack, run `bash scripts/local_stack.sh up` from the root and set `VITE_API_BASE_URL=http://127.0.0.1:3100`. This uses DynamoDB Local and the SAM optimizer layer. The script requires a Linux-compatible shell with Docker, uv, Python 3.12 and the SAM CLI. For plain `sam local start-api`, the default port is 3000. Vite variables are public. Keep AWS credentials server-side.
- **Demo mode** uses the browser planner when the API is unavailable. Large networks use a heuristic, and the Manali demo uses the small-network simulator. Each result identifies its planner. Precomputed plans remain available for the six bundled district storms.
- The bulletin API is available separately. The dashboard has no bulletin submission screen. A successful live submission can update the shared scenario.

| Endpoint | Frontend contract |
| --- | --- |
| GET /scenarios | Reads scenarios, default_scenario_id and warnings. |
| POST /plan | Sends scenario_id, closed_road_ids, crews and shift_hours. Storm and local bulletin edits also send clearance_hours_by_road. Reads timelines, metrics, deferred roads, step reasons, reconnected settlements, comparison and assumptions. |
| POST /parse-bulletin | Sends scenario_id and bulletin_text. Reads updates, closed_road_ids, summary and dynamodb_updated. |

The population chart counts newly restored access to **both** a hospital and a supply centre. People already connected at hour zero are excluded. Full access can be achieved with redundant roads still blocked. A missed deadline shows “Not reached”. The built-in scenario uses approximate corridors and simulated populations, closures, crew requirements and clearance times. Decisions require human review.

## Historical storm replay

Choose a date under **Scenario → Historical storms**. These 12 presets use the same 72-hour ERA5-Land catalogue, seeds and clearance model as `simulation.compare`. Only the snowfall comes from reanalysis. Closures, durations and populations are simulated. Rebuild the dashboard inputs after updating the model or CSVs with `python web/export_storms.py` from the repo root. No optimizer results are stored in the presets.

The API applies `clearance_hours_by_road` for one plan and echoes it in `meta`. This keeps storm durations independent of the saved scenario. Deploy the updated plan handler alongside the frontend. An older endpoint will still run ordinary scenarios, but the dashboard rejects storm comparisons if the hours were ignored. An edited storm is marked **Custom closures** in the district selector.

## Real district network (landing scenario)

The app opens on `hp_districts`: real OpenStreetMap roads for the districts listed with a `boundary` in `config/regions.yaml` (now Kullu, Lahaul and Spiti, Kinnaur and Shimla), WorldPop populations and road elevations. Its default closures replay the real ERA5-Land storm of 2 Feb 2024, and **Scenario → Historical storms** replays the others (closures and clearance times are simulated). `?statewide` opens all 12 districts instead, and `?demo` keeps the 22-road Manali demo. The files ship as static gzip in `public/scenarios` (copied from `data/scenarios` by `predev`/`prebuild`) and are planned by the Python optimizer through `POST /plan`, which reads the same bundled file by `scenario_id`. If the API cannot plan it, the browser heuristic runs with a warning.

- **Crew deployment:** Shared (one pool) or By district (crews split by blocked roads, editable per district in the Regions table, sent as `crews_by_region`). Crews never leave their district; a district with 0 crews has its roads deferred.
- **Find a village:** search 5,000+ settlements, zoom to one, see whether it is cut off now and the hour each strategy reconnects it.
- **Storms:** the Storm menu in Scenario controls (and the scenario dialog) switches between the replayed ERA5-Land storms; the header label reads e.g. "4 districts · Storm 20 Mar 2026". The **?** next to the scenario button explains what is real (OSM, WorldPop, ERA5) and what is simulated.
- **Roads:** unnamed OSM roads are labelled by class ("Unnamed tertiary road"), and the Roads list and clearance sequence show each road's district.
- **Planning:** large storms take the optimizer roughly 10 to 25 s locally; the Run button counts seconds. When a plan cannot reach everyone within the shift, the outcome card shows "Access at shift end · N% by H h".
- Deep links (`/docs`, `/plan`) stay on their page while the network loads.

## Statewide scale

Scenarios may include `regions: [{id, name, parent?}]` and a `region` field on roads and places. Both are optional. With regions present, the dashboard shows a **Regions** table ranked by people cut off, region filters in **Roads**, and region-scoped random closures. Above 400 roads the map switches from the SVG overlay to MapLibre layers (`src/mapLayers.ts`). Roads are drawn by class, settlements cluster, and long plan lists render 50 rows at a time. Settlement labels use the MapLibre demo glyph server and only appear on the built-in basemaps.

`/?statewide` opens the all-12-district preview. When the Python optimizer is unreachable, large networks are planned in the browser by `src/fastplan.ts`, a greedy heuristic, not the Python optimizer. `tests/scale.test.ts` checks the region tables, paged road lists and the browser planner on the real 4-district network.

**Manali demo (fallback).** `/?demo` opens the original 22 hand-drawn roads around Manali, which have made-up villages and populations. It stays in the app for three reasons:
1. The app falls back to it when the real network file can't load (slow or failed download, or a deployment without the file).
2. It is the backend's built-in default (`himachal_dec18`) for `/scenarios`, `/plan`, `simulation.compare` and the tests.
3. It works fully offline. The graph is small enough for the browser to check every repair order exactly.

## Map and snowfall

MapLibre uses a bundled relief layer by default. Demo roads are drawn along their real routes: `src/roadGeometry.json`, fetched from OpenStreetMap via the public OSRM router by `scripts/road_geometry.py` (re-run it from the repo root if the demo roads change). A road uses its stored shape only when its ID and both end places match, and a straight link joins any marker that sits off the mapped road. Other networks keep schematic curves or straight lines. Route data © OpenStreetMap contributors (ODbL). For Amazon Location set `VITE_MAP_STYLE_URL` to the SAM `MapStyleUrl` and `VITE_MAP_API_KEY` to the public map key **value**, not its name. Vite embeds both in the client. The map sends the key only to the matching Amazon Location origin and falls back to the local relief layer on map errors. A flat SVG view supports browsers without WebGL 2. With a custom basemap, check that its attribution and access restrictions are suitable for your deployment.

- Base geography © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The graph comes from the selected scenario.
- [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) accessed 2026-12-19. Global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey. The local relief is derived from Terrarium elevation values for zoom 10, columns 728–734 and rows 412–416, with shaded elevation bands. [Source credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
- The history table loads the repository's regional ERA5-Land files from `data/raw/snowfall`. It sums six-hour UTC values and converts metres of water equivalent to millimetres. History is displayed independently of the closure scenario.

## Verification and hosting

```sh
npm test
npm run build
npm run preview
```

Tests invoke the Python handlers with AWS storage disabled and Bedrock extraction stubbed. They check the real optimizer, fallback schedule parity, storm presets, bulletin changes, API errors and snowfall conversion. Regenerate `src/scenario.json` from `backend.handlers.default_scenario.build_default_scenario()` if the fixture changes.

## Pages and URLs

| URL | Page |
| --- | --- |
| `/` | Dashboard: current closures, scenario controls, regions, plan preview |
| `/plan` | Recovery plan: clearance timeline, comparison and metrics |
| `/map` | Storm map and playback of saved plans |
| `/analytics` | Storm benchmarks and current scenario breakdown |
| `/docs` | Docs: what the project does and how to use it |

These are client-side routes (History API, no router dependency). Back/Forward, reload and the query string (for example `?demo`) all work. The scenario, settings and plan live in memory, so they carry across pages but reset on a full reload. A direct visit to `/plan` returns to the dashboard when there is no current plan. A static host must serve `index.html` for these paths. Vite dev and `npm run preview` already do. On Amplify, add a rewrite rule (Hosting, Rewrites and redirects): source `</^[^.]+$|\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json|webp|geojson)$)([^.]+$)/>`, target `/index.html`, type `200 (Rewrite)`.

For Amplify, build from a full repository checkout with `cd web && npm ci && npm run build`. Publish `web/dist` and set the API environment variable before building. The Python adapter is limited to the Vite development server.

### Deployment and release checks

The GitHub Actions workflow publishes `main` to Amplify. Set `VITE_MAP_API_KEY` as a GitHub Actions repository secret. If Amplify builds from source independently, configure it in the Amplify build environment too. A missing key uses the built-in basemap. The public Amazon Location key is included in the client bundle, so limit it to the intended sites and map actions. Local `web/.env.local` stays outside Git.

Before publishing, run `npm test`, `npm run build` and `npm run preview` in `web`. Repeat these checks on the public URL after deployment.

1. Open the default 2 February 2024 scenario. Expect 1,178 closed roads out of 4,585, 20 crews and a 72-hour shift. **Run optimization** should report the Python optimizer. **View precomputed plan** opens the matching saved run immediately.
2. Play, pause, restart and jump between the first, half and full access milestones. Check that the cards and map stay in place at phone and desktop widths. The saved optimized plan restores access for 1,035,334 people by 62.6 hours.
3. Select 150 random closures and **By district**. Check that the four crew counts add to the total. Visit Storm map and return to Dashboard. The edited roads and crews should persist. Explicitly selecting a different saved storm replaces the current settings.
4. Test one crew, a one-hour shift, clearing all roads, a district with zero crews and a 500-crew total. Inspect both strategies and the exported CSV, including each district's allocation.
5. Check village search, map layers, fullscreen exit, all four Analytics metrics and the 12-district preview. Verify narrow charts and tables remain usable. With the API unavailable, look for the browser fallback label.
