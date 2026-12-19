export type Point = { lat: number; lon: number; name?: string }
export type Place = Point & { id: string; node: string; name: string }
export type Road = {
  id: string
  name?: string | null
  ref?: string | null
  u: string
  v: string
  length_m: number
  status?: string
  highway?: string
  clearance_hours?: number
  crews_required?: number
  last_bulletin_reason?: string
}
export type Scenario = {
  scenario_id: string
  name: string
  description?: string
  default_crews?: number
  default_shift_hours?: number
  default_closed_road_ids?: string[]
  nodes: Record<string, Point>
  edges: Road[]
  villages: (Place & { population: number })[]
  hospitals: Place[]
  supply: Place[]
  meta?: { is_simulated?: boolean }
}
export type Settings = { closed: string[]; crews: number; hours: number }
export type Step = {
  step: number
  road_id: string
  road_name: string
  start_hour: number
  end_hour: number
  crews_used: number
  newly_connected_pop: number
  cumulative_connected_pop: number
}
export type Strategy = 'baseline' | 'optimized'
export type Result = {
  steps: Step[]
  metrics: { total_reconnected_pop: number; time_to_full_access_hrs: number; total_crew_hours: number }
}
export type Summary = {
  initial_connected_pop: number
  newly_reconnected_pop: number
  target_total_pop: number
  full_access_achieved: boolean
}
export type Plan = Record<Strategy, Result> & {
  meta?: {
    baseline_summary?: Summary
    optimized_summary?: Summary
    engine?: string
    scenario_source?: string
  }
}
export type Update = {
  road_id: string
  road_name: string
  status: 'open' | 'blocked'
  clearance_hours: number
  reason: string
}
export type Bulletin = {
  summary: string
  updates: Update[]
  closed_road_ids: string[]
  dynamodb_updated: boolean
  model_id?: string
}
export const fmt = (n: number) => n.toLocaleString('en-IN')
export const roadName = (e: Road) => e.name || e.ref || e.id
export const defaults = (s: Scenario): Settings => ({
  closed: s.edges.some((e) => e.status === 'blocked')
    ? s.edges.filter((e) => e.status === 'blocked').map((e) => e.id)
    : (s.default_closed_road_ids ?? []),
  crews: s.default_crews ?? 3,
  hours: s.default_shift_hours ?? 24,
})
export function randomRoads(s: Scenario) {
  const ids = s.edges.map((e) => e.id)
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
  }
  return ids.slice(0, 15)
}
// A connected component needs both services. Match backend.handlers.plan.
export function access(s: Scenario, closed: Set<string>) {
  const links = new Map(Object.keys(s.nodes).map((id) => [id, [] as string[]]))
  for (const e of s.edges)
    if (!closed.has(e.id)) {
      links.get(e.u)?.push(e.v)
      links.get(e.v)?.push(e.u)
    }
  const hospitals = new Set(s.hospitals.map((h) => h.node)),
    depots = new Set(s.supply.map((p) => p.node))
  const seen = new Set<string>(),
    served = new Set<string>()
  for (const id of links.keys()) {
    if (seen.has(id)) continue
    const group = [id]
    seen.add(id)
    for (const n of group)
      for (const v of links.get(n) ?? [])
        if (!seen.has(v)) {
          seen.add(v)
          group.push(v)
        }
    if (group.some((n) => hospitals.has(n)) && group.some((n) => depots.has(n)))
      group.forEach((n) => served.add(n))
  }
  let connected = 0,
    affected = 0
  const isolated = s.villages.filter((v) => {
    if (served.has(v.node)) {
      connected += v.population
      return false
    }
    affected += v.population
    return true
  })
  return { connected, affected, isolated, served }
}
export function summarize(s: Scenario, c: Settings, p: Plan, k: Strategy): Summary {
  const supplied = p.meta?.[`${k}_summary`]
  if (supplied) return supplied
  const initial = access(s, new Set(c.closed)).connected
  const target = access(s, new Set()).connected
  const gain = p[k].steps.reduce((sum, x) => sum + x.newly_connected_pop, 0)
  return {
    initial_connected_pop: initial,
    newly_reconnected_pop: gain,
    target_total_pop: target,
    full_access_achieved: initial + gain >= target,
  }
}
export function applyBulletin(s: Scenario, b: Bulletin): Scenario {
  const edges = s.edges.map((e) => {
    const u = b.updates.find((x) => x.road_id === e.id)
    return {
      ...e,
      status: b.closed_road_ids.includes(e.id) ? 'blocked' : 'open',
      clearance_hours: u?.status === 'blocked' ? u.clearance_hours : e.clearance_hours,
      last_bulletin_reason: u?.reason || e.last_bulletin_reason,
    }
  })
  return { ...s, edges, default_closed_road_ids: b.closed_road_ids }
}
