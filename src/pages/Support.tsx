import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Navbar } from '../components/Navbar'
import './pages.css'

const email = 'support@kakshulabs.com'
const removalMail = `mailto:${email}?subject=Listing%20Removal%20Request%20%E2%80%94%20GharJanaHai`
const template = `Hi GharJanaHai team,
Please remove this listing:
Listing URL:
Owner or source portal:
Reason (optional):`

function CopyButton({ value, label }: { value: string; label: string }) {
  const [feedback, setFeedback] = useState('')

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setFeedback('Copied')
    } catch {
      setFeedback('Select the text to copy it.')
    }
  }

  return <div className="ed-page-copy">
    <button type="button" className="ed-page-button" onClick={copy}>{label}</button>
    <span role="status">{feedback}</span>
  </div>
}

export function Support() {
  return <div className="ed-page-root">
    <Navbar surface="app" />
    <main className="ed-page-frame">
      <header className="ed-page-support-header">
        <p className="ed-page-eyebrow">Support</p>
        <h1>Need a listing <span className="ed-page-underline">removed or fixed</span>?</h1>
        <p>Request a removal, flag a listing or get help with GharJanaHai.</p>
      </header>
      <div className="ed-page-support">
        <section className="ed-page-paper">
          <h2>Instant Listing Removal</h2>
          <p className="ed-page-eyebrow">Owners &amp; Portals</p>
          <ol className="ed-page-steps">
            <li>Copy the listing URL. If you don’t have it, include the locality and rent.</li>
            <li>Tell us whether you own the property or run the source portal.</li>
            <li>Email the request using the template below.</li>
          </ol>
          <div className="ed-page-template">
            <p className="ed-page-eyebrow">Email template</p>
            <pre>{template}</pre>
            <div className="ed-page-actions">
              <CopyButton value={template} label="Copy template" />
              <a className="ed-page-button ed-page-button-primary" href={removalMail}>Open in mail app</a>
            </div>
          </div>
          <p className="ed-page-note">You can also choose <strong>Report or claim this listing</strong> on a vacancy detail page.</p>
        </section>
        <div className="ed-page-support-side">
          <section className="ed-page-paper">
            <h2>General Help &amp; Reports</h2>
            <p><a href={`mailto:${email}`}>{email}</a></p>
            <div className="ed-page-actions">
              <CopyButton value={email} label="Copy email" />
              <a className="ed-page-button ed-page-button-primary" href={`mailto:${email}`}>Email us</a>
            </div>
            <ul>
              <li>Incorrect prices, outdated listings or duplicates</li>
              <li>Suspicious payment requests or broker mislabelling</li>
              <li>Problems with posting, AI Import or your account</li>
            </ul>
          </section>
          <aside className="ed-page-guardrail">
            <h2>Safety &amp; Non-Broker Guardrail</h2>
            <p>GharJanaHai never collects tokens, deposits or booking fees. Visit the property and verify who you’re dealing with before paying them directly.</p>
          </aside>
        </div>
      </div>
      <p className="ed-page-handoff"><Link to="/faq">Read the FAQ</Link></p>
    </main>
  </div>
}

