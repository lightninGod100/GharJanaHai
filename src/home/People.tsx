import { ErrorState } from '../components/ui/ErrorState'
import { Link } from 'react-router-dom'
import { useSignIn } from '../auth/useSignIn'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bone, Repeat } from '../components/Skeleton'
import { useAuth } from '../auth/session'
import { Portrait } from '../buddies/Portrait'
import { DetailIcon } from '../discover/DetailIcon'
import { formatBuddyBudget, listSearchBuddies, requestBuddyConnect, seekerModeLabels, type BuddyCard, type SeekerMode } from '../buddies/data'
import '../buddies/cards.css'

export type DialogState = { kind: 'city'; city: string } | {kind: 'connect'; buddy: BuddyCard}

export function BuddyAvatar({buddy, inferGender = true}: {buddy: Pick<BuddyCard, 'gender' | 'display_name'>; inferGender?: boolean}) {
  const kind = buddy.gender === 'female' || inferGender && /^female\b/i.test(buddy.display_name)
    ? 'female'
    : buddy.gender === 'male' || inferGender && /^male\b/i.test(buddy.display_name)
      ? 'male'
      : null
  if (kind === 'female') return <span className="monogram avatar-female" aria-hidden="true">
    <svg viewBox="0 0 44 44" fill="none" style={{width:'100%',height:'100%',display:'block'}}>
      <rect width="44" height="44" fill="#f4e3d7"/>
      <path d="M11 23c0-7.6 4.7-13 11-13s11 5.4 11 13c0 4.5-.8 8.2-2.2 11H13.2C11.8 31.2 11 27.5 11 23Z" fill="#3a251c"/>
      <path d="M7.5 44c1.3-7.6 6.7-11.5 14.5-11.5S35.2 36.4 36.5 44H7.5Z" fill="#b65a38"/>
      <rect x="19" y="25.5" width="6" height="6.8" rx="3" fill="#e8b994"/>
      <ellipse cx="22" cy="20.2" rx="7.2" ry="8.1" fill="#e8b994"/>
      <path d="M14.4 18.8c.5-5 4-8.3 8.1-8.3 4.3 0 7.2 3.1 7.6 7.8-2.2-.8-4.2-2.3-5.6-4.2-1.8 2.4-5.4 4.1-10.1 4.7Z" fill="#3a251c"/>
      <circle cx="19.3" cy="20.4" r="1" fill="#2b1e17"/>
      <circle cx="24.7" cy="20.4" r="1" fill="#2b1e17"/>
      <path d="M19.8 24c1.2 1 3.2 1 4.4 0" stroke="#7d4732" strokeWidth="1.25" strokeLinecap="round"/>
    </svg>
  </span>
  if (kind === 'male') return <span className="monogram avatar-male" aria-hidden="true">
    <svg viewBox="0 0 44 44" fill="none" style={{width:'100%',height:'100%',display:'block'}}>
      <rect width="44" height="44" fill="#e1eae1"/>
      <path d="M6.5 44c1.5-8 7.2-11.8 15.5-11.8S36 36 37.5 44H6.5Z" fill="#2e5443"/>
      <path d="M18 32.3 22 36l4-3.7" fill="#fffcf7"/>
      <rect x="18.8" y="25.5" width="6.4" height="7.2" rx="3" fill="#e2b28b"/>
      <circle cx="14.6" cy="20.8" r="1.7" fill="#d9a57d"/>
      <circle cx="29.4" cy="20.8" r="1.7" fill="#d9a57d"/>
      <ellipse cx="22" cy="20.2" rx="7.4" ry="8.2" fill="#e2b28b"/>
      <path d="M14.5 19c-.3-5.6 3.1-9.3 8-9.3 4.7 0 7.6 3.2 7.2 9.1-.8-2.2-2.4-3.7-5-4.1-3.1-.5-6.6.4-8.8 2.6-.5.5-1 1.1-1.4 1.7Z" fill="#2b221c"/>
      <circle cx="19.2" cy="20.5" r="1" fill="#241c17"/>
      <circle cx="24.8" cy="20.5" r="1" fill="#241c17"/>
      <path d="M19.7 24.1c1.3 1 3.3 1 4.6 0" stroke="#7a4c34" strokeWidth="1.25" strokeLinecap="round"/>
    </svg>
  </span>
  return <span className="monogram" aria-hidden="true">{buddy.display_name.split(/\s+/).slice(0,2).map(w => w[0]).join('').toUpperCase()}</span>
}

export function useBuddies(city = 'pune', mode?: SeekerMode, enabled = true) {
  const {user,ready} = useAuth()
  return useQuery({
    queryKey: ['home', 'buddies', city, mode, user?.id ?? 'public'],
    queryFn: ({ signal }) => listSearchBuddies(city, mode, signal),
    enabled: ready && enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  })
}

export function Buddies({query, onConnect}: {query: ReturnType<typeof useBuddies>; onConnect: (buddy: BuddyCard) => void}) {
  const buddies = query.data ?? []
  const visible = buddies.slice(0, 4)
  return <div className="buddies-right" aria-busy={query.isPending || undefined}>
    {query.isPending ? <div className="buddy-stack">
      <Repeat n={4}><BuddyProfileCardSkeleton /></Repeat>
    </div> : <div className="buddy-stack" id="buddiesGrid">
      {visible.map(buddy => <BuddyProfileCard key={buddy.id} buddy={buddy} onConnect={onConnect} />)}
      {!buddies.length && (query.isError
        ? <ErrorState size="panel" kind="load" title="Search buddies could not be loaded."
          onRetry={() => void query.refetch()} retrying={query.isFetching} />
        : <p>No active searches.</p>)}
    </div>}
    <div className="fm-footline">
      <Link className="fm-see-all" to="/buddies">Show more →</Link>
    </div>
  </div>
}

export function BuddyModeBadge({mode}: {mode: SeekerMode}) {
  return <span className="buddy-mode">{seekerModeLabels[mode] ?? seekerModeLabels.team_up}</span>
}

const socialSources = [
  { name: 'Telegram', hosts: /(?:^|\.)(?:t\.me|telegram\.(?:me|org))$/i, icon: <path d="m21.5 3.5-18 7 6.5 2.5L19 6.5l-7 8.5v5l3.5-3.5 4 3z" /> },
  { name: 'Reddit', hosts: /(?:^|\.)(?:reddit\.com|redd\.it)$/i, icon: <>
    <circle cx="12" cy="13" r="7" /><path d="M12 6 14 3l4 1" />
    <circle cx="9.5" cy="12.5" r="1" fill="currentColor" stroke="none" />
    <circle cx="14.5" cy="12.5" r="1" fill="currentColor" stroke="none" />
    <path d="M9.5 16c1.4 1 3.6 1 5 0" />
  </> },
  { name: 'Facebook', hosts: /(?:^|\.)(?:facebook\.com|fb\.com|fb\.watch)$/i, icon: <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" /> },
]

export function BuddyCardActions({ buddy, onConnect, directory = false }: {
  buddy: BuddyCard; onConnect: (buddy: BuddyCard) => void; directory?: boolean
}) {
  if (buddy.source_url) {
    const source = buddy.source_label || 'From social media'
    const shortSource = /reddit/i.test(source) ? 'Reddit' : /facebook/i.test(source) ? 'Facebook' : source
    const host = buddy.source_url.match(/^https?:\/\/([^/:?#]+)/i)?.[1] ?? ''
    const social = directory ? undefined : socialSources.find(({ name, hosts }) =>
      source.toLowerCase().includes(name.toLowerCase()) || hosts.test(host))
    return <>
      <span className={directory ? 'private-note' : 'bc-source'} title={source}>
        {social && <svg viewBox="0 0 24 24" aria-hidden="true">{social.icon}</svg>}
        {directory ? shortSource : social?.name ?? source}
      </span>
      <a className={directory ? 'people-action' : 'bc-cta bc-cta-ext'}
        href={buddy.source_url} target="_blank" rel="noopener noreferrer">
        {directory ? 'Original post ↗' : <>View post <span aria-hidden="true">↗</span></>}
      </a>
    </>
  }
  return <>
    <span className={directory ? 'private-note' : 'bc-source is-direct'} data-direct={directory || undefined}>
      {directory ? 'Direct' : <><DetailIcon name="lock" />Phone stays private</>}
    </span>
    <button type="button" className={directory ? 'people-action' : 'bc-cta bc-cta-direct'}
      disabled={buddy.is_owner || !!buddy.connection_state} onClick={() => onConnect(buddy)}>
      {buddy.is_owner ? 'Your search' : buddy.connection_state ?? 'Connect'}
    </button>
  </>
}

function areaWords(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
}

function BuddyProfileCard({ buddy, onConnect }: { buddy: BuddyCard; onConnect: (buddy: BuddyCard) => void }) {
  const blurb = ' ' + areaWords(buddy.role_blurb) + ' '
  const extraAreas = buddy.preferred_areas.filter(area => !blurb.includes(' ' + areaWords(area) + ' '))
  const mode = buddy.seeker_mode in seekerModeLabels ? buddy.seeker_mode : 'team_up'
  const budget = formatBuddyBudget(buddy)
  const moveIn = buddy.move_in.trim()
  const moveInStyle = /^flexible$/i.test(moveIn) ? ' is-open' : /^immediate$/i.test(moveIn) ? ' is-urgent' : ''

  return <article className="buddy-sheet" data-origin={buddy.source_url ? 'social' : 'direct'}>
    <div className="bc-head">
      <span className="bc-avatar"><Portrait buddy={buddy} /></span>
      <div className="bc-copy">
        <h3 className="bc-title">{buddy.role_blurb}</h3>
        <div className="bc-sub">
          <span className="bc-who">{buddy.display_name}</span>
          {extraAreas.length > 0 && <>
            <span className="bc-sep" aria-hidden="true">·</span>
            <span className="bc-extra-areas"><DetailIcon name="pin" /><span>Also {extraAreas.join(', ')}</span></span>
          </>}
          {buddy.tags.length > 0 && <ul className="bc-tags" aria-label="Preferences">
            {buddy.tags.map((tag, index) => <li key={index}>{tag}</li>)}
          </ul>}
        </div>
      </div>
      <span className="bc-mode" data-mode={mode}>{seekerModeLabels[mode]}</span>
    </div>
    <footer className="bc-ledger">
      <dl className="bc-facts">
        <div className="bc-fact">
          <dt className="bc-label">Budget / person</dt>
          <dd className={'bc-val' + (budget === 'Open' ? ' is-open' : '')}>{budget}</dd>
        </div>
        <div className="bc-fact">
          <dt className="bc-label">Move-in</dt>
          <dd className={'bc-val' + moveInStyle}>{moveIn}</dd>
        </div>
      </dl>
      <div className="bc-actions"><BuddyCardActions buddy={buddy} onConnect={onConnect} /></div>
    </footer>
  </article>
}

function BuddyProfileCardSkeleton() {
  return <div className="buddy-sheet skel-wave" aria-hidden="true">
    <div className="bc-head">
      <span className="bc-avatar skel-fill" />
      <div className="bc-copy"><div className="bc-title"><Bone w="min(240px, 90%)" /></div>
        <div className="bc-sub"><Bone w="88px" /></div>
      </div>
      <span className="bc-mode bc-mode-skeleton"><Bone w="90px" kind="pill" /></span>
    </div>
    <div className="bc-ledger">
      <div className="bc-facts">
        <div className="bc-fact"><div className="bc-label"><Bone w="70px" /></div><div className="bc-val"><Bone w="62px" /></div></div>
        <div className="bc-fact"><div className="bc-label"><Bone w="40px" /></div><div className="bc-val"><Bone w="52px" /></div></div>
      </div>
      <div className="bc-actions"><Bone w="72px" /><Bone w="87px" kind="chip" /></div>
    </div>
  </div>
}

export function useBuddyDialog(initialDialog: () => DialogState | null = () => null) {
  const { user } = useAuth()
  const signIn = useSignIn()
  const [dialog, setDialog] = useState(initialDialog)
  function connect(buddy: BuddyCard) {
    if (user) setDialog({ kind: 'connect', buddy })
    else signIn()
  }
  return { dialog, setDialog, connect }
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
        email, city: city === 'Delhi NCR' ? 'delhi' : city.toLowerCase(),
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
  const submitting = useRef(false)
  const [pending,setPending] = useState(false)
  const [error,setError] = useState('')
  useEffect(() => { dialog.current?.showModal() },[])
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (submitting.current) return
    const form = new FormData(e.currentTarget)
    const value = (name: string) => String(form.get(name) ?? '').trim()
    submitting.current = true
    setPending(true)
    setError('')
    try {
      if (state.kind === 'connect') await requestBuddyConnect(state.buddy.id,value('intro'))
      await client.invalidateQueries({queryKey:['home','buddies']})
      close()
    } catch {
      submitting.current = false
      setPending(false)
      setError('Could not submit. Check your details and try again.')
    }
  }
  return <dialog ref={dialog} className={state.kind === 'connect' ? 'buddy-dialog' : undefined} aria-labelledby="dialogTitle" onClose={close} onClick={e => { if (e.target === dialog.current && !dialog.current.matches(':hover')) close() }}>
    <div className="between"><h2 id="dialogTitle">{state.kind === 'city' ? state.city + ' is coming soon' : 'Connect with ' + state.buddy.display_name}</h2>
      <button className="close" aria-label="Close" onClick={close}>×</button></div>
    {state.kind === 'city' ? <WaitlistForm city={state.city}/> : <form onSubmit={submit}>
      <p>Your contact details stay private until your intro is accepted.</p>
      <label>Short intro<textarea name="intro" rows={3} maxLength={500} required/></label>
      {error && <p role="alert">{error}</p>}
      <button className="buddy-primary" disabled={pending}>{pending ? 'Sending…' : 'Send private intro'}</button>
    </form>}
  </dialog>
}
