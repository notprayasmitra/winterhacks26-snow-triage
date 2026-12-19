# Snow Triage web dashboard

Run from a full checkout with Node 22.12+ and npm. The default development mode uses the project's Python environment (Python 3.12 recommended). Set `PYTHON` to the interpreter path if the command is not `python`.

```sh
cd web
npm ci
npm run dev
```

Open the URL printed by Vite. Select a road on the map or find it under **Roads** to block or reopen it. Change the crew count or shift duration and run optimization. The timeline compares highway-first clearance with the optimized schedule. Select a row to jump to a completion event. Export produces a CSV with both plans and their inputs.

## Data and backend modes

- **Local backend** is the default in development. A Vite-only adapter invokes the actual `backend.handlers.scenarios` and `backend.handlers.plan` handlers on demand. It runs without DynamoDB or Bedrock. The current handler uses its built-in graph simulator until `optimizer.run_plan` is available.
- **API mode** uses the deployed backend. Set `VITE_API_BASE_URL` in `web/.env.local` or the build environment to the SAM stack's **ApiBaseUrl**, including its stage. The team's `VITE_API_URL` is also supported in the repo root or web environment. Restart Vite or rebuild after changing configuration. For local SAM use `http://127.0.0.1:3000`. Vite variables are public. Keep AWS credentials server-side.
- **Demo mode** is the static build default without an endpoint. It also takes over if the initial scenarios request fails. It runs the offline TypeScript planner against a snapshot of the built-in scenario. Changes stay in memory until reload. Demo bulletin matching accepts one explicit road ID and status per line, e.g. `R8 blocked for 4 hours`. Applying local bulletin edits switches development to this mode so the new clearance times can be used without changing the server. Select **Reload Python scenario** in the scenario picker to return.
- **Bulletins in API mode** submit text to Bedrock. The handler archives text and updates the shared scenario immediately. Use a test scenario for demonstrations. A new plan is requested only when the operator runs optimization. Local road edits are replaced by the returned closure set.

| Endpoint | Frontend contract |
| --- | --- |
| GET /scenarios | Reads scenarios, default_scenario_id and warnings. |
| POST /plan | Sends scenario_id, closed_road_ids, crews and shift_hours. Reads baseline and optimized steps, metrics and optional summaries. |
| POST /parse-bulletin | Sends scenario_id and bulletin_text. Reads updates, closed_road_ids, summary and dynamodb_updated. |

The population chart counts newly restored access to **both** a hospital and a supply centre. People already connected at hour zero are excluded. Full access can be achieved with redundant roads still blocked. A missed deadline shows “Not reached”. The built-in scenario uses approximate corridors and simulated populations, closures, crew requirements and clearance times. Decisions require human review.

## Map and snowfall

MapLibre uses a bundled relief layer by default. Road curves are schematic connections between the supplied endpoints. Use `VITE_MAP_STYLE_URL` for a browser-accessible MapLibre style URL. A flat SVG view supports browsers without WebGL 2. With a custom basemap, check that its attribution and access restrictions are suitable for your deployment.

- Base geography © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The graph comes from the selected scenario.
- [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) accessed 2026-12-19. Global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey. The local relief is derived from Terrarium elevation values for zoom 10, columns 728–734 and rows 412–416, with shaded elevation bands. [Source credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
- The history table loads the repository's regional ERA5-Land files from `data/raw/snowfall`. It sums six-hour UTC values and converts metres of water equivalent to millimetres. History is displayed independently of the closure scenario.

## Verification and hosting

```sh
npm test
npm run build
npm run preview
```

Tests invoke the Python handlers with AWS storage disabled and Bedrock extraction stubbed. They check the scenario snapshot, baseline and optimized schedule parity, bulletin changes, API errors and snowfall conversion. Regenerate `src/scenario.json` from `backend.handlers.default_scenario.build_default_scenario()` if the fixture changes.

For Amplify, build from a full repository checkout with `cd web && npm ci && npm run build`. Publish `web/dist` and set the API environment variable before building. The Python adapter is limited to the Vite development server.
