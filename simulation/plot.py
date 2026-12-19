"""Comparison figure for the writeup (matplotlib, light theme, static PNG)."""

from __future__ import annotations

import statistics
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "img" / "comparison.png"

# Categorical slots 1-3 of the validated reference palette (light). Fixed per strategy, never cycled.
COLORS = {
    "optimised": "#257de0",
    "baseline: highway first": "#f47230",
    "baseline: report order": "#00b894",
}
TEXT, MUTED, GRID = "#1f1f1f", "#6b6b6b", "#e6e6e6"


def _step_value(timeline: list[dict[str, Any]], hour: float) -> float:
    val = timeline[0]["connected_pop"]
    for p in timeline:
        if p["hour"] <= hour:
            val = p["connected_pop"]
        else:
            break
    return val


def plot_comparison(rows: list[dict[str, Any]], horizon: float, crews: int = 3) -> Path:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    hours = list(range(int(horizon) + 1))
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12, 4.8), gridspec_kw={"width_ratios": [1.5, 1]})
    for ax in (ax1, ax2):
        ax.spines[["top", "right"]].set_visible(False)
        ax.spines[["left", "bottom"]].set_color(GRID)
        ax.tick_params(colors=MUTED, labelsize=9)
        ax.grid(axis="y", color=GRID, linewidth=0.8)
        ax.set_axisbelow(True)

    # (a) people with access over time, mean over all scenarios, fixed crew count
    n = 0
    for label, color in COLORS.items():
        rs = [r for r in rows if r["strategy"] == label and r["crews"] == crews]
        n = len(rs)
        mean = [statistics.mean(_step_value(r["timeline"], h) for r in rs) / 1000 for h in hours]
        ax1.plot(hours, mean, color=color, linewidth=2, drawstyle="steps-post")
        ax1.annotate(
            label,
            (hours[-1], mean[-1]),
            xytext=(6, 0),
            textcoords="offset points",
            va="center",
            fontsize=9,
            color=TEXT,
        )
    ax1.set_xlim(0, horizon)
    ax1.set_xlabel("Hours after the storm", color=MUTED, fontsize=9)
    ax1.set_ylabel("People with hospital + supply access (thousands)", color=MUTED, fontsize=9)
    ax1.set_title(
        f"Access restored over time ({crews} crews, mean of {n} scenarios)",
        loc="left",
        fontsize=11,
        color=TEXT,
    )

    # (b) mean hours to reach a hospital, by crew count
    crews_list = sorted({r["crews"] for r in rows})
    groups: dict[tuple[str, int], list[float]] = defaultdict(list)
    for r in rows:
        groups[(r["strategy"], r["crews"])].append(float(r["mean_hours_to_hospital"]))
    width = 0.26
    top = max(statistics.mean(v) for v in groups.values())
    ax2.set_ylim(0, top * 1.4)  # headroom so the legend never covers bars or labels
    for i, (label, color) in enumerate(COLORS.items()):
        xs = [c_i + (i - 1) * (width + 0.02) for c_i in range(len(crews_list))]
        vals = [statistics.mean(groups[(label, c)]) for c in crews_list]
        ax2.bar(xs, vals, width=width, color=color, label=label)
        for x, v in zip(xs, vals, strict=True):
            ax2.text(x, v + 0.8, f"{v:.0f}", ha="center", fontsize=8, color=TEXT)
    ax2.set_xticks(range(len(crews_list)), [f"{c} crews" for c in crews_list])
    ax2.set_ylabel("Mean hours until a cut-off village reaches a hospital", color=MUTED, fontsize=9)
    ax2.set_title("Time to hospital access (lower is better)", loc="left", fontsize=11, color=TEXT)
    ax2.legend(frameon=False, fontsize=8, labelcolor=TEXT, loc="upper right")

    fig.text(
        0.01,
        0.01,
        "SIMULATED: closures, clearance times, crews and populations are modelling assumptions. "
        "Storm sizes from ERA5-Land reanalysis (2023-26). Network: himachal_dec18 (22 roads).",
        fontsize=7.5,
        color=MUTED,
    )
    fig.tight_layout(rect=(0, 0.04, 0.93, 1))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(OUT, dpi=150, facecolor="white")
    plt.close(fig)
    return OUT
