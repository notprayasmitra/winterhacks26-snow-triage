import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, it, expect } from "vitest";
import {
  access,
  defaults,
  regionBounds,
  regionStats,
  stormScenario,
  type Scenario,
  type Storm,
} from "../src/model";
import { fastPlan, reconnectHours } from "../src/fastplan";
import { closureSource, engineLabel, fallbackPlanWarning, runSummary } from "../src/RunContext";
import type { SavedPlan } from "../src/statewide";

// The committed statewide scenario built by network/from_extract.py from OpenStreetMap.
const s = JSON.parse(
  gunzipSync(
    readFileSync("../data/scenarios/himachal_statewide.json.gz"),
  ).toString(),
) as Scenario;
const c = defaults(s);
describe("statewide OSM scenario", () => {
  it("has real-scale content and is honest about its assumptions", () => {
    expect(s.scenario_id).toBe("himachal_statewide");
    expect(s.edges.length).toBeGreaterThan(15000);
    expect(s.regions).toHaveLength(12);
    expect(s.hospitals.length).toBeGreaterThan(300);
    expect(s.meta?.is_simulated).toBe(true);
    expect(s.meta?.assumptions?.length).toBeGreaterThan(0);
    // Populations are WorldPop estimates, not placeholders.
    expect(
      s.villages.every((v) => (v as { population_source?: string }).population_source === "worldpop_2020_1km"),
    ).toBe(true);
    // Every edge references real nodes; road shapes are lon/lat pairs.
    for (const e of s.edges) {
      expect(s.nodes[e.u] && s.nodes[e.v]).toBeTruthy();
      for (const p of e.path ?? []) expect(p).toHaveLength(2);
    }
  });
  it("serves everyone when all roads are open and splits totals by district", () => {
    expect(access(s, new Set()).affected).toBe(0);
    const closed = new Set(c.closed);
    const state = access(s, closed);
    expect(state.affected).toBeGreaterThan(0);
    const stats = regionStats(s, closed, state.served);
    expect(stats.reduce((n, r) => n + r.blocked, 0)).toBe(
      closed.size - s.edges.filter((e) => closed.has(e.id) && !e.region).length,
    );
    expect(stats.reduce((n, r) => n + r.affected, 0)).toBeLessThanOrEqual(
      state.affected,
    );
    const [l, b, r, t] = regionBounds(s, "kullu")!;
    expect(l < r && b < t).toBe(true);
  });
  it("plans within a few seconds in the browser fallback", () => {
    const start = performance.now();
    const plan = fastPlan(s, c);
    expect(performance.now() - start).toBeLessThan(8000);
    expect(plan.optimized.metrics.full_access_achieved).toBe(true);
  });
});

// The landing scenario: real OSM roads for the districts in config/regions.yaml, default closures from a
// replayed ERA5-Land storm.
const d = JSON.parse(gunzipSync(readFileSync("../data/scenarios/hp_districts.json.gz")).toString()) as Scenario;
const dStorms = JSON.parse(
  gunzipSync(readFileSync("../data/scenarios/hp_districts_storms.json.gz")).toString(),
) as Storm[];
describe("district OSM scenario", () => {
  it("covers the configured districts with a real storm as default", () => {
    expect(d.scenario_id).toBe("hp_districts");
    expect(d.regions?.map((r) => r.id).sort()).toEqual(["kinnaur", "kullu", "lahaul_spiti", "shimla"]);
    expect(d.meta?.default_storm?.end).toBe(dStorms.find((x) => x.closed.length === d.default_closed_road_ids?.length)?.end);
    expect(d.edges.every((e) => e.region)).toBe(true);
  });
  it("storm scenarios keep base clearance times for roads the storm does not close", () => {
    const storm = dStorms[0];
    const st = stormScenario(d, storm, "test");
    expect(defaults(st).closed).toEqual(storm.closed);
    const open = st.edges.find((e) => !(e.id in storm.hours))!;
    expect(open.clearance_hours).toBe(d.edges.find((e) => e.id === open.id)!.clearance_hours);
  });
  it("district crew pools: a district without crews has all its roads deferred", () => {
    const c0 = defaults(d);
    const byRegion = { kullu: 4, shimla: 4, kinnaur: 2, lahaul_spiti: 0 };
    const plan = fastPlan(d, { ...c0, crews: 10, byRegion });
    const lahaul = new Set(d.edges.filter((e) => e.region === "lahaul_spiti" && c0.closed.includes(e.id)).map((e) => e.id));
    for (const k of ["baseline", "optimized"] as const) {
      expect(plan[k].steps.some((t) => lahaul.has(t.road_id))).toBe(false);
      for (const id of lahaul) expect(plan[k].deferred_road_ids).toContain(id);
    }
  });
  it("reports when each village is reconnected", () => {
    const c0 = defaults(d);
    const plan = fastPlan(d, { ...c0, crews: 20 });
    const hours = reconnectHours(d, c0.closed, plan.optimized.steps);
    const served = access(d, new Set(c0.closed)).served;
    for (const v of d.villages.slice(0, 500)) if (served.has(v.node)) expect(hours.get(v.id)).toBe(0);
    const later = [...hours.values()].filter((h) => h > 0);
    expect(later.length).toBeGreaterThan(0);
    expect(Math.max(...later)).toBeLessThanOrEqual(c0.hours);
  });
  it("bundles precomputed Python optimizer plans for every replayed storm", () => {
    const saved = JSON.parse(
      gunzipSync(readFileSync("../data/scenarios/hp_districts_plans.json.gz")).toString(),
    ) as SavedPlan[];
    expect(saved).toHaveLength(dStorms.length);
    for (const storm of dStorms) {
      const match = saved.find((p) => p.storm_end === storm.end);
      expect(match).toBeDefined();
      expect(match!.crews).toBe(20);
      expect(match!.shift_hours).toBe(72);
      expect(match!.plan.meta?.engine).toBe("optimizer");
      expect(match!.plan.optimized.steps.length).toBeGreaterThan(0);
    }
  });
  it("describes the active simulation unambiguously in RunContext", () => {
    const c0 = defaults(d);
    expect(closureSource(d, c0)).toContain("Storm");
    expect(closureSource(d, { ...c0, closed: c0.closed.slice(0, 5) })).toContain("Edited closures");
    expect(engineLabel()).toBe("Not planned yet");
    const saved = JSON.parse(
      gunzipSync(readFileSync("../data/scenarios/hp_districts_plans.json.gz")).toString(),
    ) as SavedPlan[];
    const summary = runSummary(d, { ...c0, crews: 20, hours: 72 }, {
      ...saved[0].plan,
      meta: { ...saved[0].plan.meta, precomputed: true },
    });
    expect(summary).toContain("4 districts (OSM)");
    expect(summary).toContain("20 crews");
    expect(summary).toContain("72 h shift");
    expect(summary).toContain("Python optimizer (precomputed)");
  });
  it("shows the browser fallback warning only when an optimization run used the browser fallback", () => {
    const c0 = defaults(d);
    const saved = JSON.parse(
      gunzipSync(readFileSync("../data/scenarios/hp_districts_plans.json.gz")).toString(),
    ) as SavedPlan[];
    const fallback = fastPlan(d, c0);
    // No simulation run yet or Python optimizer succeeded -> never show fallback alert.
    expect(fallbackPlanWarning(undefined, "Cannot reach the recovery API.")).toBe("");
    expect(fallbackPlanWarning(saved[0].plan, "Cannot reach the recovery API.")).toBe("");
    expect(fallbackPlanWarning(fallback, "")).toBe("");
    // Only show when a run fell back after an API failure and produced a browser_* plan.
    expect(fallbackPlanWarning(fallback, "Cannot reach the recovery API.")).toContain(
      "Showing the browser heuristic instead, not the Python optimizer.",
    );
  });
});
