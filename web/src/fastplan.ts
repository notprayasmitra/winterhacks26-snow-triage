// Browser planner for large networks (offline / synthetic only). The demo simulator in demo.ts
// recomputes access for every candidate road, which is fine for 22 roads and far too slow for
// thousands. This keeps the same crew scheduling but scores roads against a union-find of the
// open network, so each decision is near O(pending roads). It is a heuristic, NOT the Python
// optimizer: use the backend for real evaluations.
import { classRank, roadName, type Plan, type Road, type Scenario, type Settings, type Step, type Strategy } from './model'

const round = (x: number) => Math.round(x * 100) / 100
class Components {
  parent = new Map<string, string>()
  pop = new Map<string, number>()
  hospital = new Set<string>()
  depot = new Set<string>()
  members = new Map<string, string[]>()
  connected = 0
  constructor(s: Scenario) {
    for (const id of Object.keys(s.nodes)) {
      this.parent.set(id, id)
      this.pop.set(id, 0)
      this.members.set(id, [])
    }
    for (const v of s.villages) {
      this.pop.set(v.node, (this.pop.get(v.node) ?? 0) + v.population)
      this.members.get(v.node)?.push(v.name)
    }
    for (const h of s.hospitals) this.hospital.add(h.node)
    for (const p of s.supply) this.depot.add(p.node)
    for (const id of this.parent.keys()) if (this.served(id)) this.connected += this.pop.get(id)!
  }
  find(x: string): string {
    let root = x
    while (this.parent.get(root) !== root) root = this.parent.get(root)!
    while (x !== root) {
      const next = this.parent.get(x)!
      this.parent.set(x, root)
      x = next
    }
    return root
  }
  served(root: string) {
    return this.hospital.has(root) && this.depot.has(root)
  }
  // People who would gain access if u and v were joined (0 if already joined or still unserved).
  gain(u: string, v: string) {
    const a = this.find(u),
      b = this.find(v)
    if (a === b) return { gain: 0, waiting: 0 }
    const sa = this.served(a),
      sb = this.served(b)
    const joined =
      (this.hospital.has(a) || this.hospital.has(b)) && (this.depot.has(a) || this.depot.has(b))
    const waiting = (sa ? 0 : this.pop.get(a)!) + (sb ? 0 : this.pop.get(b)!)
    return { gain: joined ? waiting : 0, waiting }
  }
  union(u: string, v: string) {
    let a = this.find(u),
      b = this.find(v)
    if (a === b) return []
    if (this.members.get(a)!.length < this.members.get(b)!.length) [a, b] = [b, a]
    const before = [a, b].filter((r) => this.served(r))
    for (const r of before) this.connected -= this.pop.get(r)!
    const restored = [a, b].filter((r) => !this.served(r)).flatMap((r) => this.members.get(r)!)
    this.parent.set(b, a)
    this.pop.set(a, this.pop.get(a)! + this.pop.get(b)!)
    if (this.hospital.has(b)) this.hospital.add(a)
    if (this.depot.has(b)) this.depot.add(a)
    this.members.get(a)!.push(...this.members.get(b)!)
    this.members.set(b, [])
    if (this.served(a)) {
      this.connected += this.pop.get(a)!
      return restored
    }
    return []
  }
}
function job(e: Road, crews: number) {
  const required = e.crews_required || 1,
    used = Math.min(crews, required)
  const hours = round((Math.max(0.5, e.clearance_hours ?? 2) * required) / used)
  return { e, used, hours, cost: hours * used }
}
function network(s: Scenario, closed: Set<string>) {
  const uf = new Components(s)
  for (const e of s.edges) if (!closed.has(e.id)) uf.union(e.u, e.v)
  return uf
}
// District crew pools: with c.byRegion each road can only use its own district's crews.
const poolOf = (c: Settings, e: Road) => (c.byRegion ? (e.region ?? '') : '')
const capacity = (c: Settings, pool: string) => (c.byRegion ? (c.byRegion[pool] ?? 0) : c.crews)
function schedule(s: Scenario, c: Settings, strategy: Strategy) {
  const closed = new Set(c.closed)
  const target = network(s, new Set()).connected
  const uf = network(s, closed)
  const initial = uf.connected
  const jobs = s.edges
    .filter((e) => closed.has(e.id))
    .sort(
      (a, b) =>
        classRank(a.highway) - classRank(b.highway) ||
        (b.clearance_hours ?? 0) - (a.clearance_hours ?? 0) ||
        b.length_m - a.length_m ||
        a.id.localeCompare(b.id),
    )
    .filter((e) => capacity(c, poolOf(c, e)) > 0)
    .map((e) => ({ ...job(e, capacity(c, poolOf(c, e))), pool: poolOf(c, e) }))
  // Roads in districts without crews are never started; they stay deferred.
  const pending = new Set(s.edges.filter((e) => closed.has(e.id)).map((e) => e.id))
  const running: (Step & { u: string; v: string; pool: string; applied?: boolean })[] = []
  let now = 0
  while (pending.size) {
    // Apply roads finished by now, in completion order.
    for (const t of running.filter((t) => !t.applied && t.end_hour <= now).sort((a, b) => a.end_hour - b.end_hour)) {
      t.applied = true
      uf.union(t.u, t.v)
    }
    if (strategy === 'optimized' && uf.connected >= target) break
    const active = running.filter((t) => t.end_hour > now)
    const busy = new Map<string, number>()
    for (const t of active) busy.set(t.pool, (busy.get(t.pool) ?? 0) + t.crews_used)
    const free = (pool: string) => capacity(c, pool) - (busy.get(pool) ?? 0)
    let next: (typeof jobs)[number] | undefined,
      why = ''
    if (strategy === 'baseline') {
      // Each pool works down its own highway-first queue and waits for crews for its head of line.
      const heads = new Map<string, (typeof jobs)[number]>()
      for (const j of jobs)
        if (pending.has(j.e.id) && now + j.hours <= c.hours && !heads.has(j.pool)) heads.set(j.pool, j)
      next = [...heads.values()].find((j) => j.used <= free(j.pool))
      if (next) why = 'Highest road class first'
    } else {
      let best = 0
      for (const j of jobs) {
        if (!pending.has(j.e.id) || j.used > free(j.pool) || now + j.hours > c.hours) continue
        const { gain, waiting } = uf.gain(j.e.u, j.e.v)
        // Immediate gain dominates; a small share of the waiting population rewards roads that
        // open a path toward isolated settlements (a cheap stand-in for the optimizer's lookahead).
        const score = (gain + 0.1 * waiting) / j.cost
        if (score > best) {
          best = score
          next = j
          why = gain
            ? `Reconnects ${Math.round(gain / j.cost).toLocaleString('en-IN')} people per crew-hour`
            : `Opens a path toward ${waiting.toLocaleString('en-IN')} isolated people`
        }
      }
    }
    if (!next) {
      if (!active.length) break
      now = Math.min(...active.map((t) => t.end_hour))
      continue
    }
    pending.delete(next.e.id)
    running.push({
      step: 0,
      road_id: next.e.id,
      road_name: roadName(next.e),
      start_hour: now,
      end_hour: round(now + next.hours),
      crews_used: next.used,
      newly_connected_pop: 0,
      cumulative_connected_pop: 0,
      reason: why,
      u: next.e.u,
      v: next.e.v,
      pool: next.pool,
    })
  }
  // Replay the schedule from the initial state to attribute reconnections to steps.
  const replay = network(s, closed)
  let full: number | undefined = initial >= target ? 0 : undefined,
    total = 0
  const steps: Step[] = running
    .sort((a, b) => a.end_hour - b.end_hour || a.start_hour - b.start_hour || a.road_id.localeCompare(b.road_id))
    .map(({ u, v, applied: _, pool: __, ...t }, i) => {
      const before = replay.connected
      const restored = replay.union(u, v)
      total += (t.end_hour - t.start_hour) * t.crews_used
      if (replay.connected >= target) full ??= t.end_hour
      return {
        ...t,
        step: i + 1,
        newly_connected_pop: replay.connected - before,
        cumulative_connected_pop: replay.connected,
        villages_reconnected:
          restored.length > 8 ? [...restored.slice(0, 8), `+${restored.length - 8} more`] : restored,
      }
    })
  return {
    steps,
    deferred_road_ids: [...pending],
    timeline: [
      { hour: 0, connected_pop: initial },
      ...steps.map((t) => ({ hour: t.end_hour, connected_pop: t.cumulative_connected_pop })),
    ],
    metrics: {
      total_reconnected_pop: replay.connected,
      time_to_full_access_hrs: full ?? c.hours,
      total_crew_hours: round(total),
      initial_connected_pop: initial,
      reachable_target_pop: target,
      newly_reconnected_pop: replay.connected - initial,
      full_access_achieved: full !== undefined,
    },
  }
}
export function fastPlan(s: Scenario, c: Settings): Plan {
  return {
    baseline: schedule(s, c, 'baseline'),
    optimized: schedule(s, c, 'optimized'),
    meta: {
      engine: 'browser_fast',
      assumptions: [
        ...(c.byRegion ? ['Crews work only in their own district (district crew pools).'] : []),
        'Large-network browser heuristic: greedy people reconnected per crew-hour on a union-find of the open network. Not the Python optimizer.',
        ...(s.meta?.synthetic
          ? ['Synthetic statewide network: roads, settlements, populations, closures and clearance times are all generated.']
          : []),
      ],
    },
  }
}

// Hour at which each village (by id) regains access to a hospital and a supply centre under a plan:
// 0 if it never lost it, undefined if it is still cut off at the end.
export function reconnectHours(s: Scenario, closed: string[], steps: Step[]) {
  const roads = new Map(s.edges.map((e) => [e.id, e]))
  const uf = new Components(s)
  const shut = new Set(closed)
  for (const e of s.edges) if (!shut.has(e.id)) uf.union(e.u, e.v)
  const byNode = new Map<string, string[]>()
  for (const v of s.villages) byNode.set(v.node, [...(byNode.get(v.node) ?? []), v.id])
  const hours = new Map<string, number>()
  const mark = (h: number) => {
    for (const [node, ids] of byNode)
      if (uf.served(uf.find(node))) for (const id of ids) if (!hours.has(id)) hours.set(id, h)
  }
  mark(0)
  for (const t of [...steps].sort((a, b) => a.end_hour - b.end_hour)) {
    const e = roads.get(t.road_id)
    if (e && uf.union(e.u, e.v).length) mark(t.end_hour)
  }
  return hours
}
