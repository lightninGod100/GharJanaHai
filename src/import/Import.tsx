import { lazy, Suspense, useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation as useRouteLocation, useNavigate, useParams } from 'react-router-dom'
import { ChargesEditor } from '../hunt/charges'
import type { HuntFields } from '../hunt/data'
import { categories } from '../discover/catalog'
import { compressSource } from './compress'
import { IntakePreview } from '../curation/Preview'
import { deleteSource, downloadSource, extractDraft, finishDraft, listDrafts, loadDraft, reviewCharges,
  saveDraft, sourceNames, uploadSource, type Draft, type InputKind, type Review } from './data'
import './import.css'

const HuntMap=lazy(()=>import('../hunt/HuntMap'))
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const margins=['left','top','right','bottom'] as const
const zeroCrop={left:0,top:0,right:0,bottom:0}
const listKey=(owner:string)=>['hunt',owner,'imports'] as const
const draftKey=(owner:string,id:string)=>[...listKey(owner),id] as const

export function ImportSources({owner}:{owner:string}) {
  const list=useQuery({queryKey:listKey(owner),queryFn:({signal})=>listDrafts(signal),retry:false})
  if (!list.data?.length) return null
  return <section className="hunt-panel import-sources">
    <h2>Private imports</h2>
    <ul>{list.data.map((entry)=><li key={entry.id}><Link to={`/import/${entry.id}`}>
      {entry.title || sourceNames[entry.input_kind]}{entry.saved_lead_id ? ' · Saved' : ' · Draft'}
    </Link></li>)}</ul>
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
    <Link to="/hunt">Back to My Hunt</Link></section>
  const draft=loaded.data
  return <>
    <Editor key={`${id}:${draft.status}:${draft.revision ?? 0}`} owner={owner} draft={draft} curation={curation}/>
    {curation && <IntakePreview owner={owner} draft={draft} key={`${id}:${draft.status}:${draft.revision}`}/>}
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

  function useLocation() {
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
        const title=review.title?.trim()
        const city=review.city?.trim()
        if (!title || !city) { navigate(`/import/${item.id}`,{replace:true});throw Error('Enter a title and city before saving to My Hunt.') }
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

  return <section className="hunt-panel import-editor">
    <Link to={curation?'/curator':'/hunt'}>{curation?'← Back to curation':'← Back to My Hunt'}</Link>
    <div className="hunt-title"><h1>{curation?'Curator source intake':'Import a lead'}</h1><span className="hunt-private">Private</span></div>
    <form className="hunt-form" onSubmit={submit}>
      <fieldset disabled={working || !editable}>
        <legend>Source</legend>
        <div className="import-kinds">
          {Object.entries(sourceNames).map(([value,label])=><label key={value}>
            <input type="radio" checked={kind===value} disabled={!!draft && kind!==value} name="inputKind" value={value}
              onChange={()=>setKind(value as InputKind)} />{label}
          </label>)}
        </div>
        {kind==='paste' ? <div className="hunt-notes"><label htmlFor="import-text">Listing text</label>
          <textarea id="import-text" value={text} maxLength={12000} onChange={(e)=>setText(e.target.value)} rows={4}/></div>
        : <>
          <label>Source image<input className="source-file" type="file" accept="image/*"
            capture={kind==='board' ? 'environment' : undefined} onChange={chooseFile} /></label>
          {kind==='board' && <button className="hunt-secondary" type="button" disabled={locating} onClick={useLocation}>Use device location</button>}
          {locationNotice && <p role="status">{locationNotice}</p>}
        </>}
      </fieldset>
      {preparing && <p role="status">Preparing source image…</p>}
      {preview && <img className="compressed-preview" src={preview} alt="Compressed source preview"/>}
      {!!file && preview && editable && <button className="hunt-secondary" type="button" onClick={()=>setCropping(!cropping)}>{cropping?'Close crop':'Crop image'}</button>}
      {crop && cropping && file && <fieldset disabled={preparing || working}>
        <legend>Trim margins (%)</legend>
        <div className="hunt-field-grid">{margins.map((side)=><label key={side}>{side}
          <input type="number" min="0" max="49" value={crop[side]} onChange={(e)=>setCrop({...crop,[side]:Math.max(0,Math.min(49,e.target.valueAsNumber || 0))})}/>
        </label>)}</div>
        <button className="hunt-secondary" type="button" onClick={()=>void prepare(file,crop)}>Apply crop</button>
      </fieldset>}
      {!!privateKey && <div className="hunt-actions">
        {!preview && <button className="hunt-secondary" type="button" onClick={()=>void getSource()}>View source image</button>}
        <button className="hunt-secondary" type="button" disabled={working} onClick={()=>void removeSource()}>Remove source image</button>
      </div>}
      {editable && <div className="hunt-actions">
        <button className="hunt-primary" type="button" disabled={working||preparing||(kind==='paste'?!text.trim():!compressed&&!privateKey)}
          onClick={()=>action.mutate('ai')}>Review with AI</button>
        <span>AI processing sends the selected source to OpenAI. Separate provider retention applies.</span>
      </div>}
      {working && <p role="status">Updating private draft…</p>}
      {(notice || persistedNotice) && <p role="status">{notice || persistedNotice}</p>}
      {failure && <p role="alert">{failure}</p>}
      <fieldset disabled={working || !editable}>
        <legend>Review lead</legend>
        <div className="hunt-field-grid">
          <label>Title<input maxLength={180} value={review.title ?? ''} onChange={(e)=>setReview({...review,title:e.target.value})}/></label>
          <label>City<input maxLength={120} value={review.city ?? ''} onChange={(e)=>setReview({...review,city:e.target.value})}/></label>
          <div className="import-field"><label htmlFor="import-kind">Listing type</label>
            <select id="import-kind" value={review.category ?? 'room'} onChange={(e)=>setReview({...review,category:e.target.value as HuntFields['category']})}>
              {Object.entries(categories).map(([value,label])=><option key={value} value={value}>{label}</option>)}
            </select></div>
          <div className="import-field"><label htmlFor="import-basis">Rent basis</label>
            <select id="import-basis" value={review.rent_basis ?? ''} onChange={(e)=>setReview({...review,rent_basis:(e.target.value||null) as HuntFields['rent_basis']})}>
              <option value="">Unknown</option><option value="room">Per room</option><option value="bed">Per bed</option><option value="flat">Whole flat</option>
            </select></div>
          <label>Locality<input value={review.locality ?? ''} onChange={(e)=>setReview({...review,locality:e.target.value})}/></label>
          <label>Society<input value={review.society ?? ''} onChange={(e)=>setReview({...review,society:e.target.value})}/></label>
          <label>Phone from source<input value={review.phone ?? ''} onChange={(e)=>setReview({...review,phone:e.target.value})}/></label>
        </div>
        {!!review.uncertainty?.length && <ul>{review.uncertainty.map((message,index)=><li key={index}>{message}</li>)}</ul>}
        {!!review.location_candidates?.length && <div className="hunt-actions">
          {review.location_candidates.map((candidate)=><button className="hunt-secondary" type="button" key={candidate.name}
            onClick={()=>{setPoint(candidate.point);setReview({...review,city:candidate.city,locality:candidate.name})}}>
            Use {candidate.name} approximate area
          </button>)}
        </div>}
        {!!review.charge_evidence?.length && <details><summary>Source charge evidence</summary>
          <ul>{review.charge_evidence.map((evidence,index)=><li key={index}>{evidence.excerpt}</li>)}</ul>
        </details>}
        <button className="hunt-secondary" type="button" onClick={()=>setShowMap(!showMap)}>{showMap?'Close map':'Choose on map'}</button>
        {showMap && <Suspense fallback={<p role="status">Loading map…</p>}>
          <HuntMap pins={point?[{id:'draft',title:'Proposed pin',point}]:[]} onPlace={setPoint}/>
        </Suspense>}
        <div className="hunt-field-grid">
          <label>Pin longitude<input type="number" min="-180" max="180" step="any" value={longitude} onChange={(e)=>setLongitude(e.target.value)}/></label>
          <label>Pin latitude<input type="number" min="-90" max="90" step="any" value={latitude} onChange={(e)=>setLatitude(e.target.value)}/></label>
        </div>
        <div className="hunt-notes"><label htmlFor="import-notes">Notes</label>
          <textarea id="import-notes" maxLength={4000} value={review.notes ?? ''} onChange={(e)=>setReview({...review,notes:e.target.value})} rows={3}/></div>
        <ChargesEditor charges={reviewCharges(review.charges)} onChange={(charges)=>setReview({...review,charges})}/>
      </fieldset>
      {editable ? <div className="hunt-actions">
        <button className="hunt-secondary" type="submit" disabled={working || preparing}>Save draft</button>
        {!curation && <button className="hunt-primary" type="button" disabled={working || preparing} onClick={()=>action.mutate('hunt')}>Save to My Hunt</button>}
      </div> : <Link to={`/hunt/${draft.saved_lead_id}`}>Open saved lead</Link>}
    </form>
  </section>
}
