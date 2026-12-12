import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Link, useParams } from 'react-router-dom'
import { calculateCosts, chargeAmount, type Charge, type ChargeType } from '../domain/costs'
import { categories, fetchDetail, formatCatalogDate, formatMoney, precisionLabel, rentText, type CatalogRef } from './catalog'
import { SaveListing } from '../hunt/SaveListing'
import { DetailContext } from '../commute/Details'
import { Contact } from '../connect/Contact'
import { PublicActions } from '../curation/PublicActions'
import { photoURL, usePhotos } from '../connect/data'

const chargeLabels: Record<ChargeType, string> = {
  rent: 'Rent', maintenance: 'Maintenance', deposit: 'Deposit', setup: 'One-time setup', brokerage: 'Brokerage',
}
const timingLabels: Record<NonNullable<Charge['due']>, string> = {
  monthly: 'Monthly', signing: 'Due at signing', later: 'Due later',
}

function displayCharge(charge: Charge, amount: number | null) {
  if (charge.state === 'included') return 'Included'
  if (amount === null) return charge.multiplier_months === null
    ? 'Unknown' : `${charge.multiplier_months}× rent · basis unconfirmed`
  return formatMoney(amount)
}

export function ListingDetail({ kind }: { kind: CatalogRef['kind'] }) {
  const { id } = useParams()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [kind, id])
  const valid = !!id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  const detail = useQuery({
    queryKey: ['public-listing', kind, id],
    queryFn: ({ signal }) => fetchDetail({ kind, id: id! }, signal),
    enabled: valid,
    retry: false,
  })
  const listing = detail.data
  const photos=usePhotos(listing?.kind==='vacancy' && listing.contact_kind==='tenant_request' ? [listing.id] : [])
  const costs = listing && calculateCosts(listing.charges, listing.rent_basis)
  const rent = listing?.charges.find((charge) => charge.type === 'rent')
  const rentAmount = rent ? chargeAmount(rent, null, null) : null
  const monthlyUnknown = listing && costs && !costs.monthly.complete && costs.monthly.amount === 0 &&
    !listing.charges.some((charge) => charge.due === 'monthly' &&
      chargeAmount(charge, rentAmount, listing.rent_basis) !== null)
  const signingUnknown = listing && costs && !costs.signing.complete && costs.signing.amount === 0 &&
    !listing.charges.some((charge) =>
      (charge.due === 'signing' || (charge.due === 'monthly' && charge.first_payment_at_signing === true)) &&
      chargeAmount(charge, rentAmount, listing.rent_basis) !== null)
  return (
    <main className="detail-shell">
      <header className="app-banner">
        <Link to="/">GharJanaHai</Link>
        <nav className="app-links" aria-label="Main"><span>Pune</span><Link to="/hunt">My Hunt</Link></nav>
      </header>
      <div className="detail-content">
        <Link to="/" className="back-link">← Back to listings</Link>
        {valid && detail.isPending ? <p role="status">Loading listing…</p> :
          detail.isError ? <div role="alert"><p>Couldn’t load this listing.</p>
            <button type="button" onClick={() => void detail.refetch()}>Try again</button></div> :
          !listing || !costs ? <h1>Listing isn’t available</h1> :
          <article className="detail-card">
            <p className="detail-meta">{categories[listing.category]} · {listing.locality} · {precisionLabel(listing)}</p>
            <h1>{listing.title}</h1>
            {photos.data?.[listing.id] && <img className="room-photo-detail" loading="lazy"
              alt="Public room photo" src={photoURL(photos.data[listing.id]!.detail_key)}/>}
            <SaveListing key={listing.kind + listing.id} source={listing} />
            {listing.kind==='vacancy' && listing.contact_kind==='tenant_request' && <Contact id={listing.id}/>}
            {listing.is_demo && <p className="demo-notice">Demo listing · example data only</p>}
            {listing.kind === 'place' ? <>
              <p>Availability unknown</p>
              {!listing.is_demo && <p>Hostel or accommodation location from <a href="https://www.openstreetmap.org/copyright"
                target="_blank" rel="noopener noreferrer">OpenStreetMap</a>. No monthly vacancy is confirmed.</p>}
            </> : <>
              <p className="detail-price">{rentText(listing)}</p>
              <dl className="cost-totals">
                <div><dt>Recurring monthly cost</dt><dd>{monthlyUnknown ? 'Unknown' : <>{formatMoney(costs.monthly.amount)}
                  {!costs.monthly.complete && <small>Known subtotal</small>}</>}</dd></div>
                <div><dt>Cash due at signing</dt><dd>{signingUnknown ? 'Unknown' : <>{formatMoney(costs.signing.amount)}
                  {!costs.signing.complete && <small>Known subtotal</small>}</>}</dd></div>
              </dl>
              <dl className="charge-breakdown">
                {(Object.entries(chargeLabels) as [ChargeType, string][]).flatMap(([type, label]) => {
                  const matching = listing.charges.filter((charge) => charge.type === type)
                  if (matching.length === 0) return [<div key={type}><dt>{label}</dt><dd>Unknown</dd></div>]
                  return matching.map((charge, index) => (
                    <div key={`${type}:${index}`}><dt>{label}<small>{charge.due ? timingLabels[charge.due] : 'Timing unknown'}</small></dt>
                      <dd>{displayCharge(charge, chargeAmount(charge, listing.rent_inr, listing.rent_basis))}</dd></div>
                  ))
                })}
              </dl>
              <dl className="listing-dates">
                {([
                  ['Posted', listing.posted_at], ['Bumped', listing.bumped_at], ['Last confirmed', listing.last_confirmed_at],
                ] as const).map(([label, timestamp]) => timestamp &&
                  <div key={label}><dt>{label}</dt><dd><time dateTime={timestamp}>{formatCatalogDate(timestamp)}</time></dd></div>)}
              </dl>
              {listing.source_url && <p><a href={listing.source_url} rel="noopener noreferrer" target="_blank">View source</a>
                {listing.source_access && <> · {listing.source_access}</>}</p>}
            </>}
            <DetailContext listing={listing} />
            {listing.kind==='vacancy' && <PublicActions id={listing.id} thirdParty={listing.contact_kind==='poster_permission'&&!listing.is_demo}/>}
          </article>}
      </div>
    </main>
  )
}
