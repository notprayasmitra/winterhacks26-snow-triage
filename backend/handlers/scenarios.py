"""GET /scenarios Lambda handler — reads and auto-seeds Himachal scenarios in DynamoDB."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from .common import (
    DEFAULT_SCENARIO_ID,
    from_dynamodb,
    get_scenarios_table,
    is_preflight,
    json_response,
    to_dynamodb,
)
from .default_scenario import build_default_scenario


def _seed_default_scenario(table: Any) -> dict[str, Any]:
    """Write the built-in default scenario into DynamoDB and return the clean dict."""
    scenario = build_default_scenario()
    scenario["updated_at"] = datetime.now(UTC).isoformat(timespec="seconds")
    table.put_item(Item=to_dynamodb(scenario))
    return scenario


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    """AWS Lambda entry point for GET /scenarios."""
    if is_preflight(event):
        return json_response(200, {"ok": True})

    query_params = event.get("queryStringParameters") or {}
    requested_id = (
        str(query_params.get("scenario_id")).strip()
        if isinstance(query_params, dict) and query_params.get("scenario_id")
        else None
    )

    table = get_scenarios_table()
    if table is None:
        fallback = build_default_scenario()
        if requested_id and requested_id != DEFAULT_SCENARIO_ID:
            return json_response(404, {"error": f"Scenario '{requested_id}' not found."})
        payload: dict[str, Any] = {
            "scenarios": [fallback],
            "default_scenario_id": DEFAULT_SCENARIO_ID,
            "count": 1,
            "seeded": False,
            "source": "builtin_fallback",
        }
        if requested_id:
            payload["scenario"] = fallback
        return json_response(200, payload)

    try:
        if requested_id:
            resp = table.get_item(Key={"scenario_id": requested_id})
            item = resp.get("Item")
            seeded = False
            if not item and requested_id == DEFAULT_SCENARIO_ID:
                item = _seed_default_scenario(table)
                seeded = True
            if not item:
                return json_response(
                    404,
                    {"error": f"Scenario '{requested_id}' not found in DynamoDB."},
                )
            scenario = from_dynamodb(item)
            return json_response(
                200,
                {
                    "scenario": scenario,
                    "scenarios": [scenario],
                    "default_scenario_id": DEFAULT_SCENARIO_ID,
                    "count": 1,
                    "seeded": seeded,
                    "source": "dynamodb",
                },
            )

        # Scan all saved scenarios (small hackathon table; handle pagination cleanly).
        items: list[dict[str, Any]] = []
        scan_kwargs: dict[str, Any] = {}
        while True:
            resp = table.scan(**scan_kwargs)
            items.extend(resp.get("Items", []))
            last_key = resp.get("LastEvaluatedKey")
            if not last_key:
                break
            scan_kwargs["ExclusiveStartKey"] = last_key

        seeded = False
        if not items:
            items = [_seed_default_scenario(table)]
            seeded = True

        scenarios = [from_dynamodb(item) for item in items]
        scenarios.sort(
            key=lambda s: (s.get("scenario_id") != DEFAULT_SCENARIO_ID, s.get("scenario_id", ""))
        )

        return json_response(
            200,
            {
                "scenarios": scenarios,
                "default_scenario_id": DEFAULT_SCENARIO_ID,
                "count": len(scenarios),
                "seeded": seeded,
                "source": "dynamodb",
            },
        )
    except Exception as exc:
        print(f"[WARN] DynamoDB scenarios error, returning built-in fallback: {exc}")
        fallback = build_default_scenario()
        if requested_id and requested_id != DEFAULT_SCENARIO_ID:
            return json_response(
                502,
                {"error": f"Failed to read scenario '{requested_id}' from DynamoDB: {exc}"},
            )
        return json_response(
            200,
            {
                "scenarios": [fallback],
                "default_scenario_id": DEFAULT_SCENARIO_ID,
                "count": 1,
                "seeded": False,
                "source": "builtin_fallback",
                "warning": f"DynamoDB unavailable ({exc}); serving built-in scenario.",
            },
        )
