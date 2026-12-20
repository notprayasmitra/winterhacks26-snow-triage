import { memo, useMemo, useState } from 'react'
import {
  ArrowRight,
  BarChart3,
  CloudSnow,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  RotateCcw,
  Route,
} from 'lucide-react'
import { Network } from './Network'
import { gained } from './Results'
import { runFacts } from './RunContext'
import {
  fmt,
  stormDate,
  summarize,
  type Bounds,
  type Plan,
  type Scenario,
  type Settings,
  type Storm,
  type Strategy,
} from './model'
import type { SavedPlan } from './statewide'

const MapView = memo(Network)
const strategies = ['baseline', 'optimized'] as const

type Props = {
  s: Scenario
  c: Settings
  plan?: Plan
  savedPlans: SavedPlan[]
  storms: Storm[]
  activeStorm: string
  onSelectSaved: (saved: SavedPlan, storm: Storm, autoPlay: boolean) => void
  onLoadDistricts: () => void
  strategy: Strategy
  switchTo: (k: Strategy) => void
  time: number
  seek: (h: number) => void
  playing: boolean
  play: () => void
  closed: Set<string>
  reopened: Set<string>
  working: Set<string>
  served: Set<string>
  selected: string
  select: (id: string) => void
  onToggle: (id: string) => void
  area?: { bounds: Bounds; n: number }
  onOpenPlan: () => void
  onRun: () => void
  busy: boolean
  onOpenAnalytics: () => void
}

// Full-screen map view with a floating right sidebar to launch and scrub precomputed storm simulations.
export function MapPage({
  s,
  c,
  plan,
  savedPlans,
  storms,
  activeStorm,
  onSelectSaved,
  onLoadDistricts,
  strategy,
  switchTo,
  time,
  seek,
  playing,
  play,
  closed,
  reopened,
  working,
  served,
  selected,
  select,
  onToggle,
  area,
  onOpenPlan,
  onRun,
  busy,
  onOpenAnalytics,
}: Props) {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const presets = useMemo(() => {
    const byEnd = new Map(storms.map((st) => [st.end, st]))
    return savedPlans
      .map((saved) => ({ saved, storm: byEnd.get(saved.storm_end) }))
      .filter((x): x is { saved: SavedPlan; storm: Storm } => Boolean(x.storm))
      .sort((a, b) => b.storm.end.localeCompare(a.storm.end))
  }, [savedPlans, storms])

  const selectedResult = plan ? plan[strategy] : undefined
  const summary = plan ? summarize(s, c, plan, strategy) : undefined
  const facts = runFacts(s, c, plan)

  return (
    <div className="map-page">
      <MapView
        key={s.scenario_id + '-map'}
        schedule={selectedResult}
        area={area}
        embedded
        sidebarOpen={sidebarOpen}
        {...{ s, closed, reopened, working, served, selected, select, preview: !!plan }}
        onToggle={onToggle}
      />

      {!sidebarOpen ? (
        <button
          className="map-sidebar-toggle yellow"
          onClick={() => setSidebarOpen(true)}
          title="Show simulations sidebar"
        >
          <PanelRightOpen />
          <span>Simulations</span>
        </button>
      ) : (
        <aside className="panel map-sidebar" aria-label="Precomputed simulations">
          <div className="panel-head">
            <h2>
              <CloudSnow />
              Simulations
            </h2>
            <button
              className="plain"
              title="Collapse sidebar"
              aria-label="Collapse simulations sidebar"
              onClick={() => setSidebarOpen(false)}
            >
              <PanelRightClose />
            </button>
          </div>

          <div className="map-sidebar-body">
            <section className="sidebar-section">
              <div className="row between">
                <small>Precomputed storm runs</small>
                {presets.length > 0 && (
                  <small className="muted-tag">{presets.length} storms · Optimizer</small>
                )}
              </div>
              {presets.length > 0 ? (
                <div className="sim-buttons">
                  {presets.map(({ saved, storm }) => {
                    const active =
                      !!plan &&
                      activeStorm === storm.end &&
                      c.crews === saved.crews &&
                      c.hours === saved.shift_hours &&
                      !c.byRegion
                    return (
                      <button
                        key={storm.end}
                        className="sim-btn"
                        aria-pressed={active}
                        onClick={() => onSelectSaved(saved, storm, true)}
                      >
                        <span className="sim-btn-top">
                          <strong>{stormDate(storm)}</strong>
                          <span>{storm.mm} mm</span>
                        </span>
                        <span className="sim-btn-sub">
                          {fmt(storm.closed.length)} roads · {saved.crews} crews · {saved.shift_hours} h
                        </span>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div className="sim-empty">
                  <p className="hint">
                    Precomputed storm runs are bundled for the 4-district OSM network.
                  </p>
                  <button className="small yellow" onClick={onLoadDistricts}>
                    Load 4-district simulations
                    <ArrowRight />
                  </button>
                </div>
              )}
            </section>

            <section className="sidebar-section sidebar-context" aria-label="Simulation shown">
              <small>{plan ? 'Active simulation' : 'Current map scenario'}</small>
              <ul className="sidebar-facts">
                {facts.map(({ key, icon: Icon, label, text }) => (
                  <li key={key} title={label}>
                    <Icon aria-hidden="true" />
                    <span>{text}</span>
                  </li>
                ))}
              </ul>
            </section>

            {plan && selectedResult && summary ? (
              <section className="sidebar-section sidebar-playback">
                <div className="switch compact">
                  {strategies.map((k) => (
                    <button key={k} aria-pressed={strategy === k} onClick={() => switchTo(k)}>
                      {k === 'baseline' ? 'Highway first' : 'Optimized'}
                    </button>
                  ))}
                </div>

                <div className="row sidebar-scrub-row">
                  <button
                    className="square yellow"
                    title={playing ? 'Pause' : 'Play'}
                    aria-label={playing ? 'Pause playback' : 'Play clearance sequence'}
                    onClick={play}
                  >
                    {playing ? <Pause /> : <Play />}
                  </button>
                  <button
                    className="plain"
                    title="Restart"
                    aria-label="Restart timeline"
                    onClick={() => seek(0)}
                  >
                    <RotateCcw />
                  </button>
                  <input
                    className="sidebar-range"
                    aria-label="Timeline hour"
                    type="range"
                    value={time}
                    min={0}
                    step="any"
                    max={c.hours}
                    onChange={(e) => seek(+e.target.value)}
                  />
                  <b className="clock">
                    {time.toFixed(1)}/{c.hours}h
                  </b>
                </div>

                <div className="sidebar-kpis">
                  <div>
                    <small>Reconnected</small>
                    <strong>
                      {fmt(gained(selectedResult, time))}
                      <em> / {fmt(gained(selectedResult, c.hours))}</em>
                    </strong>
                  </div>
                  <div>
                    <small>Still blocked</small>
                    <strong>
                      {fmt(closed.size)}
                      <em> / {fmt(c.closed.length)}</em>
                    </strong>
                  </div>
                  <div>
                    <small>{summary.full_access_achieved ? 'Full access' : 'At shift end'}</small>
                    <strong>
                      {summary.full_access_achieved
                        ? selectedResult.metrics.time_to_full_access_hrs + ' h'
                        : selectedResult.metrics.reachable_target_pop
                          ? Math.floor(
                              (100 * selectedResult.metrics.total_reconnected_pop) /
                                selectedResult.metrics.reachable_target_pop,
                            ) + '%'
                          : '—'}
                    </strong>
                  </div>
                  <div>
                    <small>Crew-hours</small>
                    <strong>{fmt(selectedResult.metrics.total_crew_hours)}</strong>
                  </div>
                </div>

                <div className="row sidebar-links">
                  <button className="small" onClick={onOpenPlan}>
                    <Route />
                    Full plan
                  </button>
                  <button className="small" onClick={onOpenAnalytics}>
                    <BarChart3 />
                    Analytics
                  </button>
                </div>
              </section>
            ) : (
              <section className="sidebar-section">
                <p className="hint sidebar-note">
                  Run the current settings or select a storm above to replace them with a saved simulation.
                </p>
                <button className="yellow" disabled={busy} onClick={onRun}>
                  <Play /> {busy ? 'Planning…' : 'Run optimization'}
                </button>
              </section>
            )}
          </div>
        </aside>
      )}
    </div>
  )
}
