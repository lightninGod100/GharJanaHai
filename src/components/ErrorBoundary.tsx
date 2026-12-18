import { Component } from 'react'
import type { ReactNode } from 'react'
import './ErrorBoundary.css'

type Props = {
  children: ReactNode
  resetKey?: string
  variant?: 'page' | 'inline'
  message?: string
}

export class ErrorBoundary extends Component<Props, { hasError: boolean; retried: boolean }> {
  state = { hasError: false, retried: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidUpdate(previous: Props) {
    if (this.state.hasError && previous.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, retried: false })
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children

    const page = this.props.variant === 'page'
    return (
      <div className={page ? 'error-recovery error-recovery-page' : 'error-recovery'}>
        <div className="error-recovery-card">
          {page && <h1>Something went wrong</h1>}
          <p role="alert">{page
            ? 'This page couldn’t load. Try again or go back to the home page.'
            : this.props.message ?? 'This section couldn’t load.'}</p>
          <div className="error-recovery-actions">
            <button type="button" onClick={() => this.setState({ hasError: false, retried: true })}>Try again</button>
            {(page || this.state.retried) && (
              <button type="button" className="error-recovery-reload" onClick={() => window.location.reload()}>Reload page</button>
            )}
            {page && <a href="/">Go home</a>}
          </div>
        </div>
      </div>
    )
  }
}
