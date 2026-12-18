import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, useLocation } from 'react-router-dom'
import { ErrorBoundary } from '../../src/components/ErrorBoundary'

import { lazyMap } from '../../src/components/lazyMap'

let attempts = 0
const LazyMap = lazyMap(async () => {
  if (++attempts === 1) throw new Error('Lazy map load failed')
  return { default: () => <p>Lazy map ready</p> }
}, <p>Loading lazy map</p>)

function MapContent({ broken }: { broken: boolean }) {
  if (broken) throw new Error('Map render failed')
  return <p>Map ready</p>
}

function RouteContent() {
  const [broken, setBroken] = useState(false)
  const [showLazyMap, setShowLazyMap] = useState(false)
  const { search } = useLocation()
  if (search) throw new Error('Route render failed')

  return <>
    <button onClick={() => setBroken(true)}>Break map</button>
    <button onClick={() => setBroken(false)}>Repair map</button>
    <Link to="?broken">Broken route</Link>
    <ErrorBoundary message="Map couldn't load right now.">
      <MapContent broken={broken} />
    </ErrorBoundary>
    <button onClick={() => setShowLazyMap(true)}>Open lazy map</button>
    {showLazyMap && <ErrorBoundary message="Lazy map unavailable"><LazyMap /></ErrorBoundary>}
  </>
}

function Fixture() {
  const { pathname, search } = useLocation()
  return <ErrorBoundary variant="page" resetKey={pathname + search}><RouteContent /></ErrorBoundary>
}

createRoot(document.getElementById('root')!).render(<BrowserRouter><Fixture /></BrowserRouter>)
