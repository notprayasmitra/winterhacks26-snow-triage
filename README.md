# Snow Triage

> **Which snowed-in road do we clear first? Reconnect the most people with the fewest crew-hours.**

Infrastructure-recovery **decision support** for snowbound Himachal Pradesh. It is *not* a navigation app. Given
closed roads, limited clearance crews and estimated clearance times, it proposes an order in which to reopen
roads, **for human review**.

The hard part: a minor road may reconnect five villages, while clearing a highway achieves nothing if another
section of it stays blocked. The optimiser scores every move by the population that regains access to a hospital
**and** a supply centre per crew-hour, and looks ahead for roads that only pay off once another road is cleared.

Built for Winter Hacks x Amazon 2026 (WeMakeDevs + AWS Builder Center).

## Results (simulated closures, real storm sizes)
212 closure scenarios on the 22-road Manali / Lahaul-Spiti demo network: 12 driven by the largest real storms of
winters 2023-24 to 2025-26 (ERA5-Land 72-hour snowfall) and 200 resampled from them. 72-hour planning horizon.

| 3 crews, mean of 212 scenarios | Baseline: report order | Baseline: highway first | **Optimised** |
|---|---|---|---|
| Access over time (% of maximum) | 63.3 | 52.8 | **80.9** |
| Mean hours until a cut-off village reaches a hospital | 46.8 | 61.6 | **24.0** |
| Hours to full access | 60.8 | 63.8 | **55.8** |
| Crew-hours used | 153.5 | 132.9 | **125.6** |

The optimised plan beat both baselines on access-over-time in **all 636 runs** (212 scenarios x 2, 3 and 5 crews).
Reproduce with `uv run python -m simulation.compare --plot`. Figure: `docs/img/comparison.png`.

**These numbers demonstrate the method, not real-world savings**: closures, clearance times, crew counts and
village populations are modelling assumptions (see below).

## Data honesty
| Item | Status |
|---|---|
| Demo road network (22 corridors, Manali to Lahaul-Spiti) | Hand-built from real corridor names and approximate coordinates |
| Village populations | **Simulated assumptions** (flagged `synthetic`) |
| Snowfall | **Real** ERA5-Land reanalysis via Earth Engine, 6-hourly, 5 regions, 3 winters. Reanalysis, not observation |
| Closures | Simulated from storm size and road altitude; Bedrock can extract them from SEOC report text |
| Crews and clearance times | **Simulated assumptions**, not public. Derived from length, altitude and snowfall |
| Region masks | Approximate hand-drawn polygons |

## How it works
1. **Closures in**: click roads (web app), send a list to `POST /plan`, or paste a situation report into
   `POST /parse-bulletin`, where Amazon Bedrock (Nova Lite) extracts closed roads grounded in the road catalogue.
2. **Plan**: `optimizer/` simulates crews over time for a naive baseline and for the optimised policy.
3. **Compare**: steps with reasons ("reconnects 4,500 people"), an access timeline, hours to hospital, crew-hours.

## Stack
Python 3.12 (uv, ruff, pytest), pure-Python optimiser (union-find + greedy lookahead, no solver), AWS SAM: API Gateway, Lambda (+ optimiser
layer), DynamoDB, S3, EventBridge, Bedrock, Amazon Location Service. Frontend: React + Vite + TypeScript +
MapLibre GL on Amplify (in progress). The optimiser runs fully locally; AWS is a thin layer around it.

## Quick start
```bash
uv sync --extra plot
uv run pytest
uv run python -m simulation.compare --plot      # results table + docs/img/comparison.png
```
Backend locally and deployment: see `SETUP.md`. Architecture: `docs/architecture.md`.

## Status
| Part | State |
|---|---|
| Snowfall data (ERA5-Land, 5 regions, 3 winters) | done |
| Optimiser + baselines + tests | done |
| Simulation + comparison + figure | done |
| Backend (SAM): `/plan`, `/scenarios`, `/parse-bulletin`, optimiser layer, Location API key | built and invoked locally in the Lambda container; **not deployed** |
| Bedrock extractor | written with mocked tests and fixtures; **not yet run against real Bedrock** |
| Web map UI | [Dashboard and setup](web/README.md) · integrated with the Python optimizer and historical storm scenarios |
| Deploy (AWS + Amplify) | todo, needs AWS credentials |
| OSM-based networks for all 5 regions | dropped for the demo (`network/build.py` kept) |

See `STRUCTURE.md` for the file map and `CHANGELOG.md` for history.
