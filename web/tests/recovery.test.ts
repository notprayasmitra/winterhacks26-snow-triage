import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaults, randomRoads, splitCrews, stormScenario, type Scenario, type Storm } from '../src/model'
import { loadBundled, loadPlans, matchingPreset, type SavedPlan } from '../src/statewide'
import { closureSource } from '../src/RunContext'
import { gained, reportCsv } from '../src/Results'
import { plan } from '../src/api'
import { demo, simulateDemo } from '../src/demo'

function fixture<T>(suffix: string): T {
  return JSON.parse(gunzipSync(readFileSync('../data/scenarios/hp_districts' + suffix + '.json.gz')).toString())
}
const district = fixture<Scenario>('')
const storms = fixture<Storm[]>('_storms')
const plans = fixture<SavedPlan[]>('_plans')
const config = defaults(district)
afterEach(() => vi.unstubAllGlobals())

describe('district planning', () => {
  it.each([1, 3, 4, 20, 200, 500])('allocates exactly %i crews, including after clearing all', (n) => {
    for (const closed of [[], ...storms.map((st) => st.closed), randomRoads(district, 150, 'kullu')]) {
      const allocations = Object.values(splitCrews(district, closed, n))
      expect(allocations.reduce((a, b) => a + b, 0)).toBe(n)
      expect(allocations.every((v) => Number.isInteger(v) && v >= 0 && v <= 200)).toBe(true)
      if (n >= 4 && closed.length > 150) expect(Math.min(...allocations)).toBeGreaterThan(0)
    }
  })

  it('uses a single available crew in the most affected district and sends the exact split', async () => {
    const closed = randomRoads(district, 15, 'kullu')
    const byRegion = splitCrews(district, closed, 1)
    expect(byRegion).toEqual({ kullu: 1, shimla: 0, kinnaur: 0, lahaul_spiti: 0 })
    const send = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ error: 'test response' }, { status: 400 }),
    )
    vi.stubGlobal('fetch', send)
    await expect(plan(district, { ...config, closed, crews: 1, byRegion })).rejects.toThrow('test response')
    expect(JSON.parse(String(send.mock.calls[0][1].body))).toMatchObject({
      crews: 1, crews_by_region: byRegion, closed_road_ids: closed,
    })
  })

  it('never silently replaces custom closures, hours or crew pools with a preset', () => {
    const match = (changes: Partial<typeof config>) =>
      matchingPreset(district, { ...config, ...changes }, storms, plans)
    expect(match({ closed: [...config.closed].reverse() }).saved).toBeDefined()
    const different = [...config.closed.slice(1), district.edges.find((e) => !config.closed.includes(e.id))!.id]
    expect(match({ closed: different }).storm).toBeUndefined()
    expect(closureSource(district, { ...config, closed: different })).toContain('Edited')
    for (const edit of [
      { closed: [] }, { closed: different }, { crews: 1 }, { hours: 1 },
      { byRegion: splitCrews(district, config.closed, config.crews) },
    ]) expect(match(edit).saved).toBeUndefined()
    expect(matchingPreset(demo, config, storms, plans).saved).toBeUndefined()
  })

  it('matches each storm only with its own saved result and final population', () => {
    for (const storm of storms) {
      const s = stormScenario(district, storm)
      const c = defaults(s)
      const saved = matchingPreset(s, c, storms, plans).saved!
      expect(saved.storm_end).toBe(storm.end)
      for (const result of [saved.plan.optimized, saved.plan.baseline]) {
        expect(gained(result, 0)).toBe(0)
        expect(gained(result, c.hours)).toBe(result.metrics.newly_reconnected_pop)
      }
    }
  })
})

describe('exports and deployment failures', () => {
  it('exports crew allocations and both strategies for a zero-closure scenario', () => {
    const c = { closed: [], crews: 1, hours: 1, byRegion: { kullu: 1 } }
    const csv = reportCsv({ s: demo, c, plan: simulateDemo(demo, c) })
    expect(csv).toContain('"District crews","kullu","1"')
    expect(csv).toContain('"Metric","Highway first","Optimized"')
    expect(csv).toContain('"People reconnected","0","0"')
    expect(csv).not.toMatch(/NaN|Infinity|undefined/)
  })

  it('does not accept a rewritten HTML document as scenario data', async () => {
    vi.stubGlobal('fetch', async () => new Response('<!doctype html><title>App</title>'))
    await expect(loadBundled('hp_districts')).rejects.toThrow()
    await expect(loadPlans('hp_districts')).resolves.toEqual([])
  })

  it('reports a connection failure and ignores unavailable optional presets', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('offline') })
    await expect(loadBundled('hp_districts')).rejects.toThrow('Check the connection')
    await expect(loadPlans('hp_districts')).resolves.toEqual([])
    await expect(plan(district, config)).rejects.toThrow('Cannot reach the recovery API')
  })
})
