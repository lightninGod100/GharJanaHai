import { ErrorState } from '../components/ui/ErrorState'
import { useState, type FormEvent } from 'react'
import { Navbar } from '../components/Navbar'
import { Link } from 'react-router-dom'
import '../pages/pages.css'

const cities = ['Pune', 'Bengaluru', 'Chennai', 'Delhi', 'Gurgaon', 'Hyderabad', 'Mumbai']

export function Waitlist() {
  const [contactType, setContactType] = useState<'email' | 'phone'>('email')
  const [state, setState] = useState<'idle' | 'sending' | 'done'>('idle')
  const [error, setError] = useState('')

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (state !== 'idle') return
    const data = new FormData(event.currentTarget)
    setState('sending')
    setError('')
    try {
      const response = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          city: data.get('city')?.toString().toLowerCase(),
          property_type: data.get('property'),
          [contactType]: data.get('contact'),
        }),
        signal: AbortSignal.timeout(15_000),
      })
      if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
        const result: unknown = await response.json()
        if (typeof result === 'object' && result !== null && 'ok' in result && result.ok === true) {
          setState('done')
          return
        }
      }
      setError(response.status === 400 ? 'Enter a valid email address or phone number.' :
        response.status === 429 ? 'Too many submissions. Try again in a few minutes.' :
          'The waitlist is temporarily unavailable. Try again shortly.')
    } catch {
      setError('The waitlist is temporarily unavailable. Try again shortly.')
    }
    setState('idle')
  }

  return <div className="ed-page-root">
    <Navbar surface="app" />
    <main className="ed-page-frame ed-page-waitlist">
      <section>
        <p className="ed-page-eyebrow">Direct listings</p>
        <h1>For Landlords and <span className="ed-page-underline">PG Owners</span></h1>
        <ul className="ed-page-promises">
          <li><strong>List directly.</strong> Speak with prospective renters yourself.</li>
          <li><strong>Show the full cost.</strong> Share monthly charges and move-in costs up front.</li>
          <li><strong>Keep control of contact.</strong> Review private intros before sharing your details.</li>
        </ul>
      </section>
      <section className="ed-page-paper">
        <h2>Join the waitlist</h2>
        <p>Get an update when you can list your flat or PG.</p>
        {state === 'done' ? <p className="ed-page-form-status" role="status">You’re on the waitlist.</p> :
          <form className="ed-page-form" onSubmit={join}>
            <div>
              <label htmlFor="waitlist-city">City</label>
              <select id="waitlist-city" name="city" required defaultValue="Pune">
                {cities.map((city) => <option key={city}>{city}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="waitlist-property">Property type</label>
              <select id="waitlist-property" name="property" required defaultValue="">
                <option value="" disabled>Choose a property type</option>
                <option value="flat">Flat</option><option value="pg">PG</option>
              </select>
            </div>
            <div>
              <label htmlFor="waitlist-contact-type">Contact by</label>
              <select id="waitlist-contact-type" value={contactType}
                onChange={(event) => setContactType(event.target.value === 'phone' ? 'phone' : 'email')}>
                <option value="email">Email</option><option value="phone">Phone</option>
              </select>
            </div>
            <div>
              <label htmlFor="waitlist-contact">{contactType === 'email' ? 'Email' : 'Phone number'}</label>
              <input key={contactType} id="waitlist-contact" name="contact" type={contactType === 'email' ? 'email' : 'tel'}
                autoComplete={contactType === 'email' ? 'email' : 'tel'} required maxLength={254}/>
            </div>
            {error && <ErrorState size="inline" kind="inline" title={error} />}
            <button className="ed-page-button ed-page-button-primary" disabled={state === 'sending'}>
              {state === 'sending' ? 'Joining…' : 'Join waitlist'}
            </button>
          </form>}
        <Link to="/">Back to listings</Link>
      </section>
    </main>
  </div>
}
