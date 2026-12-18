import { Link } from 'react-router-dom'
import { Navbar } from '../components/Navbar'
import './pages.css'

export function NotFound() {
  return <div className="ed-page-root">
    <Navbar surface="app" />
    <main className="ed-page-frame ed-page-lost">
      <svg viewBox="0 0 200 156" aria-hidden="true" fill="none">
        <circle cx="146" cy="48" r="32" fill="#ffce51" />
        <g stroke="#995116" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 139h176M34 68l66-47 66 47M43 62v77m114-77v77" />
          <path d="M74 139V83h52v56M76 85l34 9v53l-34-8m24-20h3" fill="#f4ede0" />
          <path d="M71 77q29 15 58 0" />
          <path d="M78 81l3 8 4-6m9 3 6 7 5-7m10-3 5 6 3-8" fill="#ffce51" />
          <rect x="86" y="50" width="28" height="16" rx="2" fill="#fffcf7" />
        </g>
        <text x="100" y="61" textAnchor="middle" fontSize="10" fontWeight="700" fill="#1b1814">404</text>
      </svg>
      <h1>This door leads <span className="ed-page-underline">nowhere</span>.</h1>
      <p>The page may have moved or the listing may have expired after 14 days.</p>
      <div className="ed-page-actions">
        <Link className="ed-page-button ed-page-button-primary" to="/explore">Explore Pune <span aria-hidden="true">→</span></Link>
        <Link className="ed-page-button" to="/">Back to homepage</Link>
      </div>
    </main>
  </div>
}

