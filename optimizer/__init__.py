"""Road-clearance optimiser: pure Python, no AWS imports.

``run_plan(scenario, closed_road_ids, crews, shift_hours)`` returns a baseline plan and an optimised plan with
steps, metrics and an access timeline. See ``optimizer/planner.py``.
"""

from .planner import plan_one, run_plan

__all__ = ["plan_one", "run_plan"]
