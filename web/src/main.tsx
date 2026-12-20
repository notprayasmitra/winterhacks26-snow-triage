import { memo, useCallback, type MouseEvent, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
  Map as MapIcon,
  BarChart3,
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
  type Storm,
} from './model'
import { demo, simulateDemo } from './demo'
import { fastPlan } from './fastplan'
import { BUNDLED, DISTRICTS_ID, STATEWIDE_ID, loadBundled, loadPlans, loadStorms, type SavedPlan } from './statewide'
import { fallbackPlanWarning, RunContext, closureSource } from './RunContext'
import { MapPage } from './MapPage'
import { AnalyticsPage } from './AnalyticsPage'
import { Regions } from './Regions'
import { VillageSearch } from './VillageSearch'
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
// Each page has its own URL, so it can be linked, reloaded and reached with Back/Forward.
type View = 'dashboard' | 'plan' | 'map' | 'analytics' | 'docs'
const PATHS: Record<View, string> = {
  dashboard: '/',
  plan: '/plan',
  map: '/map',
  analytics: '/analytics',
  docs: '/docs',
}
const TITLES: Record<View, string> = {
  dashboard: 'Recovery dashboard · Snow Triage',
  plan: 'Recovery plan · Snow Triage',
  map: 'Storm map · Snow Triage',
  analytics: 'Analytics · Snow Triage',
  docs: 'Docs · Snow Triage',
}
const fromPath = (path: string): View => {
  const p = path.replace(/\/+$/, '')
  return p === '/plan'
    ? 'plan'
    : p === '/docs'
      ? 'docs'
      : p === '/map'
        ? 'map'
        : p === '/analytics'
          ? 'analytics'
          : 'dashboard'
}
const PLAY_MS = 20000 // a full shift plays in 20 seconds
const statIcons = [Construction, UsersRound, House, HardHat]
// The plan view reports outcomes, not the current situation, so its cards have their own icons.
const planIcons = [UsersRound, Timer, HardHat, Construction]
// Browser planning: the exhaustive demo simulator for small graphs, a fast heuristic for large ones.
const offlinePlan = (s: Scenario, c: Settings) =>
  s.edges.length > LARGE ? fastPlan(s, c) : simulateDemo(s, c)
// The app lands on the real OSM district network (public/scenarios, built by network/from_extract).
// ?statewide opens all 12 districts instead; ?demo keeps the 22-road Manali demo.
const statewideRequested = new URLSearchParams(location.search).has('statewide')
const demoRequested = new URLSearchParams(location.search).has('demo')
const landingId = statewideRequested ? STATEWIDE_ID : DISTRICTS_ID
// Split crews across districts in proportion to their blocked roads (at least 1 where any are blocked).
function splitCrews(s: Scenario, closed: string[], total: number): Record<string, number> {
  const regions = s.regions ?? []
  const shut = new Set(closed)
  const blocked = new Map(regions.map((r) => [r.id, 0]))
  for (const e of s.edges) if (shut.has(e.id) && e.region) blocked.set(e.region, (blocked.get(e.region) ?? 0) + 1)
  const sum = [...blocked.values()].reduce((a, b) => a + b, 0) || 1
  const out: Record<string, number> = {}
  for (const r of regions) {
    const n = blocked.get(r.id) ?? 0
    out[r.id] = n ? Math.max(1, Math.round((total * n) / sum)) : 0
  }
  return out
}
function App() {
  const [online, connect] = useState(!!api.base)
  const [list, setList] = useState<Scenario[]>([demo]),
    [s, scenario] = useState(demo)
  const [c, settings] = useState(defaults(demo)),
    [plan, result] = useState<Plan>()
  const [view, setView] = useState<View>(() => fromPath(location.pathname))
  const [dialog, open] = useState(''),
    [busy, wait] = useState(!!api.base),
    [error, warn] = useState('')
  const [time, setTime] = useState(0),
    [playing, setPlaying] = useState(false),
    [strategy, strategySet] = useState<Strategy>('optimized')
  const [selected, select] = useState('')
  const [loading, load] = useState(!!api.base),
    [booted, setBooted] = useState(false)
  const [area, zoomTo] = useState<{ bounds: Bounds; n: number }>()
  const [scope, setScope] = useState({ region: '', count: 15 })
  const infoRef = useRef<HTMLDetailsElement>(null)
  // Seconds spent planning, so a 10–30 s optimizer run visibly makes progress.
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (!busy) return setElapsed(0)
    const start = Date.now()
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(id)
  }, [busy])
  // Close the data-sources popover on any click outside it.
  useEffect(() => {
    const close = (e: Event) => {
      const el = infoRef.current
      if (el?.open && !el.contains(e.target as Node)) el.open = false
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])
  // Replayed ERA5 storms for the loaded bundled scenario (its unmodified base is kept for re-use).
  const [bundledStorms, setBundledStorms] = useState<{ base: Scenario; storms: Storm[] }>()
  const preview = (view === 'plan' || view === 'map') && !!plan
  // Precomputed optimizer plans per storm for the /map page (empty when the file is missing).
  const [savedPlans, setSavedPlans] = useState<SavedPlan[]>([])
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
  // Each view has its own URL. Keep the query string so `?demo` and `?statewide` survive navigation.
  function show(next: View, replace = false) {
    if (fromPath(location.pathname) !== next)
      history[replace ? 'replaceState' : 'pushState'](null, '', PATHS[next] + location.search)
    setView(next)
    document.title = TITLES[next]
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
  function openMap() {
    setPlaying(false)
    select('')
    show('map')
  }
  function openAnalytics() {
    setPlaying(false)
    select('')
    show('analytics')
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  function selectSavedPlan(saved: SavedPlan, storm: Storm, target: 'map' | 'plan', autoPlay = false) {
    const base = bundledStorms?.base ?? s
    const nextS = stormScenario(base, storm, base.regions?.map((r) => r.name).join(', '))
    scenario(nextS)
    setScope({ region: '', count: Math.min(nextS.edges.length > LARGE ? 150 : 15, nextS.edges.length) })
    settings({ closed: storm.closed, crews: saved.crews, hours: saved.shift_hours })
    result({ ...saved.plan, meta: { ...saved.plan.meta, precomputed: true } })
    strategySet('optimized')
    setTime(0)
    select('')
    warn('')
    setPlaying(autoPlay)
    if (view !== target) {
      show(target)
      if (target === 'plan') window.scrollTo({ top: 0, behavior: 'instant' })
    }
  }
  // Open a nav link in place; modified clicks (new tab, etc.) keep their browser behaviour.
  const go = (e: MouseEvent, action: () => void) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    if (!busy) action()
  }
  // nav=false keeps the current page (used when the landing network loads behind /docs or /plan).
  function change(next: Settings, nav = true) {
    settings(next)
    if (nav) dashboard()
    result(undefined)
    warn('')
  }
  async function run(next = s, config = c, review = true, remote = online) {
    wait(true)
    warn('')
    seek(0)
    try {
      let p: Plan,
        fallbackError = ''
      if (remote) {
        try {
          p = await api.plan(next, config)
        } catch (e) {
          // A deployment without the bundled network file cannot plan it. Plan in the browser instead.
          if (!BUNDLED.has(next.scenario_id)) throw e
          p = offlinePlan(next, config)
          fallbackError = (e as Error).message
        }
      } else p = offlinePlan(next, config)
      result(p)
      if (review) {
        strategySet('optimized')
        show('plan')
        window.scrollTo({ top: 0, behavior: 'instant' })
      }
      const note = fallbackPlanWarning(p, fallbackError)
      if (p.meta?.engine === 'builtin_fallback_simulator')
        warn(
          'The backend is using its fallback simulator. Check the optimizer layer before presenting results.',
        )
      else if (p.meta?.scenario_source === 'builtin_default' && remote && !api.local)
        warn(
          'The API used its built-in scenario. Verify the saved scenario before relying on clearance times.',
        )
      else if (note) warn(note)
    } catch (e) {
      warn((e as Error).message)
    } finally {
      wait(false)
    }
  }
  async function choose(next: Scenario, remote = online, nav = true) {
    scenario(next)
    const config = defaults(next)
    setScope({ region: '', count: Math.min(next.edges.length > LARGE ? 150 : 15, next.edges.length) })
    change(config, nav)
    // Real networks take the Python optimizer several seconds; plan them when asked, not on open.
    if (BUNDLED.has(next.scenario_id)) return
    await run(next, config, false, remote)
  }
  async function openBundled(id: string, nav = true) {
    wait(true)
    warn('')
    try {
      const [base, found, saved] = await Promise.all([loadBundled(id), loadStorms(id), loadPlans(id)])
      setBundledStorms({ base, storms: found })
      setSavedPlans(saved)
      await choose(base, online, nav)
    } catch (e) {
      warn((e as Error).message + ' Showing the Manali demo instead.')
    } finally {
      wait(false)
    }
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
          false,
        )
        if (data.warning)
          warn('The API is serving the built-in scenario. Saved scenarios are unavailable.')
        load(false)
        setBooted(true)
        return
      } catch (e) {
        warn((e as Error).message)
      }
    connect(false)
    setList([demo])
    await choose(demo, false, false)
    if (remote)
      warn(
        (api.local ? 'Local Python backend unavailable.' : 'API unavailable.') +
          ' Showing the local demo. Changes stay in this browser.',
      )
    load(false)
    setBooted(true)
  }
  useEffect(() => {
    void boot(!!api.base)
  }, [])
  useEffect(() => {
    if (booted && !demoRequested) void openBundled(landingId, false)
  }, [booted])
  // Back and Forward move between pages without reloading.
  useEffect(() => {
    const sync = () => {
      const next = fromPath(location.pathname)
      setPlaying(false)
      setTime(0)
      select('')
      setView(next)
      document.title = TITLES[next]
    }
    sync()
    addEventListener('popstate', sync)
    return () => removeEventListener('popstate', sync)
  }, [])
  // The storm behind the current closures: an explicit replay, or the scenario's default storm.
  const activeStorm = s.storm?.end ?? s.meta?.default_storm?.end ?? ''
  // On /map, preload the active storm's precomputed plan (paused at 0 h) when no plan is open yet.
  useEffect(() => {
    if (view !== 'map' || plan || !savedPlans.length || !bundledStorms || busy) return
    const target = savedPlans.find((p) => p.storm_end === activeStorm) ?? savedPlans[0]
    const storm = bundledStorms.storms.find((st) => st.end === target.storm_end)
    if (storm) selectSavedPlan(target, storm, 'map', false)
  }, [view, plan, savedPlans, bundledStorms, busy, activeStorm])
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
  const bundled = BUNDLED.has(s.scenario_id)
  const regionLabel = (s.regions ?? []).map((r) => r.name).join(', ')
  function chooseStorm(end: string) {
    if (!bundledStorms) return
    const { base, storms: list } = bundledStorms
    const storm = list.find((x) => x.end === end)
    if (!storm || end === base.meta?.default_storm?.end) return void choose(base)
    void choose(stormScenario(base, storm, base.regions?.map((r) => r.name).join(', ')))
  }
  function setPooled(on: boolean) {
    change(on ? { ...c, byRegion: splitCrews(s, c.closed, c.crews) } : { ...c, byRegion: undefined })
  }
  function setRegionCrews(id: string, n: number) {
    const byRegion = { ...c.byRegion, [id]: n }
    const crews = Object.values(byRegion).reduce((a, b) => a + b, 0)
    if (crews < 1) return
    change({ ...c, byRegion, crews })
  }
  function focusVillage(v: { lon: number; lat: number }) {
    const d = 0.04
    zoomTo((a) => ({ bounds: [v.lon - d, v.lat - d, v.lon + d, v.lat + d], n: (a?.n ?? 0) + 1 }))
    document.querySelector('.map-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  function focusRegion(id: string) {
    const bounds = regionBounds(s, id)
    if (!bounds) return
    zoomTo((a) => ({ bounds, n: (a?.n ?? 0) + 1 }))
    document.querySelector('.map-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  const review = () => {
    seek(0)
    if (!plan) warn('')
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
          selectedResult.metrics.full_access_achieved === false ? 'Access at shift end' : 'Time to full access',
          selectedResult.metrics.full_access_achieved === false
            ? selectedResult.metrics.reachable_target_pop
              ? // Not everyone is reached within the shift: say how close the plan gets instead.
                Math.floor(
                  (100 * selectedResult.metrics.total_reconnected_pop) / selectedResult.metrics.reachable_target_pop,
                ) + '% by ' + c.hours + ' h'
              : 'Not reached'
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
          <nav aria-label="Pages">
            <a
              href={PATHS.dashboard + location.search}
              aria-current={view === 'dashboard' ? 'page' : undefined}
              aria-disabled={busy}
              onClick={(e) => go(e, dashboard)}
            >
              <LayoutDashboard />
              Dashboard
            </a>
            <a
              href={PATHS.plan + location.search}
              aria-current={view === 'plan' ? 'page' : undefined}
              aria-disabled={busy}
              onClick={(e) => go(e, review)}
            >
              <Route />
              Recovery plan
            </a>
            <a
              href={PATHS.map + location.search}
              aria-current={view === 'map' ? 'page' : undefined}
              aria-disabled={busy}
              onClick={(e) => go(e, openMap)}
            >
              <MapIcon />
              Storm map
            </a>
            <a
              href={PATHS.analytics + location.search}
              aria-current={view === 'analytics' ? 'page' : undefined}
              aria-disabled={busy}
              onClick={(e) => go(e, openAnalytics)}
            >
              <BarChart3 />
              Analytics
            </a>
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
            <a
              className="docs"
              href={PATHS.docs + location.search}
              aria-current={docs ? 'page' : undefined}
              title="What Snow Triage does and how to use it"
              onClick={(e) => go(e, openDocs)}
            >
              <BookOpen />
              <span>Docs</span>
            </a>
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
      <main
        className={
          view === 'map'
            ? 'view-map'
            : 'wrap ' + (view === 'plan' ? 'view-plan' : view === 'analytics' ? 'view-analytics' : 'view-dashboard')
        }
      >
        {docs ? (
          <Docs back={dashboard} />
        ) : loading ? (
          <div className="loading">
            <LoaderCircle /> Loading road network…
          </div>
        ) : view === 'map' ? (
          <MapPage
            s={s}
            c={c}
            plan={plan}
            savedPlans={savedPlans}
            storms={bundledStorms?.storms ?? []}
            activeStorm={activeStorm}
            onSelectSaved={(saved, storm, autoPlay) => selectSavedPlan(saved, storm, 'map', autoPlay)}
            onLoadDistricts={() => void openBundled(DISTRICTS_ID, false)}
            strategy={strategy}
            switchTo={(k) => {
              strategySet(k)
              seek(0)
            }}
            time={time}
            seek={seek}
            playing={playing}
            play={() => {
              if (time >= c.hours) setTime(0)
              setPlaying(!playing)
              select('')
            }}
            closed={closed}
            reopened={reopened}
            working={working}
            served={impact.served}
            selected={selected}
            select={select}
            onToggle={toggle}
            area={area}
            onOpenPlan={review}
            onOpenAnalytics={openAnalytics}
          />
        ) : view === 'analytics' ? (
          <>
            <AnalyticsPage
              s={s}
              c={c}
              plan={plan}
              regions={regions}
              savedPlans={savedPlans}
              storms={bundledStorms?.storms ?? []}
              activeStorm={activeStorm}
              onOpenSaved={(saved, storm, target) => selectSavedPlan(saved, storm, target, target === 'map')}
              onLoadDistricts={() => void openBundled(DISTRICTS_ID, false)}
              onRunCurrent={() => void run()}
              busy={busy}
            />
            <footer>
              <span>Snow Triage · Himachal Pradesh</span>
              <button className="plain" onClick={() => modal('about')}>
                {bundled ? 'OpenStreetMap roads · Simulated closures' : 'Simulated estimates · Demo network'}{' '}
                <CircleHelp />
              </button>
            </footer>
          </>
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
                <h1>{view === 'plan' ? 'Recovery plan' : 'Recovery dashboard'}</h1>
                {view === 'plan' ? (
                  <p className="lede">
                    <button className="plain" onClick={dashboard}>
                      <ArrowLeft />
                      Edit scenario
                    </button>
                    <small>
                      {plan
                        ? `${c.crews} crews · ${c.hours}h shift · Simulated, for review`
                        : `${c.crews} crews · ${c.hours}h shift · Not planned yet`}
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
                  {s.storm && bundled
                    ? `${s.regions?.length ?? ''} districts · Storm ${stormDate(s.storm)}`
                    : s.storm
                    ? 'Manali demo · ' + s.name
                    : s.scenario_id === 'himachal_dec18'
                      ? 'Himachal Pradesh · Dec 18'
                      : s.name}
                  <ChevronDown />
                </button>
                {(bundled || s.storm || s.meta?.default_storm) && (
                  <details className="data-info" ref={infoRef}>
                    <summary title="What is real and what is simulated" aria-label="Data sources">
                      <CircleHelp />
                    </summary>
                    <div className="data-info-pop">
                    {bundled && (
                      <div className="info-block">
                        <b>Real roads, modelled closures</b> {regionLabel}: roads, villages and hospitals from
                        OpenStreetMap, populations from WorldPop 2020 (estimates, not census).{' '}
                        {s.storm || s.meta?.default_storm
                          ? 'The storm is real ERA5-Land snowfall; which roads close, clearance times and crew needs are simulated.'
                          : 'The closure set, clearance times and crew needs are assumptions.'}
                      </div>
                    )}
                    {(s.storm ?? s.meta?.default_storm) && (
                      <div className="info-block storm">
                        <b>
                          ERA5-Land storm ending {stormDate((s.storm ?? s.meta?.default_storm)!)} ·{' '}
                          {(s.storm ?? s.meta?.default_storm)!.mm} mm water equivalent over 72 h
                        </b>{' '}
                        {bundled ? regionLabel : 'Manali and Lahaul-Spiti'} · Simulated closures and clearance times
                      </div>
                    )}
                    </div>
                  </details>
                )}
              </div>
            </div>
            <RunContext
              s={s}
              c={c}
              plan={plan}
              title={
                preview
                  ? 'Showing plan results for'
                  : plan
                    ? 'Showing scenario (plan ready)'
                    : 'Showing scenario'
              }
            />
            {view === 'plan' && !report ? (
              <section className="panel empty">
                {busy ? (
                  <span>
                    <LoaderCircle className="spin" /> Calculating both plans…{' '}
                    {elapsed ? elapsed + ' s' : ''}
                  </span>
                ) : (
                  <>
                    <span>
                      No simulation has been run yet for these settings. Run optimization to compare
                      Highway first with Optimized.
                    </span>
                    <button className="primary yellow" onClick={() => void run()}>
                      <Play fill="currentColor" />
                      Run optimization
                    </button>
                  </>
                )}
              </section>
            ) : (
              <>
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
                      {bundled && bundledStorms && bundledStorms.base.scenario_id === s.scenario_id && bundledStorms.storms.length > 0 && (
                        <label className="storm-select">
                          <span>Storm</span>
                          <select value={activeStorm} onChange={(e) => chooseStorm(e.target.value)} disabled={busy}>
                            {bundledStorms.storms.map((x) => (
                              <option key={x.end} value={x.end}>
                                {stormDate(x)} · {x.mm} mm · {fmt(x.closed.length)} roads
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <p className="closed-status">
                        <b>{fmt(c.closed.length)}</b> of {fmt(s.edges.length)} roads blocked
                        {bundledStorms?.storms.find((x) => x.end === activeStorm)?.closed.length === c.closed.length ||
                        (s.storm && s.storm.closed.length === c.closed.length)
                          ? ' by this storm'
                          : ''}. Roads on the map lets you find and toggle them.
                      </p>
                      <p className="what-if">Or replace them with random closures (what-if):</p>
                      {s.edges.length > LARGE && (
                        <div className="row scope">
                          <label>
                            <span>Close</span>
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
                                <option value="">{s.scenario_id === STATEWIDE_ID ? 'Whole state' : 'All districts'}</option>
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
                          Close {fmt(Math.min(scope.count, s.edges.length))} random roads
                        </button>
                        <button disabled={!c.closed.length} onClick={() => change({ ...c, closed: [] })}>
                          Clear all
                        </button>
                      </div>
                    </div>
                    {!!s.regions?.length && (
                      <div className="crew-mode">
                        <h3>
                          <Users />
                          Crew deployment
                        </h3>
                        <div className="row crew-mode-row">
                          <div className="segmented" role="group" aria-label="Crew deployment">
                            <button aria-pressed={!c.byRegion} onClick={() => setPooled(false)}>
                              Shared
                            </button>
                            <button aria-pressed={!!c.byRegion} onClick={() => setPooled(true)}>
                              By district
                            </button>
                          </div>
                          {c.byRegion && (
                            <button className="plain resplit" title="Split crews again by blocked roads" onClick={() => setPooled(true)}>
                              <RotateCcw />
                              Re-split
                            </button>
                          )}
                        </div>
                        <p className="hint">
                          {c.byRegion
                            ? `${fmt(c.crews)} crews in total, split by blocked roads. Set each district's crews in the Regions table below; crews never leave their district.`
                            : 'One pool: any crew can go to any road.'}
                        </p>
                      </div>
                    )}
                    {!c.byRegion && (
                      <Counter
                        label="Clearance crews"
                        value={c.crews}
                        max={s.edges.length > LARGE ? 200 : 50}
                        icon={<Users />}
                        onChange={(crews) => change({ ...c, crews })}
                      />
                    )}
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
                      {busy ? `Planning… ${elapsed ? elapsed + ' s' : ''}` : 'Run optimization'}
                      <ArrowRight />
                    </button>
                    {busy && bundled && (
                      <p className="hint run-hint">
                        The Python optimizer takes about 10–30 s on a real network.
                      </p>
                    )}
                  </div>
                </section>
              )}
            </div>
            {bundled && (
              <VillageSearch
                s={s}
                closed={c.closed}
                served={impact.served}
                plan={plan}
                hours={c.hours}
                focus={focusVillage}
              />
            )}
            {preview && report ? (
              <>
                {regions.length > 0 && (
                  <Regions
                    stats={regions}
                    focus={focusRegion}
                    crews={c.byRegion}
                    subtitle={`${closureSource(s, c)} · at ${time.toFixed(1)} h`}
                  />
                )}
                <Comparison report={report} time={time} />
              </>
            ) : (
              <>
                {regions.length > 0 && (
                  <Regions
                    stats={regions}
                    focus={focusRegion}
                    crews={c.byRegion}
                    setCrews={setRegionCrews}
                    subtitle={closureSource(s, c)}
                  />
                )}
                {report ? (
                  <PlanPreview report={report} open={review} />
                ) : (
                  <section className="panel empty">
                    {busy ? (
                      <span>
                        <LoaderCircle className="spin" /> Calculating both plans… {elapsed ? elapsed + ' s' : ''}
                      </span>
                    ) : (
                      <>
                        <span>No plan yet for these settings. Compare the optimized plan with Highway first.</span>
                        <button className="primary yellow" onClick={() => run()}>
                          <Play fill="currentColor" />
                          Run optimization
                        </button>
                      </>
                    )}
                  </section>
                )}
                {!bundled && <Snowfall />}
              </>
            )}
              </>
            )}
            <footer>
              <span>Snow Triage · Himachal Pradesh</span>
              <button className="plain" onClick={() => modal('about')}>
                {bundled ? 'OpenStreetMap roads · Simulated closures' : 'Simulated estimates · Demo network'}{' '}
                <CircleHelp />
              </button>
            </footer>
          </>
        )}
      </main>
      </div>
      {dialog === 'scenario' && (
        <Dialog title="Choose scenario" close={() => open('')}>
          <div className="scenario-dialog">
            <section>
              <h3>Real road networks</h3>
              <button
                className="scenario-option"
                aria-pressed={s.scenario_id === DISTRICTS_ID && !s.storm}
                onClick={() => {
                  open('')
                  void openBundled(DISTRICTS_ID)
                }}
              >
                <span>
                  Kullu, Lahaul and Spiti, Kinnaur and Shimla
                  <p>
                    4,585 OpenStreetMap roads, 5,164 settlements, 80 hospitals. WorldPop populations and real
                    ERA5-Land storms; closures and clearance times are simulated.
                  </p>
                </span>
                {s.scenario_id === DISTRICTS_ID && !s.storm && <Check />}
              </button>
              <button
                className="scenario-option"
                aria-pressed={s.scenario_id === STATEWIDE_ID}
                onClick={() => {
                  open('')
                  void openBundled(STATEWIDE_ID)
                }}
              >
                <span>
                  All 12 districts <em className="tag">Preview</em>
                  <p>About 19,000 roads and 13,000 settlements. Illustrative closures, not storm-modelled yet.</p>
                </span>
                {s.scenario_id === STATEWIDE_ID && <Check />}
              </button>
            </section>
            {bundledStorms && bundledStorms.storms.length > 0 && (
              <section>
                <h3>Historical storms</h3>
                <p className="hint">
                  Real 72-hour ERA5-Land snowfall on the 4-district network. Which roads close is simulated. Big
                  storms take the optimizer up to about 30 s.
                </p>
                <div className="storm-list">
                  {bundledStorms.storms.map((storm) => {
                    const active =
                      bundledStorms.base.scenario_id === s.scenario_id &&
                      (s.storm ? s.storm.end === storm.end : s.meta?.default_storm?.end === storm.end)
                    return (
                      <button
                        key={storm.end}
                        aria-pressed={active}
                        onClick={() => {
                          open('')
                          void choose(
                            stormScenario(
                              bundledStorms.base,
                              storm,
                              bundledStorms.base.regions?.map((r) => r.name).join(', '),
                            ),
                          )
                        }}
                      >
                        <span>{stormDate(storm)}</span>
                        <b>{storm.mm} mm</b>
                        <span>{fmt(storm.closed.length)} roads</span>
                      </button>
                    )
                  })}
                </div>
              </section>
            )}
            <section>
              <h3>
                Manali demo <em className="tag">Fallback</em>
              </h3>
              <p className="hint">
                22 hand-drawn roads around Manali with made-up villages and populations, not real data. It is kept
                because the app falls back to it when the real road network can't load (slow or failed download,
                or an old deployment without the file), it is the backend's built-in default for{' '}
                <code>/scenarios</code> and <code>/plan</code>, and it works fully offline: the browser can try
                every repair order of a graph this small, so it also checks the optimizer.
              </p>
              {list.map((item) => (
                <button
                  className="scenario-option"
                  key={item.scenario_id}
                  aria-pressed={item === s}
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
                <div className="storm-list">
                  {storms.map((storm) => (
                    <button
                      key={storm.end}
                      aria-pressed={!BUNDLED.has(s.scenario_id) && s.storm?.end === storm.end}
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
              )}
            </section>
          </div>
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
            For human review only. The demo uses simulated populations, crew requirements and clearance
            times. Demo roads follow their real routes from OpenStreetMap, but place markers are
            approximate, so a short link joins a marker that sits off the mapped road.
          </p>
          <p>
            Base geography and demo road routes ©{' '}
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
