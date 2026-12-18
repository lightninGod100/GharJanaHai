import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Navbar } from '../components/Navbar'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { clearIntent, intentPath, readIntent, setIntent, type Intent } from './intent'
import { useAuth } from './session'
import './shared-controls.css'
import './choose.css'

const devLogin = import.meta.env.DEV &&
  import.meta.env.VITE_SUPABASE_URL?.replace(/\/$/, '') === 'https://cbrdkbgfgrricmimeaed.supabase.co'

function AuthReturn() {
  const [intent] = useState(readIntent)
  useEffect(() => {
    if (intent && !('source' in intent)) clearIntent()
  }, [intent])
  return <Navigate to={intentPath(intent)} replace />
}

const destinations = [
  { label: 'My Hunt', intent: { kind: 'hunt', path: '/hunt' } },
  { label: 'Explore Pune', intent: { kind: 'explore', path: '/explore' } },
  { label: 'Post a room', intent: { kind: 'tenant', path: '/post' } },
] as const satisfies readonly { label: string; intent: Intent }[]

function AuthCard({ children }: { children: ReactNode }) {
  return (
    <div className="auth-page-root">
      <Navbar surface="app" />
      <main className="stage">
        <section className="card" aria-live="polite">{children}</section>
      </main>
    </div>
  )
}

function contextMessage(intent: Intent) {
  if (intent.kind === 'save') {
    return <>You’ll return right back to saving <b>this {intent.source.kind === 'place' ? 'place' : 'listing'}</b>.</>
  }
  if (intent.kind === 'hunt') {
    if (intent.path === '/post-search') return <>You’ll head straight to posting your flat search with private intro approvals.</>
    const destination = intent.path.startsWith('/import') ? 'AI Import'
      : intent.path.startsWith('/curator') ? 'Curation' : 'My Hunt'
    return <>You’ll return right back to <b>{destination}</b>.</>
  }
  if (intent.kind === 'tenant' && intent.path !== '/requests') {
    return <>You’ll head straight to posting your room for free with <b>₹0 brokerage</b> and private intro approvals.</>
  }
  if (intent.kind === 'tenant') return <>You’ll return right back to your <b>private intro requests</b>.</>
  if (intent.kind === 'explore') return <>You’ll head straight to <b>Explore Pune</b>.</>
  return <>You’ll return right back to <b>this listing</b>.</>
}

export function Choose() {
  const { user, ready } = useAuth()
  const navigate = useNavigate()
  const [pending] = useState(readIntent)
  const [destination, setDestination] = useState<(typeof destinations)[number]>(destinations[0])
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')

  function cancel() {
    clearIntent()
    navigate(pending && 'source' in pending ? intentPath(pending) : '/', { replace: true })
  }

  async function google() {
    if (!supabase || working) return
    setWorking(true)
    setError('')
    try {
      if (!pending) setIntent(destination.intent)
      const result = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: new URL('/auth/callback', window.location.origin).href },
      })
      if (result.error) throw result.error
    } catch {
      setError('Couldn’t open Google sign-in. Try again.')
      setWorking(false)
    }
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !devLogin || working) return
    const data = new FormData(event.currentTarget)
    const email = String(data.get('email')).trim()
    if (!email.endsWith('@example.invalid')) {
      setError('Use a synthetic dev test account.')
      return
    }
    setWorking(true)
    setError('')
    try {
      if (!pending) setIntent(destination.intent)
      const result = await supabase.auth.signInWithPassword({ email, password: String(data.get('password')) })
      if (result.error) throw result.error
    } catch {
      setError('Couldn’t sign in. Check the test account and try again.')
      setWorking(false)
    }
  }

  if (ready && user) return <AuthReturn />

  return (
    <AuthCard>
      <h1>Sign in to continue</h1>
      <p className="lede">One-click Google sign-in keeps your hunt, notes, and intro requests synced privately.</p>

      {pending ? (
        <div className="ctx-hint">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.2-9.3C1.6 7.8 3.8 4.5 7.2 4.5c2 0 3.6 1.1 4.8 2.8 1.2-1.7 2.8-2.8 4.8-2.8 3.4 0 5.6 3.3 4.4 6.7-1.7 4.7-9.2 9.3-9.2 9.3z"/></svg>
          <span>{contextMessage(pending)}</span>
        </div>
      ) : (
        <div className="destinations" role="group" aria-label="After sign-in">
          <span>After sign-in:</span>
          {destinations.map(option => (
            <button key={option.label} type="button" aria-pressed={destination === option} disabled={working}
              onClick={() => setDestination(option)}>
              {option.label}
            </button>
          ))}
        </div>
      )}

      <button className="google-btn" type="button" disabled={!supabase || working} onClick={() => void google()}>
        <span className="g-badge" aria-hidden="true">
          <svg width="15" height="15" viewBox="0 0 24 24">
            <path fill="#4285F4" d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.5c-.2 1.2-1 2.3-2.1 3v2.5h3.4c2-1.8 3-4.6 3-7.4z" />
            <path fill="#34A853" d="M12 22c2.8 0 5.1-.9 6.8-2.5l-3.4-2.5c-.9.6-2.1 1-3.4 1-2.6 0-4.9-1.8-5.7-4.2H2.8v2.6C4.5 19.8 8 22 12 22z" />
            <path fill="#FBBC05" d="M6.3 13.8c-.2-.6-.3-1.2-.3-1.8s.1-1.2.3-1.8V7.6H2.8C2.1 9 1.7 10.4 1.7 12s.4 3 1.1 4.4l3.5-2.6z" />
            <path fill="#EA4335" d="M12 6c1.5 0 2.9.5 3.9 1.5l2.9-2.9C17.1 3 14.8 2 12 2 8 2 4.5 4.2 2.8 7.6l3.5 2.6C7.1 7.8 9.4 6 12 6z" />
          </svg>
        </span>
        Continue with Google
      </button>

      <p className="privacy-line">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
        We never spam or share your phone number publicly.
      </p>

      {devLogin && (
        <details className="dev-login" open>
          <summary>Dev test account</summary>
          <form onSubmit={signIn}>
            <label>Email<input name="email" type="email" autoComplete="username" required /></label>
            <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
            <button className="btn line" type="submit" disabled={working}>Sign in</button>
          </form>
        </details>
      )}
      {!supabase && <p role="alert">Sign-in is unavailable. You can still browse Pune listings.</p>}
      {error && <p role="alert">{error}</p>}

      <div className="card-foot">
        <button className="text-link" type="button" disabled={working} onClick={cancel}>Cancel</button>
      </div>
    </AuthCard>
  )
}

export function AuthCallback() {
  const { user, ready } = useAuth()
  if (ready && user) return <AuthReturn />

  return (
    <AuthCard>
      {!ready ? <h1 role="status">Finishing sign-in…</h1> : (
        <>
          <h1>Sign-in didn’t complete</h1>
          <div className="done-acts">
            <Link className="btn dark" to="/choose" replace>Try signing in again</Link>
            <Link className="btn line" to="/" onClick={clearIntent}>Back to listings</Link>
          </div>
        </>
      )}
    </AuthCard>
  )
}
