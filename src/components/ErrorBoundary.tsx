import { Component } from 'react'
import type { ReactNode } from 'react'
import { ErrorState } from './ui/ErrorState'

type Props = {
  children: ReactNode
  resetKey?: string
  variant?: 'page' | 'inline'
  message?: string
}

function isChunkLoadError(error: unknown) {
  if (!(error instanceof Error)) return false
  return error.name === 'ChunkLoadError' ||
    /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|loading (?:css )?chunk .* failed|unable to preload css/i.test(error.message)
}

function StaticBrandBar() {
  return <header className="gjh-err-brand-bar">
    <div className="gjh-err-brand-inner gjh-err-rail">
      <a className="gjh-err-brand" href="/">
        <span className="gjh-err-brand-mark">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 19V9l7-5 7 5v10H9V9l6-5 7 5v10" />
          </svg>
        </span>
        GharJanaHai
      </a>
    </div>
  </header>
}

const reload = { label: 'Reload page', onClick: () => window.location.reload() }

export class ErrorBoundary extends Component<Props> {
  state = { hasError: false, chunkLoadError: false, retried: false }

  static getDerivedStateFromError(error: unknown) {
    return { hasError: true, chunkLoadError: isChunkLoadError(error) }
  }

  componentDidCatch(error: unknown) {
    console.error(isChunkLoadError(error) ? 'GharJanaHai: module load failed.' : 'GharJanaHai: rendering failed.')
  }

  componentDidUpdate(previous: Props) {
    if (previous.resetKey !== this.props.resetKey && (this.state.hasError || this.state.retried)) {
      this.setState({ hasError: false, chunkLoadError: false, retried: false })
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children

    const { chunkLoadError, retried } = this.state
    const retry = { label: 'Try again', onClick: () => this.setState({ hasError: false, retried: true }) }
    if (this.props.variant !== 'page') {
      return <ErrorState size="inline" kind="crash" title={this.props.message ?? 'This section couldn’t load.'}
        primary={chunkLoadError ? reload : retry} secondary={retried && !chunkLoadError ? reload : undefined} />
    }

    return <div className="gjh-err gjh-err-screen">
      <StaticBrandBar />
      <main className="gjh-err-rail">
        <ErrorState size="page" kind="crash" illustration={chunkLoadError ? 'plug' : 'crack'}
          title={chunkLoadError ? <>Time for a <em>fresh start</em>.</> : <>Something went <em>wrong</em></>}
          description={chunkLoadError
            ? 'This page couldn’t open. Reload to get the latest version of GharJanaHai.'
            : 'GharJanaHai stopped unexpectedly. Reload the page to try again.'}
          primary={reload} secondary={{ label: 'Go home', href: '/' }} />
      </main>
    </div>
  }
}
