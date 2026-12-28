import { ErrorState } from '../components/ui/ErrorState'
import { Bone, Repeat } from '../components/Skeleton'
import { formatBhk, formatListingTitle } from '../listingLayout'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { queryOptions, useQuery, type UseQueryResult } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ProtectedLink } from '../auth/ProtectedLink'
import { categories, fetchCatalog, fetchDetail, formatCatalogDate, formatMoney, precisionLabel, PUNE_EXTENT, type Card } from '../discover/catalog'
import { DetailIcon } from '../discover/DetailIcon'
import { NoPhotoBackdrop } from '../components/NoPhotoBackdrop'
import { photoURL } from '../connect/data'
import { cities, type CityConfig } from '../cities'
import { useFavoriteListing } from '../hunt/SaveListing'

function vacancyOptions(city: CityConfig, category: 'room' | null, limit: number, enabled = true) {
  return queryOptions({ queryKey: ['home','vacancies',city.slug,category,limit,true], enabled, queryFn: async ({signal}) => {
    const cards: Card[] = []
    let cursor: Awaited<ReturnType<typeof fetchCatalog>>['next_cursor'] = null
    let pages = 0
    do {
      const page = await fetchCatalog(city.slug === 'pune' ? PUNE_EXTENT : city.extent, category, {}, cursor, signal, { include_pins: false, page_size: 24 })
      pages += 1
      const vacancies = page.cards.filter(c => c.kind === 'vacancy' && !c.is_demo && c.rent_inr !== null)
      // Older catalog cards expose public source URLs through listing_detail.
      const withSources = await Promise.all(vacancies.map(async card => {
        if (card.source_url !== undefined || card.contact_kind !== 'source_url') return card
        const detail = await fetchDetail({kind: card.kind, id: card.id}, signal)
        return detail ? { ...card, source_url: detail.source_url } : null
      }))
      cards.push(...withSources.filter((c): c is Card => c !== null && !/nobroker\.in|magicbricks\.com/i.test(c.source_url ?? '')))
      cursor = page.next_cursor
    } while (cursor && cards.length < limit && pages < (category === null ? 13 : 11))
    cards.sort((a, b) => Number(Boolean(b.thumbnail_key)) - Number(Boolean(a.thumbnail_key)))
    return cards.slice(0,limit)
  } })
}

function Media({card}: {card: Card}) {
  const [failed, setFailed] = useState(false)
  if (card.thumbnail_key && !failed) return <img className="room-view" src={photoURL(card.thumbnail_key)} alt={formatListingTitle(card.title)} loading="lazy" decoding="async" onError={() => setFailed(true)}/>
  return <NoPhotoBackdrop category={card.category} size="card" />
}

function ListingCard({card, edge, visible, onOpen}: {card: Card; edge?: string; visible: boolean; onOpen: (card: Card, trigger: HTMLElement) => void}) {
  const [expanded, setExpanded] = useState(false)
  const favorite = useFavoriteListing({kind: card.kind, id: card.id})
  const path = '/listing/' + card.id
  const title = formatListingTitle(card.title)
  const price = formatMoney(card.rent_inr!)
  const precision = precisionLabel(card)
  const heart = <button type="button" className="heart"
    aria-label={favorite.pressed ? 'Remove from My Hunt' : 'Save to My Hunt'}
    aria-pressed={favorite.pressed} aria-disabled={favorite.disabled || undefined}
    onClick={event => {
      event.stopPropagation()
      if (!favorite.disabled) favorite.save()
    }}><DetailIcon name="heart"/></button>
  function open(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return
    event.preventDefault()
    onOpen(card, event.currentTarget)
  }
  return <article className={'card' + (expanded ? ' expanded' : '')} data-edge={edge} inert={!visible}>
    <div className="card-face"><div className="photo shot">
      <Link className="shot-link" to={path} onClick={open} aria-label={title}><Media card={card}/></Link>
      {heart}
      <span className="pin">{precision}</span>
      {favorite.error && <p className="heart-error" role="alert">{favorite.error.message}</p>}
    </div><div className="mini-body">
      <h3 className="mini-loc"><Link to={path} onClick={open}>{card.locality}</Link></h3>
      <p className="mini-price">From <strong>{price}</strong>/month</p>
      <div className="mini-commute">{categories[card.category]} · {title}</div>
      <button className="mob-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Hide preview' : 'Quick preview'}</button>
    </div></div>
    <div className="hover-pop">
      <div className="hp-media">
        <Link className="shot-link" to={path} onClick={open} aria-label={'View ' + title}><Media card={card}/></Link>
        <span className="hp-badge">{categories[card.category]}</span>
        {heart}
        {favorite.error && <p className="heart-error" aria-hidden="true">{favorite.error.message}</p>}
      </div>
      <div className="hp-body"><div className="hp-head"><h4 className="hp-title"><Link to={path} onClick={open}>{title}</Link></h4><span className="hp-pin">{precision}</span></div>
        <p className="hp-sub">{card.locality}</p><div className="hp-chips">{card.charges.filter(c => c.type !== 'rent' && c.amount_inr !== null).map((c, index) => <span className="hp-chip" key={c.type + "-" + index}>{c.type} {formatMoney(c.amount_inr!)}</span>)}</div>
        <div className="hp-foot"><span className="hp-price"><strong>{price}</strong>/mo</span><Link className="hp-cta" to={path} onClick={open}>View home →</Link></div>
      </div>
    </div>
  </article>
}

export function featuredOptions(city: CityConfig, enabled = true) {
  return vacancyOptions(city, null, 10, enabled)
}

export function useFlatmates() {
  return useQuery(vacancyOptions(cities.pune, 'room', 12))
}

export function Featured({city, query, onOpen}: {city: CityConfig; query: UseQueryResult<Card[]>; onOpen: (card: Card, trigger: HTMLElement) => void}) {
  const suffix = city.slug === 'pune' ? '' : '-' + city.slug
  const cards = query.data ?? []
  const total = cards.length + (cards.length > 0 ? 1 : 0)
  const track = useRef<HTMLDivElement>(null)
  const [index,setIndex] = useState(0)
  const [layout,setLayout] = useState({ per: 4, stride: 0 })
  useEffect(() => {
    const element = track.current
    if (!element || !total) return
    const update = () => {
      const width = element.firstElementChild!.getBoundingClientRect().width
      const gap = parseFloat(getComputedStyle(element).gap)
      setLayout({ per: Math.round((element.clientWidth + gap) / (width + gap)), stride: width + gap })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  },[total])
  const max = Math.max(0, total - layout.per)
  const current = Math.min(index,max)
  const step = (dir: number) => setIndex(prev => Math.min(max, Math.max(0, Math.min(prev, max) + dir)))
  if (query.isPending) return <div className="carousel-wrap" aria-busy="true">
    <div className="carousel-viewport"><div className="grid track">
      <Repeat n={4}><div className="card skel-wave" aria-hidden="true">
        <div className="card-face"><div className="photo shot skel-fill" /><div className="mini-body">
          <h3 className="mini-loc"><Bone w="68%" /></h3>
          <p className="mini-price"><strong><Bone w="56%" /></strong></p>
          <div className="mini-commute"><Bone w="82%" /></div>
          <span className="mob-toggle"><Bone w="72px" /></span>
        </div></div>
      </div></Repeat>
    </div></div>
  </div>
  return <div className="carousel-wrap" id={'carouselWrap'+suffix}>
    <button className="car-arrow car-prev" hidden={current <= 0} onClick={() => step(-1)} aria-label="Previous properties">←</button>
    <div className="carousel-viewport" id={'carViewport'+suffix}><div className="grid track" id={'carTrack'+suffix} aria-live="polite" ref={track} style={{ transform: `translateX(-${Math.round(current * layout.stride)}px)` }}>
      {cards.map((card,i) => <ListingCard key={card.id} card={card} onOpen={onOpen} visible={i >= current && i < current + layout.per} edge={i === current ? 'left' : i === current + layout.per - 1 ? 'right' : undefined}/>)}
      {cards.length > 0 && <Link className="card pune-more" to={'/explore?city='+city.slug} inert={cards.length >= current + layout.per}>
        <h3>{city.slug === 'pune' ? 'See all Pune homes' : 'View all in ' + city.name}</h3>
        <span>Explore {city.name} &rarr;</span>
      </Link>}
    </div></div>
    <button className="car-arrow car-next" hidden={current >= max} onClick={() => step(1)} aria-label="More properties">→</button>
    {query.isError && <ErrorState size="panel" kind="load" icon="house" title="Featured homes couldn’t load."
      description="Try loading this section again, or head to Explore to browse listings."
      onRetry={() => void query.refetch()} retrying={query.isFetching} />}
  </div>
}

export function Flatmates({query}: {query: ReturnType<typeof useFlatmates>}) {
  const rooms = query.data ?? []
  const [gender,setGender] = useState('All')
  const filtered = (value: string) => rooms.filter(card => value === 'All' || card.gender === value.toLowerCase())
  const seeAllTo = '/explore?city=pune&category=room' + (gender === 'All' ? '' : '&gender=' + gender.toLowerCase())
  return <section className="lower-band" id="flatmates" aria-labelledby="fmHeading">
    <div className="inside split-layout"><div className="editor-rail">
      <p className="eyeline">Occupied flats · Pune</p><h2 className="section-title" id="fmHeading">Find a flatmate</h2>
      <p className="lead-copy">Looking for a room? Move in with people who already call the flat home.</p>
      <div className="fm-pills" role="group" aria-label="Room preference" id="fmPills">
      {['All','Female','Male'].map(g => <button key={g} aria-pressed={gender === g} onClick={() => setGender(g)}>{g}</button>)}
      </div>
      <aside className="fm-cue">
        <h3>Have a room opening up?</h3>
        <p>Find someone to move into your flat. Your phone stays private until you approve an intro.</p>
        <ProtectedLink className="fm-postroom" to="/post?intent=flatmate">Post a spare room →</ProtectedLink>
      </aside>
    </div><div className="fm-right" aria-busy={query.isPending || undefined}>
      {query.isPending ? <div className="room-list">
        <Repeat n={4}><div className="room-sheet skel-wave" aria-hidden="true">
          <div className="room-frame skel-fill" />
          <div className="sheet-copy"><span className="room-place"><Bone w="55%" /></span>
            <h3 className="sheet-name"><Bone w="85%" /></h3>
            <p className="room-title"><Bone w="66%" /></p>
            <div className="traits"><Bone w="38px" kind="chip" /> <Bone w="55px" kind="chip" /></div>
          </div>
          <div className="sheet-terms"><p className="price-line"><Bone w="75px" /></p>
            <p className="ready"><Bone w="93px" /></p><span className="room-action"><Bone w="62px" /></span>
          </div>
        </div></Repeat>
      </div> : <div className="room-list" id="fmGrid">
      {filtered(gender).slice(0, 4).map(card => <article className="room-sheet" key={card.id}>
        <figure className="room-frame"><Media card={card}/></figure>
        <div className="sheet-copy"><span className="room-place">{card.locality}</span><h3 className="sheet-name">{formatListingTitle(card.title)}</h3>
          <p className="room-title">{categories[card.category]}{card.bhk != null ? ' in ' + formatBhk(card.bhk) : ''}</p>
          <ul className="traits" aria-label="Preferences">{[card.gender && card.gender !== 'any' && card.gender,card.furnishing?.replace('_',' '),card.attached_washroom && 'Attached bath',card.no_smoking && 'No smoking'].filter(Boolean).map(tag => <li key={String(tag)}>{tag}</li>)}</ul>
        </div><div className="sheet-terms"><p className="price-line">{formatMoney(card.rent_inr!)}<small> / mo</small></p>
          <p className="ready">{card.available_on ? 'Move-in ' + formatCatalogDate(card.available_on) : 'Move-in date unconfirmed'}</p>
          <Link className="room-action" to={'/listing/' + card.id}>View home</Link>
        </div>
      </article>)}
      {!filtered(gender).length && (query.isError
        ? <ErrorState size="panel" kind="load" icon="house" title="Rooms could not be loaded."
          onRetry={() => void query.refetch()} retrying={query.isFetching} />
        : <p>No matching rooms.</p>)}
    </div>}
      <div className="fm-footline"><Link className="fm-see-all" to={seeAllTo}>See all rooms →</Link></div>
    </div></div>
  </section>
}
