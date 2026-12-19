"""Pure-Python helpers of the Earth Engine export (no Earth Engine needed)."""

import itertools
import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

from gee.export_snowfall import block_starts, month_chunks, parse_step, winter_bounds, winter_of

ROOT = Path(__file__).resolve().parents[1]


def test_parse_step() -> None:
    assert parse_step("6h") == 6
    with pytest.raises(ValueError):
        parse_step("5h")


def test_winter_bounds_and_blocks() -> None:
    s, e = winter_bounds("2023-24")
    assert (s.month, e.month, e.year) == (11, 4, 2024)
    assert len(block_starts(s, e, 6)) == 152 * 4  # 2023-24 has a leap day
    assert len(block_starts(*winter_bounds("2024-25"), 6)) == 151 * 4


def test_month_chunks_cover_range_exactly() -> None:
    s, e = winter_bounds("2024-25")
    chunks = month_chunks(s, e)
    assert len(chunks) == 5
    assert chunks[0][0] == s and chunks[-1][1] == e
    assert all(a[1] == b[0] for a, b in itertools.pairwise(chunks))


def test_winter_of() -> None:
    assert winter_of(datetime(2024, 1, 5, tzinfo=UTC)) == "2023-24"
    assert winter_of(datetime(2023, 11, 5, tzinfo=UTC)) == "2023-24"


def test_masks_are_closed_polygons() -> None:
    import yaml

    cfg = yaml.safe_load((ROOT / "config" / "regions.yaml").read_text())
    for r in cfg["regions"]:
        gj = json.loads((ROOT / "data" / "regions" / r["mask"]).read_text())
        ring = gj["features"][0]["geometry"]["coordinates"][0]
        assert ring[0] == ring[-1] and len(ring) >= 4
        assert gj["features"][0]["properties"]["approximate"] is True
