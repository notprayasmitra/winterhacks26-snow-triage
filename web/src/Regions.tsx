import { MapPinned, ScanSearch } from 'lucide-react'
import { fmt, MAX_CREWS, MAX_DISTRICT_CREWS, type RegionStat } from './model'

// District triage table for state-scale scenarios: where are the most people cut off right now?
export function Regions({
  stats,
  focus,
  crews,
  setCrews,
  subtitle,
}: {
  stats: RegionStat[]
  focus: (id: string) => void
  // District crew pools: crews per region id, editable when setCrews is given.
  crews?: Record<string, number>
  setCrews?: (id: string, n: number) => void
  subtitle?: string
}) {
  const top = Math.max(1, ...stats.map((r) => r.affected))
  const hit = stats.filter((r) => r.affected || r.blocked).length
  const total = Object.values(crews ?? {}).reduce((sum, count) => sum + count, 0)
  return (
    <section className="panel regions" aria-label="Regions">
      <div className="panel-head">
        <h2>
          <MapPinned />
          Regions
        </h2>
        <small>
          {subtitle ? `${subtitle} · ` : ''}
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
              {crews && <th>Crews</th>}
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
                {crews && (
                  <td>
                    {setCrews ? (
                      <input
                        className="crew-input"
                        aria-label={'Crews in ' + r.name}
                        type="number"
                        min={total === crews[r.id] ? 1 : 0}
                        max={Math.min(MAX_DISTRICT_CREWS, MAX_CREWS - total + (crews[r.id] ?? 0))}
                        value={crews[r.id] ?? 0}
                        onChange={(e) =>
                          setCrews(r.id, Math.round(+e.target.value) || 0)
                        }
                      />
                    ) : (
                      fmt(crews[r.id] ?? 0)
                    )}
                  </td>
                )}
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
          {crews && ' Crews work only in their own district; a district with 0 crews has its roads deferred.'}
        </p>
      </div>
    </section>
  )
}
