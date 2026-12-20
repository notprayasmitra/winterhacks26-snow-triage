import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, it, expect } from 'vitest'
import { access, defaults, filterRoads, randomRoads, regionBounds, regionStats, type Scenario } from '../src/model'
import { fastPlan } from '../src/fastplan'
import { demo } from '../src/demo'

// Large-network behaviour on the real 4-district OSM network (data/scenarios/hp_districts.json.gz).
const s = JSON.parse(gunzipSync(readFileSync('../data/scenarios/hp_districts.json.gz')).toString()) as Scenario
const c = defaults(s)
describe('large network: regions and road lists', () => {
  it('has unique road ids, valid endpoints and serves everyone with all roads open', () => {
    expect(s.edges.length).toBeGreaterThan(4000)
    expect(c.closed.length).toBeGreaterThan(500)
    expect(new Set(s.edges.map((e) => e.id)).size).toBe(s.edges.length)
    for (const e of s.edges) expect(s.nodes[e.u] && s.nodes[e.v]).toBeTruthy()
    expect(access(s, new Set()).affected).toBe(0)
  })
  it('splits totals across districts', () => {
    const closed = new Set(c.closed)
    const state = access(s, closed)
    const stats = regionStats(s, closed, state.served)
    expect(stats).toHaveLength(4)
    expect(stats.reduce((n, r) => n + r.affected, 0)).toBe(state.affected)
    expect(stats.reduce((n, r) => n + r.isolated, 0)).toBe(state.isolated.length)
    expect(stats.reduce((n, r) => n + r.blocked, 0)).toBe(closed.size)
    expect(stats.map((r) => r.affected)).toEqual([...stats.map((r) => r.affected)].sort((a, b) => b - a))
    expect(regionStats(demo, closed, state.served)).toEqual([])
    const [l, b, r, t] = regionBounds(s, 'kullu')!
    expect(l < r && b < t).toBe(true)
  })
  it('caps road search results but reports the full count', () => {
    const closed = new Set(c.closed)
    const all = filterRoads(s, closed, {}, 60)
    expect(all.items).toHaveLength(60)
    expect(all.total).toBe(s.edges.length)
    const blocked = filterRoads(s, closed, { status: 'blocked', region: 'lahaul_spiti' }, 10_000)
    expect(blocked.items.length).toBeGreaterThan(0)
    expect(blocked.items.every((e) => closed.has(e.id) && e.region === 'lahaul_spiti')).toBe(true)
    expect(randomRoads(s, 40, 'kinnaur').every((id) => s.edges.find((e) => e.id === id)?.region === 'kinnaur')).toBe(true)
  })
})
describe('fast browser planner', () => {
  it('plans a real storm quickly and consistently', () => {
    const start = performance.now()
    const plan = fastPlan(s, c)
    expect(performance.now() - start).toBeLessThan(5000)
    const closed = new Set(c.closed)
    const initial = access(s, closed).connected
    for (const k of ['baseline', 'optimized'] as const) {
      const r = plan[k]
      expect(r.metrics.initial_connected_pop).toBe(initial)
      let prev = initial
      for (const t of r.steps) {
        expect(closed.has(t.road_id)).toBe(true)
        expect(t.end_hour).toBeLessThanOrEqual(c.hours)
        expect(t.cumulative_connected_pop).toBe(prev + t.newly_connected_pop)
        prev = t.cumulative_connected_pop
      }
      // Replaying the steps with the reference access check gives the same final population.
      const after = new Set(closed)
      for (const t of r.steps) after.delete(t.road_id)
      expect(access(s, after).connected).toBe(r.metrics.total_reconnected_pop)
      expect(r.steps.length + r.deferred_road_ids!.length).toBe(closed.size)
    }
    expect(plan.optimized.metrics.access_auc_pct).toBeUndefined()
    expect(plan.meta?.engine).toBe('browser_fast')
  })
  it('restores more people early than highway-first', () => {
    const plan = fastPlan(s, c)
    const at = (k: 'baseline' | 'optimized', h: number) =>
      plan[k].steps.filter((t) => t.end_hour <= h).reduce((n, t) => n + t.newly_connected_pop, 0)
    expect(at('optimized', 12)).toBeGreaterThanOrEqual(at('baseline', 12))
  })
})
