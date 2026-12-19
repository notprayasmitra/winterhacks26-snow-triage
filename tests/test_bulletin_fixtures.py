"""Bulletin fixtures are consistent with the road catalogue and reach the Bedrock prompt."""

import json
from pathlib import Path

from backend.handlers.default_scenario import build_default_scenario
from backend.handlers.parse_bulletin import _build_user_prompt, normalize_updates

FIXTURES = Path(__file__).parent / "fixtures" / "bulletins"


def test_fixture_expectations_use_known_road_ids() -> None:
    ids = {e["id"] for e in build_default_scenario()["edges"]}
    texts = sorted(FIXTURES.glob("*.txt"))
    assert len(texts) >= 3
    for txt in texts:
        exp = json.loads(txt.with_suffix(".expected.json").read_text())
        assert set(exp["blocked"]) | set(exp["open"]) <= ids
        assert "NOT A REAL REPORT" in txt.read_text()


def test_prompt_contains_catalogue_and_bulletin() -> None:
    sc = build_default_scenario()
    text = (FIXTURES / "noisy_mixed.txt").read_text()
    prompt = _build_user_prompt(text, sc)
    assert "R18" in prompt and "Kunzum" in prompt


def test_expected_answers_survive_normalisation() -> None:
    """A perfect model answer passes catalogue validation unchanged."""
    sc = build_default_scenario()
    for txt in sorted(FIXTURES.glob("*.txt")):
        exp = json.loads(txt.with_suffix(".expected.json").read_text())
        raw = {
            "updates": [
                {"road_id": r, "status": "blocked", "clearance_hours": 3} for r in exp["blocked"]
            ]
            + [{"road_id": r, "status": "open", "clearance_hours": 0} for r in exp["open"]]
            + [{"road_id": "R999", "status": "blocked"}]  # hallucinated id must be dropped
        }
        updates, _ = normalize_updates(raw, sc)
        assert {u["road_id"] for u in updates} == set(exp["blocked"]) | set(exp["open"])
