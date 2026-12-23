import { Bone, LoadingStatus, Repeat } from '../components/Skeleton'
import { cityAtPoint } from '../cities'
import { formatListingTitle } from '../listingLayout'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { photoURL } from '../connect/data'
import { catalogKey, catalogPath, categories, fetchCatalog, formatMoney, type Card, type Detail, type Extent } from './catalog'
import { useNearViewport } from '../components/useNearViewport'
import { NoPhotoBackdrop } from '../components/NoPhotoBackdrop'
import { ledger } from './ExploreCard'

const normalizeLocality = (locality: string) => locality.trim().toLowerCase()
const radians = (degrees: number) => degrees * Math.PI / 180

function distanceKm([lng, lat]: Card['point'], [otherLng, otherLat]: Card['point']) {
  const haversine = Math.sin(radians(otherLat - lat) / 2) ** 2
    + Math.cos(radians(lat)) * Math.cos(radians(otherLat)) * Math.sin(radians(otherLng - lng) / 2) ** 2
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(haversine)))
}

async function fetchPool(extent: Extent, signal: AbortSignal) {
  const cards: Card[] = []
  let cursor: Parameters<typeof fetchCatalog>[3] = null
  for (let page = 0; page < 3 && cards.length < 80; page++) {
    const result = await fetchCatalog(extent, null, {}, cursor, signal, { include_pins: false, page_size: 40 })
    cards.push(...result.cards)
    cursor = result.next_cursor
    if (!cursor) break
  }
  return cards
}

function SimilarCard({ card }: { card: Card }) {
  const category = categories[card.category]
  const { monthly, monthlyLabel } = ledger(card)
  const price = monthly === null
    ? 'Rent on inquiry'
    : `${monthlyLabel === 'Known monthly' ? 'Known ' : ''}${formatMoney(monthly)}/mo`

  return (
    <Link className="sim-card" to={catalogPath(card)} onClick={() => window.scrollTo(0, 0)}>
      <div className="sim-ph">
        {card.thumbnail_key
          ? <img src={photoURL(card.thumbnail_key)} alt="" loading="lazy" />
          : <NoPhotoBackdrop category={card.category} size="card" />}
        <span className="sim-precision">{card.precision === 'exact_society' ? 'Exact society' : 'Approx. area'}</span>
      </div>
      <div className="sim-body">
        <div className="sim-meta"><span>{card.locality}</span><span className="sim-category">{category}</span></div>
        <p className="sim-price">{price}</p>
        <h3 className="sim-title">{formatListingTitle(card.title)}</h3>
      </div>
    </Link>
  )
}

export function SimilarListings({ listing }: { listing: Detail }) {
  const city = cityAtPoint(listing.point)
  const explorePath = '/explore?city=' + city.slug
  const [sentinel, near] = useNearViewport()
  const pool = useQuery({
    enabled: near,
    queryKey: ['similar-pool', city.slug],
    queryFn: ({ signal }) => fetchPool(city.extent, signal),
    staleTime: 60_000,
    retry: false,
  })
  if (!near) return <div ref={sentinel} aria-hidden="true" />
  if (pool.isError) return null

  const locality = normalizeLocality(listing.locality)
  const currentKey = catalogKey(listing)
  const similar = (pool.data ?? [])
    .filter(card => !card.is_demo && catalogKey(card) !== currentKey)
    .map(card => {
      const sameLocality = normalizeLocality(card.locality) === locality
      const tier = sameLocality ? (card.category === listing.category ? 0 : 1) : 2
      return { card, tier, distance: distanceKm(listing.point, card.point) }
    })
    .sort((a, b) => a.tier - b.tier
      || Number(Boolean(b.card.thumbnail_key)) - Number(Boolean(a.card.thumbnail_key))
      || a.distance - b.distance)
    .slice(0, 9)
  if (!pool.isPending && !similar.length) return null

  const sameLocalityCount = similar.filter(({ tier }) => tier < 2).length
  const moreLocal = sameLocalityCount >= 3
  return (
    <section className="sim-sec" aria-labelledby="sim-heading">
      <header className="sim-head">
        <p className="eyebrow">Similar listings</p>
        <h2 id="sim-heading">More homes near {listing.locality}</h2>
      </header>
      {pool.isPending && <LoadingStatus>Loading similar listings…</LoadingStatus>}
      <div className="sim-grid" aria-busy={pool.isPending || undefined}>
        {pool.isPending ? <Repeat n={3}><div className="sim-card skel-wave" aria-hidden="true">
          <div className="sim-ph skel-fill" /><div className="sim-body">
            <div className="sim-meta"><span><Bone w="84px" /></span><span><Bone w="52px" /></span></div>
            <p className="sim-price"><Bone w="93px" /></p><h3 className="sim-title"><Bone w="78%" /></h3>
          </div>
        </div></Repeat> : similar.map(({ card }) => <SimilarCard key={catalogKey(card)} card={card} />)}
      </div>
      {!pool.isPending && <div className="sim-foot">
        <Link className="sim-more" to={moreLocal ? `${explorePath}&q=${encodeURIComponent(listing.locality)}` : explorePath}>
          {moreLocal ? `Explore more in ${listing.locality} →` : `Explore all ${city.name} homes →`}
        </Link>
      </div>}
    </section>
  )
}
