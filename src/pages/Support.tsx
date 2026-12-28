import { ErrorState } from '../components/ui/ErrorState'
import { useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { Link } from 'react-router-dom'
import { ProtectedLink } from '../auth/ProtectedLink'
import { Navbar } from '../components/Navbar'
import { supabase } from '../supabase'
import './pages.css'

const email = 'support@kakshulabs.com'
const mailto = `mailto:${email}`
const topics = [
  { id: 'removal', label: 'Remove a listing', hint: 'Owners & portals', message: 'Details' },
  { id: 'report', label: 'Report an issue', hint: 'Wrong rent, broker, or scam', message: 'What looks wrong?' },
  { id: 'account', label: 'Account & tools', hint: 'My Hunt, AI Import, or sign-in', message: 'How can we help?' },
  { id: 'feedback', label: 'City or feedback', hint: 'Request a city or suggest a fix', message: 'How can we help?' },
] as const

const selfService = [
  { to: '/requests', label: 'Unpublish a room or withdraw your contact' },
  { to: '/hunt', label: 'Manage saved homes & imported leads' },
]

export function Support() {
  const [topic, setTopic] = useState<(typeof topics)[number]>(topics[0])
  const [sending, setSending] = useState(false)
  const [reference, setReference] = useState('')
  const [error, setError] = useState('')
  const [copyStatus, setCopyStatus] = useState('')
  const listingInput = useRef<HTMLInputElement>(null)
  const emailInput = useRef<HTMLInputElement>(null)
  const showListing = topic.id === 'removal' || topic.id === 'report'

  function selectTopic(nextTopic: typeof topic) {
    setTopic(nextTopic)
    setError('')
  }

  function reportListing() {
    flushSync(() => {
      selectTopic(topics[1])
      setReference('')
    })
    listingInput.current?.focus()
  }

  function sendAnother() {
    flushSync(() => setReference(''))
    emailInput.current?.focus()
  }

  async function copyEmail() {
    try {
      await navigator.clipboard.writeText(email)
      setCopyStatus('Copied')
    } catch {
      setCopyStatus('Select the email address to copy it.')
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending) return

    const values = new FormData(event.currentTarget)
    const contact = String(values.get('email')).trim()
    const message = String(values.get('message')).trim()
    if (contact.length < 5 || message.length < 5) {
      setError('Your email and message must each be at least 5 characters.')
      return
    }

    setError('')
    setSending(true)
    try {
      const result = await supabase?.rpc('submit_support_ticket', {
        p_topic: topic.id,
        p_email: contact,
        p_message: message,
        p_listing_url: String(values.get('listing') ?? '').trim() || null,
        p_requester_role: values.get('role') || null,
      })
      if (!result?.error && result?.data?.ok === true && typeof result.data.reference === 'string' && result.data.reference) {
        setReference(result.data.reference)
      } else {
        setError(submissionError)
      }
    } catch {
      setError(submissionError)
    } finally {
      setSending(false)
    }
  }

  return <div className="ed-page-root">
    <Navbar surface="app" />
    <main className="ed-page-frame">
      <header className="ed-page-support-header">
        <p className="ed-page-eyebrow">Support</p>
        <h1>How can we help?</h1>
        <p>We review every request as soon as possible.</p>
      </header>
      <div className="ed-page-support">
        <section className="ed-page-support-main" aria-label="Send a support request">
          {reference ? <div className="ed-page-support-confirmation">
            <div role="status">
              <h2><span aria-hidden="true">✓ </span>Reference {reference}</h2>
              <p>We’ll review this as soon as possible.</p>
            </div>
            <button type="button" className="ed-page-button" onClick={sendAnother}>Send another request</button>
          </div> : <>
            <div className="ed-page-support-topics" role="group" aria-label="Support topic">
              {topics.map((option) => <button
                key={option.id}
                type="button"
                className="ed-page-pill"
                aria-pressed={topic.id === option.id}
                disabled={sending}
                onClick={() => selectTopic(option)}
              >
                {option.label}
                <small>{option.hint}</small>
              </button>)}
            </div>
            <form className="ed-page-form ed-page-support-form" onSubmit={submit} aria-busy={sending}>
              <fieldset disabled={sending}>
                {showListing && <label>
                  Listing URL or locality
                  <input name="listing" ref={listingInput} maxLength={500} />
                </label>}
                <div className="ed-page-support-contact">
                  {topic.id === 'removal' && <label>
                    I am the...
                    <select name="role" defaultValue="">
                      <option value="">Select your role</option>
                      <option value="owner">Property owner</option>
                      <option value="portal">Source portal</option>
                      <option value="renter">Current tenant</option>
                      <option value="other">Other</option>
                    </select>
                  </label>}
                  <label>
                    Your email
                    <input name="email" ref={emailInput} type="email" autoComplete="email" minLength={5} maxLength={254} required />
                  </label>
                </div>
                <label>
                  {topic.message}
                  <textarea name="message" rows={3} minLength={5} maxLength={2000} required />
                </label>
                <button className="ed-page-button ed-page-button-primary" type="submit">
                  {sending ? 'Sending…' : 'Send request →'}
                </button>
              </fieldset>
              {error && <ErrorState size="inline" kind="inline"
                title={<>{error}{error === submissionError && <> <a href={mailto}>{email}</a>.</>}</>} />}
            </form>
          </>}
        </section>
        <aside className="ed-page-support-side">
          <section className="ed-page-support-solve">
            <h2>Solve it right away</h2>
            <ul className="ed-page-support-links">
              {selfService.map(({ to, label }) => <li key={to}>
                <ProtectedLink to={to}>{label}<span aria-hidden="true">→</span></ProtectedLink>
              </li>)}
              <li><Link to="/faq">Read how honest costs &amp; 30-day expiry work<span aria-hidden="true">→</span></Link></li>
            </ul>
          </section>
          <section className="ed-page-guardrail">
            <h2>Stay safe when renting</h2>
            <p>GharJanaHai never collects tokens, deposits, or booking fees. Always visit in person and pay the owner or tenant directly.</p>
            <button type="button" className="ed-page-button" disabled={sending} onClick={reportListing}>
              Report a suspicious listing →
            </button>
          </section>
          <div className="ed-page-support-email">
            <span>Prefer email? <a href={mailto}>{email}</a></span>
            <button type="button" className="ed-page-button" onClick={copyEmail}>Copy</button>
            <span role="status">{copyStatus}</span>
          </div>
        </aside>
      </div>
    </main>
  </div>
}

const submissionError = 'We couldn’t send your request. Please try again or email us at'
