# CLAUDE.md — Snow Triage

Decision support for reopening snowed-in roads (Himachal Pradesh). Not navigation. Hackathon deadline:
midnight IST 20 Dec 2026 — **one working end-to-end demo beats breadth**.

## Commands
- Setup: `uv sync --extra plot` (add `--extra osm` for network/, `--extra aws` for boto3)
- Test: `uv run pytest`
- Lint/format: `uv run ruff check . && uv run ruff format .`
- Pre-commit: `uv run pre-commit install`
- Web (once it exists): `cd web && npm install && npm run dev`
- Simulation: `uv run python -m simulation.compare --plot`
- Backend: `cd backend && sam build && sam local start-api` (needs Python 3.12 on PATH and Docker; see `SETUP.md`)

## Conventions
- Python 3.12, type hints everywhere, ruff-clean, small pure functions. Minimal dependencies; no heavy solvers.
- `optimizer/` must stay pure Python + NetworkX with **no AWS imports**. Lambdas in `backend/` stay thin and call it.
- Everything region-related is driven by `config/regions.yaml`.
- Config/AWS creds come from env or `~/.aws`. **Never commit credentials**; `.env` is gitignored, update `.env.example`.
- Be honest in docs/UI: label simulated data (crews, clearance times, placeholder snowfall, synthetic villages) as assumptions.
- `gee/` holds the Earth Engine snowfall export (local CSV output, never Drive). The owner may revise it.
- Tests live in `tests/`; the key optimizer test is "minor road beats highway" on a tiny hand-made graph.
- Keep `CHANGELOG.md` updated with every change. After any `git pull`, `fetch`, merge or branch switch, read `CHANGELOG.md` (and `git log`) first to see what teammates changed.
- Do NOT commit or push unless the user explicitly asks. Report what works vs stubbed after each milestone.

## Layout
Full file map: `STRUCTURE.md` (keep it updated).
`network/` graph build · `optimizer/` greedy marginal-gain-per-crew-hour + lookahead, baseline ·
`simulation/` scenarios, metrics, comparison · `backend/` SAM (POST /plan, GET /scenarios) · `web/` MapLibre UI
