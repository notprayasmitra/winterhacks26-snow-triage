import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { describe, it, expect, vi, afterAll } from 'vitest'
import { access, defaults, summarize, applyBulletin, randomRoads } from '../src/model'
import { demo, simulateDemo, parseDemo, sample } from '../src/demo'
import { readFileSync } from 'node:fs'
import { aggregate } from '../src/Snowfall'
import * as api from '../src/api'

const config = defaults(demo)
describe('offline scenario', () => {
  it('converts the tracked Manali six-hour blocks into monthly water equivalent', () => {
    const csv = readFileSync('../data/raw/snowfall/manali_snowfall_6h.csv', 'utf8')
    const data = aggregate(csv)
    expect(Object.keys(data)).toEqual(['2023-24', '2024-25', '2025-26'])
    expect(data['2025-26'].reduce((a, b) => a + b, 0)).toBeCloseTo(439.43, 2)
    expect(
      aggregate(
        'header\nregion,year,2024-11-01T06:00:00Z,0.004,6\nregion,year,2025-03-03T00:00:00Z,0.002,6',
      ).year,
    ).toEqual([4, 0, 0, 0, 2])
  })
  it('counts only settlements with both services', () => {
    const state = access(demo, new Set(config.closed))
    expect(state.affected).toBe(20000)
    expect(state.connected).toBe(18500)
    expect(state.isolated).toHaveLength(13)
    expect(access({ ...demo, supply: [] }, new Set()).connected).toBe(0)
  })
  it('randomizes unique roads', () => expect(new Set(randomRoads(demo)).size).toBe(15))
  it('updates road status and duration without mutating the fixture', () => {
    const updated = applyBulletin(demo, parseDemo(demo, sample))
    expect(updated.edges[0].clearance_hours).toBe(4)
    expect(defaults(updated).closed).not.toContain('R8')
    expect(defaults(demo).closed).toContain('R8')
    expect(() => parseDemo(demo, 'Unknown road closed')).toThrow()
  })
  it('distinguishes a missed deadline from success at shift end', () => {
    const c = { ...config, hours: 15 }
    const p = simulateDemo(demo, c)
    expect(summarize(demo, c, p, 'baseline').full_access_achieved).toBe(false)
    expect(summarize(demo, c, p, 'optimized').full_access_achieved).toBe(true)
  })
})
describe('API requests through Python Lambda handlers', () => {
  function invoke(url: string, options: RequestInit) {
    const stdout = execFileSync(process.env.PYTHON || 'python', ['-B', 'web/tests/handler.py'], {
      cwd: resolve('..'),
      input: JSON.stringify([
        new URL(url, 'http://localhost').pathname.replace(/^.*\//, '/'),
        options.method,
        options.body,
      ]),
      env: { ...process.env, PYTHONPATH: resolve('..'), PYTHONIOENCODING: 'utf-8' },
    })
    const response = JSON.parse(stdout.toString())
    return Promise.resolve(new Response(response.body, { status: response.statusCode }))
  }
  afterAll(() => vi.unstubAllGlobals())
  it('loads the same graph as the bundled scenario', async () => {
    vi.stubGlobal('fetch', invoke)
    const data = await api.scenarios()
    expect(data.scenarios[0]).toEqual(demo)
  })
  it('applies the response from the bulletin handler', async () => {
    vi.stubGlobal('fetch', invoke)
    const parsed = await api.bulletin(demo, 'Rohtang-Gramphu open')
    expect(defaults(applyBulletin(demo, parsed)).closed).not.toContain('R8')
    expect(parsed.dynamodb_updated).toBe(false)
  })
  it('surfaces HTTP errors', async () => {
    vi.stubGlobal('fetch', invoke)
    await expect(api.plan(demo, { ...config, crews: 0 })).rejects.toThrow('crews')
  })
  it.each([
    config,
    { ...config, closed: [] },
    { ...config, hours: 4, crews: 2 },
    { ...config, crews: 1, hours: 100 },
    { ...config, closed: demo.edges.map((e) => e.id), crews: 5 },
    { ...config, closed: ['R1', 'R2', 'R21', 'R14', 'R12', 'R17', 'R15'] },
  ])('matches both backend schedules, $crews crews and $hours hours', async (c) => {
    vi.stubGlobal('fetch', invoke)
    const server = await api.plan(demo, c)
    const local = simulateDemo(demo, c)
    for (const key of ['baseline', 'optimized'] as const) {
      expect(local[key]).toEqual(server[key])
      expect(summarize(demo, c, local, key)).toEqual(summarize(demo, c, server, key))
    }
  })
})
