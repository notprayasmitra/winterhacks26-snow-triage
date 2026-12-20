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
- **Demo mode** is the static build default without an endpoint. It also takes over if the initial scenarios request fails. It runs the offline TypeScript planner against a snapshot of the built-in scenario. Changes stay in memory until reload. Demo bulletin matching accepts one explicit road ID and status per line, e.g. `R8 blocked for 4 hours`. This fallback implements the earlier simulator and may give different results from the Python optimizer. Use the connected backend for evaluations.
- **Local bulletins** in development and on the port 3100 test stack accept explicit road IDs. The edits stay in the tab and the Python optimizer uses the new closure IDs and times on the next request. Reload the scenario to discard edits.
- **Bulletins in API mode** submit text to Bedrock. The handler archives text and updates the shared scenario immediately. Use a test scenario for demonstrations. A new plan is requested only when the operator runs optimization. Local road edits are replaced by the returned closure set.

| Endpoint | Frontend contract |
| --- | --- |
| GET /scenarios | Reads scenarios, default_scenario_id and warnings. |
| POST /plan | Sends scenario_id, closed_road_ids, crews and shift_hours. Storm and local bulletin edits also send clearance_hours_by_road. Reads timelines, metrics, deferred roads, step reasons, reconnected settlements, comparison and assumptions. |
| POST /parse-bulletin | Sends scenario_id and bulletin_text. Reads updates, closed_road_ids, summary and dynamodb_updated. |

The population chart counts newly restored access to **both** a hospital and a supply centre. People already connected at hour zero are excluded. Full access can be achieved with redundant roads still blocked. A missed deadline shows “Not reached”. The built-in scenario uses approximate corridors and simulated populations, closures, crew requirements and clearance times. Decisions require human review.

## Historical storm replay

Choose a date under **Scenario → Historical storms**. These 12 presets use the same 72-hour ERA5-Land catalogue, seeds and clearance model as `simulation.compare`. Only the snowfall comes from reanalysis. Closures, durations and populations are simulated. Rebuild the dashboard inputs after updating the model or CSVs with `python web/export_storms.py` from the repo root. No optimizer results are stored in the presets.

The API applies `clearance_hours_by_road` for one plan and echoes it in `meta`. This keeps storm durations independent of the saved scenario. Deploy the updated plan handler alongside the frontend. An older endpoint will still run ordinary scenarios, but the dashboard rejects storm comparisons if the hours were ignored. Bulletin submission is disabled during a storm replay.

## Statewide scale

Scenarios may include `regions: [{id, name, parent?}]` and a `region` field on roads and places. Both are optional. With regions present, the dashboard shows a **Regions** table ranked by people cut off, region filters in **Roads**, and region-scoped random closures. Above 400 roads the map switches from the SVG overlay to MapLibre layers (`src/mapLayers.ts`). Roads are drawn by class, settlements cluster, and long plan lists render 50 rows at a time. Settlement labels use the MapLibre demo glyph server and only appear on the built-in basemaps.

To try it without real data, open `/?stress` or choose **Scenario → Scale testing**. `/?stress=8000` sets the number of settlements (200–20,000). This network is **synthetic**: district names are real, and roads, settlements, populations, closures and clearance times are generated. It is planned in the browser by `src/fastplan.ts`, a greedy heuristic, not the Python optimizer, and is never sent to the API.

## Map and snowfall

MapLibre uses a bundled relief layer by default. Road curves are schematic connections between the supplied endpoints. For Amazon Location set `VITE_MAP_STYLE_URL` to the SAM `MapStyleUrl` and `VITE_MAP_API_KEY` to the public map key **value**, not its name. Vite embeds both in the client. The map sends the key only to the matching Amazon Location origin and falls back to the local relief layer on map errors. A flat SVG view supports browsers without WebGL 2. With a custom basemap, check that its attribution and access restrictions are suitable for your deployment.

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

For Amplify, build from a full repository checkout with `cd web && npm ci && npm run build`. Publish `web/dist` and set the API environment variable before building. The Python adapter is limited to the Vite development server.
