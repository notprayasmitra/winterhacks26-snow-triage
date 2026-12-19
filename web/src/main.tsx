import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  UsersRound,
  House,
  HardHat,
  LayoutDashboard,
  FileText,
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
} from 'lucide-react'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/space-grotesk'
import '@fontsource/ibm-plex-mono/latin-600.css'
import './style.css'
import {
  access,
  defaults,
  fmt,
  randomRoads,
  applyBulletin,
  stormDate,
  stormScenario,
  type Settings,
  type Scenario,
  type Plan,
  type Strategy,
  type Bulletin,
} from './model'
import { demo, simulateDemo, parseDemo, sample } from './demo'
import * as api from './api'
import Snowfall from './Snowfall'
import storms from './storms.json'
import { Network } from './Network'
import { Comparison, download, Sequence } from './Results'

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
const statIcons = [Construction, UsersRound, House, HardHat]
function App() {
  const [online, connect] = useState(!!api.base)
  const [list, setList] = useState<Scenario[]>([demo]),
    [s, scenario] = useState(demo)
  const [c, settings] = useState(defaults(demo)),
    [plan, result] = useState<Plan>()
  const [view, show] = useState<'dashboard' | 'plan'>('dashboard')
  const [dialog, open] = useState(''),
    [busy, wait] = useState(!!api.base),
    [error, warn] = useState('')
  const [time, setTime] = useState(0),
    [playing, setPlaying] = useState(false),
    [strategy, strategySet] = useState<Strategy>('optimized')
  const [selected, select] = useState('')
  const [text, write] = useState(''),
    [bulletin, parsed] = useState<Bulletin>(),
    [parseError, problem] = useState('')
  const [loading, load] = useState(!!api.base)
  const preview = view === 'plan' && !!plan
  const report = plan && { s, c, plan }
  const stormBase = list.find(
    (item) =>
      item.scenario_id === 'himachal_dec18' &&
      item.edges.length === Object.keys(storms[0].hours).length &&
      item.edges.every((e) => e.id in storms[0].hours),
  )
  const useBedrock = online && !api.local && !api.localStack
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
      const p = remote ? await api.plan(next, config) : simulateDemo(next, config)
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
    parsed(undefined)
    write('')
    problem('')
    const config = defaults(next)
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
        if (data.warning)
          warn('The API is serving the built-in scenario. Saved scenarios are unavailable.')
        load(false)
        return
      } catch (e) {
        warn((e as Error).message)
      }
    connect(false)
    setList([demo])
    await choose(demo, false)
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
    const timer = setInterval(() => setTime((h) => Math.min(c.hours, h + c.hours / 240)), 75)
    return () => clearInterval(timer)
  }, [playing, c.hours])
  useEffect(() => {
    if (time >= c.hours) setPlaying(false)
  }, [time, c.hours])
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
  }, [s, c, plan, strategy, time, preview])
  async function submit() {
    wait(true)
    problem('')
    parsed(undefined)
    try {
      const b = useBedrock ? await api.bulletin(s, text) : parseDemo(s, text)
      const next = applyBulletin(s, b)
      parsed(b)
      scenario(next)
      setList(list.map((item) => (item === s ? next : item)))
      change({ ...c, closed: b.closed_road_ids })
    } catch (e) {
      problem((e as Error).message)
    } finally {
      wait(false)
    }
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
  const cards = [
    ['Roads blocked', closed.size],
    ['People affected', impact.affected],
    ['Isolated villages', impact.isolated.length],
    preview
      ? ([
          'Crews working',
          plan[strategy].steps.reduce((sum, t) => sum + (working.has(t.road_id) ? t.crews_used : 0), 0),
        ] as const)
      : (['Available crews', c.crews] as const),
  ] as const
  return (
    <>
      <header>
        <div className="wrap header-inner">
          <button className="brand" disabled={busy} onClick={dashboard}>
            <img src="/mark.svg" width="42" alt="" />
            Snow Triage
          </button>
          <nav>
            <button disabled={busy} aria-current={!preview ? 'page' : undefined} onClick={dashboard}>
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
            <button disabled={busy} onClick={() => modal('bulletin')}>
              <FileText />
              Bulletins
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
      <main className="wrap">
        {loading ? (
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
              <h1>{preview ? 'Recovery plan' : 'Recovery dashboard'}</h1>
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
            {s.storm && (
              <div className="storm-caption">
                <b>ERA5-Land · {s.storm.mm} mm water equivalent over 72 h</b> Manali and Lahaul-Spiti ·
                Simulated closures and clearance times
              </div>
            )}
            <div className="cards">
              {cards.map(([label, n], i) => {
                const Icon = statIcons[i]
                return (
                  <div className="stat panel" key={label}>
                    <div>
                      <small>{label}</small>
                      <strong
                        style={
                          i === 1
                            ? {
                                fontSize:
                                  'min(clamp(30px, 3.22vw, 54px), ' + 103 / fmt(n).length + 'cqw)',
                              }
                            : undefined
                        }
                      >
                        {fmt(n)}
                        {i === 0 && <em> / {s.edges.length}</em>}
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
              <Network
                key={s.scenario_id + (s.storm?.end ?? '') + view}
                schedule={selectedResult}
                {...{ s, closed, reopened, working, served: impact.served, selected, select, preview }}
                onToggle={(id) =>
                  change({
                    ...c,
                    closed: c.closed.includes(id) ? c.closed.filter((k) => k !== id) : [...c.closed, id],
                  })
                }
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
                      <div className="row">
                        <button onClick={() => change({ ...c, closed: randomRoads(s) })}>
                          <Shuffle />
                          Close {Math.min(15, s.edges.length)} random
                        </button>
                        <button disabled={!c.closed.length} onClick={() => change({ ...c, closed: [] })}>
                          Clear all
                        </button>
                      </div>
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
            {preview && (
              <div className="back row between">
                <button className="plain" onClick={dashboard}>
                  <ArrowLeft />
                  Edit scenario
                </button>
                <small>
                  {c.crews} crews · {c.hours}h shift · For review
                </small>
              </div>
            )}
            {report ? (
              <Comparison
                report={report}
                time={preview ? time : undefined}
                open={preview ? undefined : review}
              />
            ) : (
              <section className="panel empty">
                {busy
                  ? 'Calculating both plans…'
                  : 'Run optimization to compare recovery under the new settings.'}
              </section>
            )}
            <Snowfall />
            <footer>
              <span>Snow Triage · Himachal Pradesh</span>
              <button className="plain" onClick={() => modal('about')}>
                Simulated estimates · Approximate roads <CircleHelp />
              </button>
            </footer>
          </>
        )}
      </main>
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
                ? 'The Python handlers in this repository load scenarios and run plans. Local bulletin edits apply only to this session.'
                : api.localStack
                  ? 'SAM Local handles scenarios and plans. Local bulletin matching uses road IDs.'
                  : 'The planner uses your configured API. Bulletin submissions may update the shared scenario.'
              : 'The browser runs a local simulation. Reloading resets the demo. Bulletin matching uses explicit road IDs.'}
          </p>
          {engine && (
            <p>
              <b>Planning engine</b> ·{' '}
              {engine === 'optimizer'
                ? 'Python optimizer'
                : engine === 'browser_demo'
                  ? 'Browser simulation'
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
      {dialog === 'bulletin' && (
        <Dialog title="Closure bulletin" busy={busy} close={() => open('')}>
          {s.storm ? (
            <>
              <p>
                Historical storms are temporary simulations. Switch to the current road network to apply
                a bulletin.
              </p>
              <button
                className="yellow"
                onClick={() => {
                  open('scenario')
                }}
              >
                Choose scenario
              </button>
            </>
          ) : (
            <>
              <div className="row between">
                <small>{useBedrock ? 'Amazon Bedrock' : 'Demo · Road ID matching'}</small>
                <button
                  className="plain"
                  disabled={busy}
                  onClick={() => {
                    write(sample)
                    parsed(undefined)
                    problem('')
                  }}
                >
                  Load example
                </button>
              </div>
              <p>
                {useBedrock
                  ? 'Paste the SEOC bulletin below. Submission archives the text and applies extracted changes to the shared scenario.'
                  : 'Use one update per line, e.g. “R8 blocked for 4 hours”. Edits stay in this session. Free-form extraction requires the AWS API.'}{' '}
                This replaces manual road selections with the updated scenario.
              </p>
              <textarea
                aria-label="Bulletin text"
                disabled={busy}
                placeholder="Paste closure bulletin…"
                value={text}
                onChange={(e) => {
                  write(e.target.value)
                  parsed(undefined)
                  problem('')
                }}
              />
              {parseError && <p role="alert">{parseError}</p>}
              {bulletin ? (
                <>
                  <h3>{bulletin.dynamodb_updated ? 'Shared scenario updated' : 'Local updates'}</h3>
                  <p>{bulletin.summary}</p>
                  {useBedrock && !bulletin.dynamodb_updated && (
                    <p role="alert">
                      The API did not save this bulletin. Its road and time changes apply to this session
                      only.
                    </p>
                  )}
                  {bulletin.updates.map((u) => (
                    <p key={u.road_id}>
                      <b>
                        {u.road_id} · {u.road_name}
                      </b>
                      <br />
                      {u.status === 'blocked' ? 'Blocked · ' + u.clearance_hours + ' h' : 'Open'} —{' '}
                      {u.reason}
                    </p>
                  ))}
                  <button
                    className="primary yellow"
                    onClick={() => {
                      open('')
                      run()
                    }}
                  >
                    Run optimization
                    <ArrowRight />
                  </button>
                </>
              ) : (
                <button className="primary yellow" disabled={busy || !text.trim()} onClick={submit}>
                  {busy
                    ? 'Processing…'
                    : useBedrock
                      ? 'Submit & update scenario'
                      : 'Apply local updates'}
                  <ArrowRight />
                </button>
              )}
            </>
          )}
        </Dialog>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
