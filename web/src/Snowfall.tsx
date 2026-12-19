import { useState, useEffect } from 'react'
import { Snowflake } from 'lucide-react'

const sources = import.meta.glob<string>('../../data/raw/snowfall/*_snowfall_6h.csv', {
  query: '?raw',
  import: 'default',
})
const entries = Object.entries(sources).map(([path, load]) => ({
  region: path
    .split('/')
    .pop()!
    .replace('_snowfall_6h.csv', '')
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase()),
  load,
}))
const months = ['Nov', 'Dec', 'Jan', 'Feb', 'Mar']
export function aggregate(csv: string) {
  const winters: Record<string, number[]> = {}
  for (const row of csv.trim().split(/\r?\n/).slice(1)) {
    const [, winter, date, raw] = row.split(',')
    if (!raw || !Number.isFinite(+raw)) continue
    const month = (+date.slice(5, 7) + 1) % 12
    if (month > 4) continue
    winters[winter] ??= months.map(() => 0)
    winters[winter][month] += Number(raw) * 1000
  }
  return winters
}
export default function Snowfall() {
  const [entry, setEntry] = useState(entries.find((e) => e.region === 'Manali') ?? entries[0])
  const [data, setData] = useState<Record<string, number[]>>()
  const [error, setError] = useState(false)
  useEffect(() => {
    let current = true
    setData(undefined)
    setError(false)
    entry
      ?.load()
      .then((raw) => {
        if (current) setData(aggregate(raw))
      })
      .catch(() => {
        if (current) setError(true)
      })
    return () => {
      current = false
    }
  }, [entry])
  const max = Math.max(1, ...Object.values(data ?? {}).flat())
  if (!entry) return null
  return (
    <section className="panel snowfall">
      <div className="panel-head">
        <h2>
          <Snowflake />
          Snowfall history
        </h2>
        <select
          aria-label="Snowfall region"
          value={entry.region}
          onChange={(e) => setEntry(entries.find((item) => item.region === e.target.value)!)}
        >
          {entries.map((item) => (
            <option key={item.region}>{item.region}</option>
          ))}
        </select>
      </div>
      <div className="snow-body">
        <p>Regional snowfall in millimetres of water equivalent · ERA5-Land reanalysis</p>
        {data ? (
          <div className="snow-table">
            <table>
              <thead>
                <tr>
                  <th>Winter</th>
                  {months.map((m) => (
                    <th key={m}>{m}</th>
                  ))}
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(data).map(([year, values]) => (
                  <tr key={year}>
                    <td>{year}</td>
                    {values.map((n, i) => (
                      <td key={i}>
                        <span style={{ width: (n / max) * 100 + '%' }} />
                        {n.toFixed(1)}
                      </td>
                    ))}
                    <td>{values.reduce((a, b) => a + b, 0).toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>{error ? 'Could not load snowfall records.' : 'Loading snowfall records…'}</p>
        )}
        <p>
          Monthly totals from six-hour UTC intervals. Use the scenario picker to model closures from
          72-hour storms across Manali and Lahaul-Spiti.
        </p>
      </div>
    </section>
  )
}
