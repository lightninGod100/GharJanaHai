import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import { LoadingStatus } from '../components/Skeleton'
import { Navbar } from '../components/Navbar'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query'
import { citySummaryOptions, type Card } from '../discover/catalog'
import { prefetchExplore } from '../discover/loadExplore'
import { useAuth } from '../auth/session'
import { useSignIn } from '../auth/useSignIn'
import { ProtectedLink } from '../auth/ProtectedLink'
import { Featured, Flatmates, featuredOptions, useFlatmates } from './Listings'
import { Buddies, HomeDialog, useBuddies, WaitlistForm, type DialogState } from './People'
import { cities, cityConfigs, findCity, resolveCity, type CityConfig, type CitySlug } from '../cities'
import { useHubs } from '../commute/data'
import './home.css'

const popularCities = [
  { city: cities.pune, landmark: 'Shaniwar Wada landmark in Pune', background: '#3b2f24,#1d1916' },
  { city: cities.bengaluru, landmark: 'Vidhana Soudha landmark in Bengaluru', background: '#2c3e50,#18222d' },
  { city: cities.mumbai, landmark: 'Gateway of India landmark in Mumbai', background: '#4b382a,#241c17' },
  { city: cities.hyderabad, landmark: 'Charminar landmark in Hyderabad', background: '#3f372c,#1d1a16' },
  { city: cities.delhi_ncr, landmark: 'India Gate landmark in Delhi NCR', background: '#4f3b28,#221a13' },
  { city: cities.chennai, landmark: 'Shore Temple heritage landmark near Chennai', background: '#3d362d,#1e1b18' },
]
const ListingDetail = lazy(() => import('../discover/ListingDetail').then(module => ({ default: module.ListingDetail })))

function FeaturedSection({city, query, onOpen}: {city: CityConfig; query: UseQueryResult<Card[]>; onOpen: (card: Card, trigger: HTMLElement) => void}) {
  if (query.isSuccess && query.data.length === 0) return null

  const sectionId = city.slug === 'pune' ? 'explore' : 'featured-' + city.slug
  return <section className="wrap featured-homes" id={sectionId} aria-labelledby={sectionId+'-heading'}>
    <div className="between sectionTitle"><h2 id={sectionId+'-heading'}>Featured homes in {city.name}</h2>
      <div className="broker"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 2l9 4v6q-1 7-9 10-8-3-9-10V6ZM8 12l3 3 5-6"/></svg> Honest cost · Direct first</div>
    </div>
    <Featured city={city} query={query} onOpen={onOpen}/>
  </section>
}

export function Home() {
  const navigate = useNavigate()
  const signIn = useSignIn()
  const { hash, state } = useLocation()
  const { user } = useAuth()
  const [output, setOutput] = useState(false)
  const [heroCity, setHeroCity] = useState('Pune')
  const [near, setNear] = useState('')
  const [nearOpen, setNearOpen] = useState(false)
  const [openListing, setOpenListing] = useState<{ card: Card; trigger: HTMLElement } | null>(null)
  const [dialog, setDialog] = useState<DialogState | null>(() =>
    popularCities.some(({ city }) => city.name === state?.waitlistCity) ? {kind:'city', city:state.waitlistCity} : null)
  const heroConfig = resolveCity(heroCity)
  const hubs = useHubs(heroConfig.slug)
  const nearOptions = [...new Set([...(hubs.data?.hubs.map(hub => hub.name) ?? []), ...heroConfig.localities])]
  const matchedHubs = nearOptions.filter(h => !near.trim() || h.toLowerCase().includes(near.trim().toLowerCase()))
  const summary = useQuery(citySummaryOptions)
  const cityInfo = (slug: CitySlug) => summary.data?.find(city => findCity(city.slug)?.slug === slug)
  const isLive = (slug: CitySlug) => cityInfo(slug)?.public_enabled ?? slug === 'pune'
  const featuredCities = cityConfigs.filter(city => city.slug === 'pune' || summary.isPending || isLive(city.slug))
  const featured = useQueries({
    queries: featuredCities.map(city => featuredOptions(city, city.slug === 'pune' || isLive(city.slug))),
  })
  const flatmates = useFlatmates()
  const buddies = useBuddies()
  const loadingAboveBuddies = summary.isPending || featured.some(query => query.isPending) || flatmates.isPending
  const waitingForAnchor = hash === '#buddies' && loadingAboveBuddies
  const cityStatus = (slug: CitySlug) => isLive(slug) ? 'Live' : summary.isPending ? 'Loading…' : 'Coming soon'
  const liveCount = (slug: CitySlug) => {
    const city = cityInfo(slug)
    if (city?.public_enabled) return city.live_count + ' live listings'
    return summary.isError ? 'Count unavailable' : summary.isPending ? 'Loading…' : 'Join waitlist'
  }

  useEffect(() => {
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prefetchExplore, { timeout: 2000 })
      return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(prefetchExplore, 1000)
    return () => window.clearTimeout(id)
  }, [])

  useEffect(() => {
    if (!hash || waitingForAnchor) return
    const id = hash.slice(1)
    const frame = requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [hash, waitingForAnchor])

  function openFeaturedListing(card: Card, trigger: HTMLElement) {
    setOpenListing({ card, trigger })
  }

  function openCity(city: CityConfig) {
    if (isLive(city.slug)) navigate('/explore?city=' + city.slug)
    else setDialog({kind: 'city', city: city.name})
  }
  function openBuddy(next: DialogState) {
    if (user) setDialog(next)
    else signIn()
  }
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    if (!isLive(heroConfig.slug)) return openCity(heroConfig)
    const params = new URLSearchParams({city: heroConfig.slug})
    for (const key of ['category','hub','max_rent']) {
      const value = String(data.get(key) ?? '').trim()
      if (value) params.set(key,value)
    }
    navigate('/explore?' + params)
  }

  return <><div className="home-page" inert={!!openListing}>
{(loadingAboveBuddies || buddies.isPending) && <LoadingStatus>Loading homes and flatmate searches…</LoadingStatus>}
<div className="mast" id="top">
<picture className="mast-picture">
  <source media="(max-width: 720px)" srcSet="/images/hero-home-mobile.webp" />
  <img src="/images/hero-home-desktop.webp" alt="" fetchPriority="high" decoding="async" />
</picture>
<Navbar surface="hero" />
<main className="hero wrap">
<div className="intro"><h1>Real homes.<br />Full cost upfront.</h1><p>Compare monthly rent, move-in cash, and daily commute before you visit.</p></div>

<div className="controls">
<form className="search" id="search" onSubmit={search} onFocus={prefetchExplore} onMouseEnter={prefetchExplore}>
<label>City<select id="city" name="city" aria-label="City" value={heroCity} onChange={e => {
  const city = resolveCity(e.target.value)
  setHeroCity(city.name); setNear(''); setNearOpen(false)
  if (!isLive(city.slug)) openCity(city)
}}>{popularCities.map(({ city }) => <option key={city.slug} value={city.name} disabled={summary.isPending && city.slug !== 'pune'}>
  {city.name} · {cityStatus(city.slug)}
</option>)}</select></label>
<label>Looking for<select id="intent" name="category"><option value="">All</option><option value="room">Rooms &amp; Flatmates</option><option value="flat">Full Flats</option><option value="pg">PGs</option></select></label>
<label className="near-field">Near<input type="search" autoComplete="off" id="near" name="hub" value={near} placeholder="Locality, society or IT hub"
  onFocus={() => setNearOpen(true)} onBlur={() => setNearOpen(false)}
  onKeyDown={e => { if (e.key === 'Escape') setNearOpen(false) }}
  onChange={e => { setNear(e.target.value); setNearOpen(true) }} />
  {nearOpen && matchedHubs.length > 0 && <div className="near-list" role="listbox" aria-label={heroConfig.name+' localities and IT hubs'}>
    {matchedHubs.map(h => <button type="button" role="option" aria-selected={near === h} key={h}
      onMouseDown={e => { e.preventDefault(); setNear(h); setNearOpen(false) }}>{h}</button>)}
  </div>}</label>
<label>Max monthly (all-in)<select id="budget" name="max_rent"><option value="">Any</option><option value="15000">≤ ₹15,000</option><option value="20000">≤ ₹20,000</option><option value="30000">≤ ₹30,000</option></select></label>
<button className="primary" type="submit">Search <span aria-hidden="true">↗</span></button>
</form>
<form className="notify" hidden></form>
</div>
</main>
</div>
<section className="wrap popular-cities" id="popular-cities" aria-labelledby="popCitiesHeading">
<div className="popular-cities-head"><h2 id="popCitiesHeading">View rooms in Popular Cities</h2><p>Select a city to browse live listings or join the launch waitlist.</p></div>
<div className="pop-grid">{popularCities.map(({ city, landmark, background }) => <button
  key={city.slug} type="button" className="pop-card" data-popcity={city.name}
  disabled={summary.isPending && city.slug !== 'pune'} onClick={() => openCity(city)}
  aria-pressed={city.slug === 'pune'} style={{background: 'linear-gradient(145deg,' + background + ')'}}>
  <img src={'/images/cities/' + city.slug.replace('_', '-') + '.webp'} alt={landmark} loading="lazy" decoding="async" />
  <span className={'pop-badge ' + (isLive(city.slug) ? 'pop-live' : 'pop-soon')}>{cityStatus(city.slug)}</span>
  <span className="pop-overlay"><span className="pop-city">{city.name.toUpperCase()}</span>
    <span className="pop-count">{liveCount(city.slug)}</span>
  </span>
</button>)}</div>
</section>
{featuredCities.map((city, index) => <FeaturedSection key={city.slug} city={city} query={featured[index]!} onOpen={openFeaturedListing}/>)}
<Flatmates query={flatmates} />
<section className="lower-band" id="buddies" aria-labelledby="buddiesHeading">
    <div className="inside split-layout"><div className="editor-rail"><div>
        <p className="eyeline">People looking for flats</p>
        <h2 className="section-title" id="buddiesHeading">House-hunt together</h2>
        <p className="lead-copy">Connect with people also looking for flats. Find renters who share your budget, preferred areas, and move-in date for a 2BHK or 3BHK.</p>
      </div>
      <ProtectedLink to="/post-search" className="main-cta">Post your search</ProtectedLink>
    </div>
    <Buddies query={buddies} onConnect={buddy => openBuddy({kind: "connect", buddy})} />
  </div>
</section>
<section className="lower-band ai-section" id="import">
  <div className="inside ai-card">
    <div className="import-copy">
      <p className="eyeline">AI Import · Any city, today</p>
      <h2 className="section-title">Found a place on social media? Bring it here.</h2>
      <p className="lead-copy">Paste any social media post or upload a To-Let photo. We pull out rent, deposit, maintenance and anything that is missing, then drop it into your private My Hunt board next to every other option.</p>
      <div className="ai-sources" aria-label="What you can import">
        <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4Z"/></svg>Social media posts</span>
        <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>To-Let photos</span>
        <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10.5 18.5h3"/></svg>Screenshots</span>
      </div>
      <div className="ai-ctas"><ProtectedLink className="ai-btn-d" to="/import">Try AI Import</ProtectedLink><button type="button" className="ai-btn-l" id="showExtractBtn" onClick={() => setOutput(!output)}>How it reads a post</button></div>
    </div>
    <div className="flip">
      <div className="flip-tabs" role="tablist" aria-label="AI Import example">
        <button type="button" role="tab" onClick={() => setOutput(false)} aria-selected={!output} aria-controls="flipIn" data-flip="in">Pasted post</button>
        <button type="button" role="tab" onClick={() => setOutput(true)} aria-selected={output} aria-controls="flipOut" data-flip="out">What you get</button>
      </div>
      <div className="flip-stage">
        <div className="flip-panel" id="flipIn" role="tabpanel" data-active={!output} aria-hidden={output}>
          <div className="post-card">
            <div className="post-head"><span className="post-av" aria-hidden="true">R</span><div><span className="post-who">Rohan · Andheri Flats &amp; Flatmates</span><small>Social media post · Mumbai · 9:41 pm</small></div><span className="post-dots" aria-hidden="true">•••</span></div>
            <p className="post-text">Need flatmate!! 1 room in 2bhk Andheri W, Lokhandwala. rent 22k (split) maint extra. 2 months deposit. owner direct no broker. avail 1st jan. ping me</p>
            <div className="post-img"><img className="import-post-img" src="/images/import-example.jpg" alt="Photo attached to the pasted post" loading="lazy" decoding="async" /></div>
            <div className="post-foot"><span>Pasted into GharJanaHai</span><span>Raw text</span></div>
          </div>
        </div>
        <div className="flip-panel" id="flipOut" role="tabpanel" data-active={output} aria-hidden={!output}>
          <div className="xcard">
            <div className="xcard-head"><div><b>Room in 2BHK · Lokhandwala</b><small>Mumbai · Approx. area</small></div><span className="tagx">From social media</span></div>
            <table><tbody>
              <tr><td><span>Rent, your share</span></td><td>₹22,000</td></tr>
              <tr className="unk"><td><span>Maintenance</span></td><td>Not stated</td></tr>
              <tr><td><span>Deposit, 2 months</span></td><td>₹44,000</td></tr>
              <tr><td><span>Brokerage</span></td><td>₹0</td></tr>
              <tr className="tot"><td><span>Move-in, at least</span></td><td>₹66,000</td></tr>
            </tbody></table>
          </div>
        </div>
      </div>
    </div>
  </div>
</section>
<section className="ed-band ed-espresso ed-host" id="host-broker" aria-label="List a room or connect with brokers">
  <div className="wrap">
    <div className="ed-host-grid">
      <article className="ed-host-main" id="have-a-room">
        <p className="ed-kicker"><b>04</b>For owners &amp; flatmates</p>
        <span className="ed-pill-live">Free · Direct</span>
        <h2 className="ed-h2">Have a room to rent?</h2>
        <p className="ed-dek">List your vacant room or flat in two minutes. Renters send a short private intro — your phone number stays hidden until you choose to accept.</p>
        <div className="ed-host-actions">
          <ProtectedLink className="ed-btn-gold" to="/post">Post a Room <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></ProtectedLink>
          <span>No listing fees · Zero spam calls</span>
        </div>
        <dl className="ed-facts">
          <div><dt>2 min</dt><dd>to list a room or a whole flat</dd></div>
          <div><dt>₹0</dt><dd>listing fees or brokerage</dd></div>
          <div><dt>Private</dt><dd>number hidden until you accept</dd></div>
        </dl>
      </article>
      <figure className="ed-host-plate"><img id="hostPlateImg" src="/images/host-room.jpg" alt="Sunlit living room in a flat listed direct by its owner" loading="lazy" decoding="async" /><figcaption><span>Plate 05</span><span>Listed direct · Pune</span></figcaption></figure>
    </div>
    <article className="ed-brokers" id="brokers">
      <div>
        <span className="ed-pill-soon">Coming soon</span>
        <h2>Connect with brokers</h2>
        <p>Moving on a tight deadline? Soon you’ll be able to reach vetted local brokers with upfront brokerage terms and verified availability — always kept separate from direct listings.</p>
      </div>
      <div id="brokerNotifyWrap">
        <WaitlistForm city="Pune" broker />
      </div>
    </article>
  </div>
</section>
<footer className="ed-foot">
  <div className="wrap">
    <p className="ed-foot-sign">Real homes.<br /><span>Full cost upfront.</span></p>
    <div className="ed-foot-top">
      <div className="ed-foot-brand">
        <a href="#top" className="brand"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 19V9l7-5 7 5v10H9V9l6-5 7 5v10"/></svg> GharJanaHai</a>
        <p>Compare monthly rent, move-in cash, and daily commute before you visit. Direct first, brokers kept separate.</p>
      </div>
      <div className="ed-foot-col" role="navigation" aria-label="Explore">
        <h3>Explore</h3>
        <a href="/explore">Places to rent in Pune</a>
        <a href="#popular-cities">Popular cities</a>
        <a href="#flatmates">Find a flatmate</a>
        <a href="#buddies">House-hunt together</a>
      </div>
      <div className="ed-foot-col" role="navigation" aria-label="Tools">
        <h3>Tools</h3>
        <ProtectedLink to="/import">AI Import</ProtectedLink>
        <ProtectedLink to="/hunt">My Hunt</ProtectedLink>
        <ProtectedLink to="/post">Post a Room</ProtectedLink>
        <a href="/waitlist">For Landlords / PG Owners</a>
        <a href="#brokers">Connect with brokers</a>
      </div>
      <div className="ed-foot-col" role="navigation" aria-label="Help and legal">
        <h3>Help &amp; legal</h3>
        <Link to="/faq">FAQ</Link>
        <Link to="/support">Support &amp; removal</Link>
        <Link to="/terms">Terms &amp; Conditions</Link>
        <Link to="/privacy">Privacy Policy</Link>
      </div>
      <div className="ed-foot-col">
        <h3>Our promise</h3>
        <span>Honest cost · Direct first</span>
        <span>Phone stays private</span>
        <span>Brokers kept separate</span>
      </div>
    </div>
    <div className="ed-foot-bottom">
      <p className="ed-foot-removal">We aggregate public links and never book on your behalf — owners or portals can <a href="/support">request listing removal</a>.</p>
      <span>© 2026 GharJanaHai</span>
      <a href="#top">Back to top <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 21V3m-7 7 7-7 7 7"/></svg></a>
    </div>
  </div>
</footer>
    {dialog && <HomeDialog state={dialog} close={() => setDialog(null)} />}
  </div>
    {openListing && <Suspense fallback={<LoadingStatus>Loading property details…</LoadingStatus>}>
      <ListingDetail kind={openListing.card.kind} modalId={openListing.card.id} initialCard={openListing.card}
        returnFocus={openListing.trigger} onClose={() => setOpenListing(null)} />
    </Suspense>}
  </>
}
