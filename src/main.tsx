import './base.css'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { AuthProvider } from './auth/session'
import { OfficeProvider } from './commute/Office'
import './auth/shared-controls.css'

const preloadReloadKey = 'gharjanahai:preload-reloaded'
window.addEventListener('vite:preloadError', event => {
  try {
    if (sessionStorage.getItem(preloadReloadKey)) return
    sessionStorage.setItem(preloadReloadKey, '1')
  } catch {
    // Let the error reach the route boundary when the reload guard is unavailable.
    return
  }
  event.preventDefault()
  window.location.reload()
})

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, refetchOnWindowFocus: false },
  },
})

const root = document.getElementById('root')

if (!root) {
  throw new Error('Application root is missing.')
}

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider><OfficeProvider><App /></OfficeProvider></AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
