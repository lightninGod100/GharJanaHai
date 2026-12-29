import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../auth/session'
import { displayName } from '../auth/displayName'
import { useTestimonialModal } from './TestimonialProvider'
import { useIsDev } from '../auth/useIsDev'
import { ProtectedLink } from '../auth/ProtectedLink'
import { clearIntent, type Intent } from '../auth/intent'
import { myListings } from '../connect/data'
import { isCurator as loadCuratorRole } from '../curation/data'
import { loadHunt } from '../hunt/data'
import { supabase } from '../supabase'
import './navbar.css'

/* ------------------------------------------------------------------ *
 * Opus 1 · Adaptive Editorial Glass
 * Transparent editorial glass over the homepage hero photo, settling
 * into warm ivory (#fffcf7) once the page scrolls and on every inner page.
 * ------------------------------------------------------------------ */

type IconName =
  | 'spark' | 'door' | 'people' | 'inbox' | 'shield' | 'chart' | 'logout'
  | 'arrow' | 'chevron' | 'bookmark' | 'compass' | 'pin' | 'close' | 'heart' | 'bars' | 'help' | 'support'

const ICON_PATHS: Record<IconName, string> = {
  spark: 'M12 3l1.9 5.6 5.6 1.9-5.6 1.9L12 18l-1.9-5.6-5.6-1.9 5.6-1.9zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  door: 'M4 21h16M6 21V4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21M14.5 12.5h.01',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.2a6.5 6.5 0 0 1 3.5 5.8',
  inbox: 'M3 13h5l1.5 3h5l1.5-3h5M5.2 5h13.6L21 13v6H3v-6z',
  chart: 'M3 20h18M6 17v-5m6 5V5m6 12V9',
  shield: 'M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5',
  logout: 'M15 4h3.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H15M10 8l-4 4 4 4M6 12h10',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  chevron: 'M6 9l6 6 6-6',
  bookmark: 'M6.5 3h11A1.5 1.5 0 0 1 19 4.5V21l-7-4.5L5 21V4.5A1.5 1.5 0 0 1 6.5 3z',
  compass: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15.5 8.5l-2 5-5 2 2-5z',
  pin: 'M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  close: 'M6 6l12 12M18 6L6 18',
  heart: 'M12 20.5s-7.5-4.6-9.2-9.3C1.6 7.8 3.8 4.5 7.2 4.5c2 0 3.6 1.1 4.8 2.8 1.2-1.7 2.8-2.8 4.8-2.8 3.4 0 5.6 3.3 4.4 6.7-1.7 4.7-9.2 9.3-9.2 9.3z',
  bars: 'M4 7h16M4 12h16M4 17h16',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.4a2.6 2.6 0 0 1 5 .8c0 1.7-2.5 2.1-2.5 3.3M12 17h.01',
  support: 'M4 13v-1a8 8 0 0 1 16 0v1M4 13a2 2 0 0 1 2-2h1v6H6a2 2 0 0 1-2-2zm16 0a2 2 0 0 0-2-2h-1v6h1a2 2 0 0 0 2-2zm-3 4a3 3 0 0 1-3 3h-2',
}

function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={ICON_PATHS[name]} />
    </svg>
  )
}

function HouseMark() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M2 19V9l7-5 7 5v10H9V9l6-5 7 5v10" />
    </svg>
  )
}

interface ToolItem { to: string; title: string; sub: string; icon: IconName }

const TOOLS: ToolItem[] = [
  { to: '/import', title: 'AI Import', sub: 'Any city · paste a listing', icon: 'spark' },
  { to: '/post', title: 'Post a Room', sub: '₹0 brokerage · spare room', icon: 'door' },
  { to: '/post-search', title: 'Post your search', sub: 'Find a house-hunt buddy', icon: 'people' },
]

const isExplore = (p: string) => p === '/explore' || p.startsWith('/listing/') || p.startsWith('/place/')
const current = (on: boolean) => (on ? ('page' as const) : undefined)
const initialOf = (label: string) => (label.trim().charAt(0) || 'A').toUpperCase()

/* ---------------------------- behaviour kernel ---------------------------- */

/** Keeps an element mounted for `ms` after it closes so exit motion can play. */
function usePresence(open: boolean, ms: number) {
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)
  useEffect(() => {
    if (open || !mounted) return
    const t = window.setTimeout(() => setMounted(false), ms)
    return () => window.clearTimeout(t)
  }, [open, mounted, ms])
  return mounted
}

/** Closes on route change (render-phase, no flash of a stale open menu). */
function useRouteClosedState(pathname: string) {
  const [open, setOpen] = useState(false)
  const [path, setPath] = useState(pathname)
  if (path !== pathname) {
    setPath(pathname)
    setOpen(false)
  }
  return [open, setOpen] as const
}

function useHeroScroll(enabled: boolean, threshold: number) {
  const [state, setState] = useState({ scrolled: false, atBottom: false })
  useEffect(() => {
    if (!enabled) return
    let frame = 0
    const read = () => {
      frame = 0
      const maxScroll = document.documentElement.scrollHeight - window.innerHeight
      const nextScrolled = window.scrollY > threshold
      const nextAtBottom = maxScroll > threshold && window.scrollY >= maxScroll - 24
      setState((prev) =>
        prev.scrolled === nextScrolled && prev.atBottom === nextAtBottom
          ? prev
          : { scrolled: nextScrolled, atBottom: nextAtBottom }
      )
    }
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(read) }
    frame = window.requestAnimationFrame(read)
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [enabled, threshold])
  return { scrolled: enabled && state.scrolled, atBottom: enabled && state.atBottom }
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function scrollToTop(smooth: boolean) {
  window.scrollTo({ top: 0, left: 0, behavior: smooth && !reducedMotion() ? 'smooth' : 'auto' })
}

function scrollToCities(offset: number) {
  const el = document.getElementById('popular-cities')
  if (!el) return
  const scrolledBarHeight = window.matchMedia('(max-width: 768px)').matches ? 60 : 62
  const effectiveOffset = offset > 0 ? Math.min(offset, scrolledBarHeight) : offset
  const top = el.getBoundingClientRect().top + window.scrollY - effectiveOffset
  window.scrollTo({ top: Math.max(0, top), behavior: reducedMotion() ? 'auto' : 'smooth' })
}

/**
 * `<Link to="/#popular-cities">` + a fixed-bar-aware landing: Home scrolls the
 * section to the very top, which would tuck the heading under our fixed bar,
 * so we re-land it with an offset (and also handle re-clicks when the hash is
 * already set and nothing would otherwise move).
 */
function useCitiesLanding(pathname: string, offset: number) {
  const landing = useRef({ pathname, offset })
  useEffect(() => {
    // On mount, offset the Cities section for the fixed navbar.
    const { pathname: p, offset: o } = landing.current
    if (p !== '/') return
    if (window.location.hash === '#popular-cities') {
      const t = window.setTimeout(() => scrollToCities(o), 90)
      return () => window.clearTimeout(t)
    }
  }, [])
  return useCallback(() => {
    if (pathname === '/') window.setTimeout(() => scrollToCities(offset), 60)
  }, [pathname, offset])
}

function moveFocus(e: ReactKeyboardEvent<HTMLElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-nav-item]:not(:disabled)'))
  if (!items.length) return
  e.preventDefault()
  const i = items.indexOf(document.activeElement as HTMLElement)
  const last = items.length - 1
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? last : e.key === 'ArrowDown' ? (i >= last ? 0 : i + 1) : (i <= 0 ? last : i - 1)
  items[next]?.focus()
}

interface MenuProps {
  pathname: string
  triggerClass: string
  panelClass: string
  ariaLabel: string
  trigger: ReactNode
  children: (close: () => void) => ReactNode
}

function Menu({ pathname, triggerClass, panelClass, ariaLabel, trigger, children }: MenuProps) {
  const [open, setOpen] = useRouteClosedState(pathname)
  const mounted = usePresence(open, 170)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const focusFirst = useRef(false)
  const id = useId()
  const close = useCallback(() => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [setOpen])

  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    let frame: number | undefined
    if (focusFirst.current) {
      focusFirst.current = false
      frame = window.requestAnimationFrame(() => panelRef.current?.querySelector<HTMLElement>('[data-nav-item]')?.focus())
    }
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, setOpen])

  const onBlur = (e: ReactFocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as Node | null
    if (open && next && !e.currentTarget.contains(next)) setOpen(false)
  }

  const onTriggerKey = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || ((e.key === 'Enter' || e.key === ' ') && !open)) {
      e.preventDefault()
      if (open) panelRef.current?.querySelector<HTMLElement>('[data-nav-item]')?.focus()
      else {
        focusFirst.current = true
        setOpen(true)
      }
    }
  }

  return (
    <div className="o1-menu" ref={rootRef} onBlur={onBlur}>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClass}
        aria-expanded={open}
        aria-controls={mounted ? id : undefined}
        aria-label={ariaLabel}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKey}
      >
        {trigger}
      </button>
      {mounted && (
        <div ref={panelRef} id={id} className={panelClass} data-state={open ? 'open' : 'closed'} inert={!open} onKeyDown={moveFocus}>
          {children(close)}
        </div>
      )}
    </div>
  )
}

function useMobileSheet(pathname: string) {
  const [open, setOpen] = useRouteClosedState(pathname)
  const mounted = usePresence(open, 260)
  const burgerRef = useRef<HTMLButtonElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const html = document.documentElement
    const prev = html.style.overflow
    html.style.overflow = 'hidden'
    const mq = window.matchMedia('(min-width: 769px)')
    const onWide = () => { if (mq.matches) setOpen(false) }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      window.requestAnimationFrame(() => burgerRef.current?.focus())
    }
    mq.addEventListener('change', onWide)
    document.addEventListener('keydown', onKey)
    const frame = window.requestAnimationFrame(() => sheetRef.current?.querySelector<HTMLElement>('[data-sheet-first]')?.focus())
    return () => {
      html.style.overflow = prev
      mq.removeEventListener('change', onWide)
      document.removeEventListener('keydown', onKey)
      window.cancelAnimationFrame(frame)
    }
  }, [open, setOpen])

  const trap = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return
    const nodes = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)'))
    const first = nodes[0]
    const last = nodes[nodes.length - 1]
    if (!first || !last) return
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }

  const dismiss = () => { setOpen(false); window.requestAnimationFrame(() => burgerRef.current?.focus()) }

  return { open, setOpen, mounted, burgerRef, sheetRef, trap, dismiss }
}

/* -------------------------------- component -------------------------------- */

type NavbarProps = { surface?: 'hero' | 'app'; signInIntent?: Intent }

export function Navbar({ surface = 'app', signInIntent }: NavbarProps) {
  const { user } = useAuth()
  const location = useLocation()
  const { pathname } = location
  const isAuthenticated = !!user
  const openTestimonial = useTestimonialModal()
  const metaName = displayName(user?.user_metadata)
  const userLabel = metaName || (user?.email ? user.email.split('@')[0] : 'Account')
  const hunt = useQuery({
    queryKey: ['hunt', user?.id, 'list'],
    queryFn: ({ signal }) => loadHunt(signal),
    enabled: isAuthenticated,
    retry: false,
  })
  const listings = useQuery({
    queryKey: ['hunt', user?.id, 'owned-listings'],
    queryFn: ({ signal }) => myListings(signal),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    enabled: isAuthenticated,
    retry: false,
  })
  const curator = useQuery({
    queryKey: ['hunt', user?.id, 'curator-role'],
    queryFn: ({ signal }) => loadCuratorRole(signal),
    enabled: isAuthenticated,
    retry: false,
  })
  const savedCount = hunt.data?.filter((listing) => listing.source_ref).length ?? 0
  const pendingRequests = listings.data?.flatMap((listing) => listing.requests)
    .filter((request) => request.state === 'pending').length ?? 0
  const isCurator = curator.data
  const isDev = useIsDev()
  const [signingOut, setSigningOut] = useState(false)
  const [signOutFailed, setSignOutFailed] = useState(false)

  async function onSignOut() {
    setSigningOut(true)
    setSignOutFailed(false)
    try {
      const result = await supabase?.auth.signOut({ scope: 'local' })
      if (result?.error) throw result.error
    } catch {
      setSignOutFailed(true)
    } finally {
      setSigningOut(false)
    }
  }

  function leaveAuth() {
    if (pathname === '/choose' || pathname === '/auth/callback') clearIntent()
  }

  const onHero = surface === 'hero'
  const { scrolled, atBottom } = useHeroScroll(onHero, 28)
  const tone = onHero && !scrolled ? 'glass' : 'ivory'
  const sheet = useMobileSheet(pathname)
  const sheetId = useId()
  const onCities = useCitiesLanding(pathname, onHero ? 62 : 16)
  const onBrandClick = useCallback(() => {
    leaveAuth()
    if (pathname === '/') {
      scrollToTop(true)
    } else {
      scrollToTop(false)
      window.setTimeout(() => scrollToTop(false), 0)
    }
  }, [leaveAuth, pathname])

  const exploreOn = isExplore(pathname)
  const huntOn = pathname.startsWith('/hunt')
  const name = userLabel || 'Account'
  const pending = pendingRequests > 0

  const accountRows = (close: () => void, mobile = false) => (
    <div className={mobile ? 'o1-mob-tools' : 'o1-bento-tools'}>
      {TOOLS.map((t) => (
        <ProtectedLink key={t.to} to={t.to} className={mobile ? 'o1-row' : 'o1-tile'} data-nav-item="" aria-current={current(pathname.startsWith(t.to) && (t.to !== '/post' || pathname === '/post'))} onClick={close}>
          <Icon name={t.icon} className={mobile ? 'o1-row-icon' : 'o1-tile-icon'} />
          <span className={mobile ? 'o1-row-copy' : 'o1-tile-copy'}>
            <b>{t.title}</b>
            <small>{t.sub}</small>
          </span>
        </ProtectedLink>
      ))}
    </div>
  )

  const helpRows = (close: () => void) => (
    <>
      <Link to="/faq" className="o1-row" data-nav-item="" aria-current={current(pathname === '/faq')} onClick={close}>
        <Icon name="help" className="o1-row-icon" />
        <span className="o1-row-copy"><b>FAQ</b></span>
      </Link>
      <Link to="/support" className="o1-row" data-nav-item="" aria-current={current(pathname === '/support')} onClick={close}>
        <Icon name="support" className="o1-row-icon" />
        <span className="o1-row-copy"><b>Support</b></span>
      </Link>
    </>
  )

  const signedInRows = (close: () => void, mobile = false) => (
    <>
      {mobile && <p className="o1-eyebrow">Post &amp; tools</p>}
      {accountRows(close, mobile)}
      <div className={mobile ? undefined : 'o1-acct-list'}>
        <Link to="/requests" className="o1-row" data-nav-item="" aria-current={current(pathname.startsWith('/requests'))} onClick={close}>
          <Icon name="inbox" className="o1-row-icon" />
          <span className="o1-row-copy">
            <b>Requests</b>
            {mobile && <small>{pending ? `${pendingRequests} waiting on you` : 'Intros on your rooms'}</small>}
          </span>
          {pending && <span className="o1-badge" aria-label={`${pendingRequests} pending`}>{pendingRequests}</span>}
        </Link>
        {isCurator && (
          <Link to="/curator" className="o1-row" data-nav-item="" aria-current={current(pathname.startsWith('/curator'))} onClick={close}>
            <Icon name="shield" className="o1-row-icon" />
            <span className="o1-row-copy"><b>Curation</b></span>
          </Link>
        )}
        {isDev && (
          <Link to="/analytics" className="o1-row" data-nav-item="" aria-current={current(pathname === '/analytics')} onClick={close}>
            <Icon name="chart" className="o1-row-icon" />
            <span className="o1-row-copy"><b>Analytics</b></span>
          </Link>
        )}
        {helpRows(close)}
        <hr className="o1-rule" />
        <button type="button" className="o1-row" data-nav-item="" aria-haspopup="dialog" onClick={() => {
          close()
          openTestimonial(mobile ? sheet.burgerRef.current : undefined)
        }}>
          <Icon name="support" className="o1-row-icon" />
          <span className="o1-row-copy"><b>User testimonial</b></span>
        </button>
        <Link to="/account" className="o1-row" data-nav-item="" aria-current={current(pathname === '/account')} onClick={close}>
          <Icon name="people" className="o1-row-icon" />
          <span className="o1-row-copy"><b>Account &amp; settings</b></span>
        </Link>
        <button type="button" className="o1-row o1-signout" data-nav-item="" disabled={signingOut} onClick={() => { void onSignOut() }}>
          <Icon name="logout" className="o1-row-icon" />
          <span className="o1-row-copy"><b>{signingOut ? 'Signing out…' : 'Sign out'}</b></span>
        </button>
        {signOutFailed && <p className="o1-signout-error" role="alert">Couldn’t sign out. Try again.</p>}
      </div>
    </>
  )

  return (
    <div className="ghj-nav-root" data-nav-surface={surface} data-tone={tone} data-nav-hidden={atBottom && !sheet.open ? 'true' : undefined}>
      {onHero && <div className="o1-spacer" aria-hidden="true" />}
      <header className="o1-bar" inert={sheet.open}>
        <div className="o1-inner">
          <Link to="/" className="o1-brand" aria-label="GharJanaHai — home" onClick={onBrandClick}>
            <span className="o1-mark"><HouseMark /></span>
            <span className="o1-word">GharJanaHai</span>
          </Link>

          <nav className="o1-nav" aria-label="Primary">
            <ul>
              <li><Link to="/explore" className="o1-link" aria-current={current(exploreOn)} onClick={leaveAuth}>Explore</Link></li>
              <li><Link to="/buddies" className="o1-link" aria-current={current(location.pathname === '/buddies')} onClick={leaveAuth}>Buddies</Link></li>
              <li><Link to="/#popular-cities" className="o1-link" onClick={onCities}>Cities</Link></li>
            </ul>
          </nav>

          <div className="o1-actions">
            {isAuthenticated ? (
              <>
                <Link
                  to="/hunt"
                  className="o1-fav"
                  aria-current={current(huntOn)}
                  aria-label={`My Hunt, ${savedCount} saved`}
                  title="My Hunt"
                >
                  <Icon name="heart" className="o1-fav-ico" />
                  <span className="o1-fav-count" data-zero={savedCount === 0 || undefined}>{savedCount}</span>
                </Link>
                <Menu
                  pathname={pathname}
                  triggerClass="o1-account"
                  panelClass="o1-panel o1-panel--account"
                  ariaLabel={`My Account, signed in as ${name}${pending ? `, ${pendingRequests} pending requests` : ''}`}
                  trigger={
                    <>
                      <span className="o1-avatar" data-dot={pending || undefined}>{initialOf(name)}</span>
                      <span className="o1-account-name">{name}</span>
                      <Icon name="chevron" className="o1-chev" />
                    </>
                  }
                >
                  {(close) => signedInRows(close)}
                </Menu>
              </>
            ) : (
              <>
                <Link to="/choose" state={{ background: location, intent: signInIntent }} className="o1-cta">
                  Sign in<Icon name="arrow" />
                </Link>
                <Menu
                  pathname={pathname}
                  triggerClass="o1-more-circle"
                  panelClass="o1-panel"
                  ariaLabel="More options"
                  trigger={<Icon name="bars" className="o1-more-ico" />}
                >
                  {(close) => (
                    <>
                      {accountRows(close)}
                      <div className="o1-acct-list">
                        {helpRows(close)}
                      </div>
                    </>
                  )}
                </Menu>
              </>
            )}

            <button
              ref={sheet.burgerRef}
              type="button"
              className="o1-burger"
              aria-expanded={sheet.open}
              aria-controls={sheet.mounted ? sheetId : undefined}
              aria-label={sheet.open ? 'Close menu' : 'Open menu'}
              onClick={() => sheet.setOpen((o) => !o)}
            >
              <span /><span /><span />
              {isAuthenticated && pending && <i className="o1-burger-dot" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </header>

      {sheet.mounted && (
        <div className="o1-sheet-layer" inert={!sheet.open} data-state={sheet.open ? 'open' : 'closed'}>
          <div className="o1-scrim" onClick={sheet.dismiss} aria-hidden="true" />
          <div ref={sheet.sheetRef} id={sheetId} className="o1-sheet" role="dialog" aria-modal="true" aria-label="Site menu" onKeyDown={sheet.trap}>
            <div className="o1-sheet-head">
              <Link to="/" className="o1-brand" onClick={() => { sheet.setOpen(false); onBrandClick() }}>
                <span className="o1-mark"><HouseMark /></span>
                <span className="o1-word">GharJanaHai</span>
              </Link>
              <button type="button" className="o1-close" aria-label="Close menu" data-sheet-first="" onClick={sheet.dismiss}>
                <Icon name="close" />
              </button>
            </div>

            <nav className="o1-sheet-body" aria-label="Mobile">
              <ol className="o1-big">
                <li>
                  <Link to="/explore" aria-current={current(exploreOn)} onClick={() => { sheet.setOpen(false); leaveAuth() }}>
                    <span className="o1-big-num">01</span>Explore<Icon name="compass" className="o1-big-icon" />
                  </Link>
                </li>
                <li>
                  <Link to="/#popular-cities" onClick={() => { sheet.setOpen(false); onCities() }}>
                    <span className="o1-big-num">02</span>Cities<Icon name="pin" className="o1-big-icon" />
                  </Link>
                </li>
                <li>
                  <Link to="/buddies" aria-current={current(location.pathname === '/buddies')} onClick={() => { sheet.setOpen(false); leaveAuth() }}>
                    <span className="o1-big-num">03</span>Buddies<Icon name="people" className="o1-big-icon" />
                  </Link>
                </li>
                {isAuthenticated && (
                  <li>
                    <Link to="/hunt" aria-current={current(huntOn)} onClick={() => sheet.setOpen(false)}>
                      <span className="o1-big-num">04</span>My Hunt
                      <span className="o1-count" data-zero={savedCount === 0 || undefined}>{savedCount}</span>
                      <Icon name="bookmark" className="o1-big-icon" />
                    </Link>
                  </li>
                )}
              </ol>

              {isAuthenticated ? (
                <div className="o1-sheet-group">
                  <div className="o1-panel-head o1-panel-head--sheet">
                    <span className="o1-avatar o1-avatar--lg">{initialOf(name)}</span>
                    <span><small>My Account</small><b>{name}</b></span>
                  </div>
                  {signedInRows(() => sheet.setOpen(false), true)}
                </div>
              ) : (
                <div className="o1-sheet-group">
                  <p className="o1-eyebrow">Post &amp; tools</p>
                  {accountRows(() => sheet.setOpen(false), true)}
                  {helpRows(() => sheet.setOpen(false))}
                </div>
              )}
            </nav>

            {!isAuthenticated && (
              <div className="o1-sheet-foot">
                <Link to="/choose" state={{ background: location, intent: signInIntent }} className="o1-cta o1-cta--block" onClick={() => sheet.setOpen(false)}>
                  Sign in<Icon name="arrow" />
                </Link>
                <p>Save homes, track your hunt, post rooms free.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
