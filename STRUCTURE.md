# Repository structure

What each folder and file is for. `(planned)` means not yet created; it is added in the milestone shown.
Keep this file updated when you add or move things.

## Top level
| Path | Purpose |
|---|---|
| `README.md` | Pitch, data-honesty table, quick start, milestone status |
| `CLAUDE.md` | Commands and conventions for coding agents |
| `STRUCTURE.md` | This file |
| `CHANGELOG.md` | Running log of changes; read it after every pull/fetch/merge |
| `SETUP.md` | Fresh-clone setup |
| `pyproject.toml` | Python project: dependencies, optional extras (`osm`, `plot`, `gee`, `aws`), ruff and pytest config |
| `uv.lock` | Locked dependency versions (commit it) |
| `.python-version` | Pins Python 3.12 for uv |
| `.pre-commit-config.yaml` | Pre-commit hooks: ruff, whitespace, large-file and private-key checks |
| `.gitignore` | Excludes `data/raw`, `data/processed`, `.env`, `.aws`, `node_modules`, `.aws-sam`, `cdk.out` |
| `.env.example` | Template of environment variables. Copy to `.env`; never commit real values |
| `amplify.yml` | Root AWS Amplify Hosting build spec (`web/` build with Node 22, artifact `web/dist`) |
| `.github/workflows/deploy-amplify.yml` | GitHub Actions CI/CD workflow deploying `web/dist` to Amplify (`dlmckian1dwdo`) on `main` pushes |

## Configuration
| Path | Purpose |
|---|---|
| `config/regions.yaml` | Single source of truth for study regions (Kullu, Lahaul and Spiti, Kinnaur, Shimla, Manali), their mask files, winters and road classes. Everything region-related reads this |

## Data
| Path | Purpose |
|---|---|
| `data/regions/` | GeoJSON region masks named in `regions.yaml`. Currently approximate hand-drawn polygons from `network/make_masks.py`; replaceable with FAO GAUL. Committed; small |
| `data/raw/` | Downloaded inputs. Gitignored except `data/raw/snowfall/*.csv` (ERA5-Land 6-hourly region means, committed so teammates need no Earth Engine access) |
| `data/processed/` | Derived and cached artefacts such as built graphs and scenario files. Gitignored, regenerable |

## Code
| Path | Purpose | Milestone |
|---|---|---|
| `network/` | `make_masks.py` generates approximate region masks. Also: build and cache the road graph per region from OSM (OSMnx). Adds villages, hospitals and supply centres, with synthetic ones where OSM tags are sparse (flagged) | 2 |
| `optimizer/` | Core algorithm, pure Python, no AWS imports. `network.py` (scenario to contracted graph), `access.py` (who reaches a hospital + supply), `policies.py` (baselines; greedy gain per crew-hour with lookahead bundles), `schedule.py` (crew simulation, metrics), `planner.py` (`run_plan`, called by `/plan`) | 3 |
| `simulation/` | `snowfall.py` (ERA5 series, storm catalogue), `scenarios.py` (closures and clearance times from storm size and altitude: assumptions), `compare.py` (baseline vs optimised table, CSV), `plot.py` (`docs/img/comparison.png`) | 4 |
| `backend/` | AWS SAM app (`template.yaml`, `requirements.txt`, `architecture.md`) and Python 3.12 Lambdas in `backend/handlers/` (`plan.py`, `scenarios.py`, `parse_bulletin.py`, `common.py`, `default_scenario.py`). `layers/optimizer/Makefile` packages `optimizer/` as a Lambda layer; `events/` holds sample events for `sam local invoke` | 5, 7, 8 |
| `web/` | React + Vite + TypeScript dashboard. `src/` contains the map, controls, recovery comparison, snowfall history, API client and demo. State-scale pieces: `mapLayers.ts` (MapLibre GPU layers used above 400 roads), `Regions.tsx` (district triage table), `synthetic.ts` (generated statewide stress-test network, labelled synthetic), `fastplan.ts` (fast browser heuristic planner for large offline networks). `local_api.py` connects Vite to local Python handlers. `export_storms.py` generates `src/storms.json` from the simulation package. `public/` holds the logo and terrain, and `tests/` checks the frontend against the handlers. See `web/README.md` for Amplify setup. | 6 |
| `tests/` | pytest suite: optimiser (incl. "minor road beats highway"), simulation, backend, Earth Engine helpers; `fixtures/bulletins/` holds illustrative report texts with expected extractions | all |

## Other
| Path | Purpose |
|---|---|
| `gee/` | Earth Engine export (`export_snowfall.py`): ERA5-Land snowfall, region-mean, 6-hour sums, written to local CSV in `data/raw/snowfall/` |
| `SETUP.md` | Fresh-clone setup: environment, config, masks, Earth Engine auth and export |
| `docs/architecture.md` | System design and diagram |
| `docs/img/` | Figures for the writeup (`comparison.png`) |
| `docs/data-sources.md` | Every data source, status, and whether it is real or simulated |
| `docs/writeup.md` | Hackathon writeup: problem, method, results, limitations |
| `scripts/eval_bulletins.py` | Scores the Bedrock extractor against the fixture bulletins (needs AWS) |

Each Python package (`network`, `optimizer`, `simulation`, `backend`) has an `__init__.py` so it imports as a module.
