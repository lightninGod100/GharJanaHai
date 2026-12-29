import { Link, useLocation } from 'react-router-dom'
import { ProtectedLink } from '../auth/ProtectedLink'
import { useTestimonialModal } from './TestimonialProvider'
import './SiteFooter.css'

type FooterMode = 'none' | 'slim' | 'full'

function getFooterMode(pathname: string): FooterMode {
  if (
    pathname === '/' ||
    /^\/explore\/*$/i.test(pathname) ||
    pathname === '/choose' ||
    pathname === '/auth/callback' ||
    pathname === '/curator' ||
    pathname.startsWith('/curator/') ||
    pathname.startsWith('/listing/') ||
    pathname.startsWith('/place/')
  ) {
    return 'none'
  }
  if (
    pathname === '/hunt' ||
    pathname.startsWith('/hunt/') ||
    pathname === '/import' ||
    pathname.startsWith('/import/') ||
    pathname === '/post' ||
    pathname === '/post-search' ||
    pathname === '/requests' ||
    pathname === '/account'
  ) {
    return 'slim'
  }
  return 'full'
}

function BrandIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 19V9l7-5 7 5v10H9V9l6-5 7 5v10" />
    </svg>
  )
}

function UpArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 21V3m-7 7 7-7 7 7" />
    </svg>
  )
}

type SiteFooterProps = {
  mode?: 'full' | 'slim' | 'editorial'
  onBackToTop?: () => void
  pagePath?: string
  theme?: 'light' | 'dark'
  showBanner?: boolean
}

export function SiteFooter({ mode: forcedMode, onBackToTop, pagePath, theme = 'dark', showBanner = true }: SiteFooterProps = {}) {
  const { pathname } = useLocation()
  const openTestimonial = useTestimonialModal()
  const mode = forcedMode ?? getFooterMode(pagePath ?? pathname)
  if (mode === 'none') return null

  const scrollTop = () => {
    if (onBackToTop) {
      onBackToTop()
      return
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const handleBrandClick = () => window.scrollTo({ top: 0, behavior: 'instant' })

  if (mode === 'editorial') {
    return (
      <footer className={theme === 'light' ? 'ed-foot ed-foot-light' : 'ed-foot'} aria-label="Site footer">
        <div className="ed-foot-inner">
          {showBanner && <p className="ed-foot-sign">Real homes.<br /><span>Full cost upfront.</span></p>}
          <div className="ed-foot-top">
            <div className="ed-foot-brand">
              <Link to="/" className="ed-foot-brand-link" onClick={handleBrandClick}><BrandIcon /> GharJanaHai</Link>
              <p>Compare monthly rent, move-in cash, and daily commute before you visit. Direct first, brokers kept separate.</p>
            </div>
            <div className="ed-foot-col" role="navigation" aria-label="Explore">
              <h3>Explore</h3>
              <Link to="/explore">Places to rent in Pune</Link>
              <Link to="/#popular-cities">Popular cities</Link>
              <Link to="/#flatmates">Find a flatmate</Link>
              <Link to="/#buddies">House-hunt together</Link>
              <button type="button" aria-haspopup="dialog" onClick={() => openTestimonial()}>User testimonial</button>
            </div>
            <div className="ed-foot-col" role="navigation" aria-label="Tools">
              <h3>Tools</h3>
              <ProtectedLink to="/import">AI Import</ProtectedLink>
              <ProtectedLink to="/hunt">My Hunt</ProtectedLink>
              <ProtectedLink to="/post">Post a Room</ProtectedLink>
              <Link to="/waitlist">For Landlords / PG Owners</Link>
              <Link to="/#brokers">Connect with brokers</Link>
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
            <p className="ed-foot-removal">We aggregate public links and never book on your behalf — owners or portals can <Link to="/support">request listing removal</Link>.</p>
            <span>© 2026 GharJanaHai</span>
            <button type="button" onClick={scrollTop}>Back to top <UpArrowIcon /></button>
          </div>
        </div>
      </footer>
    )
  }

  if (mode === 'slim') {
    return (
      <footer className="ghj-foot ghj-foot-slim" aria-label="Site footer">
        <div className="ghj-foot-inner ghj-foot-slim-row">
          <div className="ghj-foot-slim-left">
            <Link to="/" className="ghj-foot-brand-link" onClick={handleBrandClick}>
              <BrandIcon />
              <span>GharJanaHai</span>
            </Link>
            <span className="ghj-foot-sep" aria-hidden="true">·</span>
            <span className="ghj-foot-copy">© 2026</span>
          </div>
          <nav className="ghj-foot-slim-links" aria-label="Footer links">
            <Link to="/faq">FAQ</Link>
            <Link to="/support">Support &amp; removal</Link>
            <Link to="/terms">Terms &amp; Conditions</Link>
            <Link to="/privacy">Privacy Policy</Link>
            <button type="button" className="ghj-foot-top-btn" onClick={scrollTop}>
              Back to top <UpArrowIcon />
            </button>
          </nav>
        </div>
      </footer>
    )
  }

  return (
    <footer className="ghj-foot ghj-foot-full" aria-label="Site footer">
      <div className="ghj-foot-inner">
        <div className="ghj-foot-top">
          <div className="ghj-foot-brand">
            <Link to="/" className="ghj-foot-brand-link" onClick={handleBrandClick}>
              <BrandIcon />
              <span>GharJanaHai</span>
            </Link>
            <p>Compare monthly rent, move-in cash, and daily commute before you visit. Direct first, brokers kept separate.</p>
          </div>
          <nav className="ghj-foot-col" aria-label="Explore">
            <h3>Explore</h3>
            <Link to="/explore">Places to rent in Pune</Link>
            <Link to="/#popular-cities">Popular cities</Link>
            <Link to="/#flatmates">Find a flatmate</Link>
            <Link to="/#buddies">House-hunt together</Link>
            <button type="button" aria-haspopup="dialog" onClick={() => openTestimonial()}>User testimonial</button>
          </nav>
          <nav className="ghj-foot-col" aria-label="Tools">
            <h3>Tools</h3>
            <ProtectedLink to="/import">AI Import</ProtectedLink>
            <ProtectedLink to="/hunt">My Hunt</ProtectedLink>
            <ProtectedLink to="/post">Post a Room</ProtectedLink>
            <Link to="/waitlist">For Landlords / PG Owners</Link>
            <Link to="/#brokers">Connect with brokers</Link>
          </nav>
          <div className="ghj-foot-col">
            <h3>Our promise</h3>
            <span>Honest cost · Direct first</span>
            <span>Phone stays private</span>
            <span>Brokers kept separate</span>
            <Link to="/faq">FAQ</Link>
            <Link to="/support">Support &amp; removal</Link>
            <Link to="/terms">Terms &amp; Conditions</Link>
            <Link to="/privacy">Privacy Policy</Link>
          </div>
        </div>
        <div className="ghj-foot-bottom">
          <p className="ghj-foot-removal">
            We aggregate public links and never book on your behalf — owners or portals can <Link to="/support">request listing removal</Link>.
          </p>
          <span className="ghj-foot-copy">© 2026 GharJanaHai</span>
          <button type="button" className="ghj-foot-top-btn" onClick={scrollTop}>
            Back to top <UpArrowIcon />
          </button>
        </div>
      </div>
    </footer>
  )
}
