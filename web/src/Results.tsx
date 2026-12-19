import { useState } from 'react'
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
} from 'lucide-react'
import {
  fmt,
  summarize,
  timeline,
  roadName,
  type Plan,
  type Scenario,
  type Settings,
  type Strategy,
  type Result,
} from './model'

export type Report = { s: Scenario; c: Settings; plan: Plan }
const strategies = ['baseline', 'optimized'] as const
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
      m.pop_hours_without_access === undefined ? '' : fmt(m.pop_hours_without_access),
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
export function download(report: Report) {
  const { plan, s, c } = report
  const data = [
    ['Snow Triage', s.name, 'Simulated recovery for review', plan.meta?.engine ?? 'API'],
    ['Crews', c.crews, 'Shift hours', c.hours],
    ['Blocked road IDs', ...c.closed],
    ...(s.storm
      ? [['ERA5-Land storm end (UTC)', s.storm.end, 'Water equivalent (mm)', s.storm.mm]]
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
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8;' }))
  a.download = 'snow-triage-' + s.scenario_id + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
function gained(r: Result, h: number) {
  return timeline(r).reduce((total, p) => (p.hour <= h ? p.people : total), 0)
}
export function Comparison({
  report,
  open,
  time,
}: {
  report: Report
  open?: () => void
  time?: number
}) {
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
        {open ? (
          <button className="plain" onClick={open}>
            View plan <ArrowRight />
          </button>
        ) : (
          <button className="plain" onClick={() => download(report)}>
            Download CSV <Download />
          </button>
        )}
      </div>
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
                {fmt(Math.abs(gain))} person-hours {gain < 0 ? 'lost' : 'gained'}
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
  const steps = [...plan[strategy].steps].sort(
    (a, b) => a.start_hour - b.start_hour || a.end_hour - b.end_hour,
  )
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
          <input
            aria-label="Timeline hour"
            type="range"
            value={time}
            min={0}
            step={0.01}
            max={c.hours}
            onChange={(e) => seek(+e.target.value)}
          />
          <b>
            {+time.toFixed(1)} / {c.hours}h
          </b>
        </div>
        <p>
          <Users />
          {fmt(gained(plan[strategy], time))} people reconnected
        </p>
      </div>
      <div className="steps">
        {steps.length ? (
          steps.map((t, i) => (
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
                {t.road_name}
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
        {deferred.length > 0 && (
          <details className="deferred">
            <summary>Deferred roads ({deferred.length})</summary>
            {deferred.map((id) => {
              const road = report.s.edges.find((e) => e.id === id)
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
          </details>
        )}
      </div>
    </section>
  )
}
