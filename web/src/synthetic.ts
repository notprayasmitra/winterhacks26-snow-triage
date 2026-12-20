// SYNTHETIC statewide network for testing the dashboard at Himachal Pradesh scale.
// Every road, settlement, population, hospital, closure and clearance time here is generated.
// District centres and spreads are rough approximations so the layout looks plausible; nothing
// here describes a real road. Replace with a scenario built from OSM once network/ supports it.
import type { Place, Region, Road, Scenario } from './model'

// [id, name, lon, lat, spread in degrees, share of settlements, storm exposure 0-1]
const districts: [string, string, number, number, number, number, number][] = [
  ['chamba', 'Chamba', 76.2, 32.55, 0.3, 0.09, 0.6],
  ['kangra', 'Kangra', 76.28, 32.08, 0.25, 0.16, 0.15],
  ['lahaul_spiti', 'Lahaul and Spiti', 77.75, 32.45, 0.42, 0.04, 0.9],
  ['kullu', 'Kullu', 77.3, 31.85, 0.22, 0.08, 0.55],
  ['mandi', 'Mandi', 76.95, 31.65, 0.24, 0.14, 0.25],
  ['hamirpur', 'Hamirpur', 76.52, 31.68, 0.12, 0.07, 0.02],
  ['una', 'Una', 76.22, 31.48, 0.14, 0.06, 0],
  ['bilaspur', 'Bilaspur', 76.73, 31.37, 0.12, 0.05, 0.03],
  ['solan', 'Solan', 77.0, 30.97, 0.16, 0.07, 0.08],
  ['sirmaur', 'Sirmaur', 77.4, 30.65, 0.2, 0.08, 0.15],
  ['shimla', 'Shimla', 77.62, 31.18, 0.25, 0.12, 0.45],
  ['kinnaur', 'Kinnaur', 78.3, 31.6, 0.25, 0.04, 0.75],
]
// Inter-district highways between district headquarters (synthetic, not actual NH routes).
const corridors = [
  ['una', 'hamirpur'],
  ['hamirpur', 'kangra'],
  ['kangra', 'chamba'],
  ['hamirpur', 'bilaspur'],
  ['bilaspur', 'mandi'],
  ['hamirpur', 'mandi'],
  ['mandi', 'kullu'],
  ['kullu', 'lahaul_spiti'],
  ['bilaspur', 'solan'],
  ['solan', 'shimla'],
  ['solan', 'sirmaur'],
  ['shimla', 'kinnaur'],
  ['kinnaur', 'lahaul_spiti'],
  ['shimla', 'kullu'],
]
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function metres(a: { lon: number; lat: number }, b: { lon: number; lat: number }) {
  const rad = Math.PI / 180,
    x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad),
    y = (b.lat - a.lat) * rad
  return Math.hypot(x, y) * 6371000
}
const pad = (n: number, w = 4) => String(n).padStart(w, '0')
export const SYNTHETIC_ID = 'synthetic_statewide'

export function statewide(settlements = 2500, seed = 7): Scenario {
  const rand = rng(seed)
  const nodes: Scenario['nodes'] = {}
  const villages: Scenario['villages'] = []
  const hospitals: Place[] = [],
    supply: Place[] = []
  const edges: Road[] = []
  const closed = new Set<string>()
  const pairs = new Set<string>()
  const hq: Record<string, string> = {}
  let roadId = 0
  function road(u: string, v: string, highway: string, region: string, exposure: number, name?: string) {
    const id = 'S' + pad(++roadId, 5)
    const length = Math.round(metres(nodes[u], nodes[v]) * (1.25 + rand() * 0.5))
    const clearance = Math.round((1 + rand() * 9 + (length / 1000) * 0.15) * 2) / 2
    edges.push({
      id,
      name: name ?? `${districts.find((d) => d[0] === region)![1]} link ${pad(roadId, 4)}`,
      ref: null,
      u,
      v,
      length_m: length,
      highway,
      region,
      clearance_hours: clearance,
      crews_required: highway === 'trunk' || highway === 'primary' ? 2 : rand() < 0.15 ? 2 : 1,
    })
    pairs.add(u + '|' + v).add(v + '|' + u)
    if (rand() < exposure * (highway === 'unclassified' ? 0.35 : 0.22)) closed.add(id)
    return id
  }
  for (const [region, name, lon, lat, spread, share, exposure] of districts) {
    const count = Math.max(8, Math.round(settlements * share))
    const ids: string[] = []
    const depth = new Map<string, number>()
    for (let i = 0; i < count; i++) {
      // Polar sampling with a sqrt radius keeps the spread even; the HQ sits at the centre.
      const a = rand() * 2 * Math.PI,
        r = i ? spread * Math.sqrt(rand()) : 0
      const id = 'N_' + region.toUpperCase() + '_' + pad(i)
      const label = i ? `${name} settlement ${pad(i, 3)}` : `${name} HQ`
      nodes[id] = {
        lon: +(lon + r * Math.cos(a) * 1.15).toFixed(5),
        lat: +(lat + r * Math.sin(a)).toFixed(5),
        name: label,
      }
      ids.push(id)
      const population = i
        ? Math.round(60 + 2400 * rand() ** 3)
        : Math.round(12000 + rand() * 18000)
      villages.push({ id: 'V_' + id, node: id, name: label, population, region, ...nodes[id] })
    }
    hq[region] = ids[0]
    // Grow a tree outward from the HQ: each settlement links to its nearest connected neighbour.
    const order = ids
      .slice(1)
      .sort((x, y) => metres(nodes[ids[0]], nodes[x]) - metres(nodes[ids[0]], nodes[y]))
    const placed = [ids[0]]
    depth.set(ids[0], 0)
    for (const id of order) {
      let best = placed[0],
        dist = Infinity
      for (const p of placed) {
        const d = metres(nodes[id], nodes[p])
        if (d < dist) [best, dist] = [p, d]
      }
      const k = depth.get(best)! + 1
      depth.set(id, k)
      road(best, id, k <= 2 ? 'secondary' : k <= 6 ? 'tertiary' : 'unclassified', region, exposure)
      placed.push(id)
    }
    // A few loops so some closures have detours.
    for (let i = 0; i < Math.round(count * 0.12); i++) {
      const a = ids[1 + Math.floor(rand() * (count - 1))]
      let best = '',
        dist = Infinity
      for (const b of ids)
        if (b !== a) {
          const d = metres(nodes[a], nodes[b])
          if (d < dist && d > 1500 && !pairs.has(a + '|' + b)) [best, dist] = [b, d]
        }
      if (best) road(a, best, 'unclassified', region, exposure)
    }
    // HQ hospital and supply depot, plus a health centre for roughly every 70 settlements.
    const at = (id: string) => ({ lon: nodes[id].lon, lat: nodes[id].lat })
    hospitals.push({ id: 'H_' + region, node: ids[0], name: name + ' district hospital', ...at(ids[0]), region })
    supply.push({ id: 'S_' + region, node: ids[0], name: name + ' supply depot', ...at(ids[0]), region })
    for (let i = 1; i * 70 < count; i++) {
      const node = ids[Math.min(count - 1, i * 70)]
      hospitals.push({ id: 'H_' + region + '_' + i, node, name: nodes[node].name + ' health centre', ...at(node), region })
    }
  }
  for (const [a, b] of corridors) {
    const exposure = Math.max(...[a, b].map((r) => districts.find((d) => d[0] === r)![6]))
    const label = (r: string) => districts.find((d) => d[0] === r)![1]
    road(hq[a], hq[b], 'trunk', a, exposure * 0.6, `${label(a)}–${label(b)} highway`)
  }
  const regions: Region[] = districts.map(([id, name]) => ({ id, name }))
  return {
    scenario_id: SYNTHETIC_ID,
    name: 'Statewide stress test (synthetic)',
    description: `${villages.length.toLocaleString('en-IN')} generated settlements and ${edges.length.toLocaleString('en-IN')} generated roads across 12 districts. For testing the dashboard at state scale only.`,
    default_crews: 30,
    default_shift_hours: 72,
    default_closed_road_ids: [...closed],
    nodes,
    edges: edges.map((e) => ({ ...e, status: closed.has(e.id) ? 'blocked' : 'open' })),
    villages,
    hospitals,
    supply,
    regions,
    meta: { is_simulated: true, synthetic: true },
  }
}
