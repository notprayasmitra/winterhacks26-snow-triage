# Snow Triage

> **Which snowed-in road do we clear first? Reconnect the most people with the fewest crew-hours.**

Infrastructure-recovery **decision support** for snowbound Himachal Pradesh (Kullu, Lahaul and Spiti, Kinnaur, Shimla; Manali as a Kullu sub-region).
It is *not* a navigation app. Given closed roads, limited clearance crews and estimated clearance times, it
proposes an order in which to reopen roads — **for human review**.

The hard part: a minor road may reconnect five villages, while clearing a highway achieves nothing if another
section of it stays blocked. The optimiser scores roads by population-weighted access gained to a hospital and a
supply centre, including roads that only pay off once another road is cleared (lookahead).

Built for Winter Hacks x Amazon 2026 (WeMakeDevs + AWS Builder Center).

## Demo
Close 15 roads on a map, pick a crew count, and compare **naive road-by-road clearance** with the **optimised plan**:
population reconnected over time, time-to-access for hospitals, total crew-hours.

## Data honesty
| Item | Status |
|---|---|
| Road network, villages, hospitals | OpenStreetMap (real); synthetic fill-ins where OSM tags are sparse, labelled as such |
| Population | Census 2011 / WorldPop (planned) |
| Snowfall | ERA5-Land reanalysis via Earth Engine (planned) — reanalysis, not satellite observation; MODIS MOD10A1 as cross-check |
| Closures | HPSDMA SEOC situation reports parsed by Bedrock (planned); simulated until then |
| Crews and clearance times | **Simulated assumptions** — not public. Derived from length, altitude, snowfall |

Results on simulated scenarios demonstrate the method, not real-world savings. See `docs/data-sources.md`.

## Stack
Python 3.12 (uv, ruff, pytest), OSMnx + NetworkX, AWS SAM (Lambda, API Gateway, DynamoDB, S3, EventBridge,
Bedrock, Amazon Location Service), React + Vite + TypeScript + MapLibre GL on Amplify.
The optimiser runs fully locally; AWS is a thin layer around it.

## Quick start
```bash
uv sync --extra plot          # add --extra osm for graph building
uv run pytest
uv run ruff check . && uv run ruff format --check .
```

## Layout
See `STRUCTURE.md` for the full map.

`config/` regions.yaml · `data/` raw, processed (gitignored), regions · `gee/` (owner-supplied) ·
`network/` graph build · `optimizer/` core algorithm · `simulation/` scenarios + metrics ·
`backend/` SAM + Lambdas · `web/` React app · `tests/` · `docs/`

## Status
| Milestone | State |
|---|---|
| 1. Scaffold + tooling | done |
| 2. network/ | todo |
| 3. optimizer/ + baseline + tests | todo |
| 4. simulation/ + comparison | todo |
| 5. backend/ SAM `/plan` | todo |
| 6. web/ map UI | todo |
| 7. Bedrock closure extractor | todo |
| 8. Deploy + architecture doc | todo |

Region masks (`data/regions/*.geojson`) and GEE scripts are not yet in the repo.
