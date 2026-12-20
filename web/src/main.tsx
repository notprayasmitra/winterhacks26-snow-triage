import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  UsersRound,
  House,
  HardHat,
  LayoutDashboard,
  Route,
  Download,
  CircleHelp,
  MapPin,
  ChevronDown,
  SlidersHorizontal,
  RotateCcw,
  Shuffle,
  Minus,
  Plus,
  Clock3,
  Users,
  Construction,
  ArrowRight,
  ArrowLeft,
  X,
  AlertTriangle,
  Play,
  Check,
  LoaderCircle,
  Timer,
  BookOpen,
} from 'lucide-react'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/space-grotesk'
import '@fontsource/ibm-plex-mono/latin-600.css'
import './style.css'
import {
  LARGE,
  access,
  defaults,
  fmt,
  randomRoads,
  regionBounds,
  regionStats,
  stormDate,
  stormScenario,
  type Bounds,
  type Settings,
  type Scenario,
  type Plan,
  type Strategy,
} from './model'
import { demo, simulateDemo } from './demo'
import { fastPlan } from './fastplan'
import { SYNTHETIC_ID, statewide } from './synthetic'
import { Regions } from './Regions'
import { Docs } from './Docs'
import * as api from './api'
import Snowfall from './Snowfall'
import storms from './storms.json'
import { Network } from './Network'
import { Comparison, PlanPreview, download, gained, Sequence } from './Results'

function Dialog({
  title,
  children,
  close,
  busy = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  busy?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <div className="panel-head">
        <h2>{title}</h2>
        <button title="Close" className="plain" disabled={busy} onClick={close}>
          <X />
        </button>
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>
  )
}

function Counter({
  label,
  value,
  max,
  onChange,
  icon,
  unit,
}: {
  label: string
  value: number
  max: number
  onChange: (n: number) => void
  icon: ReactNode
  unit?: string
}) {
  const [draft, set] = useState<string>()
  function commit() {
    if (draft !== undefined) {
      if (draft.trim() && !isNaN(+draft)) onChange(Math.max(1, Math.min(max, Math.round(+draft))))
      set(undefined)
    }
  }
  return (
    <div className="counter">
      <div className="row between">
        <label htmlFor={label}>
          {icon}
          {label}
        </label>
        <div className="stepper">
          <button disabled={value <= 1} title={'Decrease ' + label} onClick={() => onChange(value - 1)}>
            <Minus />
          </button>
          <span>
            <input
              id={label}
              inputMode="numeric"
              value={draft ?? value}
              onFocus={(e) => e.target.select()}
              onChange={(e) => set(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
              onBlur={commit}
            />
            {unit}
          </span>
          <button
            title={'Increase ' + label}
            disabled={value >= max}
            onClick={() => onChange(value + 1)}
          >
            <Plus />
          </button>
        </div>
      </div>
      <input
        aria-label={label + ' slider'}
        type="range"
        min={1}
        max={max}
        value={value}
        onChange={(e) => onChange(+e.target.value)}
        style={{
          background: `linear-gradient(to right,var(--ink) ${((value - 1) / (max - 1)) * 100}%,#e2dfd4 0)`,
        }}
      />
    </div>
  )
}
const MapView = memo(Network)
const PLAY_MS = 20000 // a full shift plays in 20 seconds
const statIcons = [Construction, UsersRound, House, HardHat]
// The plan view reports outcomes, not the current situation, so its cards have their own icons.
const planIcons = [UsersRound, Timer, HardHat, Construction]
// Browser planning: the exhaustive demo simulator for small graphs, a fast heuristic for large ones.
const offlinePlan = (s: Scenario, c: Settings) =>
  s.edges.length > LARGE ? fastPlan(s, c) : simulateDemo(s, c)
// ?stress=5000 opens the synthetic statewide network with that many settlements.
const stressSize = Math.min(20000, Math.max(200, +(new URLSearchParams(location.search).get('stress') ?? 0) || 2500))
const stressRequested = new URLSearchParams(location.search).has('stress')
let stressCache: Scenario | undefined
const stress = () => (stressCache ??= statewide(stressSize))
function App() {
  const [online, connect] = useState(!!api.base)
  const [list, setList] = useState<Scenario[]>([demo]),
    [s, scenario] = useState(demo)
  const [c, settings] = useState(defaults(demo)),
    [plan, result] = useState<Plan>()
  const [view, show] = useState<'dashboard' | 'plan' | 'docs'>('dashboard')
  const [dialog, open] = useState(''),
    [busy, wait] = useState(!!api.base),
    [error, warn] = useState('')
  const [time, setTime] = useState(0),
    [playing, setPlaying] = useState(false),
    [strategy, strategySet] = useState<Strategy>('optimized')
  const [selected, select] = useState('')
  const [loading, load] = useState(!!api.base)
  const [area, zoomTo] = useState<{ bounds: Bounds; n: number }>()
  const [scope, setScope] = useState({ region: '', count: 15 })
  const preview = view === 'plan' && !!plan
  const docs = view === 'docs'
  const report = plan && { s, c, plan }
  const stormBase = list.find(
    (item) =>
      item.scenario_id === 'himachal_dec18' &&
      item.edges.length === Object.keys(storms[0].hours).length &&
      item.edges.every((e) => e.id in storms[0].hours),
  )
  const selectedResult = preview ? plan[strategy] : undefined
  const engine = plan?.meta?.engine
  function seek(h: number) {
    setPlaying(false)
    setTime(h)
    select('')
  }
  function dashboard() {
    seek(0)
    show('dashboard')
  }
  function openDocs() {
    setPlaying(false)
    show('docs')
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  function change(next: Settings) {
    settings(next)
    dashboard()
    result(undefined)
    warn('')
  }
  async function run(next = s, config = c, review = true, remote = online) {
    wait(true)
    warn('')
    seek(0)
    try {
      // Synthetic scenarios only exist in the browser, so they never go to the API.
      const p =
        remote && !next.meta?.synthetic ? await api.plan(next, config) : offlinePlan(next, config)
      result(p)
      if (review) {
        strategySet('optimized')
        show('plan')
        window.scrollTo({ top: 0, behavior: 'instant' })
      }
      if (p.meta?.engine === 'builtin_fallback_simulator')
        warn(
          'The backend is using its fallback simulator. Check the optimizer layer before presenting results.',
        )
      else if (p.meta?.scenario_source === 'builtin_default' && remote && !api.local)
        warn(
          'The API used its built-in scenario. Verify the saved scenario before relying on clearance times.',
        )
    } catch (e) {
      warn((e as Error).message)
    } finally {
      wait(false)
    }
  }
  async function choose(next: Scenario, remote = online) {
    scenario(next)
    const config = defaults(next)
    setScope({ region: '', count: Math.min(next.edges.length > LARGE ? 150 : 15, next.edges.length) })
    change(config)
    await run(next, config, false, remote)
  }
  async function boot(remote: boolean) {
    wait(true)
    load(true)
    warn('')
    if (remote)
      try {
        const data = await api.scenarios()
        setList(data.scenarios)
        connect(true)
        await choose(
          data.scenarios.find((x) => x.scenario_id === data.default_scenario_id) ?? data.scenarios[0],
          true,
        )
        if (stressRequested) await choose(stress(), true)
        if (data.warning)
          warn('The API is serving the built-in scenario. Saved scenarios are unavailable.')
        load(false)
        return
      } catch (e) {
        warn((e as Error).message)
      }
    connect(false)
    setList([demo])
    await choose(stressRequested ? stress() : demo, false)
    if (remote)
      warn(
        (api.local ? 'Local Python backend unavailable.' : 'API unavailable.') +
          ' Showing the local demo. Changes stay in this browser.',
      )
    load(false)
  }
  useEffect(() => {
    void boot(!!api.base)
  }, [])
  useEffect(() => {
    if (!playing) return
    // Advance by elapsed wall-clock time on every frame so the slider and clock glide.
    let frame = 0,
      last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(now - last, 100)
      last = now
      setTime((h) => Math.min(c.hours, h + (dt * c.hours) / PLAY_MS))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, c.hours])
  useEffect(() => {
    if (time >= c.hours) setPlaying(false)
  }, [time, c.hours])
  // Roads only change state when a job starts or ends, so recompute the map state at those
  // moments rather than on every animation frame.
  const phase = useMemo(() => {
    if (!preview) return 0
    let n = 0
    for (const t of plan[strategy].steps) n += +(t.start_hour <= time) + +(t.end_hour <= time)
    return n
  }, [plan, strategy, preview, time])
  const { closed, reopened, working, impact } = useMemo(() => {
    const closed = new Set(c.closed),
      working = new Set<string>(),
      reopened = new Set<string>()
    if (preview)
      for (const t of plan[strategy].steps) {
        if (t.end_hour <= time) {
          closed.delete(t.road_id)
          reopened.add(t.road_id)
        } else if (t.start_hour <= time) working.add(t.road_id)
      }
    return { closed, reopened, working, impact: access(s, closed) }
  }, [s, c, plan, strategy, phase, preview])
  const regions = useMemo(() => regionStats(s, closed, impact.served), [s, closed, impact])
  function focusRegion(id: string) {
    const bounds = regionBounds(s, id)
    if (!bounds) return
    zoomTo((a) => ({ bounds, n: (a?.n ?? 0) + 1 }))
    document.querySelector('.map-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  const review = () => {
    seek(0)
    show('plan')
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  function modal(name: string) {
    setPlaying(false)
    open(name)
  }
  // Stable identity so the memoized map is not re-rendered on every animation frame.
  const latest = useRef({ c, change })
  latest.current = { c, change }
  const toggle = useCallback((id: string) => {
    const { c, change } = latest.current
    change({
      ...c,
      closed: c.closed.includes(id) ? c.closed.filter((k) => k !== id) : [...c.closed, id],
    })
  }, [])
  // [label, value, optional "/ total" suffix]
  const cards: (readonly [string, string, string?])[] = selectedResult
    ? [
        [
          'People reconnected',
          fmt(gained(selectedResult, time)),
          fmt(gained(selectedResult, c.hours)),
        ],
        [
          'Time to full access',
          selectedResult.metrics.full_access_achieved === false
            ? 'Not reached'
            : selectedResult.metrics.time_to_full_access_hrs + ' h',
        ],
        ['Crew-hours used', fmt(selectedResult.metrics.total_crew_hours)],
        ['Still blocked', fmt(closed.size), fmt(c.closed.length)],
      ]
    : [
        ['Roads blocked', fmt(closed.size), fmt(s.edges.length)],
        ['People affected', fmt(impact.affected)],
        ['Isolated villages', fmt(impact.isolated.length)],
        ['Available crews', fmt(c.crews)],
      ]
  return (
    <>
      <div className="shell">
      <header>
        <div className="wrap header-inner">
          <button className="brand" disabled={busy} onClick={dashboard}>
            <img src="/mark.svg" width="42" alt="" />
            Snow Triage
          </button>
          <nav>
            <button disabled={busy} aria-current={!preview && !docs ? 'page' : undefined} onClick={dashboard}>
              <LayoutDashboard />
              Dashboard
            </button>
            <button
              aria-current={preview ? 'page' : undefined}
              disabled={busy}
              onClick={() => (plan ? review() : void run())}
            >
              <Route />
              Recovery plan
            </button>
          </nav>
          <div className="row utilities">
            <button className="mode plain" onClick={() => modal('about')}>
              <i />
              {online
                ? api.local
                  ? 'Local backend'
                  : api.localStack
                    ? 'SAM Local'
                    : 'API mode'
                : 'Demo mode'}
            </button>
            <button
              className="docs plain"
              aria-current={docs ? 'page' : undefined}
              title="What Snow Triage does and how to use it"
              onClick={openDocs}
            >
              <BookOpen />
              <span>Docs</span>
            </button>
            <button className="square" title="Help and data sources" onClick={() => modal('about')}>
              <CircleHelp />
            </button>
            <button
              aria-label="Export report"
              className="export"
              disabled={!report || busy}
              onClick={() => report && download(report)}
              title={report ? 'Export report as CSV' : 'Run optimization to export a report'}
            >
              <Download />
              <span>Export</span>
            </button>
          </div>
        </div>
      </header>
      <main className={'wrap ' + (preview ? 'view-plan' : 'view-dashboard')}>
        {docs ? (
          <Docs back={dashboard} />
        ) : loading ? (
          <div className="loading">
            <LoaderCircle /> Loading road network…
          </div>
        ) : (
          <>
            {error && (
              <div role="alert">
                <AlertTriangle />
                {error}
                <div className="row">
                  <button disabled={busy} onClick={() => boot(true)}>
                    Retry API
                  </button>
                  {online && (
                    <button disabled={busy} onClick={() => boot(false)}>
                      Local demo
                    </button>
                  )}
                  <button className="plain" title="Dismiss" onClick={() => warn('')}>
                    <X />
                  </button>
                </div>
              </div>
            )}
            <div className="intro">
              <div className="title">
                <h1>{preview ? 'Recovery plan' : 'Recovery dashboard'}</h1>
                {preview ? (
                  <p className="lede">
                    <button className="plain" onClick={dashboard}>
                      <ArrowLeft />
                      Edit scenario
                    </button>
                    <small>
                      {c.crews} crews · {c.hours}h shift · Simulated, for review
                    </small>
                  </p>
                ) : (
                  <p className="lede">
                    <small>Current closures · Who is cut off right now</small>
                  </p>
                )}
              </div>
              <div className="row scenario">
                <small>Scenario</small>
                <button onClick={() => modal('scenario')} disabled={busy}>
                  <MapPin />
                  {s.storm
                    ? s.name
                    : s.scenario_id === 'himachal_dec18'
                      ? 'Himachal Pradesh · Dec 18'
                      : s.name}
                  <ChevronDown />
                </button>
              </div>
            </div>
            {s.meta?.synthetic && (
              <div className="storm-caption synthetic">
                <b>Synthetic statewide network</b> Generated roads, settlements, populations, closures and
                clearance times for testing the dashboard at state scale. Not real data.
              </div>
            )}
            {s.storm && (
              <div className="storm-caption">
                <b>ERA5-Land · {s.storm.mm} mm water equivalent over 72 h</b> Manali and Lahaul-Spiti ·
                Simulated closures and clearance times
              </div>
            )}
            <div className="cards">
              {cards.map(([label, value, total], i) => {
                const Icon = (preview ? planIcons : statIcons)[i]
                return (
                  <div className="stat panel" key={label}>
                    <div>
                      <small>{label}</small>
                      <strong
                        style={
                          value.length > 6
                            ? {
                                fontSize:
                                  'min(clamp(30px, 3.22vw, 54px), ' + 103 / value.length + 'cqw)',
                              }
                            : undefined
                        }
                      >
                        {value}
                        {total && <em> / {total}</em>}
                      </strong>
                    </div>
                    <span className="stat-icon" aria-hidden="true">
                      <Icon />
                    </span>
                  </div>
                )
              })}
            </div>
            <div className="workspace" inert={busy}>
              <MapView
                key={s.scenario_id + (s.storm?.end ?? '') + view}
                schedule={selectedResult}
                area={area}
                {...{ s, closed, reopened, working, served: impact.served, selected, select, preview }}
                onToggle={toggle}
              />
              {preview && report ? (
                <Sequence
                  {...{ report, strategy, time, playing, seek, select, selected }}
                  switchTo={(k) => {
                    strategySet(k)
                    seek(0)
                  }}
                  play={() => {
                    if (time >= c.hours) setTime(0)
                    setPlaying(!playing)
                    select('')
                  }}
                />
              ) : (
                <section className="panel controls">
                  <div className="panel-head">
                    <h2>
                      <SlidersHorizontal />
                      Scenario controls
                    </h2>
                    <button className="plain reset" onClick={() => choose(s)}>
                      <RotateCcw />
                      Reset
                    </button>
                  </div>
                  <div className="control-body">
                    <div className="closures">
                      <h3>
                        <Construction />
                        Road closures
                      </h3>
                      {s.edges.length > LARGE && (
                        <div className="row scope">
                          <label>
                            <span>Roads</span>
                            <input
                              type="number"
                              min={1}
                              max={s.edges.length}
                              value={scope.count}
                              onChange={(e) =>
                                setScope({
                                  ...scope,
                                  count: Math.max(1, Math.min(s.edges.length, Math.round(+e.target.value) || 1)),
                                })
                              }
                            />
                          </label>
                          {!!s.regions?.length && (
                            <label>
                              <span>In</span>
                              <select
                                value={scope.region}
                                onChange={(e) => setScope({ ...scope, region: e.target.value })}
                              >
                                <option value="">Whole state</option>
                                {s.regions.map((r) => (
                                  <option key={r.id} value={r.id}>
                                    {r.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                        </div>
                      )}
                      <div className="row">
                        <button
                          onClick={() =>
                            change({ ...c, closed: randomRoads(s, scope.count, scope.region) })
                          }
                        >
                          <Shuffle />
                          Close {fmt(Math.min(scope.count, s.edges.length))} random
                        </button>
                        <button disabled={!c.closed.length} onClick={() => change({ ...c, closed: [] })}>
                          Clear all
                        </button>
                      </div>
                      {s.edges.length > LARGE && (
                        <p className="hint">
                          {fmt(c.closed.length)} roads blocked. Use Roads on the map to find, filter and
                          toggle individual roads.
                        </p>
                      )}
                    </div>
                    <Counter
                      label="Clearance crews"
                      value={c.crews}
                      max={50}
                      icon={<Users />}
                      onChange={(crews) => change({ ...c, crews })}
                    />
                    <Counter
                      label="Shift duration"
                      value={c.hours}
                      max={168}
                      unit="h"
                      icon={<Clock3 />}
                      onChange={(hours) => change({ ...c, hours })}
                    />
                    <button className="primary yellow" disabled={busy} onClick={() => run()}>
                      {busy ? <LoaderCircle /> : <Play fill="currentColor" />}
                      {busy ? 'Planning…' : 'Run optimization'}
                      <ArrowRight />
                    </button>
                  </div>
                </section>
              )}
            </div>
            {preview && report ? (
              <Comparison report={report} time={time} />
            ) : (
              <>
                {regions.length > 0 && (
                  <Regions stats={regions} focus={focusRegion} synthetic={s.meta?.synthetic} />
                )}
                {report ? (
                  <PlanPreview report={report} open={review} />
                ) : (
                  <section className="panel empty">
                    {busy
                      ? 'Calculating both plans…'
                      : 'Run optimization to compare recovery under the new settings.'}
                  </section>
                )}
                <Snowfall />
              </>
            )}
            <footer>
              <span>Snow Triage · Himachal Pradesh</span>
              <button className="plain" onClick={() => modal('about')}>
                Simulated estimates · Approximate roads <CircleHelp />
              </button>
            </footer>
          </>
        )}
      </main>
      </div>
      {dialog === 'scenario' && (
        <Dialog title="Choose scenario" close={() => open('')}>
          {list.map((item) => (
            <button
              className="scenario-option"
              key={item.scenario_id}
              onClick={() => {
                open('')
                choose(item)
              }}
            >
              <span>
                {item.name}
                <p>{item.description}</p>
              </span>
              {item === s && <Check />}
            </button>
          ))}
          <h3>Scale testing</h3>
          <button
            className="scenario-option synthetic"
            onClick={() => {
              open('')
              choose(stress())
            }}
          >
            <span>
              Statewide stress test (synthetic)
              <p>
                About {fmt(stressSize)} generated settlements across Himachal&apos;s 12 districts. Tests
                the map, region table and long plans at state scale. Planned in the browser with a fast
                heuristic, not the Python optimizer. Add <code>?stress=8000</code> to the URL to change
                the size.
              </p>
            </span>
            {s.scenario_id === SYNTHETIC_ID && <Check />}
          </button>
          {stormBase && (
            <>
              <h3>Historical storms</h3>
              <p>
                72-hour ERA5-Land snowfall totals for Manali and Lahaul-Spiti, in mm of water equivalent.
                Road closures and durations are simulated.
              </p>
              <div className="storm-list">
                {storms.map((storm) => (
                  <button
                    key={storm.end}
                    aria-pressed={s.storm?.end === storm.end}
                    onClick={() => {
                      open('')
                      choose(stormScenario(stormBase, storm))
                    }}
                  >
                    <span>{stormDate(storm)}</span>
                    <b>{storm.mm} mm</b>
                    <span>{storm.closed.length} roads</span>
                  </button>
                ))}
              </div>
            </>
          )}
          <p>Selecting a scenario reloads its default settings and road closures.</p>
          {api.base && (
            <button
              onClick={() => {
                open('')
                boot(true)
              }}
            >
              <RotateCcw />
              {api.local ? 'Reload Python scenario' : 'Refresh from API'}
            </button>
          )}
        </Dialog>
      )}
      {dialog === 'about' && (
        <Dialog title="About this simulation" close={() => open('')}>
          <h3>
            {online
              ? api.local
                ? 'Local Python backend'
                : 'Connected to the recovery API'
              : 'Local demo mode'}
          </h3>
          <p>
            {online
              ? api.local
                ? 'The Python handlers in this repository load scenarios and run plans.'
                : api.localStack
                  ? 'SAM Local handles scenarios and plans.'
                  : 'The planner uses your configured API.'
              : 'The browser runs a local simulation. Reloading resets the demo.'}
          </p>
          {engine && (
            <p>
              <b>Planning engine</b> ·{' '}
              {engine === 'optimizer'
                ? 'Python optimizer'
                : engine === 'browser_demo'
                  ? 'Browser simulation'
                  : engine === 'browser_fast'
                    ? 'Browser heuristic for large networks'
                    : 'Backend fallback'}
            </p>
          )}
          {plan?.meta?.assumptions?.length ? (
            <details>
              <summary>Planning assumptions</summary>
              <ul>
                {plan.meta.assumptions.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </details>
          ) : null}
          <p>
            Select a road on the map or in Roads to change its status. Set crews and shift length, then
            run optimization. Select a step to see its impact, or play both strategies in turn.
          </p>
          <p>
            A settlement is isolated if it lacks access to either a hospital or a supply centre. The
            affected count includes towns and hamlets. A plan can restore access without clearing every
            road.
          </p>
          <p>
            For human review only. The demo uses approximate roads, simulated populations, crew
            requirements and clearance times. The map shows schematic connections, not driving routes.
          </p>
          <p>
            Base geography ©{' '}
            <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>.{' '}
            <a href="https://registry.opendata.aws/terrain-tiles/">Mapzen Terrain Tiles</a> · Global
            GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey.
          </p>
          {api.base && (
            <button
              disabled={busy}
              onClick={() => {
                open('')
                boot(!online)
              }}
            >
              {online
                ? 'Switch to browser demo'
                : api.local
                  ? 'Reconnect to Python'
                  : 'Reconnect to API'}
            </button>
          )}
        </Dialog>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
