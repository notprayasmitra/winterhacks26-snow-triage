#!/usr/bin/env bash
# Local test stack: DynamoDB Local + `sam local start-api` (real Lambda containers, real optimiser layer).
# Usage: scripts/local_stack.sh up | down | status       API: http://127.0.0.1:3100
# Needs: docker, sam (uv tool install aws-sam-cli), uv. No AWS account or credentials required.
# NOT covered locally: Bedrock and S3 (the /parse-bulletin path needs real AWS; unit tests mock them).
set -euo pipefail
cd "$(dirname "$0")/.."
NET=snow-local-net; DDB=snow-local-ddb; PORT_DDB=18000; PORT_API=3100
RUN_DIR="${TMPDIR:-/tmp}/snow-local"; mkdir -p "$RUN_DIR"
export SAM_CLI_TELEMETRY=0

case "${1:-}" in
up)
  docker network inspect "$NET" >/dev/null 2>&1 || docker network create "$NET" >/dev/null
  docker rm -f "$DDB" >/dev/null 2>&1 || true
  docker run -d --name "$DDB" --network "$NET" --network-alias ddb -p 127.0.0.1:$PORT_DDB:8000 \
    amazon/dynamodb-local:latest -jar DynamoDBLocal.jar -inMemory >/dev/null
  for _ in $(seq 1 30); do
    curl -s -o /dev/null "http://127.0.0.1:$PORT_DDB" && break; sleep 1
  done
  AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local AWS_ENDPOINT_URL_DYNAMODB=http://127.0.0.1:$PORT_DDB \
    uv run --extra aws python - <<'PY'
import boto3
ddb = boto3.client("dynamodb", region_name="us-east-1")
if "SnowRecoveryScenarios" not in ddb.list_tables()["TableNames"]:
    ddb.create_table(
        TableName="SnowRecoveryScenarios",
        AttributeDefinitions=[{"AttributeName": "scenario_id", "AttributeType": "S"}],
        KeySchema=[{"AttributeName": "scenario_id", "KeyType": "HASH"}],
        BillingMode="PAY_PER_REQUEST",
    )
print("DynamoDB Local ready, table SnowRecoveryScenarios")
PY
  cat > "$RUN_DIR/env.json" <<JSON
{"Parameters": {
  "AWS_ACCESS_KEY_ID": "local", "AWS_SECRET_ACCESS_KEY": "local", "AWS_REGION": "us-east-1",
  "DYNAMODB_ENDPOINT_URL": "http://ddb:8000",
  "SCENARIOS_TABLE": "SnowRecoveryScenarios", "BULLETINS_BUCKET": "local-no-s3"
}}
JSON
  # Python 3.12 must be on PATH for `sam build`.
  PY312="$(ls -d "$(uv python dir)"/cpython-3.12*/bin | head -1)"  # uv-managed 3.12 (has pip; the project venv does not)
  (cd backend && PATH="$PY312:$PATH" sam build >"$RUN_DIR/build.log" 2>&1) || { tail -20 "$RUN_DIR/build.log"; exit 1; }
  (cd backend && setsid nohup sam local start-api --port $PORT_API --docker-network "$NET" \
      --warm-containers EAGER --env-vars "$RUN_DIR/env.json" \
      </dev/null >"$RUN_DIR/api.log" 2>&1 & echo $! >"$RUN_DIR/api.pid")
  for _ in $(seq 1 60); do
    curl -s -m 20 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT_API/scenarios" 2>/dev/null | grep -q 200 && break
    sleep 2
  done
  echo "API up: http://127.0.0.1:$PORT_API  (log: $RUN_DIR/api.log)"
  ;;
down)
  [ -f "$RUN_DIR/api.pid" ] && kill "$(cat "$RUN_DIR/api.pid")" 2>/dev/null || true
  pkill -f "sam local start-api" 2>/dev/null || true
  docker rm -f "$DDB" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  rm -f "$RUN_DIR/api.pid"; echo "stopped"
  ;;
status)
  docker ps --filter name="$DDB" --format 'ddb: {{.Status}}'
  curl -s -m 20 -o /dev/null -w "api: HTTP %{http_code}\n" "http://127.0.0.1:$PORT_API/scenarios" || echo "api: down"
  ;;
*) echo "usage: $0 up|down|status" >&2; exit 2 ;;
esac
