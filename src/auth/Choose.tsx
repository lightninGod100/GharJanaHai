import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { clearIntent, intentPath, readIntent } from './intent'
import { useAuth } from './session'
import '../hunt/hunt.css'

const devLogin = import.meta.env.DEV &&
  import.meta.env.VITE_SUPABASE_URL?.replace(/\/$/, '') === 'https://cbrdkbgfgrricmimeaed.supabase.co'

function AuthReturn() {
  const [intent] = useState(readIntent)
  useEffect(() => {
    if (intent?.kind === 'hunt' || intent?.kind==='tenant') clearIntent()
  }, [intent])
  return <Navigate to={intentPath(intent)} replace />
}

export function Choose() {
  const { user, ready } = useAuth()
  const navigate = useNavigate()
  const [chosen, setChosen] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')

  function cancel() {
    const pending = readIntent()
    const destination = intentPath(pending)
    clearIntent()
    navigate(pending?.kind === 'hunt' || pending?.kind==='tenant' ? '/' : destination, { replace: true })
  }

  async function google() {
    if (!supabase || working) return
    setWorking(true)
    setError('')
    try {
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
      const result = await supabase.auth.signInWithPassword({ email, password: String(data.get('password')) })
      if (result.error) throw result.error
    } catch {
      setError('Couldn’t sign in. Check the test account and try again.')
      setWorking(false)
    }
  }

  if (ready && user) return <AuthReturn />

  return (
    <main className="hunt-shell">
      <header className="app-banner"><Link to="/">GharJanaHai</Link></header>
      <section className="hunt-panel auth-panel">
        <h1>{chosen ? 'Sign in' : 'How are you using GharJanaHai?'}</h1>
        {!chosen ? <><button className="path-card" type="button" onClick={() => setChosen(true)}>
          <strong>I want to find a place</strong><span>Save places and manage your private hunt.</span>
        </button><button className="path-card" type="button" onClick={()=>setChosen(true)}>
          <strong>I have a room</strong><span>Post your room and manage contact requests.</span>
        </button></> : <>
          <button className="hunt-primary" type="button" disabled={!supabase || working} onClick={() => void google()}>
            Continue with Google
          </button>
          {devLogin && <form className="hunt-form" onSubmit={(event) => void signIn(event)}>
            <label>Email<input name="email" type="email" autoComplete="username" required /></label>
            <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
            <button className="hunt-primary" type="submit" disabled={working}>Sign in</button>
          </form>}
          {!supabase && <p role="alert">Sign-in is unavailable. You can still browse Pune listings.</p>}
        </>}
        {error && <p role="alert">{error}</p>}
        <button className="hunt-secondary" type="button" disabled={working} onClick={cancel}>Cancel</button>
      </section>
    </main>
  )
}

export function AuthCallback() {
  const { user, ready } = useAuth()
  if (!ready) return <main className="hunt-shell"><p role="status">Finishing sign-in…</p></main>
  return user
    ? <AuthReturn />
    : <main className="hunt-shell"><section className="hunt-panel auth-panel">
      <h1>Sign-in didn’t complete</h1>
      <Link to="/choose" replace>Try signing in again</Link>
      <Link to="/" onClick={clearIntent}>Back to listings</Link>
    </section></main>
}
