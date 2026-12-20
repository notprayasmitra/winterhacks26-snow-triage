export type Point = { lat: number; lon: number; name?: string }
export type Place = Point & { id: string; node: string; name: string; region?: string }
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
  region?: string
  // Intermediate road-shape points (lon, lat) between nodes u and v. Optional; straight line if absent.
  path?: [number, number][]
}
// Optional grouping for state-scale scenarios (districts or sub-regions). Roads and places opt in
// through their `region` field; scenarios without regions behave exactly as before.
export type Region = { id: string; name: string; parent?: string }
export type Storm = {
  end: string
  mm: number
  closed: string[]
  hours: Record<string, number>
  winter?: string
  mm_by_series?: Record<string, number>
}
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
  regions?: Region[]
  meta?: {
    is_simulated?: boolean
    source?: string
    notes?: string[]
    assumptions?: string[]
    // The real storm whose simulated closures are the scenario's default set.
    default_storm?: { end: string; mm: number }
  }
}
// Above this many roads the map draws with GPU layers and the browser planner uses its
// fast heuristic instead of the exhaustive demo simulator.
export const LARGE = 400
// byRegion: crews per district (district crew pools). When set, crews = its sum and crews stay in their
// own district. Absent: one shared pool.
export type Settings = { closed: string[]; crews: number; hours: number; byRegion?: Record<string, number> }

export const MAX_CREWS = 500
export const MAX_DISTRICT_CREWS = 200

// Assign whole crews, giving each affected district one if possible. Then fill the
// largest shortfall against each district's share. Never round the totals independently.
export function splitCrews(s: Scenario, closed: string[], total: number) {
  const ids = (s.regions ?? []).map((r) => r.id)
  const counts = new Map(ids.map((id) => [id, 0]))
  const blocked = new Set(closed)
  for (const e of s.edges) {
    if (e.region && counts.has(e.region) && blocked.has(e.id))
      counts.set(e.region, counts.get(e.region)! + 1)
  }
  const sum = [...counts.values()].reduce((a, b) => a + b, 0)
  const ranked = ids.sort((a, b) => counts.get(b)! - counts.get(a)!)
  const out: Record<string, number> = Object.fromEntries(ids.map((id) => [id, 0]))
  let remaining = total
  for (const id of ranked) {
    if (!remaining || !counts.get(id)) break
    out[id]++
    remaining--
  }
  while (remaining > 0) {
    let best: string | undefined
    let largest = -Infinity
    for (const id of ranked) {
      if (out[id] >= MAX_DISTRICT_CREWS) continue
      const deficit = total * counts.get(id)! - out[id] * (sum || 1)
      if (deficit > largest) {
        best = id
        largest = deficit
      }
    }
    if (best === undefined) throw new Error('Too many crews for the available districts.')
    out[best]++
    remaining--
  }
  return out
}

export function sameRoads(a: string[], b: string[]) {
  if (a.length !== b.length) return false
  const ids = new Set(a)
  return b.every((id) => ids.delete(id))
}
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
    roads_cleared?: number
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
    // Loaded from the precomputed plans file instead of planned on request (/map page).
    precomputed?: boolean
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
// Unnamed OSM roads read as their class ("Unnamed tertiary road") rather than repeating the id.
export const roadName = (e: Road) =>
  e.name || e.ref || (e.highway ? 'Unnamed ' + e.highway + ' road' : e.id)
export const regionName = (s: Scenario, id?: string) => s.regions?.find((r) => r.id === id)?.name ?? ''
export const defaults = (s: Scenario): Settings => ({
  closed:
    s.storm?.closed ??
    (s.edges.some((e) => e.status === 'blocked')
      ? s.edges.filter((e) => e.status === 'blocked').map((e) => e.id)
      : (s.default_closed_road_ids ?? [])),
  crews: s.default_crews ?? 3,
  hours: s.default_shift_hours ?? 24,
})
export function randomRoads(s: Scenario, count = 15, region = '') {
  const ids = s.edges.filter((e) => !region || e.region === region).map((e) => e.id)
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
  }
  return ids.slice(0, count)
}
export const roadClasses = [
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
]
export const classRank = (highway?: string) => {
  const i = roadClasses.indexOf(highway || 'unclassified')
  return i < 0 ? 9 : i
}
export type RoadFilter = {
  query?: string
  region?: string
  status?: 'all' | 'blocked' | 'open'
}
// Search for the road list. Returns at most `limit` items so long lists stay responsive.
export function filterRoads(s: Scenario, closed: Set<string>, f: RoadFilter, limit = 60) {
  const q = (f.query ?? '').trim().toLowerCase()
  const items: Road[] = []
  let total = 0
  for (const e of s.edges) {
    if (f.region && e.region !== f.region) continue
    if (f.status === 'blocked' && !closed.has(e.id)) continue
    if (f.status === 'open' && closed.has(e.id)) continue
    if (q && !(e.id + ' ' + roadName(e)).toLowerCase().includes(q)) continue
    total++
    if (items.length < limit) items.push(e)
  }
  return { items, total }
}
export type RegionStat = {
  id: string
  name: string
  roads: number
  blocked: number
  villages: number
  isolated: number
  population: number
  affected: number
}
// Per-region triage numbers, sorted by people cut off. Settlements without a region are skipped.
export function regionStats(s: Scenario, closed: Set<string>, served: Set<string>): RegionStat[] {
  if (!s.regions?.length) return []
  const stats = new Map<string, RegionStat>(
    s.regions.map((r) => [
      r.id,
      {
        id: r.id,
        name: r.name,
        roads: 0,
        blocked: 0,
        villages: 0,
        isolated: 0,
        population: 0,
        affected: 0,
      },
    ]),
  )
  for (const e of s.edges) {
    const r = e.region && stats.get(e.region)
    if (!r) continue
    r.roads++
    if (closed.has(e.id)) r.blocked++
  }
  for (const v of s.villages) {
    const r = v.region && stats.get(v.region)
    if (!r) continue
    r.villages++
    r.population += v.population
    if (!served.has(v.node)) {
      r.isolated++
      r.affected += v.population
    }
  }
  return [...stats.values()].sort(
    (a, b) => b.affected - a.affected || b.blocked - a.blocked || a.name.localeCompare(b.name),
  )
}
export type Bounds = [number, number, number, number]
export function bboxOf(points: Point[]): Bounds | undefined {
  if (!points.length) return
  let [l, b, r, t] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const p of points) {
    l = Math.min(l, p.lon)
    r = Math.max(r, p.lon)
    b = Math.min(b, p.lat)
    t = Math.max(t, p.lat)
  }
  return [l, b, r, t]
}
export function regionBounds(s: Scenario, region: string) {
  return bboxOf(
    s.edges
      .filter((e) => e.region === region)
      .flatMap((e) => [s.nodes[e.u], s.nodes[e.v]])
      .filter(Boolean),
  )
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

export function stormDate(storm: Pick<Storm, 'end'>) {
  return new Date(storm.end).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export function stormScenario(base: Scenario, storm: Storm, where = 'Manali and Lahaul-Spiti'): Scenario {
  const closedSet = new Set(storm.closed)
  return {
    ...base,
    storm,
    name: 'Storm · ' + stormDate(storm),
    description: where + ' · ' + storm.mm + ' mm water equivalent in 72 h',
    default_closed_road_ids: storm.closed,
    default_shift_hours: 72,
    durationOverrides: storm.hours,
    edges: base.edges.map((e) => ({
      ...e,
      status: closedSet.has(e.id) ? 'blocked' : 'open',
      clearance_hours: storm.hours[e.id] ?? e.clearance_hours,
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
