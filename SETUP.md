# Setup

Everything needed to run this repo from a fresh clone.

## Prerequisites
- [uv](https://docs.astral.sh/uv/) (it installs Python 3.12 for you)
- Node 20+ and npm (for `web/`, from milestone 6)
- AWS SAM CLI (for `backend/`, from milestone 5) and an AWS account with Bedrock access (milestones 7-8)
- An Earth Engine-enabled Google account and a Cloud project (only to re-run the snowfall export)

## Python environment
```bash
git clone https://github.com/notprayasmitra/winterhacks26-snow-triage.git
cd winterhacks26-snow-triage
uv sync --extra plot          # core + plotting
uv sync --extra plot --extra osm --extra gee --extra aws   # everything
uv run pytest
uv run ruff check . && uv run ruff format --check .
uv run pre-commit install     # optional
```
Extras: `osm` (OSMnx, graph building), `plot` (matplotlib), `gee` (Earth Engine), `aws` (boto3).

## Configuration
```bash
cp .env.example .env          # .env is gitignored; never commit credentials
```
Fill in `GEE_PROJECT` (and the AWS values later). AWS credentials come from `~/.aws` or environment variables.

## Region masks
`data/regions/*.geojson` are committed. They are **approximate hand-drawn polygons**, not official boundaries.
Regenerate with `uv run python -m network.make_masks`, or replace them with FAO GAUL level-2 polygons.

## Snowfall data (Earth Engine)
```bash
uv sync --extra gee
uv run earthengine authenticate          # once per machine; opens a browser
uv run python -m gee.export_snowfall --regions kullu --start 2024-01-01 --end 2024-01-03   # smoke test
uv run python -m gee.export_snowfall                                                       # full export
```
Output goes to `data/raw/snowfall/`. These CSVs are committed, so you only need to re-run the export if you want different dates or regions. The export is resumable: re-running skips blocks already written.
Data is ERA5-Land reanalysis summed to 6-hour blocks, aligned to UTC.

## Web and backend
Not built yet. See `README.md` for milestone status. Planned commands are in `CLAUDE.md`.
