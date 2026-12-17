import { lazy, useEffect, useMemo, Suspense, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/session'
import { setIntent } from '../auth/intent'
import { categories, catalogPath } from '../discover/catalog'
import { supabase } from '../supabase'
import { ChargesEditor } from './charges'
import { Comparison } from './Comparison'
import { ImportSources, useImportSources } from '../import/Import'
import { CuratorNav } from '../curation/Queue'
import { SharePanel } from '../curation/Preview'
import { deleteLead, loadHunt, loadLead, saveHunt, statuses, type HuntFields, type HuntItem, type Status } from './data'
import { usePhotos } from '../connect/data'
import { LeadImage, LeadLedger, costDetails } from './LeadCosts'
import { formatMoney } from '../discover/catalog'
import './hunt.css'

const HuntMap = lazy(() => import('./HuntMap'))


function HouseIcon({heart=false}:{heart?:boolean}) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={heart ? 'M12 20.5s-7.5-4.6-9.2-9.3C1.6 7.8 3.8 4.5 7.2 4.5c2 0 3.6 1.1 4.8 2.8 1.2-1.7 2.8-2.8 4.8-2.8 3.4 0 5.6 3.3 4.4 6.7-1.7 4.7-9.2 9.3-9.2 9.3z' : 'M2 19V9l7-5 7 5v10H9V9l6-5 7 5v10'}/>
  </svg>
}

export function HuntAccess({ children }: { children: (owner: string) => ReactNode }) {
  const { user, ready } = useAuth()
  const {pathname} = useLocation()
  const intent = () => setIntent({kind:'hunt', path:pathname})
  return <PrivateHunt key={user?.id ?? 'guest'} owner={user?.id} onSignIn={intent}>
    {!ready ? <p role="status">Checking your session…</p> : user ? children(user.id) :
      <section className="state-card"><div className="state-ico"><HouseIcon heart/></div>
        <p className="eyebrow">Private tracker</p><h1>Sign in to view My Hunt</h1>
        <p>Keep saved Pune listings, imported leads from any city, visit dates, and honest side-by-side cost comparisons in one place.</p>
        <div className="state-acts"><Link className="btn dark" to="/choose" onClick={intent}>Sign in</Link>
          <Link className="btn line" to="/explore">Explore Pune</Link></div></section>}
  </PrivateHunt>
}

function PrivateHunt({ children,owner,onSignIn }: { children: ReactNode;owner?:string;onSignIn:()=>void }) {
  const [menu,setMenu] = useState(false)
  const [failure,setFailure] = useState(false)
  const [busy,setBusy] = useState(false)
  const {pathname} = useLocation()
  const saved = useQuery({queryKey:['hunt',owner,'list'],queryFn:({signal})=>loadHunt(signal),enabled:!!owner,retry:false})
  useEffect(() => {
    if (!menu) return
    function dismiss(e:KeyboardEvent) { if (e.key === 'Escape') setMenu(false) }
    window.addEventListener('keydown',dismiss)
    return () => window.removeEventListener('keydown',dismiss)
  },[menu])
  async function signOut() {
    setBusy(true)
    setFailure(false)
    try {
      const result = await supabase?.auth.signOut({scope:'local'})
      if (result?.error) throw result.error
    } catch { setFailure(true);setBusy(false) }
  }
  const auth = owner ? <button className="sign-btn" disabled={busy} onClick={()=>void signOut()}>Sign out</button> :
    <Link className="sign-btn" to="/choose" onClick={onSignIn}>Sign in</Link>
  const links = <>{([['/explore','Explore'],['/import','AI Import'],['/post','Post a room'],['/requests','Requests'],['/hunt','My Hunt']] as const).map(([path,label]) =>
    <NavLink key={path} className={({isActive})=>isActive ? 'nav-a active' : 'nav-a'} to={path}>{label}</NavLink>)}
    {owner && <CuratorNav owner={owner}/>}</>
  return <div className="hunt-page-root"><header className="hdr"><Link className="brand" to="/"><HouseIcon/>GharJanaHai</Link>
    <nav className="nav" aria-label="Primary">{links}</nav>
    <Link className="hunt-pill" to="/hunt">My Hunt{owner && <b>{saved.data?.length ?? '…'}</b>}</Link>
    {auth}<button className="menu-btn" aria-label="Open menu" aria-expanded={menu} aria-controls="hunt-menu" onClick={()=>setMenu(!menu)}>☰</button></header>
    {menu && <nav id="hunt-menu" className="mob-menu" aria-label="Mobile navigation" onClick={()=>setMenu(false)}>{links}{auth}</nav>}
    <main className={pathname === '/post-search' ? undefined : 'wrap' + (owner && /^\/(?:import|curator\/intake)(?:\/|$)/.test(pathname) ? ' import-page-root' : pathname.startsWith('/hunt') ? '' : ' shared-content')}>
      {failure && <p role="alert">Couldn’t sign out. Try again.</p>}{children}</main></div>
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
    {error && <p role="alert">{error.message}</p>}
  </>
}


export function HuntList({ owner }: { owner: string }) {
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
  const selection = items.filter(item=>selected.includes(item.id))
  const photos = usePhotos(items.flatMap(i=>i.source_ref?.kind==='vacancy' ? [i.source_ref.id] : []))
  const photoFor = (i:HuntItem)=>i.source_ref ? photos.data?.[i.source_ref.id]?.thumbnail_key : undefined
  const pins = useMemo(() => visible.flatMap(item=>{
    if (!item.point) return []
    const cost = costDetails(item).monthly
    return [{id:item.id,title:item.title,point:item.point, precision:item.snapshot?.precision,
      label:cost.quoted ? (cost.complete ? '' : 'Known ') + formatMoney(cost.amount) : 'Rent on inquiry'}]
  }), [visible])
  return <>
    <div className="page-head"><div><p className="eyebrow">Private tracker</p><h1>My Hunt</h1>
      <p className="sub">{items.length ? items.length + ' saved ' + (items.length===1 ? 'lead' : 'leads') + ' across ' +
        [...new Set(items.map(i=>i.city))].join(' & ') + ' · ' + items.filter(i=>i.status==='visit_scheduled').length + ' visits scheduled' :
        'Import from any city or save from Explore Pune.'}</p></div>
      <div className="head-acts"><Link className="btn line" to="/hunt/new">+ Add manual lead</Link>
        <Link className="btn gold" to="/import"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>Import a lead</Link></div></div>
    <ImportSources entries={imports.data ?? []}/>
    {leads.isPending && <p role="status">Loading your saved places…</p>}
    {leads.error && <div role="alert">{leads.error.message} <button className="btn line sm" onClick={()=>void leads.refetch()}>Try again</button></div>}
    {leads.isSuccess && <><div className="bar"><div className="pills" role="group" aria-label="Filter by hunt status">
      {Object.entries({'':'All',...statuses}).map(([key,label])=><button className="pill" key={key} aria-pressed={key===filter} onClick={()=>setFilter(key)}>
        {label} <span>{key ? items.filter(i=>i.status===key).length : items.length}</span></button>)}</div>
      <div className="bar-right"><button className="btn line sm map-toggle" aria-pressed={showMap} onClick={()=>setShowMap(!showMap)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.2"/></svg>
        {showMap ? 'Hide' : 'Show'} lead map</button>
        <button className="btn dark sm" disabled={selection.length<2} onClick={()=>setComparing(true)}>Compare ({selection.length})</button></div></div>
      {showMap && <section className="map-panel"><div className="map-bar"><b>Saved leads on map · {pins.length}</b>
        <div className="map-legend"><span><i className="dot-ex"/>Exact society</span><span><i className="dot-ap"/>Approx. area</span></div></div>
        {pins.length ? <Suspense fallback={<p role="status">Loading map…</p>}><HuntMap pins={pins}/></Suspense> :
          <p className="sub">No leads with coordinates in this view.</p>}</section>}
      {!visible.length && <section className="state-card"><div className="state-ico"><HouseIcon/></div>
        <h2>{items.length ? 'No leads in this status' : 'Your hunt list is empty'}</h2>
        <p>{items.length ? 'Switch back to All to see your saved leads.' : 'Save homes from Explore Pune, import a social listing from any city, or add a manual lead to compare monthly and move-in costs.'}</p>
        <div className="state-acts">{items.length ? <button className="btn dark" onClick={()=>setFilter('')}>Show all leads</button> :
          <><Link className="btn gold" to="/import">Import a lead</Link><Link className="btn dark" to="/hunt/new">Add manual lead</Link></>}</div></section>}
      {statusChange.error && <p role="alert">{statusChange.error.message}</p>}
      <div className="leads">{visible.map(item=>{
        const sourceImport = imports.data?.find(entry => entry.saved_lead_id === item.id)
        const checked = selected.includes(item.id)
        const exact = item.snapshot?.precision === 'exact_society'
        return <article id={'lead-'+item.id} key={item.id} className={'lead'+(checked?' selected':'')+(item.source_ref?.kind==='place'?' is-dir':'')}>
          <div className="thumb"><LeadImage photo={photoFor(item)} caption={item.source_ref?.kind==='place'?'Directory PG':'No photo'}/>
            <span className="cat-tag">{categories[item.category]}</span><span className={'prec-tag'+(exact?'':' approx')}><i/>
              {!item.point?'No pin':exact?'Exact society':item.snapshot?'Approx. area':'Private pin'}</span></div>
          <div className="lbody"><div className="ltop"><div><div className="lmeta"><span className="loc">{[item.city,item.snapshot?.locality].filter(Boolean).join(' · ')}</span>
            <span className="origin">{item.source_ref ? 'Saved from Explore' : sourceImport ? 'Imported lead' : 'Private lead'}</span></div>
            <h2 className="ltitle"><Link to={'/hunt/'+item.id}>{item.title}</Link></h2></div>
            <label className={'cmp-check'+(checked?' checked':'')}><input type="checkbox" checked={checked} aria-label={'Select '+item.title}
              onChange={()=>setSelected(ids=>checked ? ids.filter(id=>id!==item.id) : [...ids,item.id])}/> Compare</label></div>
            <LeadLedger fields={item}/>
            <div className="notes-row"><p>{item.notes || 'No private notes yet.'}</p>{item.visit_date && <time className="visit-chip" dateTime={item.visit_date}>Visit · {item.visit_date}</time>}</div>
            <div className="lfoot"><div className="status-wrap"><select className="status-sel" data-st={item.status} aria-label={'Status for '+item.title}
              disabled={statusChange.isPending || deletion.isPending} value={item.status} onChange={e=>statusChange.mutate({id:item.id,status:e.target.value as Status})}>
              {Object.entries(statuses).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select>
              {sourceImport && <Link className="src-link" to={'/import/'+sourceImport.id}>Import source ↗</Link>}
              {item.source_ref && <Link className="src-link" to={catalogPath(item.source_ref)}>Original listing ↗</Link>}</div>
              <div className="card-acts"><Link className="btn line sm" to={'/hunt/'+item.id}>Edit</Link>
                <DeleteLeadAction label="Delete" disabled={deletion.isPending || statusChange.isPending} pending={deletion.isPending && deletion.variables===item.id}
                  error={deletion.variables===item.id ? deletion.error : null} onConfirm={()=>deletion.mutate(item.id)}/></div></div></div>
        </article>
      })}</div></>}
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
  if (valid && item.isPending) return <p role="status">Loading private lead…</p>
  if (item.isError) return <div role="alert"><p>{item.error.message}</p>
    <button className="btn line" type="button" onClick={() => void item.refetch()}>Try again</button></div>
  if (!item.data) return <><h1>Private lead isn’t available</h1><Link to="/hunt">Back to My Hunt</Link></>
  return <LeadForm key={item.data.id} owner={owner} item={item.data} />
}

function LeadForm({ owner, item }: { owner: string; item?: HuntItem }) {
  const initial = item ?? fresh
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
      setFailure(error instanceof Error ? error.message : 'Couldn’t save your lead. Try again.')
    }
  }

  return <section className="editor">
    <div className="m-head"><div><p className="eyebrow">Private tracker</p><h1 className="editor-title">{item ? item.title : 'Add manual lead'}</h1></div><Link className="xbtn" aria-label="Back to My Hunt" to="/hunt">×</Link></div>
    {item?.source_ref && item.snapshot && <p>Saved from <Link to={catalogPath(item.source_ref)}>{item.snapshot.title}</Link>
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
        {placing && <Suspense fallback={<p role="status">Loading map…</p>}>
          <HuntMap pins={point ? [{ id: 'draft', title: 'Selected pin', point }] : []}
            onPlace={([lng, lat]) => { setLongitude(String(lng)); setLatitude(String(lat)) }} />
        </Suspense>}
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
      {failure && <p role="alert">{failure}</p>}
      {saved && <p role="status">Lead saved</p>}
      <div className="m-foot"><Link className="btn line" to="/hunt">Cancel</Link>
        <button className="btn dark" type="submit" disabled={mutation.isPending || deletion.isPending}>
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
