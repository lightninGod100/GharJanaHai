import { usePageView } from './analytics/track'
import { Route, Routes, useLocation, type Location } from 'react-router-dom'
import { ErrorBoundary } from './components/ErrorBoundary'
import { DisclaimerModal } from './components/DisclaimerModal'
import { SiteFooter } from './components/SiteFooter'
import { Home } from './home/Home'
import { Discovery } from './discover/Discovery'
import { ListingDetail } from './discover/ListingDetail'
import { AuthCallback, Choose } from './auth/Choose'
import type { Intent } from './auth/intent'
import { HuntAccess, HuntList, Lead } from './hunt/Hunt'
import { AccountPage } from './account/Account'
import { ImportPage } from './import/Import'
import { TenantAccess } from './post/TenantAccess'
import { PostSearchAccess } from './buddies/PostSearch'
import { PostRoom } from './post/PostRoom'
import { Requests } from './connect/Requests'
import { CuratorOnly,CuratorQueue } from './curation/Queue'
import { Waitlist } from './waitlist/Waitlist'
import { Faq } from './pages/Faq'
import { Privacy, Terms } from './pages/Legal'
import { Support } from './pages/Support'
import { NotFound } from './pages/NotFound'

export default function App() {
  const { pathname, search } = useLocation()
  return <ErrorBoundary variant="page" resetKey={pathname + search}><AppRoutes /></ErrorBoundary>
}

function AppRoutes() {
  usePageView()
  const location = useLocation()
  const choosing = location.pathname === '/choose'
  const signIn = choosing ? location.state as { background?: Location; intent?: Intent } | null : null
  const background = signIn?.background
  const page = choosing ? background ?? '/' : location
  return (
    <>
      <DisclaimerModal />
      <Routes location={page}>
        <Route path="/" element={<Home />} />
        <Route path="/explore" element={<Discovery />} />
        <Route path="/waitlist" element={<Waitlist />} />
        <Route path="/listing/:id" element={<ListingDetail kind="vacancy" />} />
        <Route path="/place/:id" element={<ListingDetail kind="place" />} />
        <Route path="/auth/callback" element={<AuthCallback />} />
        <Route path="/account" element={<HuntAccess>{(owner) => <AccountPage owner={owner} />}</HuntAccess>} />
        <Route path="/hunt" element={<HuntAccess>{(owner) => <HuntList owner={owner} />}</HuntAccess>} />
        <Route path="/hunt/new" element={<HuntAccess>{(owner) => <HuntList owner={owner} initialAddOpen />}</HuntAccess>} />
        <Route path="/hunt/:id" element={<HuntAccess>{(owner) => <Lead owner={owner} />}</HuntAccess>} />
        <Route path="/import/:id?" element={<HuntAccess>{(owner) => <ImportPage owner={owner} />}</HuntAccess>} />
        <Route path="/post-search" element={<PostSearchAccess />} />
        <Route path="/post" element={<TenantAccess path="/post">{owner=><PostRoom owner={owner}/>}</TenantAccess>}/>
        <Route path="/requests" element={<TenantAccess path="/requests">{owner=><Requests owner={owner}/>}</TenantAccess>}/>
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
      <SiteFooter pagePath={typeof page === 'string' ? page : page.pathname} />
      {choosing && <Choose hasBackground={Boolean(background)} intent={signIn?.intent} />}
    </>
  )
}
