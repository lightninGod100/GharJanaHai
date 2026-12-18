import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { clearIntent } from '../auth/intent'
import { supabase } from '../supabase'
import './account.css'

type Profile = {
  full_name: string | null
  email: string | null
  avatar_url: string | null
  provider: string
  default_city: string
  created_at: string
  last_sign_in_at: string | null
}

type Account = {
  profile: Profile
  counts: { saved_leads: number; posted_rooms: number; flat_searches: number; import_drafts: number }
}

const cities = ['Pune', 'Mumbai', 'Bengaluru', 'Hyderabad', 'Delhi NCR', 'Chennai']
const memberDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' })
const accountKey = (owner: string) => ['account', owner] as const

function client() {
  if (!supabase) throw new Error('Account service unavailable.')
  return supabase
}

function ProfileSettings({ owner, profile }: { owner: string; profile: Profile }) {
  const cache = useQueryClient()
  const [name, setName] = useState(profile.full_name ?? '')
  const [city, setCity] = useState(profile.default_city)
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: async () => {
      const { data, error } = await client().rpc('update_my_profile', { p_full_name: name.trim(), p_default_city: city.trim() })
      if (error) throw error
      return data as Profile
    },
    onSuccess: updated => {
      setName(updated.full_name ?? '')
      setCity(updated.default_city)
      cache.setQueryData<Account>(accountKey(owner), current => current && { ...current, profile: updated })
    },
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!save.isPending) save.mutate()
  }

  const label = profile.full_name || profile.email || 'Account'
  const cityOptions = cities.includes(profile.default_city) ? cities : [profile.default_city, ...cities]

  return <>
    <div className="account-identity">
      <span className="account-avatar" aria-hidden="true">
        {profile.avatar_url && failedPhoto !== profile.avatar_url
          ? <img src={profile.avatar_url} alt="" referrerPolicy="no-referrer" onError={() => setFailedPhoto(profile.avatar_url)} />
          : label.charAt(0).toUpperCase()}
      </span>
      <div className="account-identity-copy">
        <strong>{label}</strong>
        {profile.email && profile.email !== label && <p>{profile.email}</p>}
        <p>Member since <time dateTime={profile.created_at}>{memberDate.format(new Date(profile.created_at))}</time></p>
      </div>
      {profile.provider === 'google' && <span className="account-provider">Signed in with Google</span>}
    </div>
    <form onSubmit={submit}>
      <fieldset disabled={save.isPending} className="account-fields">
        <label>Display name<input autoComplete="name" maxLength={100} value={name}
          onChange={event => { setName(event.target.value); save.reset() }} /></label>
        <label>Default city<select value={city} required
          onChange={event => { setCity(event.target.value); save.reset() }}>
          {cityOptions.map(option => <option key={option}>{option}</option>)}
        </select></label>
      </fieldset>
      <div className="account-actions">
        <button className="account-button account-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save changes'}</button>
        {save.isSuccess && <p role="status">Changes saved.</p>}
        {save.isError && <p className="account-error" role="alert">Couldn’t save your changes. Try again.</p>}
      </div>
    </form>
  </>
}

export function AccountPage({ owner }: { owner: string }) {
  const navigate = useNavigate()
  const cache = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const [confirmation, setConfirmation] = useState('')
  const account = useQuery({
    queryKey: accountKey(owner),
    queryFn: async () => {
      const { data, error } = await client().rpc('get_my_account')
      if (error) throw error
      return data as Account
    },
  })
  const leaveAccount = () => {
    cache.removeQueries({ predicate: query => query.queryKey.includes(owner) })
    try {
      clearIntent()
    } finally {
      navigate('/', { replace: true })
    }
  }
  const erase = useMutation({
    mutationFn: async () => {
      const backend = client()
      const { data, error } = await backend.functions.invoke<{ ok: boolean }>('delete-account', { method: 'POST' })
      if (error || !data?.ok) throw error ?? new Error('Deletion failed.')
      await backend.auth.signOut({ scope: 'local' })
    },
    onSuccess: () => {
      try {
        localStorage.removeItem('gharjanahai:disclaimer-v1')
      } finally {
        leaveAccount()
      }
    },
  })
  const counts = account.data?.counts
  const activity = [
    { to: '/hunt', title: 'My Hunt', detail: 'Saved leads', count: counts?.saved_leads },
    { to: '/requests', title: 'Intro requests & rooms', detail: 'Posted rooms', count: counts?.posted_rooms },
    { to: '/import', title: 'AI Import', detail: 'Import drafts', count: counts?.import_drafts },
    { to: '/post-search', title: 'Flat searches', detail: 'Flat searches', count: counts?.flat_searches },
  ]

  return <div className="account-page">
    <h1>Account &amp; settings</h1>

    <section className="account-section" aria-labelledby="account-profile-title">
      <h2 id="account-profile-title">Profile &amp; settings</h2>
      {account.isPending && <p role="status">Loading your account…</p>}
      {account.isError && <div className="account-actions">
        <p className="account-error" role="alert">Couldn’t load your profile.</p>
        <button className="account-button" onClick={() => { void account.refetch() }}>Try again</button>
      </div>}
      {account.data && <ProfileSettings owner={owner} profile={account.data.profile} />}
    </section>

    <section className="account-section" aria-labelledby="account-activity-title">
      <h2 id="account-activity-title">Your activity</h2>
      <ul className="account-activity">
        {activity.map(({ to, title, detail, count }) => <li key={to}>
          <Link to={to}>
            <span>{title}</span><small>{title === detail ? '' : detail}</small>
            {count !== undefined && <strong>{count}</strong>}
          </Link>
        </li>)}
      </ul>
    </section>

    <section className="account-section account-delete" aria-labelledby="account-delete-title">
      <h2 id="account-delete-title">Delete account</h2>
      <p>Permanently deletes your profile, saved leads, imports, rooms, and flat searches. This can’t be undone.</p>
      {confirming ? <form onSubmit={event => {
        event.preventDefault()
        if (confirmation === 'DELETE' && !erase.isPending) erase.mutate()
      }}>
        <label>Type DELETE to confirm
          <input autoComplete="off" spellCheck={false} value={confirmation} disabled={erase.isPending}
            onChange={event => setConfirmation(event.target.value)} />
        </label>
        <div className="account-actions">
          <button className="account-button account-danger" disabled={confirmation !== 'DELETE' || erase.isPending}>
            {erase.isPending ? 'Deleting account…' : 'Permanently delete account'}
          </button>
          <button className="account-button" type="button" disabled={erase.isPending} onClick={() => {
            setConfirming(false)
            setConfirmation('')
            erase.reset()
          }}>Cancel</button>
        </div>
        {erase.isError && <p className="account-error" role="alert">Couldn’t complete account deletion. Try again.</p>}
      </form> : <button className="account-button account-delete-trigger" onClick={() => setConfirming(true)}>Delete account</button>}
    </section>
  </div>
}
