import './base.css'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { AuthProvider } from './auth/session'
import { OfficeProvider } from './commute/Office'
import { ErrorBoundary } from './components/ErrorBoundary'
import './auth/shared-controls.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, refetchOnWindowFocus: false },
  },
})

const root = document.getElementById('root')

if (!root) {
  throw new Error('Application root is missing.')
}

createRoot(root, {
  // ErrorBoundary reports caught errors without logging exception details.
  onCaughtError() {},
}).render(
  <StrictMode>
    <ErrorBoundary variant="page">
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AuthProvider><OfficeProvider><App /></OfficeProvider></AuthProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
)
