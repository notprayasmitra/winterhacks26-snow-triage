import { sameRoads, type Plan, type Scenario, type Settings, type Storm } from './model'

export const STATEWIDE_ID = 'himachal_statewide'
// Real OSM roads for the districts listed in config/regions.yaml (network/from_extract.py), with WorldPop
// populations, road elevations and replayed ERA5-Land storms (simulation/statewide.py). The landing scenario.
export const DISTRICTS_ID = 'hp_districts'
// Scenarios built from the OSM extract carry real roads and places; everything else in them is assumed.
export const BUNDLED = new Set([STATEWIDE_ID, DISTRICTS_ID])

// Too big for DynamoDB (400 KB items) and the Lambda response limit, so these ship as static gzip
// files, copied into public/ as <id>.gzip.json by scripts/copy-scenarios.mjs (Amplify's SPA rewrite
// answers .gz URLs with index.html, but serves .json files).
async function gunzipJson(path: string): Promise<unknown> {
  let res: Response
  try {
    res = await fetch(path)
  } catch {
    throw new Error('Could not download the road network. Check the connection.')
  }
  if (!res.ok) throw new Error('The road network file is not available on this server (' + path + ').')
  const bytes = new Uint8Array(await res.arrayBuffer())
  // Some servers decompress for the browser, others send the raw .gz bytes.
  const gzipped = bytes[0] === 0x1f && bytes[1] === 0x8b
  const text = gzipped
    ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
    : new TextDecoder().decode(bytes)
  return JSON.parse(text)
}

export async function loadBundled(id: string): Promise<Scenario> {
  const data = (await gunzipJson(`/scenarios/${id}.gzip.json`)) as Scenario
  if (!data.edges?.length || !data.nodes)
    throw new Error('The road network file is not in the expected format.')
  return data
}

export const loadStatewide = () => loadBundled(STATEWIDE_ID)

// Replayed storms for a bundled scenario; empty if the file is missing.
export async function loadStorms(id: string): Promise<Storm[]> {
  try {
    const data = (await gunzipJson(`/scenarios/${id}_storms.gzip.json`)) as Storm[]
    return Array.isArray(data) ? data.filter((s) => s.end && Array.isArray(s.closed)) : []
  } catch {
    return []
  }
}

// Python optimizer plans precomputed for every replayed storm (scripts/precompute_plans.py), so the
// /map page can play a storm back instantly. Empty if the file is missing.
export type SavedPlan = { storm_end: string; crews: number; shift_hours: number; plan: Plan }
export function matchingPreset(s: Scenario, c: Settings, storms: Storm[], plans: SavedPlan[]) {
  const end = s.storm?.end ?? s.meta?.default_storm?.end
  const storm = storms.find((st) => st.end === end)
  if (!storm || !sameRoads(storm.closed, c.closed)) return {}
  const saved = c.byRegion ? undefined : plans.find(
    (p) => p.storm_end === end && p.crews === c.crews && p.shift_hours === c.hours,
  )
  return { storm, saved }
}
export async function loadPlans(id: string): Promise<SavedPlan[]> {
  try {
    const data = (await gunzipJson(`/scenarios/${id}_plans.gzip.json`)) as SavedPlan[]
    return Array.isArray(data) ? data.filter((p) => p.storm_end && p.plan?.optimized && p.plan?.baseline) : []
  } catch {
    return []
  }
}
