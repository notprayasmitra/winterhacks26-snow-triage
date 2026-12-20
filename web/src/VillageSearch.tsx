import { useMemo, useState } from 'react'
import { Search, X } from 'lucide-react'
import { fmt, type Plan, type Scenario, type Strategy } from './model'
import { reconnectHours } from './fastplan'

type Village = Scenario['villages'][number]

// "When does my village get its road back?" Find a settlement, zoom to it, and read its status now and
// the hour each strategy reconnects it to a hospital and a supply centre.
export function VillageSearch({
  s,
  closed,
  served,
  plan,
  hours,
  focus,
}: {
  s: Scenario
  closed: string[]
  served: Set<string>
  plan?: Plan
  hours: number
  focus: (v: Village) => void
}) {
  const [q, setQ] = useState('')
  const [picked, pick] = useState<Village>()
  const regionName = useMemo(() => new Map((s.regions ?? []).map((r) => [r.id, r.name])), [s])
  const matches = useMemo(() => {
    const term = q.trim().toLowerCase()
    if (term.length < 2) return []
    const starts: Village[] = [],
      contains: Village[] = []
    for (const v of s.villages) {
      const n = v.name.toLowerCase()
      if (n.startsWith(term)) starts.push(v)
      else if (n.includes(term)) contains.push(v)
    }
    const byPop = (a: Village, b: Village) => b.population - a.population
    return [...starts.sort(byPop), ...contains.sort(byPop)].slice(0, 8)
  }, [q, s])
  // Reconnection hours per strategy, computed once per plan.
  const when = useMemo(() => {
    if (!plan) return undefined
    const out = {} as Record<Strategy, Map<string, number>>
    for (const k of ['optimized', 'baseline'] as Strategy[]) out[k] = reconnectHours(s, closed, plan[k].steps)
    return out
  }, [plan, s, closed])
  const label = (h: number | undefined) =>
    h === undefined ? `Still cut off after ${hours} h` : h === 0 ? 'Never cut off' : `Reconnected at ${h} h`
  return (
    <section className="panel village-search" aria-label="Find a village">
      <div className="panel-head">
        <h2>
          <Search />
          Find a village
        </h2>
        <small>{fmt(s.villages.length)} settlements</small>
      </div>
      <div className="village-body">
        <div className="row search-row">
          <input
            type="search"
            placeholder="Village or town name, e.g. Keylong"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              pick(undefined)
            }}
          />
          {q && (
            <button className="plain" title="Clear" onClick={() => (setQ(''), pick(undefined))}>
              <X />
            </button>
          )}
        </div>
        {!picked && matches.length > 0 && (
          <ul className="matches">
            {matches.map((v) => (
              <li key={v.id}>
                <button
                  className="plain"
                  onClick={() => {
                    pick(v)
                    focus(v)
                  }}
                >
                  <b>{v.name}</b>
                  <span>
                    {v.region ? regionName.get(v.region) ?? v.region : ''} · {fmt(v.population)} people
                  </span>
                  <i className={served.has(v.node) ? 'ok' : 'cut'}>{served.has(v.node) ? 'Access' : 'Cut off'}</i>
                </button>
              </li>
            ))}
          </ul>
        )}
        {!picked && q.trim().length >= 2 && !matches.length && <p className="hint">No settlement matches.</p>}
        {picked && (
          <div className="village-card">
            <h3>{picked.name}</h3>
            <p>
              {picked.region ? (regionName.get(picked.region) ?? picked.region) + ' · ' : ''}
              {fmt(picked.population)} people{' '}
              {(picked as { synthetic?: boolean }).synthetic ? '(placeholder estimate)' : '(estimate)'}
            </p>
            <dl>
              <dt>On the map now</dt>
              <dd className={served.has(picked.node) ? 'ok' : 'cut'}>
                {served.has(picked.node) ? 'Has hospital and supply access' : 'Cut off from a hospital or supply centre'}
              </dd>
              {when && (
                <>
                  <dt>Optimized plan</dt>
                  <dd>{label(when.optimized.get(picked.id))}</dd>
                  <dt>Highway first</dt>
                  <dd>{label(when.baseline.get(picked.id))}</dd>
                </>
              )}
            </dl>
            {!when && <p className="hint">Run optimization to see when each plan reconnects it.</p>}
            <button className="plain" onClick={() => focus(picked)}>
              Show on map
            </button>
          </div>
        )}
      </div>
    </section>
  )
}
