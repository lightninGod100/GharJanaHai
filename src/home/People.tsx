import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../auth/session'
import { listSearchBuddies, postSearchBuddy, requestBuddyConnect, type BuddyCard } from '../buddies/data'
import { formatMoney } from '../discover/catalog'

export type DialogState = { kind: 'city'; city: string } | {kind: 'post'} | {kind: 'connect'; buddy: BuddyCard}

function budget(buddy: BuddyCard) {
  const min = buddy.budget_min_inr, max = buddy.budget_max_inr
  if (min !== null && max !== null) return formatMoney(min) + '–' + formatMoney(max)
  if (max !== null) return 'Up to ' + formatMoney(max)
  return min !== null ? 'From ' + formatMoney(min) : 'Open'
}

export function Buddies({onConnect}: {onConnect: (buddy: BuddyCard) => void}) {
  const {user,ready} = useAuth()
  const query = useQuery({queryKey:['home','buddies',user?.id ?? 'public'], queryFn:({signal}) => listSearchBuddies('pune',signal), enabled:ready})
  return <div className="people-list" id="buddiesGrid">
    {query.data?.map(b => <article className="person-sheet" key={b.id}>
      <div className="person-top"><span className="monogram" aria-hidden="true">{b.display_name.split(/\s+/).slice(0,2).map(w => w[0]).join('').toUpperCase()}</span>
        <div><h3 className="person-name">{b.display_name}</h3><p className="role-line">{b.role_blurb}</p></div></div>
      <ul className="area-list" aria-label="Preferred areas">{b.preferred_areas.map(a => <li key={a}>{a}</li>)}</ul>
      <dl className="fact-pair"><div><dt>Budget / person</dt><dd>{budget(b)}</dd></div><div><dt>Move-in</dt><dd>{b.move_in}</dd></div></dl>
      <ul className="traits" aria-label="Preferences">{b.tags.map(t => <li key={t}>{t}</li>)}</ul>
      <div className="person-end">{b.source_url ? <>
        <span className="private-note">{b.source_label || 'From social media'}</span>
        <a className="people-action" href={b.source_url} target="_blank" rel="noopener noreferrer">View post ↗</a>
      </> : <>
        <span className="private-note">Phone stays private</span><button className="people-action" disabled={b.is_owner || !!b.connection_state} onClick={() => onConnect(b)}>
          {b.is_owner ? 'Your search' : b.connection_state ?? 'Connect'}</button>
      </>}</div>
    </article>)}
    {!query.data?.length && <p>{query.isPending ? 'Loading search buddies…' : query.isError ? 'Search buddies could not be loaded.' : 'No active searches.'}</p>}
  </div>
}

export function WaitlistForm({city,broker = false}: {city: string; broker?: boolean}) {
  const [state,setState] = useState<'idle' | 'pending' | 'done' | 'error'>('idle')
  async function join(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (state === 'pending') return
    const email = new FormData(e.currentTarget).get('email')
    setState('pending')
    try {
      const response = await fetch('/api/waitlist', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({
        email, city: city === 'Bengaluru' ? 'bangalore' : city === 'Delhi NCR' ? 'delhi' : city.toLowerCase(),
        property_type:broker ? 'broker' : 'flat', ...(broker && {role:'broker'}),
      })})
      if (!response.ok || !(await response.json()).ok) throw Error()
      setState('done')
    } catch { setState('error') }
  }
  if (state === 'done') return <div className="hb-done" role="status">✓ You’re on the {broker ? 'early-access list for Connect with brokers' : city + ' launch waitlist'}.</div>
  return <form className={broker ? 'hb-form' : undefined} id={broker ? 'brokerForm' : undefined} onSubmit={join}>
    <input type="email" required name="email" aria-label={broker ? 'Email for broker connect early access' : 'Email for city launch'} placeholder="Your email for early access"/>
    <button type="submit" className={broker ? undefined : 'primary'} disabled={state === 'pending'}>{state === 'pending' ? 'Joining…' : 'Notify me'}</button>
    <span className="hb-form-note" role="status">{state === 'error' ? 'Could not join the list. Please try again.' : 'One email when it launches. Nothing else.'}</span>
  </form>
}

export function HomeDialog({state,close}: {state: DialogState; close: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const client = useQueryClient()
  const [pending,setPending] = useState(false)
  const [error,setError] = useState('')
  useEffect(() => { dialog.current?.showModal() },[])
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending) return
    const form = new FormData(e.currentTarget)
    const value = (name: string) => String(form.get(name) ?? '').trim()
    const labels = (name: string) => value(name).split(',').map(s => s.trim()).filter(Boolean)
    setPending(true)
    setError('')
    try {
      if (state.kind === 'post') await postSearchBuddy({
        display_name:value('name'), role_blurb:value('bio'), preferred_areas:labels('areas'), move_in:value('move'),
        budget_max_inr:Number(value('budget')), tags:labels('tags'), contact_channel:'telegram', contact_handle:value('handle'),
      })
      else if (state.kind === 'connect') await requestBuddyConnect(state.buddy.id,value('intro'))
      await client.invalidateQueries({queryKey:['home','buddies']})
      close()
    } catch { setPending(false); setError('Could not submit. Check your details and try again.') }
  }
  return <dialog ref={dialog} aria-labelledby="dialogTitle" onClose={close} onClick={e => { if (e.target === dialog.current && !dialog.current.matches(':hover')) close() }}>
    <div className="between"><h2 id="dialogTitle">{state.kind === 'city' ? state.city + ' is coming soon' : state.kind === 'post' ? 'Post your flat search' : 'Connect with ' + state.buddy.display_name}</h2>
      <button className="close" aria-label="Close" onClick={close}>×</button></div>
    {state.kind === 'city' ? <WaitlistForm city={state.city}/> : <form onSubmit={submit}>
      {state.kind === 'connect' ? <><p>Your contact details stay private until your intro is accepted.</p><label>Short intro<textarea name="intro" rows={3} maxLength={500} required/></label></> :
        <><p>Let other renters looking in the same areas team up with you to split a 2BHK or 3BHK.</p>
          <label>First name &amp; age<input name="name" required maxLength={80}/></label>
          <label>Short bio<input name="bio" required maxLength={120}/></label>
          <label>Preferred areas (up to six, comma separated)<input name="areas" required/></label>
          <label>Maximum monthly budget per person (₹)<input name="budget" type="number" required min="0" step="1"/></label>
          <label>Move-in timeline<input name="move" required maxLength={40}/></label>
          <label>Preferences (up to five, comma separated)<input name="tags"/></label>
          <label>Private Telegram handle<input name="handle" required maxLength={100}/></label>
        </>}
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={pending}>{pending ? 'Sending…' : state.kind === 'post' ? 'Post search card' : 'Send private intro'}</button>
    </form>}
  </dialog>
}
