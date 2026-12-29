import { lazy, Suspense, useLayoutEffect, useRef } from 'react'
import { usePageView } from './analytics/track'
import { Route, Routes, useLocation, useNavigationType, type Location } from 'react-router-dom'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ErrorState } from './components/ui/ErrorState'
import { useAuth } from './auth/session'
import { useDevStatus } from './auth/useIsDev'
import { ExploreRouteSkeleton, LoadingStatus, RouteSkeleton } from './components/Skeleton'
import { Navbar } from './components/Navbar'
import { DisclaimerModal } from './components/DisclaimerModal'
import { SiteFooter } from './components/SiteFooter'
import { TestimonialProvider } from './components/TestimonialProvider'
import { protectedIntent, type Intent } from './auth/intent'
import { useSignIn } from './auth/useSignIn'
import { loadExplore } from './discover/loadExplore'

const Home = lazy(() => import('./home/Home').then(m => ({ default: m.Home })))
const Discovery = lazy(loadExplore)
const ListingDetail = lazy(() => import('./discover/ListingDetail').then(m => ({ default: m.ListingDetail })))
const AuthCallback = lazy(() => import('./auth/Choose').then(m => ({ default: m.AuthCallback })))
const Choose = lazy(() => import('./auth/Choose').then(m => ({ default: m.Choose })))
const HuntAccess = lazy(() => import('./hunt/Hunt').then(m => ({ default: m.HuntAccess })))
const HuntList = lazy(() => import('./hunt/Hunt').then(m => ({ default: m.HuntList })))
const Lead = lazy(() => import('./hunt/Hunt').then(m => ({ default: m.Lead })))
const AccountPage = lazy(() => import('./account/Account').then(m => ({ default: m.AccountPage })))
const ImportPage = lazy(() => import('./import/Import').then(m => ({ default: m.ImportPage })))
const TenantAccess = lazy(() => import('./post/TenantAccess').then(m => ({ default: m.TenantAccess })))
const BuddiesPage = lazy(() => import('./buddies/BuddiesPage'))
const PostSearchAccess = lazy(() => import('./buddies/PostSearch').then(m => ({ default: m.PostSearchAccess })))
const PostRoom = lazy(() => import('./post/PostRoom').then(m => ({ default: m.PostRoom })))
const Requests = lazy(() => import('./connect/Requests').then(m => ({ default: m.Requests })))
const AnalyticsDashboard = lazy(() => import('./analytics/Dashboard'))
const CuratorOnly = lazy(() => import('./curation/Queue').then(m => ({ default: m.CuratorOnly })))
const CuratorQueue = lazy(() => import('./curation/Queue').then(m => ({ default: m.CuratorQueue })))
const Waitlist = lazy(() => import('./waitlist/Waitlist').then(m => ({ default: m.Waitlist })))
const Faq = lazy(() => import('./pages/Faq').then(m => ({ default: m.Faq })))
const Privacy = lazy(() => import('./pages/Legal').then(m => ({ default: m.Privacy })))
const Terms = lazy(() => import('./pages/Legal').then(m => ({ default: m.Terms })))
const Support = lazy(() => import('./pages/Support').then(m => ({ default: m.Support })))
const NotFound = lazy(() => import('./pages/NotFound').then(m => ({ default: m.NotFound })))

export default function App() {
  const { pathname, search } = useLocation()
  return <ErrorBoundary variant="page" resetKey={pathname + search}><TestimonialProvider><AppRoutes /></TestimonialProvider></ErrorBoundary>
}

function ExploreRoute() {
  return <div className="explore-layout">
    <Suspense fallback={<ExploreRouteSkeleton />}><Discovery /></Suspense>
  </div>
}

function AnalyticsAccess() {
  const { ready, user } = useAuth()
  const { isDev, checking, error, retrying, refetch } = useDevStatus()
  const { pathname, search, hash } = useLocation()
  const signIn = useSignIn()
  if (!ready || checking) return <><Navbar surface="app" /><LoadingStatus>Checking analytics access…</LoadingStatus><main className="route-loading" aria-busy="true" /></>
  if (isDev && !error) return <AnalyticsDashboard />
  return <div className="gjh-err gjh-err-screen">
    <Navbar surface="app" />
    <main className="gjh-err-rail">
      {!user ? <ErrorState size="page" kind="access" illustration="key" title={<>Sign in to open <em>analytics</em>.</>}
        description="Use your account to access analytics."
        primary={{ label: 'Sign in', onClick: () => signIn(protectedIntent(pathname + search + hash)) }}
        secondary={{ label: 'Explore homes', to: '/explore' }} />
        : error ? <ErrorState size="page" kind="load" title={<>Couldn't <em>verify access</em></>}
          description="Try again to check your access." onRetry={() => void refetch()} retrying={retrying}
          secondary={{ label: 'Back to Explore', to: '/explore' }} />
        : <ErrorState size="page" kind="access" title={<><em>Dev access</em> required</>}
          description="This page is restricted to developer accounts."
          primary={{ label: 'Back to Explore', to: '/explore' }} secondary={{ label: 'Go home', to: '/' }} />}
    </main>
  </div>
}

function AppRoutes() {
  usePageView()
  const location = useLocation()
  const navigationType = useNavigationType()
  const choosing = location.pathname === '/choose'
  const signIn = choosing ? location.state as { background?: Location; intent?: Intent } | null : null
  const background = signIn?.background
  const page = choosing ? background ?? '/' : location
  const pagePath = typeof page === 'string' ? page : page.pathname
  const pageHash = typeof page === 'string' ? '' : page.hash
  const previousPagePath = useRef(pagePath)

  useLayoutEffect(() => {
    const pathChanged = previousPagePath.current !== pagePath
    previousPagePath.current = pagePath
    if (pathChanged && !choosing && !pageHash && navigationType !== 'POP') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    }
  }, [choosing, navigationType, pageHash, pagePath])

  const routes = (
      <Suspense fallback={<RouteSkeleton />}>
        <Routes location={page}>
          <Route path="/" element={<Home />} />
          <Route path="/explore" element={<ExploreRoute />} />
          <Route path="/waitlist" element={<Waitlist />} />
          <Route path="/listing/:id" element={<ListingDetail kind="vacancy" />} />
          <Route path="/place/:id" element={<ListingDetail kind="place" />} />
          <Route path="/auth/callback" element={<AuthCallback />} />
          <Route path="/account" element={<HuntAccess>{(owner) => <AccountPage owner={owner} />}</HuntAccess>} />
          <Route path="/hunt" element={<HuntAccess>{(owner) => <HuntList owner={owner} />}</HuntAccess>} />
          <Route path="/hunt/new" element={<HuntAccess>{(owner) => <HuntList owner={owner} initialAddOpen />}</HuntAccess>} />
          <Route path="/hunt/:id" element={<HuntAccess>{(owner) => <Lead owner={owner} />}</HuntAccess>} />
          <Route path="/import/:id?" element={<HuntAccess>{(owner) => <ImportPage owner={owner} />}</HuntAccess>} />
          <Route path="/buddies" element={<BuddiesPage />} />
          <Route path="/post-search" element={<PostSearchAccess />} />
          <Route path="/post" element={<TenantAccess path="/post">{owner=><PostRoom owner={owner}/>}</TenantAccess>}/>
          <Route path="/requests" element={<TenantAccess path="/requests">{owner=><Requests owner={owner}/>}</TenantAccess>}/>
          <Route path="/analytics" element={<AnalyticsAccess />} />
          <Route path="/curator" element={<HuntAccess>{owner=><CuratorOnly owner={owner}><CuratorQueue owner={owner}/></CuratorOnly>}</HuntAccess>}/>
          <Route path="/curator/intake/:id?" element={<HuntAccess>{owner=><CuratorOnly owner={owner}>
            <ImportPage owner={owner} curation/>
          </CuratorOnly>}</HuntAccess>}/>
          <Route path="/faq" element={<Faq />} />
          <Route path="/support" element={<Support />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
  )

  const isWhitePage = /^\/(?:account|post(?:-search)?|requests)\/*$/i.test(pagePath)
  const isHuntPage = /^\/hunt(?:\/[^/]+)?\/*$/i.test(pagePath)
  const hasWhitePageBackground = /^\/(?:import(?:\/[^/]+)?|curator(?:\/intake(?:\/[^/]+)?)?|analytics)\/*$/i.test(pagePath)
  return (
    <>
      <DisclaimerModal />
      {isWhitePage ? <div className="white-page">{routes}</div> :
        isHuntPage || hasWhitePageBackground ? (
          <div className={isHuntPage ? 'white-page-background hunt-route' : 'white-page-background'}>{routes}</div>
        ) : routes}
      <SiteFooter pagePath={pagePath} />
      {choosing && (
        <Suspense fallback={null}>
          <Choose hasBackground={Boolean(background)} intent={signIn?.intent} />
        </Suspense>
      )}
    </>
  )
}
