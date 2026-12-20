"""Shared utilities for AWS Lambda handlers (CORS, DynamoDB serialization, AWS clients)."""

from __future__ import annotations

import base64
import gzip
import json
import os
import re
from decimal import Decimal
from functools import lru_cache
from pathlib import Path
from typing import Any

from .default_scenario import DEFAULT_SCENARIO_ID, build_default_scenario

CORS_HEADERS: dict[str, str] = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
}


def json_response(status_code: int, payload: dict[str, Any]) -> dict[str, Any]:
    """Return an API Gateway Lambda proxy response with full CORS headers."""
    return {
        "statusCode": status_code,
        "headers": dict(CORS_HEADERS),
        "body": json.dumps(from_dynamodb(payload)),
    }


def is_preflight(event: dict[str, Any]) -> bool:
    """Return True if the Lambda event is a CORS OPTIONS preflight request."""
    method = event.get("httpMethod") or event.get("requestContext", {}).get("http", {}).get(
        "method"
    )
    return str(method or "").upper() == "OPTIONS"


def parse_json_body(event: dict[str, Any]) -> dict[str, Any]:
    """Parse an API Gateway JSON request body (supporting raw dict or base64 encoding)."""
    raw_body = event.get("body")
    if raw_body is None:
        # Allow direct Lambda invocations (`sam local invoke` or test events) to pass fields directly.
        if any(k in event for k in ("scenario_id", "closed_road_ids", "bulletin_text", "crews")):
            return dict(event)
        return {}
    if isinstance(raw_body, dict):
        return dict(raw_body)
    if not isinstance(raw_body, str):
        raise ValueError("Request body must be a JSON object.")
    if event.get("isBase64Encoded"):
        raw_body = base64.b64decode(raw_body).decode("utf-8")
    text = raw_body.strip()
    if not text:
        return {}
    parsed = json.loads(text)
    if not isinstance(parsed, dict):
        raise ValueError("Request JSON payload must be an object.")
    return parsed


def to_dynamodb(value: Any) -> Any:
    """Recursively convert floats to Decimal for boto3 DynamoDB writes."""
    if isinstance(value, bool):
        return value
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, list):
        return [to_dynamodb(item) for item in value]
    if isinstance(value, dict):
        return {str(k): to_dynamodb(v) for k, v in value.items()}
    return value


def from_dynamodb(value: Any) -> Any:
    """Recursively convert DynamoDB Decimal values back to int or float for JSON output."""
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, list):
        return [from_dynamodb(item) for item in value]
    if isinstance(value, dict):
        return {str(k): from_dynamodb(v) for k, v in value.items()}
    return value


def get_scenarios_table() -> Any | None:
    """Return a boto3 DynamoDB Table resource if SCENARIOS_TABLE and boto3 are available."""
    table_name = os.environ.get("SCENARIOS_TABLE", "").strip()
    if not table_name:
        return None
    try:
        import boto3  # type: ignore[import-not-found]
    except ImportError:
        return None
    region = os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION")
    kwargs: dict[str, Any] = {}
    if region:
        kwargs["region_name"] = region
    # Empty in AWS. Set only for local testing against DynamoDB Local (scripts/local_stack.sh).
    endpoint = os.environ.get("DYNAMODB_ENDPOINT_URL", "").strip()
    if endpoint:
        kwargs["endpoint_url"] = endpoint
    return boto3.resource("dynamodb", **kwargs).Table(table_name)


def get_s3_client() -> Any:
    """Return a boto3 S3 client."""
    import boto3  # type: ignore[import-not-found]

    region = os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION")
    return boto3.client("s3", region_name=region) if region else boto3.client("s3")


def get_bedrock_client() -> Any:
    """Return a boto3 Bedrock Runtime client targeting BEDROCK_REGION."""
    import boto3  # type: ignore[import-not-found]

    bedrock_region = (
        os.environ.get("BEDROCK_REGION")
        or os.environ.get("AWS_REGION")
        or os.environ.get("AWS_DEFAULT_REGION")
        or "us-east-1"
    )
    return boto3.client("bedrock-runtime", region_name=bedrock_region)


# Scenarios too big for DynamoDB (400 KB item limit) ship as gzipped JSON next to the code. Locally they live
# in <repo>/data/scenarios; in Lambda the optimizer layer copies them to /opt/python/scenario_data.
_SCENARIO_FILE_RE = re.compile(r"^[a-z0-9_]{1,64}$")


def _scenario_dirs() -> list[Path]:
    override = os.environ.get("SCENARIO_DATA_DIR")
    return [
        *([Path(override)] if override else []),
        Path(__file__).resolve().parents[2] / "data" / "scenarios",
        Path("/opt/python/scenario_data"),
    ]


@lru_cache(maxsize=4)
def load_bundled_scenario(scenario_id: str) -> dict[str, Any] | None:
    """Return a scenario from a bundled ``<id>.json.gz`` file, or None. Cached across warm invocations."""
    if not _SCENARIO_FILE_RE.match(scenario_id):
        return None
    for folder in _scenario_dirs():
        path = folder / f"{scenario_id}.json.gz"
        if path.is_file():
            with gzip.open(path, "rt", encoding="utf-8") as fh:
                data = json.load(fh)
            return data if isinstance(data, dict) else None
    return None


def load_scenario_or_default(scenario_id: str) -> tuple[dict[str, Any] | None, str]:
    """Load a scenario from DynamoDB, falling back to built-in default for himachal_dec18.

    Returns (scenario_dict | None, source_label).
    """
    table = get_scenarios_table()
    if table is not None:
        try:
            resp = table.get_item(Key={"scenario_id": scenario_id})
            item = resp.get("Item")
            if item:
                return from_dynamodb(item), "dynamodb"
        except Exception as exc:
            # Log cleanly and fall back to built-in default when running locally or unseeded.
            print(f"[WARN] DynamoDB get_item failed for {scenario_id!r}: {exc}")

    if scenario_id == DEFAULT_SCENARIO_ID:
        return build_default_scenario(), "builtin_default"
    bundled = load_bundled_scenario(scenario_id)
    if bundled is not None:
        # Shared across warm invocations: handlers must treat it as read-only.
        return bundled, "bundled_file"
    return None, "not_found"
