import { lazy, Suspense, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/session'
import { setIntent } from '../auth/intent'
import { categories, catalogPath } from '../discover/catalog'
import { supabase } from '../supabase'
import { ChargesEditor } from './charges'
import { Comparison } from './Comparison'
import { ImportSources } from '../import/Import'
import { CuratorNav } from '../curation/Queue'
import { SharePanel } from '../curation/Preview'
import { deleteLead, loadHunt, loadLead, saveHunt, statuses, type HuntFields, type HuntItem, type Status } from './data'
import './hunt.css'

const HuntMap = lazy(() => import('./HuntMap'))

export function HuntAccess({ children }: { children: (owner: string) => ReactNode }) {
  const { user, ready } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()

  if (!ready) return <main className="hunt-shell"><p role="status">Checking your session…</p></main>
  if (!user) return <main className="hunt-shell">
    <header className="app-banner"><Link to="/">GharJanaHai</Link></header>
    <section className="hunt-panel auth-panel">
      <h1>My Hunt</h1>
      <p>Sign in to see your saved places and private notes.</p>
      <button className="hunt-primary" type="button" onClick={() => {
        setIntent({ kind: 'hunt', path: location.pathname })
        navigate('/choose')
      }}>Sign in</button>
      <Link to="/">Browse Pune</Link>
    </section>
  </main>
  return <PrivateHunt key={user.id}>{children(user.id)}</PrivateHunt>
}

function PrivateHunt({ children }: { children: ReactNode }) {
  const {user}=useAuth()
  const [failure, setFailure] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  async function signOut() {
    setSigningOut(true)
    setFailure(false)
    try {
      const result = await supabase?.auth.signOut({ scope: 'local' })
      if (result?.error) throw result.error
    } catch {
      setFailure(true)
      setSigningOut(false)
    }
  }

  return <main className="hunt-shell">
    <header className="app-banner">
      <Link to="/">GharJanaHai</Link>
      <nav className="app-links" aria-label="My Hunt navigation">
        <Link to="/hunt">My Hunt</Link>
        {user && <CuratorNav owner={user.id}/>}
        <button type="button" className="hunt-secondary" disabled={signingOut} onClick={() => void signOut()}>Sign out</button>
      </nav>
    </header>
    <div className="hunt-content">
      {failure && <p role="alert">Couldn’t sign out. Try again.</p>}
      {children}
    </div>
  </main>
}

function DeleteLeadAction({ label, disabled, pending, error, onConfirm }: {
  label: string
  disabled: boolean
  pending: boolean
  error: Error | null
  onConfirm: () => void
}) {
  const [confirming, setConfirming] = useState(false)

  if (!confirming) return <button className="hunt-secondary" type="button" disabled={disabled}
    onClick={() => setConfirming(true)}>{label}</button>

  return <>
    <button className="hunt-secondary" type="button" disabled={disabled} onClick={onConfirm}>
      {pending ? 'Deleting…' : 'Confirm delete'}
    </button>
    <button className="hunt-secondary" type="button" disabled={pending} onClick={() => setConfirming(false)}>Cancel</button>
    {error && <p role="alert">{error.message}</p>}
  </>
}

export function HuntList({ owner }: { owner: string }) {
  const [selection, setSelection] = useState<string[]>([])
  const [comparing, setComparing] = useState(false)
  const [filter, setFilter] = useState<Status | ''>('')
  const [showMap, setShowMap] = useState(false)
  const queryClient = useQueryClient()
  const deletion = useMutation({
    mutationFn: deleteLead,
    onSuccess: (_, id) => {
      setSelection((current) => current.filter((candidate) => candidate !== id))
      return queryClient.invalidateQueries({ queryKey: ['hunt', owner] })
    },
  })
  const leads = useQuery({ queryKey: ['hunt', owner, 'list'], queryFn: ({ signal }) => loadHunt(signal), retry: false })
  const items = leads.data ?? []
  const visible = items.filter((item) => !filter || item.status === filter)
  const selectionItems = selection.flatMap((id) => items.filter((item) => item.id === id))
  const pins = visible.flatMap((item) => item.point ? [{ id: item.id, title: item.title, point: item.point }] : [])

  function select(id: string, checked: boolean) {
    setSelection((current) => checked ? [...current, id] : current.filter((candidate) => candidate !== id))
    setComparing(false)
  }

  return <>
    <div className="hunt-title">
      <div><p className="hunt-eyebrow">Private tracker</p><h1>My Hunt</h1></div>
      <div className="hunt-actions">
        <Link className="hunt-secondary" to="/hunt/new">Add manual lead</Link>
        <Link className="hunt-primary" to="/import">Import a lead</Link>
      </div>
    </div>
    <ImportSources owner={owner}/>
    {leads.isPending && <p role="status">Loading your saved places…</p>}
    {leads.isError && <div role="alert"><p>{leads.error.message}</p>
      <button className="hunt-secondary" type="button" onClick={() => void leads.refetch()}>Try again</button></div>}
    {leads.isSuccess && items.length === 0 && <section className="hunt-panel">
      <h2>No leads yet</h2><p>Save a listing or add a lead you found elsewhere.</p><Link to="/">Browse Pune</Link>
    </section>}
    {items.length > 0 && <>
      <div className="hunt-toolbar">
        <label>Status<select value={filter} onChange={(event) => setFilter(event.target.value as Status | '')}>
          <option value="">All statuses</option>
          {Object.entries(statuses).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select></label>
        {pins.length > 0 && <button className="hunt-secondary" type="button" onClick={() => setShowMap(!showMap)}>
          {showMap ? 'Hide lead map' : 'Show lead map'}
        </button>}
        <button className="hunt-primary" type="button" disabled={selectionItems.length < 2} onClick={() => setComparing(!comparing)}>
          {comparing ? 'Close comparison' : 'Compare'}
        </button>
      </div>
      {showMap && pins.length > 0 && <Suspense fallback={<p role="status">Loading map…</p>}>
        <HuntMap pins={pins} />
      </Suspense>}
      {comparing && selectionItems.length > 1 && <Comparison items={selectionItems} />}
      {!visible.length && <p>No leads match this status.</p>}
      <ul className="hunt-list" aria-label="Private leads">
        {visible.map((item) => <li className="hunt-panel hunt-list-item" key={item.id}>
          <div>
            <Link className="hunt-list-title" to={`/hunt/${item.id}`}>{item.title}</Link>
            <p>{item.city} · {categories[item.category]} · {statuses[item.status]}</p>
          </div>
          <div className="hunt-actions">
            <label className="hunt-select"><input type="checkbox" aria-label={`Select ${item.title}`}
              checked={selection.includes(item.id)} onChange={(event) => select(item.id, event.target.checked)} /> Compare</label>
            <DeleteLeadAction label="Delete" disabled={deletion.isPending}
              pending={deletion.isPending && deletion.variables === item.id}
              error={deletion.variables === item.id ? deletion.error : null}
              onConfirm={() => deletion.mutate(item.id)} />
          </div>
        </li>)}
      </ul>
    </>}
  </>
}

const fresh: HuntFields = {
  title: '', category: 'room', city: '', point: null, notes: '', visit_date: null,
  status: 'shortlisted', rent_basis: null, charges: [],
}
const itemId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function Lead({ owner }: { owner: string }) {
  const { id } = useParams()
  const valid = id !== undefined && itemId.test(id)
  const item = useQuery({
    queryKey: ['hunt', owner, 'lead', id],
    queryFn: ({ signal }) => loadLead(id!, signal),
    enabled: valid, retry: false,
  })

  if (!id) return <LeadForm owner={owner} />
  if (valid && item.isPending) return <p role="status">Loading private lead…</p>
  if (item.isError) return <div role="alert"><p>{item.error.message}</p>
    <button className="hunt-secondary" type="button" onClick={() => void item.refetch()}>Try again</button></div>
  if (!item.data) return <><h1>Private lead isn’t available</h1><Link to="/hunt">Back to My Hunt</Link></>
  return <LeadForm key={item.data.id} owner={owner} item={item.data} />
}

function LeadForm({ owner, item }: { owner: string; item?: HuntItem }) {
  const initial = item ?? fresh
  const [createKey] = useState(() => crypto.randomUUID())
  const [longitude, setLongitude] = useState(String(initial.point?.[0] ?? ''))
  const [latitude, setLatitude] = useState(String(initial.point?.[1] ?? ''))
  const [charges, setCharges] = useState(initial.charges)
  const [placing, setPlacing] = useState(false)
  const [failure, setFailure] = useState('')
  const [saved, setSaved] = useState(false)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const x = Number(longitude)
  const y = Number(latitude)
  const point: [number, number] | null = longitude !== '' && latitude !== '' &&
    Number.isFinite(x) && x >= -180 && x <= 180 && Number.isFinite(y) && y >= -90 && y <= 90
    ? [x, y] : null
  const mutation = useMutation({ mutationFn: saveHunt })
  const deletion = useMutation({
    mutationFn: deleteLead,
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['hunt', owner] }) },
  })

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (mutation.isPending || deletion.isPending) return
    const form = new FormData(event.currentTarget)
    setFailure('')
    setSaved(false)
    if (!point && (longitude !== '' || latitude !== '')) {
      setFailure('Enter both valid coordinates or leave them empty.')
      return
    }
    if (charges.filter(({ type }) => type === 'rent').length > 1) {
      setFailure('Enter monthly rent once.')
      return
    }
    try {
      const fields: HuntFields = {
        title: String(form.get('title')).trim(),
        category: form.get('category') as HuntFields['category'],
        city: String(form.get('city')).trim(),
        notes: String(form.get('notes')),
        visit_date: String(form.get('visit_date')) || null,
        status: form.get('status') as Status,
        rent_basis: (form.get('rent_basis') || null) as HuntFields['rent_basis'],
        point, charges,
      }
      const id = await mutation.mutateAsync(item ? { ...fields, id: item.id } : { ...fields, create_key: createKey })
      const session = await supabase?.auth.getSession()
      if (session?.data.session?.user.id !== owner) return
      await queryClient.invalidateQueries({ queryKey: ['hunt', owner] })
      setSaved(true)
      if (!item) navigate(`/hunt/${id}`, { replace: true })
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Couldn’t save your lead. Try again.')
    }
  }

  return <section className="hunt-panel hunt-editor">
    <Link to="/hunt">← Back to My Hunt</Link>
    <div className="hunt-title"><h1>{item ? item.title : 'Add manual lead'}</h1><span className="hunt-private">Private</span></div>
    {item?.source_ref && item.snapshot && <p>Saved from <Link to={catalogPath(item.source_ref)}>{item.snapshot.title}</Link>
      {' · '}{item.snapshot.locality}{item.snapshot.is_demo ? ' · Demo listing' : ''}</p>}
    <form className="hunt-form" onSubmit={(event) => void save(event)}>
      <div className="hunt-field-grid">
        <label>Title<input name="title" defaultValue={initial.title} required maxLength={180} /></label>
        <label>City<input name="city" defaultValue={initial.city} required maxLength={120} /></label>
        <label>Listing type<select name="category" defaultValue={initial.category}>
          {Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Status<select name="status" defaultValue={initial.status}>
          {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Visit date<input type="date" name="visit_date" defaultValue={initial.visit_date ?? ''} /></label>
        <label>Rent basis<select name="rent_basis" defaultValue={initial.rent_basis ?? ''}>
          <option value="">Unknown</option><option value="bed">Per bed</option>
          <option value="room">Per room</option><option value="flat">Whole flat</option>
        </select></label>
      </div>
      <fieldset>
        <legend>Map pin</legend>
        <div className="hunt-actions">
          {!point && <span>No pin</span>}
          <button className="hunt-secondary" type="button" onClick={() => setPlacing(!placing)}>{placing ? 'Close map' : 'Choose on map'}</button>
          {(longitude !== '' || latitude !== '') && <button className="hunt-secondary" type="button" onClick={() => {
            setLongitude(''); setLatitude('')
          }}>Clear pin</button>}
        </div>
        {placing && <Suspense fallback={<p role="status">Loading map…</p>}>
          <HuntMap pins={point ? [{ id: 'draft', title: 'Selected pin', point }] : []}
            onPlace={([lng, lat]) => { setLongitude(String(lng)); setLatitude(String(lat)) }} />
        </Suspense>}
        <div className="hunt-field-grid">
          <label>Pin longitude<input type="number" step="any" min="-180" max="180"
            value={longitude} onChange={(event) => setLongitude(event.target.value)} /></label>
          <label>Pin latitude<input type="number" step="any" min="-90" max="90"
            value={latitude} onChange={(event) => setLatitude(event.target.value)} /></label>
        </div>
      </fieldset>
      <div className="hunt-notes">
        <label htmlFor="hunt-notes">Notes</label>
        <textarea id="hunt-notes" name="notes" defaultValue={initial.notes} maxLength={4000} rows={4} />
      </div>
      <ChargesEditor charges={charges} onChange={setCharges} />
      {failure && <p role="alert">{failure}</p>}
      {saved && <p role="status">Lead saved</p>}
      <div className="hunt-actions">
        <button className="hunt-primary" type="submit" disabled={mutation.isPending || deletion.isPending}>
          {mutation.isPending ? 'Saving…' : 'Save lead'}
        </button>
        {item && <DeleteLeadAction label="Delete lead" disabled={mutation.isPending || deletion.isPending}
          pending={deletion.isPending} error={deletion.error}
          onConfirm={() => deletion.mutate(item.id, { onSuccess: () => navigate('/hunt', { replace: true }) })} />}
      </div>
    </form>
    {item && !item.source_ref && <SharePanel lead={item} owner={owner}/>}
  </section>
}
