"""Baseline vs optimised clearance across simulated and historical-storm scenarios.

Usage: ``uv run python -m simulation.compare [--random 200] [--horizon 72] [--crews 2 3 5] [--plot]``

Writes ``data/processed/comparison.csv`` (one row per scenario x crews x strategy) and prints a summary table.
With ``--plot`` it also writes ``docs/img/comparison.png`` (needs the ``plot`` extra).
"""

from __future__ import annotations

import argparse
import csv
import statistics
from collections import defaultdict
from pathlib import Path
from typing import Any

from backend.handlers.default_scenario import build_default_scenario
from optimizer import plan_one

from .scenarios import ClosureScenario, historical, random_scenarios
from .snowfall import storm_catalogue

ROOT = Path(__file__).resolve().parents[1]
OUT_CSV = ROOT / "data" / "processed" / "comparison.csv"
STRATEGIES = {  # label -> (strategy, baseline mode)
    "baseline: report order": ("baseline", "report_order"),
    "baseline: highway first": ("baseline", "highway_class"),
    "optimised": ("optimized", "highway_class"),
}
METRICS = [
    ("access_auc_pct", "Access over time (% of max)", True),
    ("mean_hours_to_hospital", "Mean hours to hospital", False),
    ("time_to_full_access_hrs", "Hours to full access", False),
    ("total_crew_hours", "Crew-hours used", False),
]


def run(
    scenarios: list[ClosureScenario], crews_list: list[int], horizon: float
) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for cs in scenarios:
        if not cs.closed_road_ids:
            continue
        for crews in crews_list:
            for label, (strategy, mode) in STRATEGIES.items():
                plan = plan_one(cs.scenario, cs.closed_road_ids, crews, horizon, strategy, mode)
                m = plan["metrics"]
                rows.append(
                    {
                        "scenario": cs.name,
                        "kind": "historical" if cs.name.startswith("historical") else "random",
                        "storm_mm_we_72h": cs.storm.total_mm_we,
                        "closed_roads": len(cs.closed_road_ids),
                        "crews": crews,
                        "strategy": label,
                        **{k: m[k] for k, _, _ in METRICS},
                        "pop_hours_without_access": m["pop_hours_without_access"],
                        "full_access_achieved": m["full_access_achieved"],
                        "timeline": plan["timeline"],
                    }
                )
    return rows


def summarise(rows: list[dict[str, Any]]) -> str:
    groups: dict[tuple[str, int, str], list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        groups[(r["kind"], r["crews"], r["strategy"])].append(r)
    header = (
        "| scenarios | crews | strategy | "
        + " | ".join(t for _, t, _ in METRICS)
        + " | full access |"
    )
    lines = [header, "|" + "---|" * (len(METRICS) + 4)]
    for (kind, crews, label), rs in sorted(
        groups.items(), key=lambda kv: (kv[0][0], kv[0][1], list(STRATEGIES).index(kv[0][2]))
    ):
        cells = [f"{statistics.mean(float(r[k]) for r in rs):.1f}" for k, _, _ in METRICS]
        full = 100 * sum(r["full_access_achieved"] for r in rs) / len(rs)
        lines.append(
            f"| {kind} (n={len(rs)}) | {crews} | {label} | "
            + " | ".join(cells)
            + f" | {full:.0f}% |"
        )
    return "\n".join(lines)


def win_rates(rows: list[dict[str, Any]]) -> str:
    """How often the optimised plan beats each baseline on access-over-time, per scenario and crew count."""
    index = {(r["scenario"], r["crews"], r["strategy"]): r for r in rows}
    out = []
    for label in [s for s in STRATEGIES if s != "optimised"]:
        better = worse = tie = 0
        for (sc, crews, strat), r in index.items():
            if strat != "optimised":
                continue
            b = index[(sc, crews, label)]["access_auc_pct"]
            o = r["access_auc_pct"]
            better += o > b + 1e-6
            worse += o < b - 1e-6
            tie += abs(o - b) <= 1e-6
        out.append(f"optimised vs {label}: better {better}, tie {tie}, worse {worse}")
    return "\n".join(out)


def write_csv(rows: list[dict[str, Any]]) -> None:
    OUT_CSV.parent.mkdir(parents=True, exist_ok=True)
    fields = [k for k in rows[0] if k != "timeline"]
    with OUT_CSV.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--random", type=int, default=200, help="number of random scenarios")
    ap.add_argument("--historical", type=int, default=12, help="number of largest real storms")
    ap.add_argument("--horizon", type=float, default=72, help="planning horizon in hours")
    ap.add_argument("--crews", type=int, nargs="*", default=[2, 3, 5])
    ap.add_argument(
        "--regions",
        nargs="*",
        default=["manali", "lahaul_spiti"],
        help="snowfall series to average",
    )
    ap.add_argument("--plot", action="store_true")
    args = ap.parse_args()

    base = build_default_scenario()
    storms = storm_catalogue(args.regions)
    scenarios = historical(base, storms, args.historical) + random_scenarios(
        base, storms, args.random
    )
    rows = run(scenarios, args.crews, args.horizon)
    write_csv(rows)

    src = storms[0].source if storms else "none"
    print(
        f"Network: {base['scenario_id']} ({len(base['edges'])} roads). Storms: {len(storms)} from {src} "
        f"({', '.join(args.regions)}). Horizon {args.horizon:g} h."
    )
    print("Closures, clearance times, crews and populations are SIMULATED assumptions.\n")
    print(summarise(rows))
    print()
    print(win_rates(rows))
    print(f"\nrows -> {OUT_CSV.relative_to(ROOT)}")
    if args.plot:
        from .plot import plot_comparison

        print("plot ->", plot_comparison(rows, args.horizon).relative_to(ROOT))


if __name__ == "__main__":
    main()
