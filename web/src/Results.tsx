import { useMemo, useState, type CSSProperties } from 'react'
import { runSummary } from './RunContext'
import {
  ArrowRight,
  ChartNoAxesCombined,
  Clock3,
  Pause,
  Play,
  RotateCcw,
  ListOrdered,
  ChevronRight,
  Users,
  Download,
  Construction,
} from 'lucide-react'
import {
  fmt,
  summarize,
  timeline,
  roadName,
  regionName,
  type Plan,
  type Scenario,
  type Settings,
  type Strategy,
  type Result,
} from './model'

export type Report = { s: Scenario; c: Settings; plan: Plan }
const strategies = ['baseline', 'optimized'] as const
const PAGE = 50
const colors = { baseline: '#cf493a', optimized: '#117362' }
function rows({ s, c, plan }: Report) {
  const values = strategies.map((k) => {
    const { metrics: m, steps } = plan[k],
      summary = summarize(s, c, plan, k)
    return [
      fmt(summary.newly_reconnected_pop),
      summary.full_access_achieved ? m.time_to_full_access_hrs + ' h' : 'Not reached',
      fmt(m.total_crew_hours),
      String(plan[k].deferred_road_ids?.length ?? c.closed.length - steps.length),
      m.access_auc_pct === undefined ? '' : m.access_auc_pct + '%',
      m.mean_hours_to_hospital === undefined ? '' : m.mean_hours_to_hospital + ' h',
      m.pop_hours_without_access === undefined ? '' : fmt(Math.round(m.pop_hours_without_access)),
      m.pop_without_hospital_at_end === undefined ? '' : fmt(m.pop_without_hospital_at_end),
    ]
  })
  return [
    'People reconnected',
    'Time to full access',
    'Total crew-hours',
    'Roads still blocked',
    'Access over time',
    'Mean wait for hospital access',
    'Person-hours without access',
    'No hospital access at shift end',
  ]
    .map((label, i) => [label, values[0][i], values[1][i]])
    .filter(([, a, b]) => a !== '' || b !== '')
}
export function reportCsv(report: Report) {
  const { plan, s, c } = report
  const data = [
    ['Snow Triage', s.name, 'Simulated recovery for review', plan.meta?.engine ?? 'API'],
    ['Simulation', runSummary(s, c, plan)],
    ['Crews', c.crews, 'Shift hours', c.hours],
    ...Object.entries(c.byRegion ?? {}).map(([id, crews]) => [
      'District crews', s.regions?.find((r) => r.id === id)?.name ?? id, crews,
    ]),
    ['Blocked road IDs', ...c.closed],
    ...((s.storm ?? s.meta?.default_storm)
      ? [
          [
            'ERA5-Land storm end (UTC)',
            (s.storm ?? s.meta?.default_storm)!.end,
            'Water equivalent (mm)',
            (s.storm ?? s.meta?.default_storm)!.mm,
          ],
        ]
      : []),
    ...strategies
      .filter((k) => plan[k].deferred_road_ids)
      .map((k) => [k + ' deferred', ...plan[k].deferred_road_ids!]),
    ...Object.entries(plan.comparison ?? {}).filter(
      ([key]) =>
        key !== 'hours_to_full_access_saved' ||
        strategies.every((k) => plan[k].metrics.full_access_achieved),
    ),
    [],
    ['Metric', 'Highway first', 'Optimized'],
    ...rows(report),
    [],
    [
      'Strategy',
      'Road ID',
      'Road',
      'Start (h)',
      'End (h)',
      'Crews',
      'Newly reconnected',
      'Total connected',
      'Settlements reconnected',
      'Reason',
    ],
    ...strategies.flatMap((k) =>
      plan[k].steps.map((t) => [
        k,
        t.road_id,
        t.road_name,
        t.start_hour,
        t.end_hour,
        t.crews_used,
        t.newly_connected_pop,
        t.cumulative_connected_pop,
        t.villages_reconnected?.join(', ') ?? '',
        t.reason ?? '',
      ]),
    ),
  ]
  const text = data
    .map((row) =>
      row
        .map((x) => {
          const val = String(x)
          return '"' + (/^[\s]*[=+@-]/.test(val) ? "'" : '') + val.replaceAll('"', '""') + '"'
        })
        .join(','),
    )
    .join('\r\n')
  return text
}
export function download(report: Report) {
  const { s } = report
  const text = reportCsv(report)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8;' }))
  a.download = 'snow-triage-' + s.scenario_id + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
export function gained(r: Result, h: number) {
  return timeline(r).reduce((total, p) => (p.hour <= h ? p.people : total), 0)
}
// Dashboard-only teaser: headline numbers for both strategies, with the full chart on the plan page.
export function PlanPreview({ report, open }: { report: Report; open: () => void }) {
  const { plan, s, c } = report
  const facts = strategies.map((k) => {
    const m = plan[k].metrics,
      summary = summarize(s, c, plan, k)
    return {
      people: fmt(summary.newly_reconnected_pop),
      access: summary.full_access_achieved ? m.time_to_full_access_hrs + ' h' : 'Not reached',
      crew: fmt(m.total_crew_hours) + ' h',
    }
  })
  const items = [
    ['People reconnected', 'people'],
    ['Time to full access', 'access'],
    ['Crew-hours used', 'crew'],
  ] as const
  return (
    <section className="panel preview-panel">
      <div className="panel-head">
        <h2>
          <ChartNoAxesCombined />
          Plan preview
        </h2>
        <button className="plain" onClick={open}>
          View recovery plan <ArrowRight />
        </button>
      </div>
      <p className="run-caption">{runSummary(s, c, plan)}</p>
      <div className="preview-body">
        {items.map(([label, key]) => (
          <div key={key}>
            <small>{label}</small>
            <strong>{facts[1][key]}</strong>
            <span>Highway first · {facts[0][key]}</span>
          </div>
        ))}
      </div>
    </section>
  )
}
export function Comparison({ report, time }: { report: Report; time?: number }) {
  const { plan, c } = report
  const [at, hover] = useState<number>()
  const end = c.hours
  const hour = at ?? time
  const max = Math.max(1, ...strategies.map((k) => gained(plan[k], end)))
  const magnitude = 10 ** Math.floor(Math.log10(max))
  const top = Math.ceil(max / magnitude) * magnitude
  const x = (h: number) => (h / end) * 500
  const y = (n: number) => 148 - (140 * n) / top
  function path(r: Result) {
    let d = 'M0 148'
    for (const point of timeline(r)) d += ' H' + x(point.hour) + ' V' + y(point.people)
    return d + ' H500'
  }
  const diff = gained(plan.optimized, end) - gained(plan.baseline, end)
  const baselineHours = plan.baseline.metrics.total_crew_hours
  const saved =
    plan.comparison?.crew_hours_saved ?? baselineHours - plan.optimized.metrics.total_crew_hours
  const gain = plan.comparison?.pop_hours_of_access_gained
  return (
    <section className="panel comparison">
      <div className="panel-head">
        <h2>
          <ChartNoAxesCombined />
          Recovery comparison
        </h2>
        <button className="plain" onClick={() => download(report)}>
          Download CSV <Download />
        </button>
      </div>
      <p className="run-caption">{runSummary(report.s, report.c, plan)}</p>
      <div className="compare-body">
        <div className="chart">
          <div className="between row">
            <h3>People reconnected</h3>
            <div className="keys">
              <span>Highway first</span>
              <span>Optimized</span>
            </div>
          </div>
          <div
            className="plot"
            onPointerMove={(e) => {
              const b = e.currentTarget.getBoundingClientRect()
              hover(Math.round(((end * (e.clientX - b.left)) / b.width) * 10) / 10)
            }}
            onPointerLeave={() => hover(undefined)}
          >
            <svg
              viewBox="0 0 500 156"
              preserveAspectRatio="none"
              role="img"
              aria-label="Newly reconnected population over the shift"
            >
              {[0, 1, 2, 3, 4].map((i) => (
                <path key={i} stroke="#c9c6bb" strokeDasharray="4 4" d={'M0 ' + (8 + i * 35) + 'h500'} />
              ))}
              {strategies.map((k) => (
                <path key={k} d={path(plan[k]) + ' V148Z'} fill={colors[k]} fillOpacity=".12" />
              ))}
              {[...strategies].reverse().map((k) => (
                <path
                  key={k}
                  d={path(plan[k])}
                  stroke={colors[k]}
                  strokeWidth="3"
                  strokeDasharray={k === 'baseline' ? '7 4' : undefined}
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {hour !== undefined && (
                <path d={'M' + x(hour) + ' 0V148'} stroke="#242421" strokeWidth="2" />
              )}
            </svg>
            {[0, 1, 2, 3, 4].map((i) => (
              <span className="y" style={{ top: ((8 + i * 35) / 156) * 100 + '%' }} key={i}>
                {fmt((top * (4 - i)) / 4)}
              </span>
            ))}
            {[0, 1, 2, 3, 4].map((i) => (
              <span className="x" style={{ left: i * 25 + '%' }} key={i}>
                {+((i * end) / 4).toFixed(2)}h
              </span>
            ))}
            {at !== undefined && (
              <div
                className="tip"
                style={{ left: at > end / 2 ? '3%' : 'auto', right: at <= end / 2 ? '3%' : 'auto' }}
              >
                <strong>{at} h</strong>
                <br />
                Highway first · {fmt(gained(plan.baseline, at))}
                <br />
                Optimized · {fmt(gained(plan.optimized, at))}
              </div>
            )}
          </div>
          {gain !== undefined && (
            <div className="access-note">
              <strong>
                {fmt(Math.round(Math.abs(gain)))} person-hours {gain < 0 ? 'lost' : 'gained'}
              </strong>
              <p>
                Access over time measures how much of the shift people could reach both services.
                Hospital waits are capped at the shift length.
              </p>
            </div>
          )}
        </div>
        <div className="metrics">
          <table>
            <thead>
              <tr>
                <th>Metric</th>
                <th>Highway first</th>
                <th>Optimized</th>
              </tr>
            </thead>
            <tbody>
              {rows(report).map(([label, a, b]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td>{a}</td>
                  <td>{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            {diff === 0
              ? 'Both plans reconnect the same number of people by shift end.'
              : `The optimized plan reconnects ${fmt(Math.abs(diff))} ${diff > 0 ? 'more' : 'fewer'} people in ${end} hours.`}{' '}
            {saved > 0 &&
              diff >= 0 &&
              `It uses ${fmt(+saved.toFixed(2))} fewer crew-hours (${+((100 * saved) / baselineHours).toFixed(1)}% less).`}
          </p>
        </div>
      </div>
    </section>
  )
}
type Mark = { hour: number; label: string }
// Moments worth jumping to: first relief, half the people back, and full access.
function milestones(r: Result, full: boolean, hours: number): Mark[] {
  const line = timeline(r).filter((p) => p.people > 0),
    total = line.at(-1)?.people ?? 0,
    marks: Mark[] = []
  if (line.length) marks.push({ hour: line[0].hour, label: 'First people reconnected' })
  const half = line.find((p) => p.people >= total / 2)
  if (half) marks.push({ hour: half.hour, label: 'Half reconnected' })
  const done = r.metrics.time_to_full_access_hrs
  if (full && done > 0 && done <= hours) marks.push({ hour: done, label: 'Full access' })
  // Milestones that land on the same hour collapse into the most significant one.
  return marks.filter((m, i) => marks[i + 1]?.hour !== m.hour)
}
const MAX_TICKS = 60
export function Sequence({
  report,
  strategy,
  switchTo,
  time,
  seek,
  playing,
  play,
  select,
  selected,
}: {
  report: Report
  strategy: Strategy
  switchTo: (k: Strategy) => void
  time: number
  seek: (h: number) => void
  playing: boolean
  play: () => void
  select: (id: string) => void
  selected: string
}) {
  const { plan, c } = report
  const deferred = plan[strategy].deferred_road_ids ?? []
  const steps = useMemo(
    () =>
      [...plan[strategy].steps].sort((a, b) => a.start_hour - b.start_hour || a.end_hour - b.end_hour),
    [plan, strategy],
  )
  const full = summarize(report.s, c, plan, strategy).full_access_achieved
  const marks = useMemo(() => milestones(plan[strategy], full, c.hours), [plan, strategy, full, c.hours])
  const ticks = useMemo(
    () => (steps.length > MAX_TICKS ? [] : [...new Set(steps.map((t) => t.end_hour))]),
    [steps],
  )
  const left = deferred.length || Math.max(0, c.closed.length - steps.length)
  const at = (h: number) => `calc(9.5px + (100% - 19px) * ${Math.min(1, h / c.hours)})`
  // Statewide plans can have thousands of steps: render a page at a time.
  const [limit, setLimit] = useState(PAGE),
    [deferredLimit, setDeferredLimit] = useState(PAGE)
  const roads = new Map(report.s.edges.map((e) => [e.id, e]))
  const chosen = steps.findIndex((t) => t.road_id === selected)
  const shown = Math.max(limit, chosen + 1)
  return (
    <section className="panel sequence">
      <div className="panel-head">
        <h2>
          <ListOrdered />
          Clearance sequence
        </h2>
      </div>
      <div className="switch">
        {strategies.map((k) => (
          <button key={k} aria-pressed={strategy === k} onClick={() => switchTo(k)}>
            {k === 'baseline' ? 'Highway first' : 'Optimized'}
          </button>
        ))}
      </div>
      <div className="timeline">
        <div className="row">
          <button className="square yellow" title={playing ? 'Pause' : 'Play'} onClick={play}>
            {playing ? <Pause /> : <Play />}
          </button>
          <button className="plain" title="Restart" onClick={() => seek(0)}>
            <RotateCcw />
          </button>
          <div className="scrub" style={{ '--p': (100 * time) / c.hours + '%' } as CSSProperties}>
            <input
              aria-label="Timeline hour"
              type="range"
              value={time}
              min={0}
              step="any"
              max={c.hours}
              onChange={(e) => seek(+e.target.value)}
            />
            {ticks.map((h) => (
              <i className={time >= h ? 'tick passed' : 'tick'} key={h} style={{ left: at(h) }} />
            ))}
            {marks.map((m) => (
              <button
                className={time >= m.hour ? 'mark passed' : 'mark'}
                key={m.label}
                style={{ left: at(m.hour) }}
                title={m.label + ' · ' + +m.hour.toFixed(1) + ' h'}
                aria-label={m.label + ' at ' + +m.hour.toFixed(1) + ' hours'}
                onClick={() => seek(m.hour)}
              />
            ))}
          </div>
          <b className="clock">
            {time.toFixed(1)} / {c.hours}h
          </b>
        </div>
        <p>
          <Users />
          {fmt(gained(plan[strategy], time))} people reconnected
        </p>
        {marks.length > 0 && (
          <div className="milestones">
            {marks.map((m) => (
              <button
                key={m.label}
                className={time >= m.hour ? 'passed' : ''}
                onClick={() => seek(m.hour)}
              >
                <i />
                {m.label}
                <b>{+m.hour.toFixed(1)} h</b>
              </button>
            ))}
          </div>
        )}
        {left > 0 && (
          <p className="leftover">
            <Construction />
            {left} road{left === 1 ? '' : 's'} stay blocked at shift end.{' '}
            {strategy === 'optimized' && full
              ? 'The plan stops once every settlement can reach a hospital and a supply centre.'
              : 'The shift ends before crews can clear them.'}
          </p>
        )}
      </div>
      <div className="steps">
        {steps.length ? (
          steps.slice(0, shown).map((t, i) => (
            <button
              className={selected === t.road_id ? 'chosen' : ''}
              key={t.road_id}
              onClick={() => {
                seek(t.end_hour)
                select(t.road_id)
              }}
            >
              <strong className={time >= t.end_hour ? 'done' : time >= t.start_hour ? 'active' : ''}>
                {i + 1}
              </strong>
              <span>
                {roads.get(t.road_id) ? roadName(roads.get(t.road_id)!) : t.road_name}
                {roads.get(t.road_id)?.region && (
                  <em className="step-region"> · {regionName(report.s, roads.get(t.road_id)!.region)}</em>
                )}
                <small>
                  <Clock3 />
                  {t.start_hour}–{t.end_hour}h · {t.crews_used} crew{t.crews_used === 1 ? '' : 's'} · +
                  {fmt(t.newly_connected_pop)}
                </small>
              </span>
              <ChevronRight />
            </button>
          ))
        ) : (
          <p>
            {c.closed.length
              ? 'No roads scheduled. Check service access and shift length.'
              : 'All roads are open.'}
          </p>
        )}
        {steps.length > shown && (
          <button className="more" onClick={() => setLimit(shown + PAGE)}>
            Show {Math.min(PAGE, steps.length - shown)} more of {fmt(steps.length - shown)} remaining
          </button>
        )}
        {deferred.length > 0 && (
          <details className="deferred">
            <summary>Deferred roads ({deferred.length})</summary>
            {deferred.slice(0, deferredLimit).map((id) => {
              const road = roads.get(id)
              return (
                <button
                  key={id}
                  className={selected === id ? 'chosen' : ''}
                  onClick={() => {
                    seek(c.hours)
                    select(id)
                  }}
                >
                  {id} · {road ? roadName(road) : id}
                  <ChevronRight />
                </button>
              )
            })}
            {deferred.length > deferredLimit && (
              <button className="more" onClick={() => setDeferredLimit(deferredLimit + PAGE)}>
                Show {Math.min(PAGE, deferred.length - deferredLimit)} more
              </button>
            )}
          </details>
        )}
      </div>
    </section>
  )
}
