"""Run a single Lambda request with no AWS access. Invoked from contract.test.ts."""

import json
import os
import sys
from contextlib import nullcontext
from unittest.mock import patch

from backend.handlers import parse_bulletin, plan, scenarios

os.environ.pop("SCENARIOS_TABLE", None)
os.environ.pop("BULLETINS_BUCKET", None)

path, method, body = json.load(sys.stdin)
event = {"httpMethod": method, "body": body}
handler = {"/scenarios": scenarios, "/plan": plan, "/parse-bulletin": parse_bulletin}[path]


def extraction(text, scenario):
    assert text == "Rohtang-Gramphu open" and scenario["scenario_id"] == "himachal_dec18"
    return {"updates": [{"road_id": "R8", "status": "open"}]}, "mock"


with (
    patch.object(parse_bulletin, "invoke_bedrock_extractor", extraction),
    (patch.object(plan, "_try_import_optimizer", return_value=None) if "--fallback" in sys.argv else nullcontext()),
):
    response = handler.lambda_handler(event, None)
    print(json.dumps(response))
