"""Unit tests for backend AWS Lambda handlers (runs offline with mocked AWS clients)."""

from __future__ import annotations

import json
import os
import unittest
from decimal import Decimal
from io import BytesIO
from pathlib import Path
from typing import Any
from unittest.mock import patch

import yaml

from backend.handlers.common import from_dynamodb, to_dynamodb
from backend.handlers.default_scenario import DEFAULT_CLOSED_ROAD_IDS, build_default_scenario
from backend.handlers.parse_bulletin import extract_json_payload
from backend.handlers.parse_bulletin import lambda_handler as parse_bulletin_handler
from backend.handlers.plan import lambda_handler as plan_handler
from backend.handlers.scenarios import lambda_handler as scenarios_handler

ROOT = Path(__file__).resolve().parents[1]


class _FakeDynamoTable:
    """In-memory mock of boto3 DynamoDB Table."""

    def __init__(self) -> None:
        self.items: dict[str, dict[str, Any]] = {}

    def get_item(self, Key: dict[str, Any]) -> dict[str, Any]:
        item = self.items.get(Key["scenario_id"])
        return {"Item": item} if item else {}

    def put_item(self, Item: dict[str, Any]) -> dict[str, Any]:
        self.items[Item["scenario_id"]] = Item
        return {"ResponseMetadata": {"HTTPStatusCode": 200}}

    def scan(self, **kwargs: Any) -> dict[str, Any]:
        return {"Items": list(self.items.values())}


class _FakeS3Client:
    """In-memory mock of boto3 S3 client."""

    def __init__(self) -> None:
        self.objects: dict[tuple[str, str], bytes] = {}

    def put_object(self, Bucket: str, Key: str, Body: bytes, **kwargs: Any) -> dict[str, Any]:
        self.objects[(Bucket, Key)] = Body
        return {"ETag": '"fake-etag"'}

    def list_objects_v2(self, Bucket: str, Prefix: str = "") -> dict[str, Any]:
        contents = [
            {"Key": key}
            for (bucket, key) in self.objects
            if bucket == Bucket and key.startswith(Prefix)
        ]
        return {"Contents": contents}

    def get_object(self, Bucket: str, Key: str) -> dict[str, Any]:
        return {"Body": BytesIO(self.objects[(Bucket, Key)])}

    def copy_object(self, Bucket: str, CopySource: dict[str, str], Key: str) -> dict[str, Any]:
        src = (CopySource["Bucket"], CopySource["Key"])
        self.objects[(Bucket, Key)] = self.objects[src]
        return {}

    def delete_object(self, Bucket: str, Key: str) -> dict[str, Any]:
        self.objects.pop((Bucket, Key), None)
        return {}


class _FakeBedrockClient:
    """Mock Bedrock Runtime client returning Nova Lite converse payload."""

    def __init__(self, reply_text: str) -> None:
        self.reply_text = reply_text
        self.calls: list[dict[str, Any]] = []

    def converse(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(kwargs)
        return {"output": {"message": {"content": [{"text": self.reply_text}]}}}


class BackendHandlerTests(unittest.TestCase):
    def test_dynamodb_decimal_roundtrip(self) -> None:
        raw = {"lon": 77.1892, "nested": [{"hours": 2.5, "ok": True, "pop": 4500}]}
        encoded = to_dynamodb(raw)
        self.assertIsInstance(encoded["lon"], Decimal)
        self.assertIs(encoded["nested"][0]["ok"], True)
        decoded = from_dynamodb(encoded)
        self.assertEqual(decoded, raw)

    def test_default_scenario_has_all_15_closed_roads(self) -> None:
        scenario = build_default_scenario()
        edge_ids = {e["id"] for e in scenario["edges"]}
        self.assertTrue(set(DEFAULT_CLOSED_ROAD_IDS).issubset(edge_ids))
        self.assertEqual(len(DEFAULT_CLOSED_ROAD_IDS), 15)

    def test_plan_endpoint_contract_and_optimization_gain(self) -> None:
        event = {
            "httpMethod": "POST",
            "body": json.dumps(
                {
                    "scenario_id": "himachal_dec18",
                    "closed_road_ids": DEFAULT_CLOSED_ROAD_IDS,
                    "crews": 3,
                    "shift_hours": 24,
                }
            ),
        }
        resp = plan_handler(event, None)
        self.assertEqual(resp["statusCode"], 200)
        self.assertEqual(resp["headers"]["Access-Control-Allow-Origin"], "*")

        body = json.loads(resp["body"])
        self.assertIn("baseline", body)
        self.assertIn("optimized", body)

        base_steps = body["baseline"]["steps"]
        opt_steps = body["optimized"]["steps"]
        self.assertEqual(base_steps[0]["road_id"], "R8")
        self.assertEqual(base_steps[0]["newly_connected_pop"], 0)
        self.assertEqual(opt_steps[0]["road_id"], "R11")
        self.assertEqual(opt_steps[0]["newly_connected_pop"], 4500)
        self.assertEqual(opt_steps[0]["cumulative_connected_pop"], 23000)

        base_metrics = body["baseline"]["metrics"]
        opt_metrics = body["optimized"]["metrics"]
        self.assertGreater(
            opt_metrics["total_reconnected_pop"], base_metrics["total_reconnected_pop"]
        )
        self.assertLessEqual(
            opt_metrics["time_to_full_access_hrs"], base_metrics["time_to_full_access_hrs"]
        )
        self.assertLess(opt_metrics["total_crew_hours"], base_metrics["total_crew_hours"])

    def test_plan_duration_overrides_are_scoped_and_validated(self) -> None:
        saved = build_default_scenario()
        body = {"closed_road_ids": ["R12"], "crews": 3}
        with patch("backend.handlers.plan.load_scenario_or_default", return_value=(saved, "test")):
            for invalid in (
                [],
                {"missing": 2},
                {"R12": 0},
                {"R12": True},
                {"R12": "4"},
                {"R12": 169},
            ):
                resp = plan_handler({"body": {**body, "clearance_hours_by_road": invalid}}, None)
                self.assertEqual(resp["statusCode"], 400)
            resp = plan_handler({"body": {**body, "clearance_hours_by_road": {"R12": 7.5}}}, None)
            edited = json.loads(resp["body"])
            self.assertEqual(edited["optimized"]["steps"][0]["end_hour"], 7.5)
            self.assertEqual(edited["meta"]["clearance_hours_by_road"], {"R12": 7.5})
            original = json.loads(plan_handler({"body": body}, None)["body"])
            self.assertEqual(original["optimized"]["steps"][0]["end_hour"], 2)
            self.assertNotIn("clearance_hours_by_road", original["meta"])

    def test_plan_validation_and_empty_closures(self) -> None:
        bad_resp = plan_handler(
            {"httpMethod": "POST", "body": json.dumps({"crews": 0})},
            None,
        )
        self.assertEqual(bad_resp["statusCode"], 400)

        empty_resp = plan_handler(
            {"httpMethod": "POST", "body": json.dumps({"closed_road_ids": [], "crews": 2})},
            None,
        )
        self.assertEqual(empty_resp["statusCode"], 200)
        empty_body = json.loads(empty_resp["body"])
        self.assertEqual(empty_body["optimized"]["steps"], [])
        self.assertEqual(empty_body["optimized"]["metrics"]["total_crew_hours"], 0)

    def test_scenarios_auto_seeds_dynamodb(self) -> None:
        fake_table = _FakeDynamoTable()
        with patch("backend.handlers.scenarios.get_scenarios_table", return_value=fake_table):
            first = scenarios_handler({"httpMethod": "GET"}, None)
            self.assertEqual(first["statusCode"], 200)
            first_body = json.loads(first["body"])
            self.assertTrue(first_body["seeded"])
            self.assertEqual(first_body["count"], 1)
            self.assertEqual(first_body["scenarios"][0]["scenario_id"], "himachal_dec18")

            second = scenarios_handler(
                {"httpMethod": "GET", "queryStringParameters": {"scenario_id": "himachal_dec18"}},
                None,
            )
            self.assertEqual(second["statusCode"], 200)
            second_body = json.loads(second["body"])
            self.assertFalse(second_body["seeded"])
            self.assertEqual(second_body["scenario"]["scenario_id"], "himachal_dec18")

    def test_extract_json_payload_strips_markdown_fences(self) -> None:
        text = 'Here is the extracted JSON:\n```json\n{"updates": [{"road_id": "R8", "status": "blocked", "clearance_hours": 8}], "summary": "Rohtang blocked"}\n```'
        parsed = extract_json_payload(text)
        self.assertEqual(parsed["updates"][0]["road_id"], "R8")

    def test_parse_bulletin_archives_s3_invokes_bedrock_and_updates_dynamodb(self) -> None:
        fake_table = _FakeDynamoTable()
        fake_table.put_item(to_dynamodb(build_default_scenario()))
        fake_s3 = _FakeS3Client()
        bedrock_reply = json.dumps(
            {
                "updates": [
                    {
                        "road_id": "R8",
                        "status": "blocked",
                        "clearance_hours": 10,
                        "reason": "Heavy snowdrift near Rohtang crest",
                    },
                    {
                        "road_id": "R3",
                        "status": "open",
                        "clearance_hours": 0,
                        "reason": "Cleared for morning traffic",
                    },
                    {
                        "road_id": "UNKNOWN_ID",
                        "status": "blocked",
                        "clearance_hours": 5,
                    },
                ],
                "summary": "Rohtang remains blocked for 10h; Palchan-Kothi reopened.",
            }
        )
        fake_bedrock = _FakeBedrockClient(bedrock_reply)

        with (
            patch.dict(
                os.environ,
                {
                    "BULLETINS_BUCKET": "snow-closure-bulletins-test",
                    "BEDROCK_MODEL_ID": "amazon.nova-lite-v1:0",
                },
            ),
            patch("backend.handlers.common.get_scenarios_table", return_value=fake_table),
            patch("backend.handlers.parse_bulletin.get_scenarios_table", return_value=fake_table),
            patch("backend.handlers.parse_bulletin.get_s3_client", return_value=fake_s3),
            patch("backend.handlers.parse_bulletin.get_bedrock_client", return_value=fake_bedrock),
        ):
            event = {
                "httpMethod": "POST",
                "body": json.dumps(
                    {
                        "scenario_id": "himachal_dec18",
                        "bulletin_text": "HPSDMA SEOC: Rohtang-Gramphu blocked (10h); Palchan-Kothi reopened.",
                    }
                ),
            }
            resp = parse_bulletin_handler(event, None)
            self.assertEqual(resp["statusCode"], 200)
            body = json.loads(resp["body"])
            self.assertTrue(body["dynamodb_updated"])
            self.assertEqual(body["model_id"], "amazon.nova-lite-v1:0")
            self.assertEqual(len(body["updates"]), 2)  # unknown road_id filtered out
            self.assertIn("R8", body["closed_road_ids"])
            self.assertNotIn("R3", body["closed_road_ids"])
            self.assertEqual(len(fake_s3.objects), 1)
            self.assertEqual(fake_bedrock.calls[0]["modelId"], "amazon.nova-lite-v1:0")

    def test_parse_bulletin_eventbridge_hourly_inbox_check(self) -> None:
        fake_table = _FakeDynamoTable()
        fake_table.put_item(to_dynamodb(build_default_scenario()))
        fake_s3 = _FakeS3Client()
        fake_s3.put_object(
            Bucket="snow-closure-bulletins-test",
            Key="inbox/seoc_0600.txt",
            Body=b"Gondhla-Keylong stretch cleared and open.",
        )
        fake_bedrock = _FakeBedrockClient(
            json.dumps(
                {
                    "updates": [
                        {
                            "road_id": "R11",
                            "status": "open",
                            "clearance_hours": 0,
                            "reason": "Cleared by BRO",
                        }
                    ],
                    "summary": "Gondhla-Keylong reopened.",
                }
            )
        )

        with (
            patch.dict(os.environ, {"BULLETINS_BUCKET": "snow-closure-bulletins-test"}),
            patch("backend.handlers.common.get_scenarios_table", return_value=fake_table),
            patch("backend.handlers.parse_bulletin.get_scenarios_table", return_value=fake_table),
            patch("backend.handlers.parse_bulletin.get_s3_client", return_value=fake_s3),
            patch("backend.handlers.parse_bulletin.get_bedrock_client", return_value=fake_bedrock),
        ):
            scheduled_event = {
                "source": "aws.events",
                "detail-type": "Scheduled Event",
                "detail": {"scenario_id": "himachal_dec18"},
            }
            result = parse_bulletin_handler(scheduled_event, None)
            self.assertEqual(result["status"], "checked")
            self.assertEqual(result["processed_count"], 1)
            self.assertIn(
                ("snow-closure-bulletins-test", "processed/seoc_0600.txt"), fake_s3.objects
            )
            self.assertNotIn(
                ("snow-closure-bulletins-test", "inbox/seoc_0600.txt"), fake_s3.objects
            )

    def test_sam_template_yaml_parses_with_cfn_tags(self) -> None:
        class _CfnLoader(yaml.SafeLoader):
            pass

        def _make_cfn_ctor(tag_name: str) -> Any:
            def _ctor(loader: yaml.SafeLoader, node: yaml.ScalarNode) -> dict[str, str]:
                return {tag_name: loader.construct_scalar(node)}

            return _ctor

        for tag in ("!Ref", "!Sub", "!GetAtt", "!If", "!Equals", "!Not"):
            _CfnLoader.add_constructor(tag, _make_cfn_ctor(tag))

        tpl = yaml.load((ROOT / "backend" / "template.yaml").read_text(), Loader=_CfnLoader)
        resources = tpl["Resources"]
        self.assertIn("SnowTriageApi", resources)
        self.assertIn("SnowRecoveryScenariosTable", resources)
        self.assertIn("SnowClosureBulletinsBucket", resources)
        self.assertIn("PlanFunction", resources)
        self.assertIn("ScenariosFunction", resources)
        self.assertIn("ParseBulletinFunction", resources)
        self.assertIn(
            "HourlyBulletinCheck", resources["ParseBulletinFunction"]["Properties"]["Events"]
        )

    def test_plan_delegates_to_external_optimizer_when_present(self) -> None:
        mocked_plan = {
            "baseline": {
                "steps": [],
                "metrics": {
                    "total_reconnected_pop": 1,
                    "time_to_full_access_hrs": 1,
                    "total_crew_hours": 1,
                },
            },
            "optimized": {
                "steps": [],
                "metrics": {
                    "total_reconnected_pop": 2,
                    "time_to_full_access_hrs": 1,
                    "total_crew_hours": 1,
                },
            },
        }

        def fake_run_plan(
            scenario: dict[str, Any],
            closed_road_ids: list[str],
            crews: int,
            shift_hours: float,
        ) -> dict[str, Any]:
            self.assertEqual(scenario["scenario_id"], "himachal_dec18")
            self.assertEqual(crews, 4)
            return mocked_plan

        import optimizer

        with patch.object(optimizer, "run_plan", fake_run_plan, create=True):
            resp = plan_handler(
                {
                    "httpMethod": "POST",
                    "body": json.dumps({"crews": 4, "closed_road_ids": ["R11"]}),
                },
                None,
            )
        self.assertEqual(resp["statusCode"], 200)
        body = json.loads(resp["body"])
        self.assertEqual(body["meta"]["engine"], "optimizer")
        self.assertEqual(body["optimized"]["metrics"]["total_reconnected_pop"], 2)


if __name__ == "__main__":
    unittest.main()
