"""Simulation: storm detection, closure model, comparison runner."""

from __future__ import annotations

from backend.handlers.default_scenario import build_default_scenario
from simulation.compare import run, summarise, win_rates
from simulation.scenarios import closure_probability, generate, historical
from simulation.snowfall import Storm, find_storms, placeholder_storms, storm_catalogue


def _series(values: list[float], winter: str = "2024-25") -> list[tuple[str, str, float]]:
    return [
        (f"2025-01-{i // 4 + 1:02d}T{(i % 4) * 6:02d}:00:00Z", winter, v)
        for i, v in enumerate(values)
    ]


def test_find_storms_picks_separated_peaks() -> None:
    values = [0.0] * 120
    values[20:24] = [10, 10, 10, 10]  # 40 mm storm
    values[80:82] = [15, 15]  # 30 mm storm, far away
    storms = find_storms(_series(values))
    assert [s.total_mm_we for s in storms] == [40.0, 30.0]


def test_closure_probability_rises_with_snow_and_altitude() -> None:
    assert (
        closure_probability(10, 2000)
        < closure_probability(60, 2000)
        < closure_probability(60, 4000)
    )
    assert closure_probability(150, 4000) > 0.99


def test_generate_is_deterministic_and_labels_synthetic() -> None:
    base = build_default_scenario()
    storm = Storm("2025-02-28T00:00:00Z", "2024-25", 80.0, "era5-land")
    a, b = generate(base, storm, seed=1), generate(base, storm, seed=1)
    assert a.closed_road_ids == b.closed_road_ids and a.closed_road_ids
    assert all(e["synthetic"] for e in a.scenario["edges"])
    assert (
        base["edges"][0]["clearance_hours"]
        == build_default_scenario()["edges"][0]["clearance_hours"]
    )


def test_real_snowfall_catalogue_loads() -> None:
    storms = storm_catalogue(["manali", "lahaul_spiti"])
    assert storms[0].source == "era5-land"
    assert storms[0].total_mm_we > 50


def test_compare_optimised_never_worse_on_access() -> None:
    base = build_default_scenario()
    scenarios = historical(base, placeholder_storms(6), top=6)
    rows = run(scenarios, [2, 3], horizon=48)
    assert "worse 0" in win_rates(rows)
    assert "optimised" in summarise(rows)
