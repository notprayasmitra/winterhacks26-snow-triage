import {
  access,
  roadName,
  type Scenario,
  type Settings,
  type Step,
  type Plan,
  type Road,
  type Strategy,
  type Bulletin,
} from './model'
import fixture from './scenario.json'

export const demo: Scenario = fixture
export const sample =
  'NH-03 Manali-Palchan (R1) blocked for 4 hours. R8 Rohtang-Gramphu reopened. R17 Gramphu-Batal blocked for 6 hours.'
// Deliberately narrow offline input. Free-form extraction belongs to Bedrock.
export function parseDemo(s: Scenario, text: string): Bulletin {
  const closed = new Set(s.edges.filter((e) => e.status === 'blocked').map((e) => e.id))
  const updates = text.split(/[.;\n]+/).flatMap((line) => {
    const road = s.edges.find((e) => line.toUpperCase().split(/\W+/).includes(e.id))
    if (!road || !/\b(closed|blocked|reopened|open)\b/i.test(line)) return []
    const blocked = /\b(closed|blocked)\b/i.test(line)
    if (blocked) closed.add(road.id)
    else closed.delete(road.id)
    return [
      {
        road_id: road.id,
        road_name: roadName(road),
        status: blocked ? ('blocked' as const) : ('open' as const),
        clearance_hours: blocked
          ? Number(line.match(/(\d+)\s*h/i)?.[1] || road.clearance_hours || 2)
          : 0,
        reason: line.trim(),
      },
    ]
  })
  if (!updates.length)
    throw new Error('Use one road ID and status per line, e.g. “R3 blocked for 2 hours”.')
  return {
    updates,
    closed_road_ids: [...closed],
    summary: 'Matched ' + updates.length + ' road updates by ID in this browser.',
    dynamodb_updated: false,
  }
}
const classes = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential']
const rank = (e: Road) =>
  classes.indexOf(e.highway || 'unclassified') < 0 ? 9 : classes.indexOf(e.highway || 'unclassified')
const round = (x: number) => Math.round(x * 100) / 100
function job(e: Road, crews: number) {
  const required = e.crews_required || 1,
    used = Math.min(crews, required)
  const hours = round((Math.max(0.5, e.clearance_hours ?? 2) * required) / used)
  return { e, used, hours, cost: hours * used }
}
// Offline counterpart of backend/handlers/plan.py, only run on the bundled small graph.
// Credit the first closed link along a least-cost path from a served component.
function bridgeScores(s: Scenario, pending: Set<string>, served: Set<string>, crews: number) {
  const dist = new Map<string, number>(),
    first = new Map<string, string>(),
    scores = new Map<string, number>()
  const queue = [...served].sort()
  for (const id of queue) dist.set(id, 0)
  while (queue.length) {
    queue.sort((a, b) => dist.get(a)! - dist.get(b)! || a.localeCompare(b))
    const u = queue.shift()!
    for (const e of s.edges) {
      if (e.u !== u && e.v !== u) continue
      const v = e.u === u ? e.v : e.u,
        cost = pending.has(e.id) ? job(e, crews).cost : 0
      const d = dist.get(u)! + cost
      if (d >= (dist.get(v) ?? Infinity)) continue
      dist.set(v, d)
      if (d > 0) first.set(v, first.get(u) ?? e.id)
      queue.push(v)
    }
  }
  for (const v of s.villages) {
    const id = first.get(v.node)
    if (id) scores.set(id, (scores.get(id) ?? 0) + v.population / dist.get(v.node)!)
  }
  return scores
}
function simulate(s: Scenario, c: Settings, strategy: Strategy) {
  const pending = new Set(c.closed)
  const jobs = s.edges
    .filter((e) => pending.has(e.id))
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (b.clearance_hours ?? 0) - (a.clearance_hours ?? 0) ||
        b.length_m - a.length_m ||
        a.id.localeCompare(b.id),
    )
    .map((e) => job(e, c.crews))
  const tasks: Step[] = []
  const target = access(s, new Set()).connected
  let now = 0
  while (pending.size) {
    const active = tasks.filter((t) => t.end_hour > now)
    const free = c.crews - active.reduce((n, t) => n + t.crews_used, 0)
    const fits = jobs.filter((j) => pending.has(j.e.id) && now + j.hours <= c.hours)
    const current = access(s, pending)
    let next: (typeof jobs)[number] | undefined
    if (strategy === 'baseline') {
      if (fits[0]?.used <= free) next = fits[0]
    } else {
      if (current.connected >= target) break
      const bridge = bridgeScores(s, pending, current.served, c.crews)
      const scored = fits
        .filter((j) => j.used <= free)
        .map((j) => {
          const after = new Set(pending)
          after.delete(j.e.id)
          const gain = access(s, after).connected - current.connected
          return { ...j, score: gain / j.cost + 0.35 * (bridge.get(j.e.id) ?? 0), gain }
        })
      next = scored.sort(
        (a, b) =>
          b.score - a.score || b.gain - a.gain || a.cost - b.cost || a.e.id.localeCompare(b.e.id),
      )[0]
    }
    if (!next) {
      if (!active.length) break
      now = Math.min(...active.map((t) => t.end_hour))
      continue
    }
    pending.delete(next.e.id)
    tasks.push({
      step: 0,
      road_id: next.e.id,
      road_name: roadName(next.e),
      start_hour: now,
      end_hour: round(now + next.hours),
      crews_used: next.used,
      newly_connected_pop: 0,
      cumulative_connected_pop: 0,
    })
  }
  const closed = new Set(c.closed)
  const initial = access(s, closed).connected
  let pop = initial,
    full: number | undefined = pop >= target ? 0 : undefined,
    total = 0
  const steps = tasks.sort(
    (a, b) =>
      a.end_hour - b.end_hour || a.start_hour - b.start_hour || a.road_id.localeCompare(b.road_id),
  )
  steps.forEach((t, i) => {
    closed.delete(t.road_id)
    const n = access(s, closed).connected
    t.step = i + 1
    t.newly_connected_pop = n - pop
    t.cumulative_connected_pop = n
    pop = n
    total += (t.end_hour - t.start_hour) * t.crews_used
    if (pop >= target) full ??= t.end_hour
  })
  return {
    steps,
    metrics: {
      total_reconnected_pop: pop,
      time_to_full_access_hrs: full ?? c.hours,
      total_crew_hours: round(total),
    },
  }
}
export function simulateDemo(s: Scenario, c: Settings): Plan {
  return {
    baseline: simulate(s, c, 'baseline'),
    optimized: simulate(s, c, 'optimized'),
    meta: { engine: 'browser_demo' },
  }
}
