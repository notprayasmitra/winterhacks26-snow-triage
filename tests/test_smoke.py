"""Smoke tests: packages import and the region config parses."""

from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]


def test_packages_import() -> None:
    import backend
    import network
    import optimizer
    import simulation

    assert all(m.__doc__ for m in (backend, network, optimizer, simulation))


def test_regions_config() -> None:
    cfg = yaml.safe_load((ROOT / "config" / "regions.yaml").read_text())
    names = {r["name"] for r in cfg["regions"]}
    assert names == {"Kullu", "Lahaul and Spiti", "Kinnaur", "Shimla", "Manali"}
