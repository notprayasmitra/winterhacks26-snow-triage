"""Score the Bedrock closure extractor against tests/fixtures/bulletins (needs AWS credentials + model access).

Usage: ``AWS_PROFILE=... uv run --extra aws python scripts/eval_bulletins.py``
Calls Bedrock directly (no S3/DynamoDB writes) and prints precision/recall per bulletin.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.handlers.default_scenario import build_default_scenario  # noqa: E402
from backend.handlers.parse_bulletin import invoke_bedrock_extractor, normalize_updates  # noqa: E402

FIXTURES = ROOT / "tests" / "fixtures" / "bulletins"


def main() -> None:
    scenario = build_default_scenario()
    tp = fp = fn = 0
    for txt in sorted(FIXTURES.glob("*.txt")):
        expected = json.loads(txt.with_suffix(".expected.json").read_text())
        truth = {(r, "blocked") for r in expected["blocked"]} | {
            (r, "open") for r in expected["open"]
        }
        raw, model = invoke_bedrock_extractor(txt.read_text(), scenario)
        updates, _summary = normalize_updates(raw, scenario)
        got = {(u["road_id"], u["status"]) for u in updates}
        tp += len(got & truth)
        fp += len(got - truth)
        fn += len(truth - got)
        print(
            f"{txt.stem} [{model}]: correct {sorted(got & truth)}; extra {sorted(got - truth)}; missed {sorted(truth - got)}"
        )
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    print(f"\nprecision {precision:.2f}  recall {recall:.2f}  (tp={tp}, fp={fp}, fn={fn})")


if __name__ == "__main__":
    main()
