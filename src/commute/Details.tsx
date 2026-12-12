import { catalogKey, type CatalogRef } from '../discover/catalog'
import { amenityLabels, useCommute, type Commute } from './data'
import { useOffice } from './Office'

const formatDistance = (metres: number) => metres < 1000 ? `${metres} m` : `${(metres / 1000).toFixed(1)} km`
const formatTime = (label: string, seconds: number | null) =>
  seconds === null ? `${label} unavailable` : `${label} ${Math.max(1, Math.round(seconds / 60))} min`

type Precision = 'exact_society' | 'approx_area'

export function CommuteSummary({ title, context, pending, precision, locality, compact }: {
  title: string; context?: Commute; pending: boolean; precision?: Precision; locality?: string; compact?: boolean
}) {
  return <div className="commute-summary" role="region" aria-label={`Commute for ${title}`}>
    {pending ? <p>Loading commute…</p> : <>
      {context?.baseline ? <>
        <p><strong>{formatTime('Motorbike', context.baseline.motorbike_seconds)}</strong>
          {' · '}<strong>{formatTime('Car', context.baseline.car_seconds)}</strong></p>
        <p>Locality estimate · Free-flow baseline · Morning, home to office{context.is_demo ? ' · Demo' : ''}</p>
        {!compact && !context.is_demo && <p>Powered by <a href="https://www.geoapify.com/">Geoapify</a>
          {' · '}<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a></p>}
      </> : context && context.straight_line_m !== null
        ? <p>Straight-line distance{precision === 'approx_area' && locality ? ` (approx. from ${locality} area)` : ''}: <strong>{formatDistance(context.straight_line_m)}</strong></p>
        : <p>Baseline commute unavailable</p>}
      <p>Peak estimate unavailable</p>
    </>}
  </div>
}

export function DetailContext({ listing }: { listing: CatalogRef & { title: string; precision: Precision; locality: string } }) {
  const { destination } = useOffice()
  const query = useCommute([listing], destination)
  const context = query.data?.[catalogKey(listing)]
  return <>
    {destination && <CommuteSummary title={listing.title} context={context} pending={query.isPending}
      precision={listing.precision} locality={listing.locality} />}
    {!!context?.pois.length && <section className="nearby-amenities" aria-labelledby="amenities-heading">
      <h2 id="amenities-heading">Nearby amenities</h2>
      <dl className="charge-breakdown">
        {context.pois.map((item) => <div key={item.category}>
          <dt>{amenityLabels[item.category]}<small>{item.name}</small></dt>
          <dd>{formatDistance(item.distance_m)}</dd>
        </div>)}
      </dl>
      <p>{listing.precision === 'approx_area'
        ? `Approximate straight-line distance from ${listing.locality} area (exact society not confirmed).`
        : 'Straight-line distance from exact society.'}</p>
      {context.is_demo ? <p>Demo amenities</p> :
        <p>Data from <a href="https://www.openstreetmap.org/copyright" rel="noreferrer">© OpenStreetMap contributors</a></p>}
    </section>}
  </>
}
