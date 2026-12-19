import type { Bulletin, Scenario, Settings, Plan } from './model'
declare const __API_URL__: string
export const local = import.meta.env.DEV && import.meta.env.MODE !== 'test' && !__API_URL__
export const base = local ? '/local-api' : __API_URL__.trim().replace(/\/+$/, '')
async function request<T>(path: string, body?: object): Promise<T> {
  let res: Response
  try {
    res = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(path === '/scenarios' ? 10000 : 45000),
    })
  } catch {
    throw new Error('Cannot reach the recovery API. Check the connection and endpoint.')
  }
  const data = await res.json().catch(() => {
    throw new Error('Expected JSON. Check the API URL and deployment stage.')
  })
  if (!res.ok) throw new Error(data.error || data.message || 'API error ' + res.status)
  return data
}
export async function scenarios() {
  const data = await request<{ scenarios: Scenario[]; default_scenario_id: string; warning?: string }>(
    '/scenarios',
  )
  if (
    !data.scenarios?.length ||
    !data.scenarios.every((s) => s.nodes && s.edges?.length && s.villages && s.hospitals && s.supply)
  )
    throw new Error('The API returned no usable scenarios.')
  return data
}
export async function plan(s: Scenario, c: Settings) {
  const result = await request<Plan>('/plan', {
    scenario_id: s.scenario_id,
    closed_road_ids: c.closed,
    crews: c.crews,
    shift_hours: c.hours,
  })
  for (const r of [result.baseline, result.optimized]) {
    if (
      !Array.isArray(r?.steps) ||
      !Number.isFinite(r.metrics?.total_crew_hours) ||
      !r.steps.every(
        (t) =>
          c.closed.includes(t.road_id) &&
          [t.start_hour, t.end_hour, t.newly_connected_pop, t.crews_used].every(Number.isFinite),
      )
    )
      throw new Error('Unrecognized plan response. Check the optimizer output.')
  }
  return result
}
export async function bulletin(s: Scenario, text: string) {
  const b = await request<Bulletin>('/parse-bulletin', {
    scenario_id: s.scenario_id,
    bulletin_text: text,
  })
  if (!Array.isArray(b.updates) || !Array.isArray(b.closed_road_ids))
    throw new Error('Incomplete bulletin response. Reload scenarios to check for updates.')
  return b
}
