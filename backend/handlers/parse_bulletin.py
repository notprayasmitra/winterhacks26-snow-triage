"""POST /parse-bulletin & EventBridge scheduled Lambda handler.

1. Archives incoming unstructured SEOC / BRO snow closure bulletins to S3.
2. Uses Amazon Bedrock Runtime (`converse` API with `amazon.nova-lite-v1:0`) to extract
   structured road updates (`road_id`, `status`, `clearance_hours`, `reason`).
3. Updates road statuses in DynamoDB (`SnowRecoveryScenarios`) and returns structured JSON.
4. Supports automated hourly EventBridge checks on `s3://<bucket>/inbox/` bulletins.
"""

from __future__ import annotations

import json
import os
import re
import uuid
from datetime import UTC, datetime
from typing import Any

from .common import (
    DEFAULT_SCENARIO_ID,
    get_bedrock_client,
    get_s3_client,
    get_scenarios_table,
    is_preflight,
    json_response,
    load_scenario_or_default,
    parse_json_body,
    to_dynamodb,
)
from .default_scenario import build_road_catalog_summary

DEFAULT_BEDROCK_MODEL_ID = "amazon.nova-lite-v1:0"

SYSTEM_PROMPT = """You are a Himachal Pradesh winter road-recovery data extractor.
Given an unstructured snow closure situation bulletin (HPSDMA SEOC / BRO / news report)
and a catalog of known road segments, extract ONLY road status updates that match
the provided road_id catalog.

Return strictly valid JSON with no markdown fences and no extra commentary:
{
  "updates": [
    {
      "road_id": "R8",
      "status": "blocked",
      "clearance_hours": 8,
      "reason": "Short factual note from the bulletin"
    }
  ],
  "summary": "One-sentence summary of the bulletin."
}

Rules:
- "road_id" MUST be one of the exact IDs from the provided road catalog.
- "status" MUST be either "blocked" or "open".
- "clearance_hours" MUST be a positive number (hours). If status is "open", use 0.
  If status is "blocked" and the bulletin omits clearance time, use the road's default_clearance_hours.
- Do not invent road IDs that are not in the catalog.
"""


def extract_json_payload(raw_text: str) -> dict[str, Any]:
    """Extract a JSON object from Bedrock text output, stripping optional code fences."""
    cleaned = raw_text.strip()
    fence_match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", cleaned, flags=re.DOTALL)
    if fence_match:
        cleaned = fence_match.group(1).strip()
    else:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end != -1 and end > start:
            cleaned = cleaned[start : end + 1]

    parsed = json.loads(cleaned)
    if not isinstance(parsed, dict):
        raise ValueError("Bedrock output JSON must be an object.")
    return parsed


def _build_user_prompt(bulletin_text: str, scenario: dict[str, Any]) -> str:
    catalog = build_road_catalog_summary(scenario)
    return (
        f"Scenario ID: {scenario.get('scenario_id', DEFAULT_SCENARIO_ID)}\n\n"
        f"Known Road Catalog (JSON):\n{json.dumps(catalog, indent=2)}\n\n"
        f'Snow Closure Bulletin:\n"""\n{bulletin_text.strip()}\n"""'
    )


def _inference_profile_fallback(model_id: str, region: str) -> str | None:
    """Return regional cross-region inference profile ID if direct foundation model fails."""
    if model_id != DEFAULT_BEDROCK_MODEL_ID:
        return None
    if region.startswith("ap-"):
        return f"apac.{DEFAULT_BEDROCK_MODEL_ID}"
    if region.startswith("eu-"):
        return f"eu.{DEFAULT_BEDROCK_MODEL_ID}"
    return f"us.{DEFAULT_BEDROCK_MODEL_ID}"


def invoke_bedrock_extractor(
    bulletin_text: str,
    scenario: dict[str, Any],
) -> tuple[dict[str, Any], str]:
    """Call Amazon Bedrock converse API to extract road status updates."""
    model_id = os.environ.get("BEDROCK_MODEL_ID", "").strip() or DEFAULT_BEDROCK_MODEL_ID
    bedrock_region = os.environ.get("BEDROCK_REGION") or os.environ.get("AWS_REGION") or "us-east-1"
    client = get_bedrock_client()
    user_prompt = _build_user_prompt(bulletin_text, scenario)

    def _converse(target_model_id: str) -> dict[str, Any]:
        return client.converse(
            modelId=target_model_id,
            system=[{"text": SYSTEM_PROMPT}],
            messages=[{"role": "user", "content": [{"text": user_prompt}]}],
            inferenceConfig={"maxTokens": 1024, "temperature": 0.0},
        )

    used_model_id = model_id
    try:
        response = _converse(model_id)
    except Exception as exc:
        # Handle accounts/regions where Nova Lite requires a cross-region inference profile ID.
        alt_model_id = _inference_profile_fallback(model_id, bedrock_region)
        if alt_model_id and "inference profile" in str(exc).lower():
            used_model_id = alt_model_id
            response = _converse(alt_model_id)
        else:
            raise

    blocks = response.get("output", {}).get("message", {}).get("content", [])
    text_parts = [b["text"] for b in blocks if isinstance(b, dict) and "text" in b]
    if not text_parts:
        raise ValueError("Bedrock converse returned an empty content payload.")

    return extract_json_payload("\n".join(text_parts)), used_model_id


def normalize_updates(
    raw_result: dict[str, Any],
    scenario: dict[str, Any],
) -> tuple[list[dict[str, Any]], str]:
    """Validate extracted updates against the scenario's known road catalog."""
    edges_by_id = {e["id"]: e for e in scenario.get("edges", [])}
    normalized: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for item in raw_result.get("updates", []):
        if not isinstance(item, dict):
            continue
        road_id = str(item.get("road_id", "")).strip()
        if road_id not in edges_by_id or road_id in seen_ids:
            continue

        status = str(item.get("status", "blocked")).strip().lower()
        if status not in {"blocked", "open"}:
            status = "blocked"

        edge = edges_by_id[road_id]
        raw_hours = item.get("clearance_hours")
        if status == "open":
            clearance_hours: float | int = 0
        else:
            try:
                if raw_hours is None:
                    raise ValueError("missing clearance_hours")
                parsed_hours = float(raw_hours)
                if parsed_hours <= 0:
                    raise ValueError("must be positive")
                clearance_hours = (
                    int(parsed_hours) if parsed_hours.is_integer() else round(parsed_hours, 2)
                )
            except (TypeError, ValueError):
                clearance_hours = edge.get("clearance_hours", 2)

        seen_ids.add(road_id)
        normalized.append(
            {
                "road_id": road_id,
                "road_name": edge.get("name") or edge.get("ref") or road_id,
                "status": status,
                "clearance_hours": clearance_hours,
                "reason": str(item.get("reason", "")).strip(),
            }
        )

    summary = str(raw_result.get("summary", "")).strip()
    return normalized, summary


def archive_bulletin_to_s3(
    bulletin_text: str,
    scenario_id: str,
    prefix: str = "bulletins",
) -> tuple[str | None, str | None]:
    """Save the raw bulletin text to S3 and return (bucket_name, object_key)."""
    bucket = os.environ.get("BULLETINS_BUCKET", "").strip()
    if not bucket:
        return None, None

    ts = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    key = f"{prefix}/{scenario_id}/{ts}_{uuid.uuid4().hex[:8]}.txt"
    s3 = get_s3_client()
    s3.put_object(
        Bucket=bucket,
        Key=key,
        Body=bulletin_text.encode("utf-8"),
        ContentType="text/plain; charset=utf-8",
        Metadata={"scenario_id": scenario_id},
    )
    return bucket, key


def apply_updates_to_scenario(
    scenario: dict[str, Any],
    updates: list[dict[str, Any]],
    s3_key: str | None = None,
) -> tuple[list[str], bool]:
    """Apply validated updates to scenario edges and persist to DynamoDB if available."""
    updates_by_id = {u["road_id"]: u for u in updates}
    now_iso = datetime.now(UTC).isoformat(timespec="seconds")

    for edge in scenario.get("edges", []):
        upd = updates_by_id.get(edge["id"])
        if upd:
            edge["status"] = upd["status"]
            if upd["status"] == "blocked":
                edge["clearance_hours"] = upd["clearance_hours"]
            if upd.get("reason"):
                edge["last_bulletin_reason"] = upd["reason"]

    closed_road_ids = [e["id"] for e in scenario.get("edges", []) if e.get("status") == "blocked"]
    scenario["default_closed_road_ids"] = closed_road_ids
    scenario["updated_at"] = now_iso
    if s3_key:
        scenario["last_bulletin_s3_key"] = s3_key

    table = get_scenarios_table()
    if table is None:
        return closed_road_ids, False

    table.put_item(Item=to_dynamodb(scenario))
    return closed_road_ids, True


def process_bulletin(bulletin_text: str, scenario_id: str) -> dict[str, Any]:
    """Archive bulletin to S3, run Bedrock extraction, and update DynamoDB."""
    scenario, scenario_source = load_scenario_or_default(scenario_id)
    if scenario is None:
        raise KeyError(f"Scenario '{scenario_id}' not found.")

    s3_bucket, s3_key = archive_bulletin_to_s3(bulletin_text, scenario_id)
    raw_extraction, used_model_id = invoke_bedrock_extractor(bulletin_text, scenario)
    updates, summary = normalize_updates(raw_extraction, scenario)
    closed_road_ids, db_updated = apply_updates_to_scenario(scenario, updates, s3_key=s3_key)

    return {
        "scenario_id": scenario_id,
        "scenario_source": scenario_source,
        "model_id": used_model_id,
        "s3_bucket": s3_bucket,
        "s3_key": s3_key,
        "updates": updates,
        "closed_road_ids": closed_road_ids,
        "summary": summary,
        "dynamodb_updated": db_updated,
    }


def _handle_scheduled_check(event: dict[str, Any]) -> dict[str, Any]:
    """Process any unread bulletins staged under s3://<bucket>/inbox/ during hourly runs."""
    raw_detail = event.get("detail")
    detail: dict[str, Any] = raw_detail if isinstance(raw_detail, dict) else {}
    inline_text = detail.get("bulletin_text")
    scenario_id = str(detail.get("scenario_id") or DEFAULT_SCENARIO_ID).strip()

    if isinstance(inline_text, str) and inline_text.strip():
        result = process_bulletin(inline_text, scenario_id)
        return {"status": "processed_inline", "result": result}

    bucket = os.environ.get("BULLETINS_BUCKET", "").strip()
    if not bucket:
        return {
            "status": "skipped",
            "reason": "BULLETINS_BUCKET is not configured.",
            "processed_count": 0,
        }

    s3 = get_s3_client()
    listed = s3.list_objects_v2(Bucket=bucket, Prefix="inbox/")
    contents = [
        obj for obj in listed.get("Contents", []) if not str(obj.get("Key", "")).endswith("/")
    ]

    processed_keys: list[str] = []
    for obj in contents:
        key = str(obj["Key"])
        body_bytes = s3.get_object(Bucket=bucket, Key=key)["Body"].read()
        text = body_bytes.decode("utf-8", errors="replace").strip()
        if not text:
            continue

        process_bulletin(text, scenario_id)
        processed_key = key.replace("inbox/", "processed/", 1)
        s3.copy_object(
            Bucket=bucket,
            CopySource={"Bucket": bucket, "Key": key},
            Key=processed_key,
        )
        s3.delete_object(Bucket=bucket, Key=key)
        processed_keys.append(key)

    return {
        "status": "checked",
        "bucket": bucket,
        "scenario_id": scenario_id,
        "processed_count": len(processed_keys),
        "processed_keys": processed_keys,
    }


def _is_scheduled_event(event: dict[str, Any]) -> bool:
    is_http = "httpMethod" in event or "http" in event.get("requestContext", {})
    if is_http:
        return False
    return (
        event.get("source") == "aws.events"
        or event.get("detail-type") == "Scheduled Event"
        or event.get("trigger") == "eventbridge"
    )


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    """AWS Lambda entry point for POST /parse-bulletin and hourly EventBridge checks."""
    if _is_scheduled_event(event):
        try:
            return _handle_scheduled_check(event)
        except Exception as exc:
            print(f"[ERROR] Scheduled bulletin check failed: {exc}")
            return {"status": "error", "error": str(exc)}

    if is_preflight(event):
        return json_response(200, {"ok": True})

    try:
        body = parse_json_body(event)
    except (ValueError, Exception) as exc:
        return json_response(400, {"error": f"Invalid JSON request body: {exc}"})

    bulletin_text = str(body.get("bulletin_text") or "").strip()
    if not bulletin_text:
        return json_response(400, {"error": "'bulletin_text' is required and cannot be empty."})

    scenario_id = str(body.get("scenario_id") or DEFAULT_SCENARIO_ID).strip()

    try:
        result = process_bulletin(bulletin_text, scenario_id)
    except KeyError as exc:
        return json_response(404, {"error": str(exc)})
    except Exception as exc:
        return json_response(
            502,
            {
                "error": f"Failed to parse snow bulletin via Bedrock: {exc}",
                "hint": (
                    "Ensure Amazon Bedrock model access is enabled for amazon.nova-lite-v1:0 "
                    "in BEDROCK_REGION (default us-east-1) and AWS credentials are active."
                ),
            },
        )

    return json_response(200, result)
