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
export type Storm = { end: string; mm: number; closed: string[]; hours: Record<string, number> }
export type Scenario = {
  storm?: Storm
  durationOverrides?: Record<string, number>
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
  villages_reconnected?: string[]
  reason?: string
}
export type Strategy = 'baseline' | 'optimized'
export type Result = {
  steps: Step[]
  timeline?: { hour: number; connected_pop: number }[]
  deferred_road_ids?: string[]
  metrics: {
    total_reconnected_pop: number
    time_to_full_access_hrs: number
    total_crew_hours: number
    newly_reconnected_pop?: number
    initial_connected_pop?: number
    reachable_target_pop?: number
    full_access_achieved?: boolean
    access_auc_pct?: number
    mean_hours_to_hospital?: number
    pop_hours_without_access?: number
    pop_without_hospital_at_end?: number
  }
}
export type Summary = {
  initial_connected_pop: number
  newly_reconnected_pop: number
  target_total_pop: number
  full_access_achieved: boolean
}
export type Plan = Record<Strategy, Result> & {
  comparison?: {
    crew_hours_saved: number
    pop_hours_of_access_gained: number
    hours_to_full_access_saved: number
    mean_hours_to_hospital_saved: number
  }
  meta?: {
    assumptions?: string[]
    unknown_road_ids?: string[]
    clearance_hours_by_road?: Record<string, number>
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
  closed:
    s.storm?.closed ??
    (s.edges.some((e) => e.status === 'blocked')
      ? s.edges.filter((e) => e.status === 'blocked').map((e) => e.id)
      : (s.default_closed_road_ids ?? [])),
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
  const m = p[k].metrics
  const initial = m.initial_connected_pop ?? access(s, new Set(c.closed)).connected
  const target = m.reachable_target_pop ?? access(s, new Set()).connected
  const gain = m.newly_reconnected_pop ?? p[k].steps.reduce((sum, x) => sum + x.newly_connected_pop, 0)
  return {
    initial_connected_pop: initial,
    newly_reconnected_pop: gain,
    target_total_pop: target,
    full_access_achieved: m.full_access_achieved ?? initial + gain >= target,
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
  const edits = { ...s.durationOverrides }
  for (const u of b.updates) if (u.status === 'blocked') edits[u.road_id] = u.clearance_hours
  return {
    ...s,
    edges,
    default_closed_road_ids: b.closed_road_ids,
    durationOverrides: b.dynamodb_updated || !Object.keys(edits).length ? undefined : edits,
  }
}

export function stormDate(storm: Storm) {
  return new Date(storm.end).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export function stormScenario(base: Scenario, storm: Storm): Scenario {
  return {
    ...base,
    storm,
    name: 'Storm · ' + stormDate(storm),
    description: 'Manali and Lahaul-Spiti · ' + storm.mm + ' mm water equivalent in 72 h',
    default_closed_road_ids: storm.closed,
    default_shift_hours: 72,
    durationOverrides: storm.hours,
    edges: base.edges.map((e) => ({
      ...e,
      status: storm.closed.includes(e.id) ? 'blocked' : 'open',
      clearance_hours: storm.hours[e.id],
      last_bulletin_reason: undefined,
    })),
  }
}

export function timeline(r: Result) {
  if (r.timeline?.length) {
    const start = r.timeline[0].connected_pop
    return r.timeline.map((p) => ({ hour: p.hour, people: p.connected_pop - start }))
  }
  let people = 0
  return [...r.steps]
    .sort((a, b) => a.end_hour - b.end_hour)
    .map((t) => ({ hour: t.end_hour, people: (people += t.newly_connected_pop) }))
}
