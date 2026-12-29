import { ErrorState } from '../components/ui/ErrorState'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Navbar } from '../components/Navbar'
import { Link, Navigate, useNavigate, type Location } from 'react-router-dom'
import { supabase } from '../supabase'
import { clearIntent, intentPath, readIntent, returnIntent, setIntent, type Intent } from './intent'
import { useAuth } from './session'
import './choose.css'

function AuthReturn({ pending }: { pending?: Intent | null }) {
  const [intent] = useState(() => pending ?? readIntent())
  useEffect(() => {
    if (intent && !('source' in intent)) clearIntent()
  }, [intent])
  return <Navigate to={intentPath(intent)} replace />
}

function AuthCard({ children, errorPage = false }: { children: ReactNode; errorPage?: boolean }) {
  return (
    <div className={errorPage ? 'auth-page-root auth-error' : 'auth-page-root'}>
      <Navbar surface="app" />
      <main className="stage">
        <section className="card" aria-live="polite">{children}</section>
      </main>
    </div>
  )
}

export function Choose({ background, intent }: { background?: Location; intent?: Intent }) {
  const { user, ready } = useAuth()
  const navigate = useNavigate()
  const [pending] = useState<Intent>(() => {
    if (intent) return intent
    if (!background) return readIntent() ?? returnIntent('/')
    const { pathname, search, hash } = background
    return returnIntent(pathname + search + hash)
  })
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const dialogRef = useRef<HTMLDialogElement>(null)
  const submitting = useRef(false)
  const signedIn = ready && !!user

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || signedIn) return
    const { style } = document.body
    const previousOverflow = style.overflow
    style.overflow = 'hidden'
    dialog.showModal()
    return () => {
      dialog.close()
      style.overflow = previousOverflow
    }
  }, [signedIn])

  function cancel() {
    if (submitting.current) return
    clearIntent()
    if (background) navigate(-1)
    else navigate('source' in pending ? intentPath(pending) : '/', { replace: true })
  }

  async function google() {
    if (!supabase || submitting.current) return
    submitting.current = true
    setWorking(true)
    setError('')
    try {
      setIntent(pending)
      const result = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: new URL('/auth/callback', window.location.origin).href },
      })
      if (result.error) throw result.error
    } catch {
      submitting.current = false
      setError('Couldn’t open Google sign-in. Try again.')
      setWorking(false)
    }
  }

  if (signedIn) return <AuthReturn pending={pending} />

  return (
    <dialog ref={dialogRef} className="ghj-signin" aria-labelledby="ghj-signin-title"
      onCancel={event => { event.preventDefault(); cancel() }}
      onClick={event => { if (event.target === event.currentTarget) cancel() }}>
      <div className="signin-content">
        <div className="signin-heading">
          <h1 id="ghj-signin-title">Log in or sign up</h1>
          <button className="signin-close" type="button" aria-label="Close sign-in" disabled={working} onClick={cancel}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
          </button>
        </div>
        <p className="lede">Use Google to create an account or sign back in.</p>

        <button className="google-btn" type="button" disabled={!supabase || working} onClick={() => void google()}>
          <span className="g-badge" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 24 24">
              <path fill="#4285F4" d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.5c-.2 1.2-1 2.3-2.1 3v2.5h3.4c2-1.8 3-4.6 3-7.4z" />
              <path fill="#34A853" d="M12 22c2.8 0 5.1-.9 6.8-2.5l-3.4-2.5c-.9.6-2.1 1-3.4 1-2.6 0-4.9-1.8-5.7-4.2H2.8v2.6C4.5 19.8 8 22 12 22z" />
              <path fill="#FBBC05" d="M6.3 13.8c-.2-.6-.3-1.2-.3-1.8s.1-1.2.3-1.8V7.6H2.8C2.1 9 1.7 10.4 1.7 12s.4 3 1.1 4.4l3.5-2.6z" />
              <path fill="#EA4335" d="M12 6c1.5 0 2.9.5 3.9 1.5l2.9-2.9C17.1 3 14.8 2 12 2 8 2 4.5 4.2 2.8 7.6l3.5 2.6C7.1 7.8 9.4 6 12 6z" />
            </svg>
          </span>
          {working ? 'Signing in…' : 'Continue with Google'}
        </button>

        <p className="privacy-line">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          Your private hunt data stays private.
        </p>

        {!supabase && <ErrorState size="inline" kind="inline" title="Sign-in is unavailable."
          description="You can still browse Pune listings." />}
        {error && <ErrorState size="inline" kind="inline" title={error} />}
        <p className="signin-terms">
          By continuing, you agree to GharJanaHai’s{' '}
          <Link to="/terms" target="_blank" rel="noopener">Terms &amp; Conditions</Link>{' '}
          and acknowledge the <Link to="/privacy" target="_blank" rel="noopener">Privacy Policy</Link>.
        </p>
      </div>
    </dialog>
  )
}

export function AuthCallback() {
  const { user, ready } = useAuth()
  if (ready && user) return <AuthReturn />

  if (!ready) return <AuthCard><h1 role="status">Finishing sign-in…</h1></AuthCard>

  return <AuthCard errorPage>
    <ErrorState size="page" kind="access" illustration="key" announce title={<>Sign-in <em>didn’t complete</em></>}
      description="We couldn’t finish signing you in. Start sign-in again to continue."
      primary={{ label: 'Try signing in again', to: '/choose', replace: true }}
      secondary={{ label: 'Back to listings', to: '/', onClick: clearIntent }} />
  </AuthCard>
}
