import { cityConfigs } from '../cities'
import { Bone, LoadingStatus } from '../components/Skeleton'
import { ErrorState } from '../components/ui/ErrorState'
import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { clearIntent } from '../auth/intent'
import { Icon } from '../discover/ExploreIcon'
import { supabase } from '../supabase'
import './account.css'

type GenderOption = '' | 'woman' | 'man' | 'non_binary' | 'prefer_not_to_say'

const GENDER_OPTIONS: { value: GenderOption; label: string }[] = [
  { value: '', label: 'Not specified' },
  { value: 'woman', label: 'Woman' },
  { value: 'man', label: 'Man' },
  { value: 'non_binary', label: 'Non-binary' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say' },
]

const ACCOUNT_CITIES = cityConfigs.map(({ name }) => name)
const supportedCities = new Intl.ListFormat('en-IN').format(ACCOUNT_CITIES)

type AccountProfile = {
  full_name: string | null
  email: string | null
  avatar_url: string | null
  provider: string
  default_city: string
  phone?: string | null
  gender?: GenderOption | null
  created_at: string
  last_sign_in_at: string | null
}

type AccountCounts = {
  saved_leads: number
  posted_rooms: number
  flat_searches: number
  import_drafts: number
}

type AccountDraft = {
  full_name: string
  default_city: string
  phone: string
  gender: GenderOption
}

type AccountViewProps = {
  profile: AccountProfile
  counts: AccountCounts
  draft: AccountDraft
  onChange: (patch: Partial<AccountDraft>) => void
  dirty: boolean
  saving: boolean
  saved: boolean
  saveError: string
  onSave: () => void
  onReset: () => void
  deleting: boolean
  deleteError: string
  onDelete: () => void
  onCancelDelete: () => void
}

function AccountSettings({
  profile, counts, draft, onChange, dirty, saving, saved, saveError, onSave, onReset,
  deleting, deleteError, onDelete, onCancelDelete,
}: AccountViewProps) {
  const [confirming, setConfirming] = useState(false)
  const [confirmation, setConfirmation] = useState('')
  const [failedAvatar, setFailedAvatar] = useState('')
  const deleteButton = useRef<HTMLButtonElement>(null)
  const name = profile.full_name?.trim() || profile.email?.split('@')[0] || 'Member'
  const initials = name.split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase()
  const joined = new Date(profile.created_at)
  const google = profile.provider.toLowerCase() === 'google'
  const activity = [
    { title: 'Saved listings', to: '/hunt', count: counts.saved_leads, icon: 'heart' },
    { title: 'Intro requests & rooms', to: '/requests', count: counts.posted_rooms, icon: 'hub', unit: 'posted rooms' },
    { title: 'AI Import', to: '/import', count: counts.import_drafts, icon: 'case', unit: 'import drafts' },
    { title: 'Flat searches', to: '/post-search', count: counts.flat_searches, icon: 'pin' },
  ] as const

  return <div className="account-page">
    <div className="astra-workspace">
      <h1>Account &amp; settings</h1>
      <div className="astra-columns">
        <aside className="astra-rail">
          <div className="astra-identity">
            <div className="astra-avatar" aria-hidden="true">
              {profile.avatar_url && failedAvatar !== profile.avatar_url
                ? <img src={profile.avatar_url} alt="" referrerPolicy="no-referrer" onError={() => setFailedAvatar(profile.avatar_url!)} />
                : initials}
            </div>
            <h2>{name}</h2>
            <p>{profile.email}</p>
            {google && <span className="astra-provider"><b aria-hidden="true">G</b> Google sign-in</span>}
            {Number.isFinite(joined.getTime()) && <small>Member since {joined.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</small>}
          </div>
          {profile.avatar_url && failedAvatar === profile.avatar_url &&
            <ErrorState size="inline" kind="inline" title="Couldn’t load your profile photo." />}
          <nav aria-label="My Hunt">
            <h3>My Hunt</h3>
            {activity.map(item => <Link key={item.to} to={item.to}>
              <span className="astra-icon" aria-hidden="true"><Icon name={item.icon} /></span>
              <span>{item.title}</span>
              <span className="astra-count" title={'unit' in item ? item.unit : item.title}>{item.count.toLocaleString('en-IN')}{'unit' in item && <span className="astra-sr"> {item.unit}</span>}</span>
              <span className="astra-arrow" aria-hidden="true">›</span>
            </Link>)}
          </nav>
        </aside>

        <div className="astra-settings">
          <form className="astra-card" onSubmit={e => { e.preventDefault(); if (dirty && !saving) onSave() }}>
            <div className="astra-body">
              <h2>Personal details</h2>
              <fieldset disabled={saving || deleting} className="astra-fields">
                <label>Display name
                  <input autoComplete="name" value={draft.full_name} onChange={e => onChange({ full_name: e.target.value })} />
                </label>
                <label>Email
                  <input type="email" readOnly value={profile.email ?? ''} aria-describedby="astra-email-note" />
                  <small id="astra-email-note">{google ? 'Managed by your Google account.' : 'Linked to your sign-in account.'}</small>
                </label>
                <label><span>Phone number <em>(optional)</em></span>
                  <input type="tel" autoComplete="tel" placeholder="+91 98765 43210" value={draft.phone} onChange={e => onChange({ phone: e.target.value })} aria-describedby="astra-phone-note" />
                  <small id="astra-phone-note">Never shown publicly unless you approve an intro.</small>
                </label>
                <label><span>Gender <em>(optional)</em></span>
                  <select value={draft.gender} onChange={e => onChange({ gender: e.target.value as typeof draft.gender })}>
                    {GENDER_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <label>Preferred city
                  <select value={draft.default_city} onChange={e => onChange({ default_city: e.target.value })} aria-describedby="astra-city-note">
                    {draft.default_city && !ACCOUNT_CITIES.some(city => city === draft.default_city) && <option>{draft.default_city}</option>}
                    {ACCOUNT_CITIES.map(city => <option key={city}>{city}</option>)}
                  </select>
                  <small id="astra-city-note">Explore listings in {supportedCities}.</small>
                </label>
              </fieldset>
            </div>
            {saveError && <ErrorState size="inline" kind="inline" title={saveError} />}
            <div className="astra-footer">
              <small role="status">{saved ? 'Changes saved' : dirty ? 'Unsaved changes' : ''}</small>
              <div className="astra-actions">
                <button type="button" disabled={!dirty || saving || deleting} onClick={onReset}>Discard</button>
                <button className="astra-save" disabled={!dirty || saving || deleting}>{saving ? 'Saving…' : 'Save changes'}</button>
              </div>
            </div>
          </form>

          <section className="astra-card astra-delete">
            <h2>Delete account</h2>
            <p>Permanently deletes your profile, saved listings, imports, rooms, and flat searches. This can't be undone.</p>
            <button ref={deleteButton} hidden={confirming} className="astra-danger" disabled={saving} type="button" onClick={() => setConfirming(true)}>Delete account</button>
            {confirming && <form onSubmit={e => { e.preventDefault(); if (confirmation === 'DELETE' && !deleting && !saving) onDelete() }}>
              <label>Type DELETE to confirm
                <input autoFocus disabled={deleting} autoComplete="off" spellCheck={false} value={confirmation} onChange={e => setConfirmation(e.target.value)} />
              </label>
              {deleteError && <ErrorState size="inline" kind="inline" title={deleteError} />}
              <div className="astra-actions">
                <button type="button" disabled={deleting} onClick={() => {
                  setConfirming(false)
                  setConfirmation('')
                  onCancelDelete()
                  requestAnimationFrame(() => deleteButton.current?.focus())
                }}>Cancel</button>
                <button className="astra-confirm" disabled={deleting || saving || confirmation !== 'DELETE'}>{deleting ? 'Deleting…' : 'Permanently delete account'}</button>
              </div>
            </form>}
          </section>
        </div>
      </div>
    </div>
  </div>
}

type Account = { profile: AccountProfile; counts: AccountCounts }

const accountKey = (owner: string) => ['account', owner] as const

function client() {
  if (!supabase) throw new Error('Account service unavailable.')
  return supabase
}

function EditableAccount({ owner, account }: { owner: string; account: Account }) {
  const navigate = useNavigate()
  const cache = useQueryClient()
  const [edits, setEdits] = useState<Partial<AccountDraft>>({})
  const { profile, counts } = account
  const initial: AccountDraft = {
    full_name: profile.full_name ?? '',
    default_city: profile.default_city || 'Pune',
    phone: profile.phone ?? '',
    gender: profile.gender ?? '',
  }
  const draft = { ...initial, ...edits }
  const dirty = draft.full_name !== initial.full_name || draft.default_city !== initial.default_city ||
    draft.phone !== initial.phone || draft.gender !== initial.gender

  const save = useMutation({
    mutationFn: async () => {
      const { data, error } = await client().rpc('update_my_profile', {
        p_full_name: draft.full_name.trim(),
        p_default_city: draft.default_city.trim(),
        p_phone: draft.phone.trim() || null,
        p_gender: draft.gender || null,
      })
      if (error) throw error
      return data as AccountProfile
    },
    onSuccess: updated => {
      cache.setQueryData<Account>(accountKey(owner), current => current && { ...current, profile: updated })
      setEdits({})
    },
  })

  const erase = useMutation({
    mutationFn: async () => {
      const backend = client()
      const { data, error } = await backend.functions.invoke<{ ok: boolean }>('delete-account', { method: 'POST' })
      if (error || !data?.ok) throw error ?? new Error('Deletion failed.')
      await backend.auth.signOut({ scope: 'local' })
    },
    onSuccess: () => {
      cache.removeQueries({ predicate: query => query.queryKey.includes(owner) })
      try {
        localStorage.removeItem('gharjanahai:disclaimer-v1')
      } finally {
        try {
          clearIntent()
        } finally {
          navigate('/', { replace: true })
        }
      }
    },
  })

  return <AccountSettings
    profile={profile}
    counts={counts}
    draft={draft}
    dirty={dirty}
    saving={save.isPending}
    saved={save.isSuccess && !dirty}
    saveError={save.isError ? 'Couldn’t save your changes. Try again.' : ''}
    onChange={patch => {
      setEdits(current => ({ ...current, ...patch }))
      save.reset()
    }}
    onSave={() => save.mutate()}
    onReset={() => {
      setEdits({})
      save.reset()
    }}
    deleting={erase.isPending}
    deleteError={erase.isError ? 'Couldn’t complete account deletion. Try again.' : ''}
    onDelete={() => erase.mutate()}
    onCancelDelete={erase.reset}
  />
}

export function AccountPage({ owner }: { owner: string }) {
  const account = useQuery({
    queryKey: accountKey(owner),
    queryFn: async () => {
      const { data, error } = await client().rpc('get_my_account')
      if (error) throw error
      return data as Account
    },
  })

  if (account.data) return <EditableAccount key={owner} owner={owner} account={account.data} />

  return <div className="account-page">
    <div className="astra-workspace">
      <h1>Account &amp; settings</h1>
      {account.isPending && <LoadingStatus>Loading your account…</LoadingStatus>}
      <div className="astra-card astra-body astra-settings" aria-busy={account.isPending || undefined}>
        {account.isPending ? <div className="skel-wave" aria-hidden="true">
          <h2><Bone w="155px" /></h2><p><Bone w="min(280px, 82%)" /></p><p><Bone w="min(220px, 68%)" /></p>
        </div> : <ErrorState size="panel" kind="load" title="Couldn’t load your profile."
          onRetry={() => void account.refetch()} retryLabel="Try again" retrying={account.isFetching} />}
      </div>
    </div>
  </div>
}
