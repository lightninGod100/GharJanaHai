import { lazy, Suspense, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation as useRouteLocation, useNavigate, useParams } from 'react-router-dom'
import { ImportCharges } from './ImportCharges'
import { costDetails, CostValue } from '../hunt/LeadCosts'
import type { HuntFields } from '../hunt/data'
import { categories } from '../discover/catalog'
import { compressSource } from './compress'
import { IntakePreview } from '../curation/Preview'
import { deleteSource, downloadSource, extractDraft, finishDraft, listDrafts, loadDraft, reviewCharges,
  saveDraft, sourceNames, uploadSource, type Draft, type DraftListItem, type InputKind, type Review } from './data'
import './import.css'

const HuntMap=lazy(()=>import('../hunt/HuntMap'))
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const margins=['left','top','right','bottom'] as const
const zeroCrop={left:0,top:0,right:0,bottom:0}
const listKey=(owner:string)=>['hunt',owner,'imports'] as const
const draftKey=(owner:string,id:string)=>[...listKey(owner),id] as const

export function useImportSources(owner:string) {
  return useQuery({queryKey:listKey(owner),queryFn:({signal})=>listDrafts(signal),retry:false})
}

export function ImportSources({entries}:{entries:DraftListItem[]}) {
  const drafts = entries.filter(entry => !entry.saved_lead_id)
  if (!drafts?.length) return null
  return <section className="drafts" aria-label="Private import drafts">
    <b className="drafts-lbl">Private import drafts</b>
    <div className="draft-list">{drafts.map(entry => <div className="draft-chip" key={entry.id}>
      <b>{entry.title || sourceNames[entry.input_kind]}</b><span>{entry.status}</span>
      <Link to={`/import/${entry.id}`}>Review →</Link>
    </div>)}</div>
  </section>
}

export function ImportPage({owner,curation=false}:{owner:string;curation?:boolean}) {
  const {id}=useParams()
  const valid=id!==undefined && uuid.test(id)
  const loaded=useQuery({
    queryKey:draftKey(owner,id ?? ''),
    queryFn:({signal})=>loadDraft(id!,signal),enabled:valid,retry:false,
  })
  if (!id) return <Editor key="new" owner={owner} curation={curation}/>
  if (valid && loaded.isPending) return <p role="status">Loading import…</p>
  if (!loaded.data) return <section className="hunt-panel"><h1>Private import unavailable</h1>
    <Link to={curation?'/curator':'/hunt'}>{curation?'Back to curation':'Back to My Hunt'}</Link></section>
  const draft=loaded.data
  return <>
    <Editor key={`${id}:${draft.status}:${draft.revision ?? 0}`} owner={owner} draft={draft} curation={curation}/>
    {curation && <div className="card intake-preview"><IntakePreview owner={owner} draft={draft} key={`${id}:${draft.status}:${draft.revision}`}/></div>}
  </>
}

function statusMessage(status:string|undefined) {
  if (status==='capped') return 'Daily AI limit reached. You can continue manually.'
  if (status==='ambiguous') return 'The AI response timed out. You can continue manually.'
  if (status==='confirmed_failure' || status==='unusable' || status==='preflight_failed' || status==='disabled')
    return 'AI couldn’t read this source. You can continue manually.'
  return ''
}

function readAttempt(draft:string) {
  const key=`gharjanahai:import:${draft}`
  let value=sessionStorage.getItem(key)
  if (!value) { value=crypto.randomUUID();sessionStorage.setItem(key,value) }
  return {key,value}
}

function Editor({owner,draft,curation}:{owner:string;draft?:Draft;curation:boolean}) {
  const queryClient=useQueryClient()
  const navigate=useNavigate()
  const {state}=useRouteLocation()
  const attemptsKey=['hunt',owner,'import-action'] as const
  const working=useIsMutating({mutationKey:attemptsKey})>0
  const [createKey]=useState(()=>crypto.randomUUID())
  const [kind,setKind]=useState<InputKind>(draft?.input_kind ?? 'paste')
  const [text,setText]=useState(draft?.text ?? '')
  const fileInput=useRef<HTMLInputElement>(null)
  const [file,setFile]=useState<File|null>(null)
  const [compressed,setCompressed]=useState<Blob|null>(null)
  const [preview,setPreview]=useState<string|null>(null)
  const [preparing,setPreparing]=useState(false)
  const [crop,setCrop]=useState(zeroCrop)
  const [cropping,setCropping]=useState(false)
  const [locating,setLocating]=useState(false)
  const [locationNotice,setLocationNotice]=useState('')
  const [review,setReview]=useState<Review>(draft?.review ?? {})
  const [longitude,setLongitude]=useState(String(draft?.review.point?.[0] ?? ''))
  const [latitude,setLatitude]=useState(String(draft?.review.point?.[1] ?? ''))
  const [showMap,setShowMap]=useState(false)
  const [notice,setNotice]=useState(state?.notice==='Draft saved' ? 'Draft saved' : '')
  const [failure,setFailure]=useState('')
  const [privateKey,setPrivateKey]=useState(draft?.attachment_key ?? null)

  useEffect(()=> {
    if (!compressed) return
    const url=URL.createObjectURL(compressed)
    setPreview(url)
    return ()=>URL.revokeObjectURL(url)
  },[compressed])

  const point:HuntFields['point']=longitude && latitude && Number.isFinite(Number(longitude)) &&
    Number.isFinite(Number(latitude)) && Math.abs(Number(longitude))<=180 && Math.abs(Number(latitude))<=90
    ? [Number(longitude),Number(latitude)] : null
  const fields={...review,point}
  const editable=!draft?.saved_lead_id
  const persistedNotice=draft?.status==='reviewed' ? 'Draft saved' : statusMessage(draft?.status)

  function setPoint([lng,lat]:[number,number]) { setLongitude(String(lng));setLatitude(String(lat)) }

  function locate() {
    setLocationNotice('')
    if (!navigator.geolocation) { setLocationNotice('Location unavailable. Enter the location manually.');return }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      ({coords})=>{setPoint([Number(coords.longitude.toFixed(6)),Number(coords.latitude.toFixed(6))]);setLocating(false)},
      ()=>{setLocationNotice('Location permission denied or location unavailable. You can still enter it manually.');setLocating(false)},
      {timeout:7000,maximumAge:0},
    )
  }

  async function prepare(source:File,selectedCrop=zeroCrop) {
    setPreparing(true)
    setFailure('')
    try { setCompressed(await compressSource(source,selectedCrop)) }
    catch(error) {
      setCompressed(null)
      setPreview(null)
      setFailure(error instanceof Error ? error.message : 'Could not prepare this image.')
    } finally { setPreparing(false) }
  }

  function chooseFile(event:ChangeEvent<HTMLInputElement>) {
    const source=event.target.files?.[0]
    if (!source) return
    setFile(source)
    setCrop(zeroCrop)
    void prepare(source)
  }

  const action=useMutation({
    mutationKey:attemptsKey,
    mutationFn:async(mode:'ai'|'draft'|'hunt')=>{
      const title=review.title?.trim() ?? ''
      const city=review.city?.trim() ?? ''
      if (mode==='hunt' && (!title || !city)) throw Error('Enter a title and city before saving to My Hunt.')
      if (!point && (longitude || latitude)) throw Error('Enter valid longitude and latitude, or leave both blank.')
      const item=await saveDraft(draft ? {id:draft.id,text,review:fields} : {create_key:createKey,input_kind:kind,text,review:fields})
      let latest=item
      if (file && compressed && kind!=='paste') {
        await uploadSource(item.id,compressed)
        latest=await loadDraft(item.id) ?? item
      }
      queryClient.setQueryData(draftKey(owner,item.id),latest)
      void queryClient.invalidateQueries({queryKey:listKey(owner),exact:true})
      if (mode==='hunt') {
        const id=await finishDraft(item.id,{
          title,city,point,category:review.category ?? 'room',rent_basis:review.rent_basis ?? null,
          charges:reviewCharges(review.charges),notes:review.notes ?? '',visit_date:null,status:'shortlisted',
        })
        await queryClient.invalidateQueries({queryKey:['hunt',owner]})
        navigate(`/hunt/${id}`,{replace:true})
        return
      }
      const draftPath=`${curation?'/curator/intake':'/import'}/${item.id}`
      if (mode==='ai') {
        if (!draft) navigate(draftPath,{replace:true})
        const attempt=readAttempt(item.id)
        const result=await extractDraft(item.id,attempt.value)
        if (result!=='busy' && result!=='dispatching' && result!=='reserved') sessionStorage.removeItem(attempt.key)
        latest=await loadDraft(item.id) ?? item
        queryClient.setQueryData(draftKey(owner,item.id),latest)
        if (statusMessage(result)) setNotice(statusMessage(result))
      } else {
        navigate(draftPath,{replace:true,state:{notice:'Draft saved'}})
        setNotice('Draft saved')
      }
      void queryClient.invalidateQueries({queryKey:listKey(owner),exact:true})
    },
    onError:(error)=>setFailure(error.message),
  })

  async function getSource() {
    if (!privateKey) return
    setFailure('')
    try { setCompressed(await downloadSource(privateKey)) }
    catch(error) { setFailure(error instanceof Error ? error.message : 'Source image unavailable.') }
  }

  async function removeSource() {
    if (!privateKey) return
    setFailure('')
    try {
      if (!await deleteSource(privateKey)) throw Error('Source image unavailable.')
      setPrivateKey(null);setCompressed(null);setPreview(null);setFile(null)
      setNotice('Source image is private and no longer accessible.')
      if (draft) void queryClient.invalidateQueries({queryKey:draftKey(owner,draft.id)})
    } catch(error) { setFailure(error instanceof Error ? error.message : 'Could not remove source image.') }
  }

  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!working && editable) action.mutate('draft')
  }

  const charges=reviewCharges(review.charges)
  const costs=costDetails({charges,rent_basis:review.rent_basis ?? null})
  const tabs: [InputKind,string][]=[['paste','Paste text'],['screenshot','Screenshot'],['board','To-Let photo']]
  const camera=kind==='board'
  const feedback=failure || (working ? 'Updating private draft…' : notice || persistedNotice)
  const sourceDisabled=working || preparing || !editable

  function selectSource(value:InputKind) {
    if (value===kind) return
    setKind(value)
    setFile(null)
    setCompressed(null)
    setPreview(null)
    setCropping(false)
    setLocationNotice('')
  }

  return <>
    <div className="page-head">
      <div><p className="eyebrow">{curation?'Curator intake':'AI Import · Any city'}</p>
        <h1>{curation?'Import a listing':'AI Import'}</h1>
        <p className="sub">Paste a social media post, upload a listing screenshot, or photograph a To-Let board.
          Review the extracted charges before {curation?'preparing the listing for publication.':'saving to My Hunt.'}</p></div>
      <Link className="text-action" to={curation?'/curator':'/hunt'}>{curation?'← Back to curation':'← Back to My Hunt'}</Link>
    </div>
    <div className="grid">
      <section className="card">
        <div className="card-h"><h2>Bring your listing</h2><span className="step-tag">Step 1 · Source</span></div>
        <fieldset className="editor-fields" disabled={sourceDisabled} aria-label="Listing source">
          <div className="tabs" role="tablist" aria-label="Import source type">
            {tabs.map(([value,label])=><button type="button" role="tab" key={value} id={'tab-'+value}
              aria-selected={kind===value} aria-controls="source-pane" tabIndex={kind===value?0:-1} disabled={!!draft && kind!==value}
              onKeyDown={event=>{
                if (draft || !['ArrowRight','ArrowLeft','Home','End'].includes(event.key)) return
                event.preventDefault()
                const index=tabs.findIndex(([tab])=>tab===value)
                const next=event.key==='Home' ? 0 : event.key==='End' ? tabs.length-1 :
                  (index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length
                const button=event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]
                button?.click()
                button?.focus()
              }} onClick={()=>selectSource(value)}>{label}</button>)}
          </div>
          <div id="source-pane" role="tabpanel" aria-labelledby={'tab-'+kind}>
            {kind==='paste' ? <label className="fld">Raw listing text<textarea id="import-text" value={text} maxLength={12000}
              placeholder="Paste a social media post, broker message, or listing notes here…"
              onChange={e=>setText(e.target.value)}/></label> :
              <>
                <div className="dropzone">
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--sienna)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    {camera?<><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3.2"/><path d="M8 5l1.5-2h5L16 5"/></>:
                      <><rect x="5" y="2" width="14" height="20" rx="2"/><path d="M9 6h6M9 10h6M9 14h4"/></>}
                  </svg>
                  <p><strong>{camera?'Upload a To-Let board photo':'Upload a listing screenshot'}</strong><br/>JPG, PNG or WebP</p>
                  <input ref={fileInput} aria-label="Source image" type="file" accept="image/*" capture={camera?'environment':undefined}
                    onChange={chooseFile}/>
                  <button className="btn line sm" type="button" onClick={()=>fileInput.current?.click()}>
                    {camera?'Choose photo':'Choose screenshot'}</button>
                </div>
                {camera && <button className="btn line sm" type="button" disabled={locating} onClick={locate}>Use current location</button>}
                {locationNotice && <p className="notice" role="status">{locationNotice}</p>}
              </>}
          </div>
        </fieldset>
        {preparing && <p role="status">Preparing source image…</p>}
        {preview && <div className="preview-img-box">
          <img src={preview} alt="Compressed source preview"/>
          <div className="preview-img-bar"><span>{file?.name ?? 'Private source image'}</span>
            {file && editable && <button className="btn line sm" type="button" disabled={sourceDisabled}
              aria-expanded={cropping} onClick={()=>setCropping(!cropping)}>{cropping?'Close crop':'Crop image'}</button>}
          </div>
          {cropping && file && <fieldset className="editor-fields crop-controls" disabled={sourceDisabled}>
            <legend>Trim margins (%)</legend><div className="form-grid">{margins.map(side=><label className="fld" key={side}>{side}
              <input type="number" min="0" max="49" value={crop[side]} onChange={e=>setCrop({...crop,[side]:Math.max(0,Math.min(49,e.target.valueAsNumber || 0))})}/>
            </label>)}</div><button className="btn line sm" type="button" onClick={()=>void prepare(file,crop)}>Apply crop</button>
          </fieldset>}
        </div>}
        {privateKey && <div className="private-actions">
          {!preview && <button className="btn line sm" type="button" onClick={()=>void getSource()}>View source image</button>}
          <button className="btn line sm" type="button" disabled={working} onClick={()=>void removeSource()}>Remove source image</button>
        </div>}
        <div className="extract-foot">
          {editable && <button type="button" className="btn dark full" disabled={sourceDisabled || (kind==='paste'?!text.trim():!compressed&&!privateKey)}
            onClick={()=>action.mutate('ai')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/></svg>
            Extract with AI</button>}
          {feedback && <div className={'notice '+(failure || statusMessage(draft?.status) ? 'warn' : 'ok')} role={failure?'alert':'status'}>{feedback}</div>}
          <div className="notice">Source images stay private and expire automatically. AI extraction sends the selected source to OpenAI, where separate retention applies. You can also enter the details manually.</div>
        </div>
      </section>
      <section className="card">
        <div className="card-h"><h2>Review honest charges</h2><span className="step-tag">Step 2 · Review &amp; save</span></div>
        <div className="cost-card">{(['monthly','signing'] as const).map(period=><div key={period}>
          <small>{period==='monthly'?'All-in monthly':'Move-in cash'}</small>
          <b><CostValue total={costs[period]} fallback="Not quoted yet"/>
            {period==='monthly' && costs.monthly.quoted && review.rent_basis && <span className="per">/{review.rent_basis}</span>}</b>
          <em>{costs[period].description || (period==='monthly'?'Enter rent & maintenance below':'1st month + deposit + setup + brokerage')}</em>
        </div>)}</div>
        <form onSubmit={submit}>
          <fieldset className="editor-fields" disabled={working || !editable} aria-label="Review lead">
            <div className="form-grid">
              <label className="fld f-full">Title<input value={review.title ?? ''} maxLength={180} placeholder="e.g. 1 room in 2BHK · Andheri West"
                onChange={e=>setReview({...review,title:e.target.value})}/></label>
              <div className="fld"><label htmlFor="import-city">City</label>
                <input id="import-city" value={review.city ?? ''} maxLength={120} placeholder="Pune, Mumbai, Bengaluru…"
                  onChange={e=>setReview({...review,city:e.target.value})}/>
                <div className="city-chips">{['Pune','Mumbai','Bengaluru','Hyderabad','Delhi NCR','Chennai'].map(city=>
                  <button key={city} type="button" onClick={()=>setReview({...review,city})}>{city}</button>)}</div>
              </div>
              <label className="fld">Locality<input value={review.locality ?? ''} placeholder="e.g. Andheri West"
                onChange={e=>setReview({...review,locality:e.target.value})}/></label>
              <label className="fld">Category<select value={review.category ?? 'room'} onChange={e=>setReview({...review,category:e.target.value as HuntFields['category']})}>
                {Object.entries(categories).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
              <label className="fld">Rent basis<select value={review.rent_basis ?? ''} onChange={e=>setReview({...review,rent_basis:(e.target.value||null) as HuntFields['rent_basis']})}>
                <option value="">Unknown</option><option value="room">Per room</option><option value="flat">Whole flat</option><option value="bed">Per bed</option></select></label>
            </div>
            <details className="extra-fields" open={review.society || review.phone ? true : undefined}><summary>Society and source contact</summary>
              <div className="form-grid"><label className="fld">Society<input value={review.society ?? ''} onChange={e=>setReview({...review,society:e.target.value})}/></label>
                <label className="fld">Phone from source<input value={review.phone ?? ''} onChange={e=>setReview({...review,phone:e.target.value})}/></label></div>
            </details>
        {!!review.uncertainty?.length && <ul>{review.uncertainty.map((message,index)=><li key={index}>{message}</li>)}</ul>}
        {!!review.location_candidates?.length && <div className="hunt-actions">
          {review.location_candidates.map((candidate)=><button className="btn line sm" type="button" key={candidate.name}
            onClick={()=>{setPoint(candidate.point);setReview({...review,city:candidate.city,locality:candidate.name})}}>
            Use {candidate.name} approximate area
          </button>)}
        </div>}
        {!!review.charge_evidence?.length && <details><summary>Source charge evidence</summary>
          <ul>{review.charge_evidence.map((evidence,index)=><li key={index}>{evidence.excerpt}</li>)}</ul>
        </details>}

            <div className="sec-div"><span>All 5 honest charges</span><small>Unmentioned costs stay “Not quoted yet”</small></div>
            <ImportCharges charges={charges} onChange={charges=>setReview({...review,charges})}/>
          </fieldset>
          <div className="pin-box">
            <div className="pin-head"><span>Optional map pin</span>
              <button className="btn line sm" type="button" aria-expanded={showMap} onClick={()=>setShowMap(!showMap)}>{showMap?'Hide map':'Drop pin on map'}</button></div>
            {showMap && <><Suspense fallback={<p role="status">Loading map…</p>}>
              <HuntMap pins={point?[{id:'draft',title:'Proposed pin',point}]:[]} onPlace={editable && !working ? setPoint : undefined}/>
            </Suspense><fieldset className="editor-fields" disabled={!editable || working}>
              <div className="pin-meta form-grid"><label className="fld">Pin latitude<input type="number" min="-90" max="90" step="any" value={latitude} onChange={e=>setLatitude(e.target.value)}/></label>
                <label className="fld">Pin longitude<input type="number" min="-180" max="180" step="any" value={longitude} onChange={e=>setLongitude(e.target.value)}/></label>
                {(longitude || latitude) && <button className="btn line sm" type="button" onClick={()=>{setLatitude('');setLongitude('')}}>Clear pin</button>}
              </div></fieldset></>}
          </div>
          <label className="fld notes">Private notes<textarea disabled={!editable || working} maxLength={4000} value={review.notes ?? ''}
            placeholder="Questions to confirm on call: maintenance split, deposit terms, move-in date…"
            onChange={e=>setReview({...review,notes:e.target.value})}/></label>
          <div className="save-bar">{editable ? <div className="save-acts">
            <button className="btn line" type="submit" disabled={working || preparing}>Save draft</button>
            {!curation && <button className="btn gold" type="button" disabled={working || preparing} onClick={()=>action.mutate('hunt')}>Save to My Hunt</button>}
          </div> : <Link className="btn line" to={'/hunt/'+draft.saved_lead_id}>Open saved lead</Link>}</div>
        </form>
      </section>
    </div>
  </>
}
