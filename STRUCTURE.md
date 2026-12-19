# Repository structure

What each folder and file is for. `(planned)` means not yet created; it is added in the milestone shown.
Keep this file updated when you add or move things.

## Top level
| Path | Purpose |
|---|---|
| `README.md` | Pitch, data-honesty table, quick start, milestone status |
| `CLAUDE.md` | Commands and conventions for coding agents |
| `STRUCTURE.md` | This file |
| `pyproject.toml` | Python project: dependencies, optional extras (`osm`, `plot`, `aws`), ruff and pytest config |
| `uv.lock` | Locked dependency versions (commit it) |
| `.python-version` | Pins Python 3.12 for uv |
| `.pre-commit-config.yaml` | Pre-commit hooks: ruff, whitespace, large-file and private-key checks |
| `.gitignore` | Excludes `data/raw`, `data/processed`, `.env`, `.aws`, `node_modules`, `.aws-sam`, `cdk.out` |
| `.env.example` | Template of environment variables. Copy to `.env`; never commit real values |

## Configuration
| Path | Purpose |
|---|---|
| `config/regions.yaml` | Single source of truth for study regions (Kullu, Lahaul and Spiti, Kinnaur, Shimla, Manali), their mask files, winters and road classes. Everything region-related reads this |

## Data
| Path | Purpose |
|---|---|
| `data/regions/` | GeoJSON region masks named in `regions.yaml` (FAO GAUL level 2 or hand-drawn). Committed; small. Masks not yet added |
| `data/raw/` | Downloaded inputs: GEE snowfall exports, HPSDMA report text, OSM extracts. Gitignored |
| `data/processed/` | Derived and cached artefacts such as built graphs and scenario files. Gitignored, regenerable |

## Code
| Path | Purpose | Milestone |
|---|---|---|
| `network/` | Build and cache the road graph per region from OSM (OSMnx). Adds villages, hospitals and supply centres, with synthetic ones where OSM tags are sparse (flagged) | 2 |
| `optimizer/` | Core algorithm: greedy marginal-gain-per-crew-hour with lookahead, plus the baseline. Pure Python + NetworkX, no AWS imports | 3 |
| `simulation/` | Scenario generator (closures from altitude and snowfall), metrics (population reconnected over time, time-to-first-hospital, crew-hours), baseline vs optimised comparison and plot | 4 |
| `backend/` | AWS SAM app: `template.yaml`, thin Lambdas (`POST /plan`, `GET /scenarios`, Bedrock notice extractor, scheduled ingest). Each Lambda calls `optimizer/` | 5, 7, 8 |
| `web/` | React + Vite + TypeScript + MapLibre GL front end, hosted on Amplify | 6 |
| `tests/` | pytest suite, including the "minor road beats highway" optimizer test and Bedrock text fixtures | all |

## Other
| Path | Purpose |
|---|---|
| `gee/` | Placeholder (README only). Google Earth Engine scripts for ERA5-Land snowfall and the MODIS cross-check are added by the project owner |
| `docs/architecture.md` | System design and diagram (stub until milestone 8) |
| `docs/data-sources.md` | Every data source, status, and whether it is real or simulated |
| `docs/writeup.md` | Hackathon writeup: problem, method, results, limitations (placeholder) |
| `scripts/` | Small command-line helpers (empty for now) |

Each Python package (`network`, `optimizer`, `simulation`, `backend`) has an `__init__.py` so it imports as a module.
