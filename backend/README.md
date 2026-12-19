# backend/ — Snow Triage AWS Serverless API

AWS SAM backend for **Road Network Recovery for Snowbound Regions (Team Black Pearl)**.

## Contents
- [`template.yaml`](template.yaml) — SAM template (API Gateway w/ CORS, 3 Python 3.12 Lambdas, DynamoDB `SnowRecoveryScenarios`, S3 `snow-closure-bulletins-<acct>-<region>`, EventBridge 1-hour schedule, Bedrock IAM).
- [`requirements.txt`](requirements.txt) — Pure-Python Lambda dependencies (`networkx`, `boto3`).
- [`handlers/plan.py`](handlers/plan.py) — `POST /plan` (calls `optimizer.run_plan` when merged; includes built-in graph simulator fallback).
- [`handlers/scenarios.py`](handlers/scenarios.py) — `GET /scenarios` (reads/auto-seeds `himachal_dec18` in DynamoDB).
- [`handlers/parse_bulletin.py`](handlers/parse_bulletin.py) — `POST /parse-bulletin` + EventBridge hourly check (S3 archival + Bedrock `amazon.nova-lite-v1:0` `converse` + DynamoDB update).
- [`handlers/default_scenario.py`](handlers/default_scenario.py) — Built-in Himachal Pradesh road network (`R1`–`R22`, simulated assumptions flagged).
- [`architecture.md`](architecture.md) — Architecture diagram, AWS resource map, and API contracts.

## Quick Deploy (under 15 minutes)

```bash
cd backend
sam build
sam deploy --guided
```

> **Note when `optimizer/` is merged:** Bundle Krrish's pure-Python optimizer into the SAM build artifact cleanly without leaving duplicate copies in `backend/`:
> ```bash
> cp -r ../optimizer ./optimizer && sam build && rm -rf ./optimizer
> ```
> Until `optimizer/` is implemented, `plan.py` automatically uses its built-in graph fallback simulator.

## Local Testing

```bash
# Run unit tests from repo root
uv run pytest tests/test_backend.py

# Or start local API Gateway with SAM CLI (requires Docker)
cd backend && sam build && sam local start-api
```
