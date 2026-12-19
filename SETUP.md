# Setup

Everything needed to run this repo from a fresh clone.

## Prerequisites
- [uv](https://docs.astral.sh/uv/) (it installs Python 3.12 for you)
- Node 20+ and npm (for `web/`)
- AWS SAM CLI and Docker (for `backend/`), and an AWS account with Bedrock access (to deploy)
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

## Optimiser and simulation
```bash
uv run python -m simulation.compare --plot     # 212 scenarios x 3 crew counts, ~5 s
```
Prints the baseline-vs-optimised table, writes `data/processed/comparison.csv` (gitignored) and
`docs/img/comparison.png` (committed). Options: `--random N`, `--horizon H`, `--crews 2 3 5`.

## Backend (AWS SAM)
Install the SAM CLI once: `uv tool install aws-sam-cli` (or your OS package). Docker is needed for `sam local`.
`sam build` needs a Python 3.12 on `PATH`; uv's copy works:

```bash
cd backend
export PATH="$(dirname "$(uv python find 3.12)"):$PATH"
sam validate --lint --region us-east-1
sam build                                  # also builds the optimizer/ layer via layers/optimizer/Makefile
sam local invoke PlanFunction -e events/plan.json   # runs /plan in the real Lambda container
sam local start-api                        # http://127.0.0.1:3000/plan, /scenarios, /parse-bulletin
```
Locally there is no DynamoDB, so `/plan` and `/scenarios` fall back to the built-in `himachal_dec18` scenario and
`/parse-bulletin` needs real AWS access.

### Deploy
Needs AWS credentials (`aws configure` or `AWS_PROFILE`) and, for `/parse-bulletin`, Bedrock model access to
**Amazon Nova Lite** enabled in the Bedrock console (region `us-east-1` by default).

```bash
cd backend
sam deploy --guided            # first time: stack name e.g. snow-triage, region us-east-1, accept defaults
# later: sam deploy
```
Outputs include `ApiBaseUrl` (set as `VITE_API_URL` in `web/`), `MapStyleUrl` and `MapApiKeyName`.
Get the Amazon Location key value for the map with:
```bash
aws location describe-key --key-name <MapApiKeyName> --query Key --output text --region us-east-1
```
Score the Bedrock extractor against the fixture bulletins: `uv run --extra aws python scripts/eval_bulletins.py`.

## Web
From the repository root, run `cd web`, `npm ci`, then `npm run dev`. With no API URL, Vite invokes the Python handlers directly.
For the Docker test stack set `VITE_API_BASE_URL=http://127.0.0.1:3100` in `web/.env.local`. For AWS use the deployed `ApiBaseUrl` including its stage and rebuild. See [web/README.md](web/README.md) for the map key, historical storm presets and verification.
