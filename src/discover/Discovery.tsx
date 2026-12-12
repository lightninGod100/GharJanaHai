import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import {
  PUNE_EXTENT, type Category, type Extent, type Filters, type Pin,
  catalogKey, catalogPath, categories, fetchCatalog, formatCatalogDate, precisionLabel, rentText,
} from './catalog'
import { DiscoveryFilters } from './DiscoveryFilters'
import { useCommute, useHubs, type Point } from '../commute/data'
import { OfficePicker, useOffice } from '../commute/Office'
import { CommuteSummary } from '../commute/Details'
import { photoURL, usePhotos } from '../connect/data'
import './discovery.css'

const DiscoveryMap = lazy(() => import('./DiscoveryMap'))

export function Discovery() {
  const [category, setCategory] = useState<Category | null>(null)
  const [filters, setFilters] = useState<Filters>({})
  const [extent, setExtent] = useState(PUNE_EXTENT)
  const [oversized, setOversized] = useState(false)
  const [selected, setSelected] = useState<Pin | null>(null)
  const [placing, setPlacing] = useState(false)
  const { destination, setOffice } = useOffice()
  const hubs = useHubs()
  const viewportTimer = useRef<number | undefined>(undefined)
  const cardLinks = useRef(new Map<string, HTMLAnchorElement>())
  const rangeInvalid = [filters.min_rent, filters.max_rent].some(
    (value) => value !== undefined && (!Number.isInteger(value) || value < 0 || value > 999999999),
  ) || (filters.min_rent ?? 0) > (filters.max_rent ?? 999999999)

  const result = useInfiniteQuery({
    queryKey: ['public-catalog', extent, category, filters],
    queryFn: ({ pageParam, signal }) => fetchCatalog(extent, category, filters, pageParam, signal),
    initialPageParam: null as Parameters<typeof fetchCatalog>[3],
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    enabled: !rangeInvalid,
    retry: false,
    staleTime: 30_000,
  })

  const onViewport = useCallback((next: Extent) => {
    window.clearTimeout(viewportTimer.current)
    viewportTimer.current = window.setTimeout(() => {
      const tooLarge = next[2] - next[0] > 1 || next[3] - next[1] > 1 ||
        next[0] < -180 || next[2] > 180 || next[1] < -90 || next[3] > 90
      setOversized(tooLarge)
      if (tooLarge) return
      setSelected(null)
      setExtent(next)
    }, 250)
  }, [])

  useEffect(() => () => window.clearTimeout(viewportTimer.current), [])

  const cards = Array.from(new Map(result.data?.pages.flatMap((page) =>
    page.cards.map((card) => [catalogKey(card), card] as const))).values())
  const commute = useCommute(cards, destination, destination !== null && !rangeInvalid)
  const showCommuteCredit = destination && Object.values(commute.data ?? {}).some((context) =>
    context.baseline && !context.is_demo)
  const photos=usePhotos(cards.filter(card=>card.kind==='vacancy' && card.contact_kind==='tenant_request').map(card=>card.id))
  const officePoint = destination?.kind === 'custom' ? destination.point
    : hubs.data?.hubs.find((hub) => hub.slug === destination?.slug)?.point ?? null
  const pins = result.data?.pages[0]?.pins ?? []
  const hasManyPins = result.data?.pages[0]?.pins_truncated || pins.length >= 2000
  const active = selected ? catalogKey(selected) : null
  const selectedCardVisible = cards.some((card) => catalogKey(card) === active)

  function selectPin(pin: Pin) {
    setSelected(pin)
    const card = cardLinks.current.get(catalogKey(pin))
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'nearest' })
  }

  function changeCategory(value: Category | null) {
    setSelected(null)
    setCategory(value)
    setFilters((current) => {
      if (value === 'pg') {
        const next = { ...current }
        delete next.bhk
        return next
      }
      if (value === 'room' || value === 'flat') {
        const next = { ...current }
        delete next.pg_sharing
        return next
      }
      return current
    })
  }

  function clearFilters() {
    setSelected(null)
    setCategory(null)
    setFilters({})
  }

  function placeOffice(point: Point) {
    setOffice({ kind: 'custom', point })
    setPlacing(false)
  }

  return (
    <main className="discover-shell">
      <header className="app-banner">
        <h1>GharJanaHai</h1>
        <nav className="app-links" aria-label="Main"><span>Pune</span><Link to="/hunt">My Hunt</Link>
          <Link to="/post">Post a room</Link><Link to="/requests">Requests</Link>
          <Link to="/waitlist">For Landlords / PG Owners</Link></nav>
      </header>
      <div className="discovery-intro"><h2>Find a place in Pune</h2></div>
      <OfficePicker placing={placing} onPlace={() => setPlacing(true)}
        onCancel={() => setPlacing(false)} onConfirm={placeOffice} />
      <DiscoveryFilters category={category} filters={filters} onCategory={changeCategory} onClear={clearFilters}
        onChange={(value) => { setSelected(null); setFilters(value) }} />
      <div className="discovery-columns">
        <div className="map-panel">
          <Suspense fallback={<div className="map-surface" role="status">Loading map…</div>}>
            <DiscoveryMap pins={pins} selected={selected} onSelect={selectPin} onViewport={onViewport}
              officePoint={officePoint} onOfficePoint={placing ? placeOffice : undefined} />
          </Suspense>
          {(oversized || hasManyPins) && <p className="viewport-message" role="status">
            {oversized ? 'Zoom in to update the results. Cards show the last valid area.' :
              result.data?.pages[0]?.pins_truncated ? 'Zoom in for all pins. The map shows a partial set.' : 'Zoom in to narrow the map results.'}
          </p>}
          {selected && !selectedCardVisible &&
            <Link className="selected-detail" to={catalogPath(selected)}>View {selected.title}</Link>}
        </div>
        <section className="result-sheet" aria-label="Results">
          <div className="results-heading"><h3>Listings</h3>{cards.length > 0 &&
            <span>{cards.length}{result.hasNextPage ? '+' : ''} shown</span>}</div>
          {rangeInvalid ? <p className="result-message" role="alert">Enter a valid rent range in whole rupees.</p>
            : result.isPending ? <p className="result-message" role="status">Loading Pune listings…</p>
            : result.isError && !result.data ? <div className="result-message" role="alert">
              <p>Listings couldn’t load.</p><button type="button" onClick={() => void result.refetch()}>Try again</button>
            </div>
            : cards.length === 0 ? <div className="result-message">
              <p>No listings match this area and filters.</p>
              {(category !== null || Object.keys(filters).length > 0) &&
                <button type="button" onClick={clearFilters}>Clear filters</button>}
            </div> :
              <ul className="listing-grid" aria-label="Pune listings">
                {cards.map((card) => {
                  const key = catalogKey(card)
                  return <li key={key} className={key === active ? 'listing-card is-active' : 'listing-card'}>
                    {photos.data?.[card.id] && <img className="room-photo-thumb" loading="lazy"
                      alt="Public room thumbnail" src={photoURL(photos.data[card.id]!.thumbnail_key)}/>}
                    <div className="listing-meta"><span>{categories[card.category]}</span>{card.is_demo && <span>Demo</span>}</div>
                    <h4><Link ref={(element) => {
                      if (element) cardLinks.current.set(key, element)
                      else cardLinks.current.delete(key)
                    }} to={catalogPath(card)} onFocus={() => setSelected(card)} onPointerEnter={() => setSelected(card)}>{card.title}</Link></h4>
                    <p>{card.locality} <span aria-hidden="true">·</span> {precisionLabel(card)}</p>
                    <p className="listing-price">{card.kind === 'place' ? 'Availability unknown' : rentText(card)}</p>
                    {destination && <CommuteSummary title={card.title} context={commute.data?.[key]} pending={commute.isPending}
                      precision={card.precision} locality={card.locality} compact />}
                    {card.kind === 'vacancy' && <>
                      {!card.cost_complete && <p><span className="cost-badge">Incomplete costs</span></p>}
                      {([
                        ['Posted', card.posted_at], ['Bumped', card.bumped_at], ['Last confirmed', card.last_confirmed_at],
                      ] as const).map(([label, timestamp]) => timestamp &&
                        <p key={label}>{label} <time dateTime={timestamp}>{formatCatalogDate(timestamp)}</time></p>)}
                    </>}
                    {card.is_broker === true && <p>Broker listing</p>}
                    {card.kind === 'vacancy' && card.is_broker === null && <p>Brokerage status unknown</p>}
                  </li>
                })}
              </ul>}
          {result.hasNextPage && <button type="button" className="more-results" disabled={result.isFetchingNextPage}
            onClick={() => void result.fetchNextPage()}>
            {result.isFetchingNextPage ? 'Loading…' : result.isFetchNextPageError ? 'Retry loading more' : 'Load more'}
          </button>}
          {showCommuteCredit && <p className="commute-credit">
            Commute baselines powered by <a href="https://www.geoapify.com/">Geoapify</a>
            {' · '}<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>
          </p>}
        </section>
      </div>
    </main>
  )
}
