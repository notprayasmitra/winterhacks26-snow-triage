import { MapPinned, ScanSearch } from 'lucide-react'
import { fmt, type RegionStat } from './model'

// District triage table for state-scale scenarios: where are the most people cut off right now?
export function Regions({
  stats,
  focus,
  synthetic,
}: {
  stats: RegionStat[]
  focus: (id: string) => void
  synthetic?: boolean
}) {
  const top = Math.max(1, ...stats.map((r) => r.affected))
  const hit = stats.filter((r) => r.affected || r.blocked).length
  return (
    <section className="panel regions" aria-label="Regions">
      <div className="panel-head">
        <h2>
          <MapPinned />
          Regions
        </h2>
        <small>
          {hit} of {stats.length} affected
        </small>
      </div>
      <div className="regions-body">
        <table>
          <thead>
            <tr>
              <th>Region</th>
              <th>Blocked roads</th>
              <th>Isolated settlements</th>
              <th>People cut off</th>
              <th aria-label="Zoom" />
            </tr>
          </thead>
          <tbody>
            {stats.map((r) => (
              <tr key={r.id} className={r.affected ? '' : 'calm'}>
                <td>{r.name}</td>
                <td>
                  {fmt(r.blocked)} <span>/ {fmt(r.roads)}</span>
                </td>
                <td>
                  {fmt(r.isolated)} <span>/ {fmt(r.villages)}</span>
                </td>
                <td>
                  <div className="bar">
                    <i style={{ width: (100 * r.affected) / top + '%' }} />
                    <b>{fmt(r.affected)}</b>
                  </div>
                </td>
                <td>
                  <button className="plain" title={'Show ' + r.name + ' on the map'} onClick={() => focus(r.id)}>
                    <ScanSearch />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Sorted by people without access to both a hospital and a supply centre.
          {synthetic && ' Synthetic data: district names are real, everything else is generated.'}
        </p>
      </div>
    </section>
  )
}
