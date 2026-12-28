import { ErrorState } from '../components/ui/ErrorState'
import { formatListingTitle } from '../listingLayout'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { lazyMap } from '../components/lazyMap'
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Bone, LoadingStatus, Repeat } from '../components/Skeleton'
import { Navbar } from '../components/Navbar'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/session'
import { protectedIntent, type Intent } from '../auth/intent'
import { useRequireSignIn } from '../auth/useSignIn'
import { categories, catalogPath } from '../discover/catalog'
import { ListingDetail } from '../discover/ListingDetail'
import { supabase } from '../supabase'
import { ChargesEditor } from './charges'
import { Comparison } from './Comparison'
import { ManualLeadModal } from './ManualLeadModal'
import { ImportSources, useImportSources } from '../import/Import'
import { SharePanel } from '../curation/Preview'
import { deleteLead, isExpiredListing, loadHunt, loadLead, saveHunt, statuses, type HuntFields, type HuntItem, type Status } from './data'
import { usePhotos } from '../connect/data'
import { LeadImage, LeadLedger, costDetails } from './LeadCosts'
import { formatMoney } from '../discover/catalog'
import './hunt.css'

const MAX_COMPARE = 4

const HuntMap = lazyMap(() => import('./HuntMap'), <p role="status">Loading map…</p>)


function HouseIcon({heart=false}:{heart?:boolean}) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={heart ? 'M12 20.5s-7.5-4.6-9.2-9.3C1.6 7.8 3.8 4.5 7.2 4.5c2 0 3.6 1.1 4.8 2.8 1.2-1.7 2.8-2.8 4.8-2.8 3.4 0 5.6 3.3 4.4 6.7-1.7 4.7-9.2 9.3-9.2 9.3z' : 'M2 19V9l7-5 7 5v10H9V9l6-5 7 5v10'}/>
  </svg>
}

export function HuntAccess({ children }: { children: (owner: string) => ReactNode }) {
  const { user, ready } = useAuth()
  const location = useLocation()
  const { pathname, search, hash } = location
  const isAccount = pathname === '/account'
  const isHunt = pathname.startsWith('/hunt')
  const isHuntList = pathname === '/hunt' || pathname === '/hunt/new'
  const intent = protectedIntent(pathname + search + hash)
  useRequireSignIn(intent)
  return <PrivateHunt key={user?.id ?? 'guest'} owner={user?.id} signInIntent={intent}>
    {!ready ? isHuntList ? <>
      <div className="page-head"><div><p className="eyebrow">Private tracker</p><h1>My Hunt</h1></div></div>
      <HuntPending />
    </> : <LoadingStatus>Checking your session…</LoadingStatus> : user ? children(user.id) :
      <ErrorState size="page" kind="access" illustration="key"
        title={isAccount ? <>Sign in to view <em>your account</em></> : isHunt ? <>Sign in to view <em>My Hunt</em></> : <>Sign in to <em>continue</em></>}
        description={isAccount ? 'Manage your profile, preferences, and activity.' :
          isHunt ? 'Keep saved Pune listings, imported listings from any city, visit dates, and honest side-by-side cost comparisons in one place.' :
          'Use your account to access this feature.'}
        primary={{ label: 'Sign in', to: '/choose', state: { background: location, intent } }}
        secondary={{ label: 'Explore Pune', to: '/explore' }} />}
  </PrivateHunt>
}

function PrivateHunt({ children,owner,signInIntent }: { children: ReactNode;owner?:string;signInIntent: Intent }) {
  const {pathname} = useLocation()
  const isImport = /^\/(?:import|curator\/intake)(?:\/|$)/.test(pathname)
  const fullWidth = owner && (pathname === '/account' || pathname === '/post-search' || pathname === '/post' || isImport)
  return <div className="hunt-page-root"><Navbar surface="app" signInIntent={signInIntent} />
    <main className={fullWidth ? undefined : pathname.startsWith('/hunt') ? 'wrap' : 'wrap shared-content'}>
      {children}</main></div>
}


function DeleteLeadAction({ label, disabled, pending, error, onConfirm }: {
  label: string
  disabled: boolean
  pending: boolean
  error: Error | null
  onConfirm: () => void
}) {
  const [confirming, setConfirming] = useState(false)

  if (!confirming) return <button className="btn line sm" type="button" disabled={disabled}
    onClick={() => setConfirming(true)}>{label}</button>

  return <>
    <button className="btn danger sm" type="button" disabled={disabled} onClick={onConfirm}>
      {pending ? 'Deleting…' : 'Confirm delete'}
    </button>
    <button className="btn line sm" type="button" disabled={pending} onClick={() => setConfirming(false)}>Cancel</button>
    {error && <ErrorState size="inline" kind="inline" title={error.message} />}
  </>
}


function HuntPending() {
  return <>
    <LoadingStatus>Loading your saved places…</LoadingStatus>
    <div aria-busy="true">
      <div className="bar skel-wave" aria-hidden="true"><div className="pills">
        <Repeat n={5}><span className="pill"><Bone w="54px" kind="pill" /></span></Repeat>
      </div><div className="bar-right"><span className="btn line sm"><Bone w="90px" /></span></div></div>
      <div className="leads"><Repeat n={3}><div className="lead skel-wave" aria-hidden="true">
        <div className="thumb skel-fill" />
        <div className="lbody"><div className="ltop"><div>
          <div className="lmeta"><Bone w="100px" /></div><h2 className="ltitle"><Bone w="min(100%, 210px)" /></h2>
        </div><span className="cmp-check"><Bone w="42px" /></span></div>
          <div className="ledger"><Repeat n={2}><div><small><Bone w="90px" /></small>
            <b><Bone w="72px" /></b><em><Bone w="65%" /></em></div></Repeat></div>
          <div className="notes-row"><p><Bone w="170px" /></p></div>
          <div className="lfoot"><span className="btn line sm"><Bone w="62px" /></span></div>
        </div>
      </div></Repeat></div>
    </div>
  </>
}

export function HuntList({ owner, initialAddOpen = false }: { owner: string; initialAddOpen?: boolean }) {
  const [addingManual, setAddingManual] = useState(false)
  const [activeLead, setActiveLead] = useState<HuntItem | null>(null)
  const source = activeLead?.source_ref
  const manualLead = source ? null : activeLead
  const navigate = useNavigate()
  function closeManual() {
    setAddingManual(false)
    setActiveLead(null)
    if (initialAddOpen) void navigate('/hunt', { replace: true })
  }
  const [selected,setSelected] = useState<string[]>([])
  const [comparing,setComparing] = useState(false)
  const [filter,setFilter] = useState('')
  const [showMap,setShowMap] = useState(false)
  const cache = useQueryClient()
  const refresh = () => cache.invalidateQueries({queryKey:['hunt',owner]})
  const deletion = useMutation({mutationFn:deleteLead,onSuccess:(_,id)=>{
    setSelected(ids=>ids.filter(key=>key!==id))
    return refresh()
  }})
  const statusChange = useMutation({mutationFn:saveHunt,onSuccess:refresh})
  const leads = useQuery({queryKey:['hunt',owner,'list'],queryFn:({signal})=>loadHunt(signal),retry:false})
  const imports = useImportSources(owner)
  const items = leads.data ?? []
  const visible = useMemo(() => (leads.data ?? []).filter(item => !filter || item.status === filter), [leads.data, filter])
  const selection = items.filter(item=>selected.includes(item.id)).slice(0, MAX_COMPARE)
  const atCompareLimit = selection.length >= MAX_COMPARE
  const compareHint = atCompareLimit
    ? `Compare limit reached (${MAX_COMPARE} of ${MAX_COMPARE} selected) — uncheck a listing to swap another in, or click Compare.`
    : selection.length === 1
      ? `1 of ${MAX_COMPARE} selected for compare — pick at least 1 more listing (up to ${MAX_COMPARE}).`
      : `${selection.length} of ${MAX_COMPARE} selected — click Compare or pick up to ${MAX_COMPARE - selection.length} more.`

  function toggleCompare(id: string) {
    setSelected(ids => {
      if (ids.includes(id)) return ids.filter(selectedId => selectedId !== id)
      const current = ids.filter(selectedId => items.some(item => item.id === selectedId))
      return current.length < MAX_COMPARE ? [...current, id] : current
    })
  }
  const photos = usePhotos(items.flatMap(i=>i.source_ref?.kind==='vacancy' && !isExpiredListing(i) ? [i.source_ref.id] : []))
  const photoFor = (i:HuntItem)=>i.source_ref && !isExpiredListing(i) ? photos.data?.[i.source_ref.id]?.thumbnail_key : undefined
  const openLead = (item: HuntItem) => {
    if (isExpiredListing(item)) void navigate('/hunt/' + item.id)
    else setActiveLead(item)
  }
  const pins = useMemo(() => visible.flatMap(item=>{
    if (!item.point) return []
    const cost = costDetails(item).monthly
    return [{id:item.id,title:item.title,point:item.point, precision:item.snapshot?.precision,
      label:cost.quoted ? (cost.complete ? '' : 'Known ') + formatMoney(cost.amount) : 'Rent on inquiry'}]
  }), [visible])
  return <>
    <div className="page-head"><div><p className="eyebrow">Private tracker</p><h1>My Hunt</h1>
      <p className="sub">{items.length ? items.length + ' saved ' + (items.length===1 ? 'listing' : 'listings') + ' across ' +
        [...new Set(items.map(i=>i.city))].join(' & ') + ' · ' + items.filter(i=>i.status==='visit_scheduled').length + ' visits scheduled' :
        'Import from any city or save from Explore Pune.'}</p></div>
      <div className="head-acts"><button className="btn line" type="button" onClick={() => setAddingManual(true)}>+ Add manual listing</button>
        <Link className="btn gold" to="/import"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>Import a listing</Link></div></div>
    <ImportSources entries={imports.data ?? []}/>
    {leads.isPending && <HuntPending />}
    {leads.isError && <ErrorState size={leads.data ? 'inline' : 'panel'} kind="load"
      title={leads.data ? 'Could not refresh My Hunt.' : 'Could not load My Hunt.'}
      description={leads.data ? 'Showing your last loaded listings.' : undefined}
      onRetry={() => void leads.refetch()} retrying={leads.isFetching} />}
    {leads.data && <><div className="bar"><div className="pills" role="group" aria-label="Filter by hunt status">
      {Object.entries({'':'All',...statuses}).map(([key,label])=><button className="pill" key={key} aria-pressed={key===filter} onClick={()=>setFilter(key)}>
        {label} <span>{key ? items.filter(i=>i.status===key).length : items.length}</span></button>)}</div>
      <div className="bar-right"><button className="btn line sm map-toggle" aria-pressed={showMap} onClick={()=>setShowMap(!showMap)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.2"/></svg>
        {showMap ? 'Hide' : 'Show'} listing map</button>
        <button className="btn dark sm" disabled={selection.length < 2} onClick={() => setComparing(true)}
          title={selection.length < 2 ? 'Select 2 to 4 listings to compare side by side' : 'Compare selected listings side by side'}>
          Compare ({selection.length}/{MAX_COMPARE})
        </button></div></div>
      {selection.length > 0 && <div className={'cmp-note' + (atCompareLimit ? ' at-limit' : '')} role="status">
        <span>{compareHint}</span>
        <button className="cmp-clear" type="button" onClick={() => setSelected([])}>Clear</button>
      </div>}
      {showMap && <section className="map-panel"><div className="map-bar"><b>Saved listings on map · {pins.length}</b>
        <div className="map-legend"><span><i className="dot-ex"/>Exact society</span><span><i className="dot-ap"/>Approx. area</span></div></div>
        {pins.length ? <ErrorBoundary variant="inline" message="Map couldn't load right now."><HuntMap pins={pins}/></ErrorBoundary> :
          <p className="sub">No listings with coordinates in this view.</p>}</section>}
      {!visible.length && <section className="state-card"><div className="state-ico"><HouseIcon/></div>
        <h2>{items.length ? 'No listings in this status' : 'Your hunt list is empty'}</h2>
        <p>{items.length ? 'Switch back to All to see your saved listings.' : 'Save homes from Explore Pune, import a social listing from any city, or add a manual listing to compare monthly and move-in costs.'}</p>
        <div className="state-acts">{items.length ? <button className="btn dark" onClick={()=>setFilter('')}>Show all listings</button> :
          <><Link className="btn gold" to="/import">Import a listing</Link><button className="btn dark" type="button" onClick={() => setAddingManual(true)}>Add manual listing</button></>}</div></section>}
      {statusChange.error && <ErrorState size="inline" kind="inline" title={statusChange.error.message} />}
      <div className="leads">{visible.map(item=>{
        const sourceImport = imports.data?.find(entry => entry.saved_lead_id === item.id)
        const checked = selected.includes(item.id)
        const disableCompare = !checked && atCompareLimit
        const compareTitle = disableCompare ? `You can compare up to ${MAX_COMPARE} listings at once — uncheck one to swap` : undefined
        const exact = item.snapshot?.precision === 'exact_society'
        const expired = isExpiredListing(item)
        return <article id={'lead-'+item.id} key={item.id} className={'lead'+(checked?' selected':'')+(item.source_ref?.kind==='place'?' is-dir':'')}>
          <div className="thumb"><LeadImage photo={photoFor(item)} caption={item.source_ref?.kind==='place'?'Directory PG':'No photo'}/>
            <span className="cat-tag">{categories[item.category]}</span><span className={'prec-tag'+(exact?'':' approx')}><i/>
              {!item.point?'No pin':exact?'Exact society':item.snapshot?'Approx. area':'Private pin'}</span></div>
          <div className="lbody"><div className="ltop"><div><div className="lmeta"><span className="loc">{[item.city,item.snapshot?.locality].filter(Boolean).join(' · ')}</span>
            <span className="origin">{item.source_ref ? 'Saved from Explore' : sourceImport ? 'Imported listing' : 'Private listing'}</span>
            {expired && <span className="expired-badge">Expired</span>}</div>
            <h2 className="ltitle"><button type="button" onClick={() => openLead(item)}>{formatListingTitle(item.title)}</button></h2></div>
            <label className={'cmp-check' + (checked ? ' checked' : '') + (disableCompare ? ' disabled' : '')}
              title={compareTitle}>
              <input type="checkbox" checked={checked} disabled={disableCompare} title={compareTitle} aria-label={'Select '+formatListingTitle(item.title)}
                onChange={() => toggleCompare(item.id)}/> {disableCompare ? `Max ${MAX_COMPARE}` : 'Compare'}
            </label></div>
            <LeadLedger fields={item}/>
            <div className="notes-row"><p>{item.notes || 'No private notes yet.'}</p>{item.visit_date && <time className="visit-chip" dateTime={item.visit_date}>Visit · {item.visit_date}</time>}</div>
            <div className="lfoot"><div className="status-wrap"><select className="status-sel" data-st={item.status} aria-label={'Status for '+formatListingTitle(item.title)}
              disabled={statusChange.isPending || deletion.isPending} value={item.status} onChange={e=>statusChange.mutate({id:item.id,status:e.target.value as Status})}>
              {Object.entries(statuses).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select>
              {sourceImport && <Link className="src-link" to={'/import/'+sourceImport.id}>Import source ↗</Link>}
              {item.source_ref && !expired && <Link className="src-link" to={catalogPath(item.source_ref)}>Original listing ↗</Link>}</div>
              <div className="card-acts"><button className="btn line sm" type="button" onClick={() => openLead(item)}>
                {item.source_ref ? 'View listing' : 'Edit'}</button>
                <DeleteLeadAction label="Delete" disabled={deletion.isPending || statusChange.isPending} pending={deletion.isPending && deletion.variables===item.id}
                  error={deletion.variables===item.id ? deletion.error : null} onConfirm={()=>deletion.mutate(item.id)}/></div></div></div>
        </article>
      })}</div></>}
    <ManualLeadModal owner={owner} item={manualLead} open={addingManual || initialAddOpen || !!manualLead}
      onClose={closeManual} onSaved={() => { if (!manualLead) setFilter(''); closeManual() }} />
    {source && <ListingDetail kind={source.kind} modalId={source.id} onClose={() => setActiveLead(null)} />}
    {comparing && selection.length>=2 && <Comparison items={selection} photoFor={photoFor} onClose={()=>setComparing(false)} onClear={()=>{setSelected([]);setComparing(false)}}/>}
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
  if (valid && item.isPending) return <p role="status">Loading private listing…</p>
  const back = { label: 'Back to My Hunt', to: '/hunt' }
  const retry = () => void item.refetch()
  if (item.isError && !item.data) return <ErrorState size="page" kind="load" title="Could not load this private listing."
    onRetry={retry} retrying={item.isFetching} secondary={back} />
  if (!item.data) return <ErrorState size="page" kind="missing" title="Private listing isn’t available" primary={back} />
  return <>
    {item.isError && <ErrorState size="inline" kind="load" title="Could not refresh this private listing."
      description="Showing the last loaded listing. Your edits are still here." onRetry={retry} retrying={item.isFetching} />}
    <LeadForm key={item.data.id} owner={owner} item={item.data} />
  </>
}

function LeadForm({ owner, item }: { owner: string; item?: HuntItem }) {
  const initial = item ?? fresh
  const expired = !!item && isExpiredListing(item)
  const [createKey] = useState(() => crypto.randomUUID())
  const [longitude, setLongitude] = useState(String(initial.point?.[0] ?? ''))
  const [latitude, setLatitude] = useState(String(initial.point?.[1] ?? ''))
  const [basis,setBasis] = useState(initial.rent_basis)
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
      setFailure(error instanceof Error ? error.message : 'Couldn’t save your listing. Try again.')
    }
  }

  return <section className="editor">
    <div className="m-head"><div><p className="eyebrow">Private tracker</p><h1 className="editor-title">{item ? formatListingTitle(item.title) : 'Add manual listing'}</h1></div><Link className="xbtn" aria-label="Back to My Hunt" to="/hunt">×</Link></div>
    {expired && <span className="expired-badge">Expired</span>}
    {item?.source_ref && item.snapshot && <p>Saved from {expired ? formatListingTitle(item.snapshot.title) : <Link to={catalogPath(item.source_ref)}>{formatListingTitle(item.snapshot.title)}</Link>}
      {' · '}{item.snapshot.locality}{item.snapshot.is_demo ? ' · Demo listing' : ''}</p>}
    <form className="m-body" onSubmit={(event) => void save(event)}>
      <LeadLedger fields={{charges,rent_basis:basis}} live/>
      <div className="form-grid grid2">
        <label className="fld f-full">Title<input name="title" defaultValue={initial.title} required maxLength={180} /></label>
        <label className="fld">City<input name="city" defaultValue={initial.city} required maxLength={120} /></label>
        <label className="fld">Listing type<select name="category" defaultValue={initial.category}>
          {Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label className="fld">Status<select name="status" defaultValue={initial.status}>
          {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label className="fld">Visit date<input type="date" name="visit_date" defaultValue={initial.visit_date ?? ''} /></label>
        <label className="fld">Rent basis<select name="rent_basis" value={basis ?? ''} onChange={e=>setBasis((e.target.value || null) as HuntFields['rent_basis'])}>
          <option value="">Unknown</option><option value="bed">Per bed</option>
          <option value="room">Per room</option><option value="flat">Whole flat</option>
        </select></label>
      </div>
      <fieldset>
        <legend>Map pin</legend>
        <div className="hunt-actions">
          {!point && <span>No pin</span>}
          <button className="btn line" type="button" onClick={() => setPlacing(!placing)}>{placing ? 'Close map' : 'Choose on map'}</button>
          {(longitude !== '' || latitude !== '') && <button className="btn line" type="button" onClick={() => {
            setLongitude(''); setLatitude('')
          }}>Clear pin</button>}
        </div>
        {placing && <ErrorBoundary variant="inline" message="Map couldn't load right now.">
          <HuntMap pins={point ? [{ id: 'draft', title: 'Selected pin', point }] : []}
            onPlace={([lng, lat]) => { setLongitude(String(lng)); setLatitude(String(lat)) }} />
        </ErrorBoundary>}
        <div className="form-grid grid2">
          <label className="fld">Pin longitude<input type="number" step="any" min="-180" max="180"
            value={longitude} onChange={(event) => setLongitude(event.target.value)} /></label>
          <label className="fld">Pin latitude<input type="number" step="any" min="-90" max="90"
            value={latitude} onChange={(event) => setLatitude(event.target.value)} /></label>
        </div>
      </fieldset>
      <div className="fld">
        <label htmlFor="hunt-notes">Notes</label>
        <textarea id="hunt-notes" name="notes" defaultValue={initial.notes} maxLength={4000} rows={4} />
      </div>
      <ChargesEditor charges={charges} onChange={setCharges} />
      {failure && <ErrorState size="inline" kind="inline" title={failure} />}
      {saved && <p role="status">Listing saved</p>}
      <div className="m-foot"><Link className="btn line" to="/hunt">Cancel</Link>
        <button className="btn dark" type="submit" disabled={mutation.isPending || deletion.isPending}>
          {mutation.isPending ? 'Saving…' : 'Save listing'}
        </button>
        {item && <DeleteLeadAction label="Delete listing" disabled={mutation.isPending || deletion.isPending}
          pending={deletion.isPending} error={deletion.error}
          onConfirm={() => deletion.mutate(item.id, { onSuccess: () => navigate('/hunt', { replace: true }) })} />}
      </div>
    </form>
    {item && !item.source_ref && <SharePanel lead={item} owner={owner}/>}
  </section>
}
