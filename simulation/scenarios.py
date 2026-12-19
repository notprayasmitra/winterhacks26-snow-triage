"""Closure scenarios driven by storm size and road altitude.

EVERYTHING here is a modelling ASSUMPTION, not observed data:
* Orographic factor: snow at a road scales with altitude, ``f = clip(1 + (elev - 2500) / 1500, 0.3, 2.5)``.
* Closure probability: logistic in local snow, ``p = 1 / (1 + exp(-(S * f - 30) / 10))`` with S the 72 h storm
  total in mm w.e. (so ~30 cm of local fresh snow gives a 50 % chance of closure).
* Clearance time: ``0.5 + length_km * local_snow_cm / 120`` hours, times U(0.8, 1.25) noise, capped at 48 h.
"""

from __future__ import annotations

import copy
import math
import random
from dataclasses import dataclass
from typing import Any

from .snowfall import Storm

DEFAULT_ELEVATION_M = 2500.0


@dataclass(frozen=True)
class ClosureScenario:
    name: str
    storm: Storm
    scenario: dict[str, Any]  # network with updated clearance_hours
    closed_road_ids: list[str]  # in simulated "report" order
    seed: int


def orographic_factor(elev_m: float) -> float:
    return min(2.5, max(0.3, 1 + (elev_m - 2500) / 1500))


def closure_probability(storm_mm: float, elev_m: float) -> float:
    local = storm_mm * orographic_factor(elev_m)
    return 1 / (1 + math.exp(-(local - 30) / 10))


def clearance_hours(storm_mm: float, elev_m: float, length_m: float, rng: random.Random) -> float:
    local_cm = storm_mm * orographic_factor(elev_m)  # 1 mm w.e. ~ 1 cm fresh snow (assumption)
    hours = (0.5 + (length_m / 1000) * local_cm / 120) * rng.uniform(0.8, 1.25)
    return round(min(48.0, hours), 1)


def generate(base: dict[str, Any], storm: Storm, seed: int, name: str = "") -> ClosureScenario:
    rng = random.Random(seed)
    sc = copy.deepcopy(base)
    closed: list[str] = []
    for edge in sc["edges"]:
        elev = float(edge.get("elevation_m") or DEFAULT_ELEVATION_M)
        edge["clearance_hours"] = clearance_hours(
            storm.total_mm_we, elev, float(edge.get("length_m") or 1000), rng
        )
        edge["synthetic"] = True
        if rng.random() < closure_probability(storm.total_mm_we, elev):
            closed.append(edge["id"])
    rng.shuffle(closed)  # reports list closures in no useful order
    sc["scenario_id"] = name or f"{base.get('scenario_id', 'scenario')}-{storm.end_utc}-{seed}"
    return ClosureScenario(sc["scenario_id"], storm, sc, closed, seed)


def historical(base: dict[str, Any], storms: list[Storm], top: int = 12) -> list[ClosureScenario]:
    """One scenario per real storm (ERA5-Land 72 h total); closures and clearance times are simulated."""
    return [
        generate(base, s, seed=1000 + i, name=f"historical-{s.end_utc[:10]}")
        for i, s in enumerate(storms[:top])
    ]


def random_scenarios(
    base: dict[str, Any], storms: list[Storm], n: int, seed: int = 7
) -> list[ClosureScenario]:
    """Storm sizes resampled from the catalogue with +/-30 % jitter."""
    rng = random.Random(seed)
    out = []
    for i in range(n):
        s = rng.choice(storms)
        jittered = Storm(
            s.end_utc, s.winter, round(s.total_mm_we * rng.uniform(0.7, 1.3), 1), s.source
        )
        out.append(generate(base, jittered, seed=seed * 10_000 + i, name=f"random-{i:03d}"))
    return out
