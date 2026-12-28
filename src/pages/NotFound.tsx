import { Navbar } from '../components/Navbar'
import { ErrorState } from '../components/ui/ErrorState'
import './pages.css'

export function NotFound() {
  return <div className="ed-page-root gjh-err gjh-err-screen">
    <Navbar surface="app" />
    <main className="ed-page-frame ed-page-error-frame">
      <ErrorState size="page" kind="missing" plaque="404"
        title={<>This door leads <em>nowhere</em>.</>}
        description="The page may have moved or the listing may have expired after 30 days."
        primary={{ label: 'Explore Pune', to: '/explore', arrow: true }}
        secondary={{ label: 'Back to homepage', to: '/' }} />
    </main>
  </div>
}
