import { useMemo, useState } from 'react'
import {
  BarChart3,
  Clock3,
  CloudSnow,
  Construction,
  Layers,
  Map as MapIcon,
  Play,
  Route,
  UsersRound,
} from 'lucide-react'
import { RunContext, runSummary } from './RunContext'
import {
  classRank,
  fmt,
  stormDate,
  type Plan,
  type RegionStat,
  type Scenario,
  type Settings,
  type Storm,
} from './model'
import type { SavedPlan } from './statewide'

type MetricKey = 'people' | 'auc' | 'hospital' | 'roads'

const METRICS: { key: MetricKey; label: string; unit: string; note: string }[] = [
  { key: 'people', label: 'People reconnected', unit: '', note: 'Higher is better' },
  { key: 'auc', label: 'Access over time', unit: '%', note: 'Share of shift with both services · higher is better' },
  { key: 'hospital', label: 'Mean hospital wait', unit: ' h', note: 'Capped at shift length · lower is better' },
  { key: 'roads', label: 'Roads cleared', unit: '', note: 'Count of blocked roads cleared in 72 h' },
]

type Props = {
  s: Scenario
  c: Settings
  plan?: Plan
  regions: RegionStat[]
  savedPlans: SavedPlan[]
  storms: Storm[]
  activeStorm: string
  onOpenSaved: (saved: SavedPlan, storm: Storm, target: 'map' | 'plan') => void
  onLoadDistricts: () => void
  onRunCurrent: () => void
  busy: boolean
}

type BenchRow = {
  saved: SavedPlan
  storm: Storm
  baseVal: Record<MetricKey, number>
  optVal: Record<MetricKey, number>
  savedHrs: number
  waitCut: number
  personHoursGained: number
}

// Cross-storm benchmark analytics and active-simulation breakdown by district and road class.
export function AnalyticsPage({
  s,
  c,
  plan,
  regions,
  savedPlans,
  storms,
  activeStorm,
  onOpenSaved,
  onLoadDistricts,
  onRunCurrent,
  busy,
}: Props) {
  const [metric, setMetric] = useState<MetricKey>('people')
  const [hovered, setHovered] = useState<string>('')

  const benchmark = useMemo<BenchRow[]>(() => {
    const byEnd = new Map(storms.map((st) => [st.end, st]))
    return savedPlans
      .map((saved) => {
        const storm = byEnd.get(saved.storm_end)
        if (!storm) return undefined
        const b = saved.plan.baseline
        const o = saved.plan.optimized
        const bm = b.metrics
        const om = o.metrics
        return {
          saved,
          storm,
          baseVal: {
            people: bm.newly_reconnected_pop ?? 0,
            auc: bm.access_auc_pct ?? 0,
            hospital: bm.mean_hours_to_hospital ?? saved.shift_hours,
            roads: bm.roads_cleared ?? b.steps.length,
          },
          optVal: {
            people: om.newly_reconnected_pop ?? 0,
            auc: om.access_auc_pct ?? 0,
            hospital: om.mean_hours_to_hospital ?? saved.shift_hours,
            roads: om.roads_cleared ?? o.steps.length,
          },
          savedHrs: saved.plan.comparison?.crew_hours_saved ?? 0,
          waitCut:
            saved.plan.comparison?.mean_hours_to_hospital_saved ??
            Math.max(0, (bm.mean_hours_to_hospital ?? 0) - (om.mean_hours_to_hospital ?? 0)),
          personHoursGained: saved.plan.comparison?.pop_hours_of_access_gained ?? 0,
        }
      })
      .filter((x): x is BenchRow => Boolean(x))
      .sort((a, b) => a.storm.end.localeCompare(b.storm.end))
  }, [savedPlans, storms])

  const averages = useMemo(() => {
    if (!benchmark.length) return null
    const n = benchmark.length
    const avg = (fn: (r: BenchRow) => number) => benchmark.reduce((sum, r) => sum + fn(r), 0) / n
    return {
      count: n,
      crews: benchmark[0].saved.crews,
      hours: benchmark[0].saved.shift_hours,
      optAuc: avg((r) => r.optVal.auc),
      baseAuc: avg((r) => r.baseVal.auc),
      waitCut: avg((r) => r.waitCut),
      optPeople: avg((r) => r.optVal.people),
      basePeople: avg((r) => r.baseVal.people),
    }
  }, [benchmark])

  const activeMetric = METRICS.find((m) => m.key === metric)!
  const chartMax = useMemo(() => {
    if (!benchmark.length) return 100
    const peak = Math.max(
      1,
      ...benchmark.flatMap((r) => [r.baseVal[metric], r.optVal[metric]]),
    )
    if (metric === 'auc') return 100
    const mag = 10 ** Math.floor(Math.log10(peak))
    return Math.ceil(peak / mag) * mag
  }, [benchmark, metric])

  // Breakdown of currently closed roads by OSM road class and how each strategy clears them.
  const roadClasses = useMemo(() => {
    const closedSet = new Set(c.closed)
    const optSet = new Set(plan?.optimized.steps.map((t) => t.road_id) ?? [])
    const baseSet = new Set(plan?.baseline.steps.map((t) => t.road_id) ?? [])
    const map = new Map<
      string,
      { name: string; blocked: number; km: number; clearHrs: number; opt: number; base: number }
    >()
    for (const e of s.edges) {
      if (!closedSet.has(e.id)) continue
      const cls = e.highway || 'unclassified'
      const cur = map.get(cls) ?? { name: cls, blocked: 0, km: 0, clearHrs: 0, opt: 0, base: 0 }
      cur.blocked++
      cur.km += e.length_m / 1000
      cur.clearHrs += e.clearance_hours ?? 2
      if (optSet.has(e.id)) cur.opt++
      if (baseSet.has(e.id)) cur.base++
      map.set(cls, cur)
    }
    return [...map.values()].sort(
      (a, b) => classRank(a.name) - classRank(b.name) || b.blocked - a.blocked,
    )
  }, [s.edges, c.closed, plan])

  // Per-district cleared vs deferred counts for the active plan.
  const regionPlanCounts = useMemo(() => {
    if (!plan) return null
    const edgeRegion = new Map(s.edges.map((e) => [e.id, e.region ?? '']))
    const optCleared = new Map<string, number>()
    for (const step of plan.optimized.steps) {
      const reg = edgeRegion.get(step.road_id)
      if (reg) optCleared.set(reg, (optCleared.get(reg) ?? 0) + 1)
    }
    return optCleared
  }, [s.edges, plan])

  const highlighted = benchmark.find((r) => r.storm.end === hovered)
    ?? benchmark.find((r) => r.storm.end === activeStorm)
    ?? benchmark[0]

  return (
    <div className="analytics-page">
      <div className="intro">
        <div className="title">
          <h1>Analytics</h1>
          <p className="lede">
            <small>Cross-storm optimizer benchmarks · Active simulation breakdown</small>
          </p>
        </div>
      </div>

      {averages ? (
        <section className="analytics-bench" aria-label="Cross-storm benchmark">
          <div className="run-context" aria-label="Benchmark parameters">
            <small>Benchmark scope</small>
            <ul>
              <li>4 districts (OSM · 4,585 roads)</li>
              <li>{averages.count} historical ERA5-Land storms</li>
              <li>{averages.crews} shared crews · {averages.hours} h shift</li>
              <li>Python optimizer vs Highway first (precomputed)</li>
            </ul>
          </div>

          <div className="cards">
            <div className="stat panel">
              <div>
                <small>Storms benchmarked</small>
                <strong>{averages.count}</strong>
              </div>
              <span className="stat-icon" aria-hidden="true">
                <CloudSnow />
              </span>
            </div>
            <div className="stat panel">
              <div>
                <small>Avg. access over shift</small>
                <strong>
                  {Math.round(averages.optAuc)}%
                  <em> vs {Math.round(averages.baseAuc)}%</em>
                </strong>
              </div>
              <span className="stat-icon" aria-hidden="true">
                <BarChart3 />
              </span>
            </div>
            <div className="stat panel">
              <div>
                <small>Avg. hospital wait cut</small>
                <strong>{averages.waitCut.toFixed(1)} h</strong>
              </div>
              <span className="stat-icon" aria-hidden="true">
                <Clock3 />
              </span>
            </div>
            <div className="stat panel">
              <div>
                <small>Avg. reconnected</small>
                <strong>{fmt(Math.round(averages.optPeople))}</strong>
              </div>
              <span className="stat-icon" aria-hidden="true">
                <UsersRound />
              </span>
            </div>
          </div>

          <section className="panel analytics-chart-panel">
            <div className="panel-head">
              <h2>
                <BarChart3 />
                Storm-by-storm comparison
              </h2>
              <div className="chips" role="group" aria-label="Comparison metric">
                {METRICS.map((m) => (
                  <button
                    key={m.key}
                    className="small"
                    aria-pressed={metric === m.key}
                    onClick={() => setMetric(m.key)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <p className="run-caption">
              {averages.count} ERA5-Land storms on 4 districts · {averages.crews} shared crews · {averages.hours} h shift ·{' '}
              {activeMetric.note}
            </p>

            <div className="bar-chart-wrap">
              <div className="row between bar-chart-meta">
                <small>{activeMetric.label}</small>
                <div className="keys bar-keys">
                  <span>Highway first</span>
                  <span>Optimized</span>
                </div>
              </div>

              <div className="bar-chart-grid">
                {[1, 0.75, 0.5, 0.25, 0].map((tick) => (
                  <div className="bar-grid-line" key={tick} style={{ bottom: tick * 100 + '%' }}>
                    <span>
                      {fmt(Math.round(chartMax * tick))}
                      {activeMetric.unit}
                    </span>
                  </div>
                ))}

                <div className="bar-groups">
                  {benchmark.map((row) => {
                    const bVal = row.baseVal[metric]
                    const oVal = row.optVal[metric]
                    const bPct = Math.min(100, (bVal / chartMax) * 100)
                    const oPct = Math.min(100, (oVal / chartMax) * 100)
                    const isCurrent = activeStorm === row.storm.end
                    return (
                      <button
                        type="button"
                        key={row.storm.end}
                        className={'bar-group ' + (isCurrent ? 'current' : '')}
                        onMouseEnter={() => setHovered(row.storm.end)}
                        onMouseLeave={() => setHovered('')}
                        onFocus={() => setHovered(row.storm.end)}
                        onBlur={() => setHovered('')}
                        onClick={() => onOpenSaved(row.saved, row.storm, 'map')}
                        title={`${stormDate(row.storm)}: Highway first ${fmt(Math.round(bVal))}${activeMetric.unit}, Optimized ${fmt(Math.round(oVal))}${activeMetric.unit}`}
                      >
                        <div className="bar-pair">
                          <i className="bar-hf" style={{ height: Math.max(2, bPct) + '%' }} />
                          <i className="bar-opt" style={{ height: Math.max(2, oPct) + '%' }} />
                        </div>
                        <span className="bar-label">
                          <b>{stormDate(row.storm)}</b>
                          <small>{row.storm.mm} mm</small>
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="bar-summaries">
                {benchmark.map((row) => (
                  <div key={row.storm.end} className="bar-hover-summary" aria-hidden={row !== highlighted}>
                    <strong>
                      {stormDate(row.storm)} ({row.storm.mm} mm · {fmt(row.storm.closed.length)} blocked roads)
                    </strong>
                    <span>
                      Highway first {fmt(+row.baseVal[metric].toFixed(1))}{activeMetric.unit} · Optimized{' '}
                      {fmt(+row.optVal[metric].toFixed(1))}{activeMetric.unit} · Select a bar to play on the map
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="bench-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Storm</th>
                    <th>Snow</th>
                    <th>Blocked</th>
                    <th>Reconnected (HF → Opt)</th>
                    <th>Access AUC (HF → Opt)</th>
                    <th>Hospital wait (HF → Opt)</th>
                    <th>Open</th>
                  </tr>
                </thead>
                <tbody>
                  {benchmark.map((row) => {
                    const isCurrent = activeStorm === row.storm.end
                    return (
                      <tr key={row.storm.end} className={isCurrent ? 'active-row' : ''}>
                        <td>{stormDate(row.storm)}</td>
                        <td>{row.storm.mm} mm</td>
                        <td>{fmt(row.storm.closed.length)}</td>
                        <td>
                          {fmt(row.baseVal.people)} → <b>{fmt(row.optVal.people)}</b>
                        </td>
                        <td>
                          {row.baseVal.auc.toFixed(1)}% → <b>{row.optVal.auc.toFixed(1)}%</b>
                        </td>
                        <td>
                          {row.baseVal.hospital.toFixed(1)} h → <b>{row.optVal.hospital.toFixed(1)} h</b>
                        </td>
                        <td className="bench-actions">
                          <button
                            className="small"
                            onClick={() => onOpenSaved(row.saved, row.storm, 'map')}
                            title="Play on Storm map"
                          >
                            <MapIcon />
                            Map
                          </button>
                          <button
                            className="small"
                            onClick={() => onOpenSaved(row.saved, row.storm, 'plan')}
                            title="Inspect full recovery plan"
                          >
                            <Route />
                            Plan
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </section>
      ) : (
        <section className="panel empty">
          <span>
            Precomputed cross-storm benchmarks are available on the 4-district OSM network.
          </span>
          <button className="primary yellow" onClick={onLoadDistricts}>
            Load 4-district benchmarks
          </button>
        </section>
      )}

      <section className="analytics-active" aria-label="Active simulation breakdown">
        <RunContext s={s} c={c} plan={plan} title="Breakdown for active simulation" />

        {!plan && (
          <section className="panel empty">
            <span>
              No plan calculated yet for this exact configuration. Run optimization to compare which
              road classes and districts are cleared first.
            </span>
            <button className="primary yellow" disabled={busy} onClick={onRunCurrent}>
              <Play fill="currentColor" />
              Run optimization
            </button>
          </section>
        )}

        <div className="analytics-split">
          <section className="panel">
            <div className="panel-head">
              <h2>
                <Layers />
                Blocked roads by road class
              </h2>
              <small>{fmt(c.closed.length)} blocked</small>
            </div>
            <p className="run-caption">{runSummary(s, c, plan)}</p>
            <div className="bench-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Road class</th>
                    <th>Blocked</th>
                    <th>Length</th>
                    <th>Clearance</th>
                    {plan && <th>Cleared (HF → Opt)</th>}
                  </tr>
                </thead>
                <tbody>
                  {roadClasses.map((row) => (
                    <tr key={row.name}>
                      <td className="cap">{row.name.replaceAll('_', ' ')}</td>
                      <td>{fmt(row.blocked)}</td>
                      <td>{fmt(Math.round(row.km))} km</td>
                      <td>{fmt(Math.round(row.clearHrs))} h</td>
                      {plan && (
                        <td>
                          {fmt(row.base)} → <b>{fmt(row.opt)}</b>
                        </td>
                      )}
                    </tr>
                  ))}
                  {!roadClasses.length && (
                    <tr>
                      <td colSpan={plan ? 5 : 4}>No roads are currently blocked.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {regions.length > 0 && (
            <section className="panel">
              <div className="panel-head">
                <h2>
                  <Construction />
                  District impact &amp; clearance
                </h2>
                <small>{regions.length} districts</small>
              </div>
              <p className="run-caption">{runSummary(s, c, plan)}</p>
              <div className="bench-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>District</th>
                      <th>Blocked</th>
                      <th>Isolated</th>
                      <th>People cut off</th>
                      {regionPlanCounts && <th>Cleared (Opt)</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {regions.map((r) => (
                      <tr key={r.id}>
                        <td>{r.name}</td>
                        <td>
                          {fmt(r.blocked)} / {fmt(r.roads)}
                        </td>
                        <td>{fmt(r.isolated)}</td>
                        <td>{fmt(r.affected)}</td>
                        {regionPlanCounts && (
                          <td>
                            <b>{fmt(regionPlanCounts.get(r.id) ?? 0)}</b>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      </section>
    </div>
  )
}
