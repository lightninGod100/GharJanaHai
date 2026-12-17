import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { fetchCitySummary } from '../discover/catalog'
import { useAuth } from '../auth/session'
import { Featured, Flatmates } from './Listings'
import { Buddies, HomeDialog, WaitlistForm, type DialogState } from './People'
import './home.css'

const cityNames = ['Pune','Bengaluru','Mumbai','Hyderabad','Delhi NCR','Chennai']
const hubs = ['EON IT Park','Hinjewadi Ph 1','Hinjewadi Ph 2','Baner IT Park','Weikfield IT Park','Cybercity Magarpatta','Kharadi','Balewadi High Street','Baner','Viman Nagar','Wakad','Magarpatta','Kothrud']

export function Home() {
  const navigate = useNavigate()
  const { hash } = useLocation()
  const { user } = useAuth()
  const [menu, setMenu] = useState(false)
  const [output, setOutput] = useState(false)
  const [near, setNear] = useState('')
  const [nearOpen, setNearOpen] = useState(false)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const matchedHubs = hubs.filter(h => !near.trim() || h.toLowerCase().includes(near.trim().toLowerCase()))
  const summary = useQuery({ queryKey: ['home','cities'], queryFn: ({signal}) => fetchCitySummary(signal) })
  const pune = summary.data?.find(city => city.slug === 'pune')
  const liveCount = pune ? pune.live_count + ' live listings' : summary.isError ? 'Count unavailable' : 'Loading…'

  useEffect(() => {
    if (!hash) return
    const id = hash.slice(1)
    const frame = requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [hash])

  useEffect(() => {
    if (!menu) return
    const dismiss = (e: PointerEvent) => { if (!(e.target instanceof Element && e.target.closest('.menu'))) setMenu(false) }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false) }
    document.addEventListener('click',dismiss)
    document.addEventListener('keydown',escape)
    return () => { document.removeEventListener('click',dismiss); document.removeEventListener('keydown',escape) }
  }, [menu])

  function openCity(city: string) {
    if (city === 'Pune') navigate('/explore?city=pune')
    else setDialog({kind: 'city', city})
  }
  function openBuddy(next: DialogState) {
    if (user) setDialog(next)
    else navigate('/choose')
  }
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const city = String(data.get('city'))
    if (city !== 'Pune') return openCity(city)
    const params = new URLSearchParams({city:'pune'})
    for (const key of ['category','hub','max_rent']) {
      const value = String(data.get(key) ?? '').trim()
      if (value) params.set(key,value)
    }
    navigate('/explore?' + params)
  }

  return <div className="home-page">
<div className="mast" id="top">
<header className="wrap">
<a className="brand" href="#top"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 19V9l7-5 7 5v10H9V9l6-5 7 5v10"/></svg> GharJanaHai</a>
<nav className={menu ? "open" : ""} id="nav" aria-label="More options"><a className="mobile-only" href="/explore"><span>Explore</span><span className="nav-sub">Pune live</span></a><a className="mobile-only" href="#popular-cities"><span>Cities</span><span className="nav-sub">6 cities</span></a><a href="/import"><span>AI Import</span><span className="nav-sub">Any city</span></a><a href="/hunt">My Hunt</a><a href="/post"><span>Post a Room</span><span className="nav-sub">For tenants</span></a><a href="/requests">Requests</a></nav>
<div className="actions"><a className="top-link" href="/explore">Explore</a><a className="top-link" href="#popular-cities">Cities</a><a className="signin-btn" href={user ? "/hunt" : "/choose"}>{user ? "My Hunt" : "Sign in"}</a><button className="menu" onClick={() => setMenu(!menu)} aria-expanded={menu} aria-controls="nav" aria-label="More options"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/></svg></button></div>
</header>
<main className="hero wrap">
<div className="intro"><h1>Real homes.<br />Full cost upfront.</h1><p>Compare monthly rent, move-in cash, and daily commute before you visit.</p></div>

<div className="controls">
<form className="search" id="search" onSubmit={search}>
<label>City<select id="city" name="city" onChange={e => { if (e.target.value !== "Pune") openCity(e.target.value) }}>{cityNames.map(c => <option key={c} value={c}>{c} · {c === "Pune" ? "Live" : "Coming soon"}</option>)}</select></label>
<label>Looking for<select id="intent" name="category"><option value="">All</option><option value="room">Rooms &amp; Flatmates</option><option value="flat">Full Flats</option><option value="pg">PGs</option></select></label>
<label className="near-field">Near<input type="search" autoComplete="off" id="near" name="hub" value={near} placeholder="Locality, society or IT hub"
  onFocus={() => setNearOpen(true)} onBlur={() => setNearOpen(false)}
  onKeyDown={e => { if (e.key === 'Escape') setNearOpen(false) }}
  onChange={e => { setNear(e.target.value); setNearOpen(true) }} />
  {nearOpen && matchedHubs.length > 0 && <div className="near-list" role="listbox" aria-label="Pune localities and IT hubs">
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
<div className="popular-cities-head"><h2 id="popCitiesHeading">View rooms in Popular Cities</h2><p>Pune is live today. Select any city to check live availability or join the launch waitlist.</p></div>
<div className="pop-grid"><button type="button" className="pop-card" data-popcity="Pune" onClick={() => openCity("Pune")} aria-pressed="true" style={{background: "linear-gradient(145deg,#3b2f24,#1d1916)"}}><img src="/images/cities/pune.jpg" alt="Shaniwar Wada landmark in Pune" loading="lazy" decoding="async" /><span className="pop-badge pop-live">Live</span><span className="pop-overlay"><span className="pop-city">PUNE</span><span className="pop-count">{liveCount}</span></span></button>
<button type="button" className="pop-card" data-popcity="Bengaluru" onClick={() => openCity("Bengaluru")} aria-pressed="false" style={{background: "linear-gradient(145deg,#2c3e50,#18222d)"}}><img src="/images/cities/bengaluru.jpg" alt="Vidhana Soudha landmark in Bengaluru" loading="lazy" decoding="async" /><span className="pop-badge pop-soon">Coming soon</span><span className="pop-overlay"><span className="pop-city">BENGALURU</span><span className="pop-count">Join waitlist</span></span></button>
<button type="button" className="pop-card" data-popcity="Mumbai" onClick={() => openCity("Mumbai")} aria-pressed="false" style={{background: "linear-gradient(145deg,#4b382a,#241c17)"}}><img src="/images/cities/mumbai.jpg" alt="Gateway of India landmark in Mumbai" loading="lazy" decoding="async" /><span className="pop-badge pop-soon">Coming soon</span><span className="pop-overlay"><span className="pop-city">MUMBAI</span><span className="pop-count">Join waitlist</span></span></button>
<button type="button" className="pop-card" data-popcity="Hyderabad" onClick={() => openCity("Hyderabad")} aria-pressed="false" style={{background: "linear-gradient(145deg,#3f372c,#1d1a16)"}}><img src="/images/cities/hyderabad.jpg" alt="Charminar landmark in Hyderabad" loading="lazy" decoding="async" /><span className="pop-badge pop-soon">Coming soon</span><span className="pop-overlay"><span className="pop-city">HYDERABAD</span><span className="pop-count">Join waitlist</span></span></button>
<button type="button" className="pop-card" data-popcity="Delhi NCR" onClick={() => openCity("Delhi NCR")} aria-pressed="false" style={{background: "linear-gradient(145deg,#4f3b28,#221a13)"}}><img src="/images/cities/delhi-ncr.jpg" alt="India Gate landmark in Delhi NCR" loading="lazy" decoding="async" /><span className="pop-badge pop-soon">Coming soon</span><span className="pop-overlay"><span className="pop-city">DELHI NCR</span><span className="pop-count">Join waitlist</span></span></button>
<button type="button" className="pop-card" data-popcity="Chennai" onClick={() => openCity("Chennai")} aria-pressed="false" style={{background: "linear-gradient(145deg,#3d362d,#1e1b18)"}}><img src="/images/cities/chennai.jpg" alt="Shore Temple heritage landmark near Chennai" loading="lazy" decoding="async" /><span className="pop-badge pop-soon">Coming soon</span><span className="pop-overlay"><span className="pop-city">CHENNAI</span><span className="pop-count">Join waitlist</span></span></button></div>
</section>
<section className="wrap" id="explore">
<div className="between sectionTitle"><h2 id="heading">Featured homes in Pune</h2><div className="broker"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 2l9 4v6q-1 7-9 10-8-3-9-10V6ZM8 12l3 3 5-6"/></svg> Honest cost · Direct first</div></div>
<Featured />
</section>
<Flatmates />
<section className="lower-band" id="buddies" aria-labelledby="buddiesHeading">
    <div className="inside split-layout"><div className="editor-rail"><div>
        <p className="eyeline">People looking for flats</p>
        <h2 className="section-title" id="buddiesHeading">House-hunt together</h2>
        <p className="lead-copy">Connect with people also looking for flats. Find renters who share your budget, preferred areas, and move-in date for a 2BHK or 3BHK.</p>
      </div>
      <Link to="/post-search" className="main-cta">Post your search</Link>
    </div>
    <Buddies onConnect={buddy => openBuddy({kind: "connect", buddy})} />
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
      <div className="ai-ctas"><a className="ai-btn-d" href="/import">Try AI Import</a><button type="button" className="ai-btn-l" id="showExtractBtn" onClick={() => setOutput(!output)}>How it reads a post</button></div>
    </div>
    <div className="flip">
      <div className="flip-tabs" role="tablist" aria-label="AI Import example">
        <button type="button" role="tab" onClick={() => setOutput(false)} aria-selected={!output} aria-controls="flipIn" data-flip="in">Pasted post</button>
        <button type="button" role="tab" onClick={() => setOutput(true)} aria-selected={output} aria-controls="flipOut" data-flip="out">What you get</button>
      </div>
      <div className="flip-stage">
        <div className="flip-panel" id="flipIn" role="tabpanel" data-active={!output} aria-hidden={output}>
          <div className="post-card">
            <div className="post-head"><span className="post-av" aria-hidden="true">R</span><div><span className="post-who">Rohan · Andheri Flats &amp; Flatmates</span><small><mark>Social media post · Mumbai</mark> · 9:41 pm</small></div><span className="post-dots" aria-hidden="true">•••</span></div>
            <p className="post-text">Need flatmate!! 1 room in 2bhk Andheri W, Lokhandwala. rent 22k (split) maint extra. 2 months deposit. owner direct no broker. avail 1st jan. ping me</p>
            <div className="post-img"><img className="import-post-img" src="/images/import-example.jpg" alt="Photo attached to the pasted post" /></div>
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
          <a className="ed-btn-gold" href="/post">Post a Room <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></a>
          <span>No listing fees · Zero spam calls</span>
        </div>
        <dl className="ed-facts">
          <div><dt>2 min</dt><dd>to list a room or a whole flat</dd></div>
          <div><dt>₹0</dt><dd>listing fees or brokerage</dd></div>
          <div><dt>Private</dt><dd>number hidden until you accept</dd></div>
        </dl>
      </article>
      <figure className="ed-host-plate"><img id="hostPlateImg" src="/images/host-room.jpg" alt="Sunlit living room in a flat listed direct by its owner" /><figcaption><span>Plate 05</span><span>Listed direct · Pune</span></figcaption></figure>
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
        <a href="/import">AI Import</a>
        <a href="/hunt">My Hunt</a>
        <a href="/post">Post a Room</a>
        <a href="#brokers">Connect with brokers</a>
      </div>
      <div className="ed-foot-col">
        <h3>Our promise</h3>
        <span>Honest cost · Direct first</span>
        <span>Phone stays private</span>
        <span>Brokers kept separate</span>
      </div>
    </div>
    <div className="ed-foot-bottom">
      <p className="ed-foot-removal">We aggregate public links and never book on your behalf — owners or portals can request instant removal.</p>
      <span>© 2026 GharJanaHai</span>
      <a href="#top">Back to top <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 21V3m-7 7 7-7 7 7"/></svg></a>
    </div>
  </div>
</footer>
    {dialog && <HomeDialog state={dialog} close={() => setDialog(null)} />}
  </div>
}
