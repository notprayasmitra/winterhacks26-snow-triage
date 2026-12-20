import { CloudSnow, Construction, Cpu, HardHat, Map as MapIcon, Timer } from 'lucide-react'
import { fmt, sameRoads, stormDate, type Plan, type Scenario, type Settings } from './model'
import { BUNDLED } from './statewide'

// Which simulation the numbers on screen belong to: network, storm, closures, crews, shift and engine.
export function engineLabel(plan?: Plan) {
  const engine = plan?.meta?.engine
  if (!plan) return 'Not planned yet'
  const name =
    engine === 'optimizer'
      ? 'Python optimizer'
      : engine === 'browser_demo'
        ? 'Browser simulation'
        : engine === 'browser_fast'
          ? 'Browser heuristic'
          : 'Backend fallback'
  return plan.meta?.precomputed ? name + ' (precomputed)' : name
}

// Show the fallback banner only when a simulation ran and actually used the browser heuristic/demo.
export function fallbackPlanWarning(plan?: Plan, apiError = ''): string {
  const engine = plan?.meta?.engine
  if (!apiError || (engine !== 'browser_fast' && engine !== 'browser_demo')) return ''
  return `The API could not plan this network (${apiError}). Showing the browser heuristic instead, not the Python optimizer.`
}

// "Storm 2 Feb 2024 · 31.9 mm", or how the closures differ from the storm they started from.
export function closureSource(s: Scenario, c: Settings) {
  const storm = s.storm ?? s.meta?.default_storm
  const stormClosed = s.storm?.closed ?? s.default_closed_road_ids
  if (storm) {
    const label = `Storm ${stormDate(storm)} · ${storm.mm} mm`
    return stormClosed && sameRoads(stormClosed, c.closed) ? label : `Edited closures (from ${label})`
  }
  return s.default_closed_road_ids && sameRoads(s.default_closed_road_ids, c.closed)
    ? 'Default closures'
    : 'Custom closures'
}

export function runFacts(s: Scenario, c: Settings, plan?: Plan) {
  const network = BUNDLED.has(s.scenario_id)
    ? `${s.regions?.length ?? 0} districts (OSM)`
    : s.scenario_id === 'himachal_dec18'
      ? 'Manali demo'
      : s.name
  return [
    { key: 'network', icon: MapIcon, label: 'Network', text: network },
    { key: 'storm', icon: CloudSnow, label: 'Closures from', text: closureSource(s, c) },
    { key: 'closed', icon: Construction, label: 'Roads closed', text: fmt(c.closed.length) },
    {
      key: 'crews',
      icon: HardHat,
      label: 'Crews',
      text: `${c.crews} · ${c.byRegion ? 'by district' : 'shared'}`,
    },
    { key: 'shift', icon: Timer, label: 'Shift', text: `${c.hours} h` },
    { key: 'engine', icon: Cpu, label: 'Planner', text: engineLabel(plan) },
  ]
}

// One line of text, for chart captions and exports.
export const runSummary = (s: Scenario, c: Settings, plan?: Plan) =>
  runFacts(s, c, plan)
    .map((f) => {
      if (f.key === 'closed') return f.text + (c.closed.length === 1 ? ' road closed' : ' roads closed')
      if (f.key === 'crews') return f.text.replace(' · ', c.crews === 1 ? ' crew · ' : ' crews · ')
      if (f.key === 'shift') return f.text + ' shift'
      return f.text
    })
    .join(' · ')

export function RunContext({ s, c, plan, title }: { s: Scenario; c: Settings; plan?: Plan; title?: string }) {
  return (
    <div className="run-context" aria-label="Simulation shown">
      <small>{title ?? (plan ? 'Showing results for' : 'Showing')}</small>
      <ul>
        {runFacts(s, c, plan).map(({ key, icon: Icon, label, text }) => (
          <li key={key} title={label}>
            <Icon aria-hidden="true" />
            <span className="sr-only">{label}: </span>
            {text}
          </li>
        ))}
      </ul>
    </div>
  )
}
