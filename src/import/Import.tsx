import { ErrorBoundary } from '../components/ErrorBoundary'
import { ErrorState } from '../components/ui/ErrorState'
import { lazyMap } from '../components/lazyMap'
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation as useRouteLocation, useNavigate, useParams } from 'react-router-dom'
import { ImportCharges } from './ImportCharges'
import { chargeLabels, costDetails, CostValue, timingLabels } from '../hunt/LeadCosts'
import type { HuntFields } from '../hunt/data'
import { categories, formatMoney, type Category } from '../discover/catalog'
import type { ChargeType, RentBasis } from '../domain/costs'
import { compressSource } from './compress'
import { IntakePreview } from '../curation/Preview'
import { deleteImportDraft, deleteSource, downloadSource, extractDraft, finishDraft, listDrafts, loadDraft, reviewCharges,
  saveDraft, sourceNames, uploadSource, type Draft, type DraftListItem, type InputKind, type Review } from './data'
import './import.css'

const HuntMap=lazyMap(()=>import('../hunt/HuntMap'), <p className="n2-map-loading">Loading map…</p>)
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const margins=['left','top','right','bottom'] as const
const zeroCrop={left:0,top:0,right:0,bottom:0}
const listKey=(owner:string)=>['hunt',owner,'imports'] as const
const draftKey=(owner:string,id:string)=>[...listKey(owner),id] as const
const attemptsKey=(owner:string)=>['hunt',owner,'import-action'] as const
type ActionMode='ai'|'draft'|'hunt'
const extractionSuccess='Details extracted — review and edit below.'
const extractedInPage=new Set<string>()

const STANDARD_CHARGE_TYPES: ChargeType[] = [
  'rent',
  'maintenance',
  'deposit',
  'setup',
  'brokerage',
]

const QUICK_CITIES = ['Pune', 'Mumbai', 'Bengaluru', 'Hyderabad', 'Delhi NCR', 'Chennai']

export function useImportSources(owner:string,enabled=true) {
  return useQuery({queryKey:listKey(owner),queryFn:({signal})=>listDrafts(signal),enabled,retry:false})
}

function DeleteDraftAction({owner,id,label='Delete',sourceKey,disabled,onDeleted}:{
  owner:string;id:string;label?:string;sourceKey?:string|null;disabled?:boolean;onDeleted?:()=>void
}) {
  const cache=useQueryClient()
  const [confirm,setConfirm]=useState(false)
  const inFlight=useRef(false)
  const action=useMutation({
    mutationKey:attemptsKey(owner),
    mutationFn:async()=>{
      if (sourceKey) await deleteSource(sourceKey).catch(()=>undefined)
      await deleteImportDraft(id)
    },
    onSuccess:async()=>{
      const queryKey=listKey(owner)
      await cache.cancelQueries({queryKey,exact:true})
      cache.setQueryData<DraftListItem[]>(queryKey,entries=>entries?.filter(entry=>entry.id!==id))
      cache.removeQueries({queryKey:draftKey(owner,id),exact:true})
      extractedInPage.delete(id)
      void cache.invalidateQueries({queryKey,exact:true})
    },
    onSettled:()=>{inFlight.current=false},
  })
  return <>
    {confirm ? <div className="draft-delete-confirm">
      <span>Delete this draft permanently?</span>
      <button type="button" className="n2-btn-secondary n2-btn-sm" disabled={disabled || action.isPending} onClick={()=>{
        if (inFlight.current) return
        inFlight.current=true
        action.mutate(undefined,{onSuccess:()=>{setConfirm(false);onDeleted?.()}})
      }}>Confirm delete</button>
      <button type="button" className="n2-btn-secondary n2-btn-sm" disabled={action.isPending} onClick={()=>{
        action.reset()
        setConfirm(false)
      }}>Cancel</button>
    </div> : <button type="button" className="n2-btn-secondary n2-btn-sm" disabled={disabled} onClick={()=>setConfirm(true)}>{label}</button>}
    {action.isError && <ErrorState size="inline" kind="inline" title="Could not delete this draft." />}
  </>
}

export function ImportSources({entries,deleteOwner}:{entries:DraftListItem[];deleteOwner?:string}) {
  const [open, setOpen] = useState(false)
  const drafts = entries.filter(entry => !entry.saved_lead_id)
  if (!drafts?.length) return null
  return <section className="drafts" aria-label="Private import drafts">
    <button
      type="button"
      className="drafts-toggle"
      aria-expanded={open}
      aria-controls="private-import-drafts-list"
      onClick={() => setOpen(v => !v)}
    >
      <span className="drafts-lbl">
        Private import drafts
        <span className="drafts-count">{drafts.length}</span>
      </span>
      <svg className="drafts-chev" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <path d="M5.5 7.75L10 12.25L14.5 7.75" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    </button>
    {open && <div id="private-import-drafts-list" className="draft-list">{drafts.map(entry => <div className="draft-chip" key={entry.id}>
      <b>{entry.title || sourceNames[entry.input_kind]}</b><span>{entry.status}</span>
      <Link to={`/import/${entry.id}`}>Review →</Link>
      {deleteOwner && <DeleteDraftAction owner={deleteOwner} id={entry.id}/>}
    </div>)}</div>}
  </section>
}

export function ImportPage({owner,curation=false}:{owner:string;curation?:boolean}) {
  const {id}=useParams()
  const list=useImportSources(owner,!curation && !id)
  const valid=id!==undefined && uuid.test(id)
  const loaded=useQuery({
    queryKey:draftKey(owner,id ?? ''),
    queryFn:({signal})=>loadDraft(id!,signal),enabled:valid,retry:false,
  })
  if (!id) return <div className="import-desk"><Editor key="new" owner={owner} curation={curation}
    recentDrafts={curation ? undefined : list.data}/></div>
  if (valid && loaded.isPending) return <p role="status">Loading import…</p>
  const back = curation ? { label: 'Back to curation', to: '/curator' } : { label: 'Back to My Hunt', to: '/hunt' }
  if (loaded.isError && !loaded.data) return <ErrorState size="page" kind="load" title="Couldn’t load this import"
    onRetry={() => void loaded.refetch()} retrying={loaded.isFetching} secondary={back} />
  if (!loaded.data) return <ErrorState size="page" kind="missing" title="Private import unavailable" primary={back} />
  const draft=loaded.data
  return <div className="import-desk">
    {loaded.isError && <ErrorState size="inline" kind="load" title="Could not refresh this import."
      description="Showing the last loaded draft." onRetry={() => void loaded.refetch()} retrying={loaded.isFetching} />}
    <Editor key={`${id}:${draft.status}:${draft.revision ?? 0}`} owner={owner} draft={draft} curation={curation}/>
    {curation && <div className="intake-preview"><IntakePreview owner={owner} draft={draft} key={`${id}:${draft.status}:${draft.revision}`}/></div>}
  </div>
}

function statusMessage(status:string|undefined) {
  if (status==='capped') return 'Daily AI limit reached. You can continue manually.'
  if (status==='ambiguous') return 'The AI response timed out. You can continue manually.'
  if (status==='confirmed_failure' || status==='unusable' || status==='preflight_failed' || status==='disabled')
    return 'AI couldn’t read this source. You can continue manually.'
  return ''
}

function extractionPending(status:string) {
  return status==='busy' || status==='dispatching' || status==='reserved'
}

function extractionErrorMessage(status:string) {
  if (extractionPending(status)) return 'Extraction is still running. Wait a moment before retrying.'
  if (status==='capped') return 'The daily AI limit was reached.'
  if (status==='ambiguous') return 'The AI response timed out.'
  if (status==='disabled') return 'AI extraction is currently unavailable.'
  return 'AI couldn’t extract details from this source.'
}

function readAttempt(draft:string) {
  const key=`gharjanahai:import:${draft}`
  let value=sessionStorage.getItem(key)
  if (!value) { value=crypto.randomUUID();sessionStorage.setItem(key,value) }
  return {key,value}
}

function Editor({owner,draft,curation,recentDrafts}:{owner:string;draft?:Draft;curation:boolean;recentDrafts?:DraftListItem[]}) {
  const queryClient=useQueryClient()
  const navigate=useNavigate()
  const {state}=useRouteLocation()
  const working=useIsMutating({mutationKey:attemptsKey(owner)})>0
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
  const [drawerOpen,setDrawerOpen]=useState(true)
  const [showMap,setShowMap]=useState(false)
  const [notice,setNotice]=useState('')
  const inFlightRef=useRef(false)
  const [activeMode,setActiveMode]=useState<ActionMode|null>(null)
  const [extracted,setExtracted]=useState(()=>Boolean(draft && extractedInPage.has(draft.id)))
  const [extractError,setExtractError]=useState<string>(draft?.status==='completed' ? '' : state?.extractError ?? '')
  const routeNotice=state?.notice==='Draft saved' ? 'Draft saved' : ''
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
  const persistedNotice=draft?.status==='reviewed' ? 'Draft saved' :
    draft?.status==='completed' ? extractionSuccess : statusMessage(draft?.status)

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
    mutationKey:attemptsKey(owner),
    mutationFn:async(mode:ActionMode)=>{
      const title=review.title?.trim() ?? ''
      const city=review.city?.trim() ?? ''
      if (mode==='hunt' && (!title || !city)) throw Error('Enter a title and city before saving to My Hunt.')
      if (!point && (longitude || latitude)) throw Error('Enter valid longitude and latitude, or leave both blank.')
      const item=await saveDraft(draft ? {id:draft.id,text,review:fields} : {create_key:createKey,input_kind:kind,text,review:fields})
      let latest=item
      if (file && compressed && kind!=='paste') {
        await uploadSource(item.id,compressed)
        latest=await loadDraft(item.id) ?? item
        setPrivateKey(latest.attachment_key)
        setFile(null)
      }
      if (mode!=='ai') queryClient.setQueryData(draftKey(owner,item.id),latest)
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
        let aiError=''
        let failed=false
        try {
          const attempt=readAttempt(item.id)
          let keepAttempt=false
          try {
            const result=await extractDraft(item.id,attempt.value)
            keepAttempt=extractionPending(result)
            if (result==='completed') latest=await loadDraft(item.id) ?? latest
            else aiError=extractionErrorMessage(result)
          } finally {
            if (!keepAttempt) sessionStorage.removeItem(attempt.key)
          }
        } catch {
          aiError='Could not finish AI extraction. Check your connection and try again.'
          failed=true
        }

        if (!draft || !aiError) queryClient.setQueryData(draftKey(owner,item.id),latest)
        if (aiError) {
          setExtractError(aiError)
          if (failed) setFailure(aiError)
        } else {
          extractedInPage.add(item.id)
          setExtracted(true)
          setNotice(extractionSuccess)
        }
        if (!draft || (!aiError && state?.extractError)) {
          navigate(draftPath,{replace:true,state:aiError ? {extractError:aiError} : null})
        }
      } else {
        navigate(draftPath,{replace:true,state:{notice:'Draft saved'}})
        setNotice('Draft saved')
      }
      void queryClient.invalidateQueries({queryKey:listKey(owner),exact:true})
    },
    onError:(error,mode)=>{
      setFailure(error.message)
      if (mode==='ai') setExtractError(error.message)
    },
    onSettled:()=>{
      inFlightRef.current=false
      setActiveMode(null)
    },
  })

  function triggerAction(mode:ActionMode) {
    if (inFlightRef.current || working || preparing || !editable) return
    if (mode==='ai' && extracted) return
    inFlightRef.current=true
    setActiveMode(mode)
    setFailure('')
    setNotice('')
    setExtractError('')
    action.mutate(mode)
  }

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
    triggerAction('draft')
  }

  const charges=reviewCharges(review.charges)
  const costs=costDetails({charges,rent_basis:review.rent_basis ?? null})
  const tabs: [InputKind,string][]=[['paste','Paste text'],['screenshot','Screenshot'],['board','To-Let photo']]
  const extracting=activeMode==='ai' && (working || action.isPending)
  const feedback=extracting ? 'Extracting listing details with AI…' : working ? 'Updating private draft…' :
    extractError || failure ? '' : notice || persistedNotice || routeNotice
  const sourceDisabled=working || preparing || !editable

  function selectSource(value:InputKind) {
    setDrawerOpen(true)
    if (value===kind) return
    setKind(value)
    setFile(null)
    setCompressed(null)
    setPreview(null)
    setCropping(false)
    setLocationNotice('')
  }

  const savedLeadId=draft?.saved_lead_id
  const quotedCount=STANDARD_CHARGE_TYPES.filter(type=>charges.some(charge=>charge.type===type && charge.state!=='unknown')).length
  const hasTitle=Boolean(review.title?.trim())
  const hasCity=Boolean(review.city?.trim())
  const sourceSummary=kind==='paste'
    ? (text.trim() ? `${text.trim().length.toLocaleString('en-IN')} characters pasted` : 'No text pasted yet')
    : file?.name ?? (privateKey ? 'Private image attached' : 'No image chosen')
  const canExtract=!sourceDisabled && (kind==='paste' ? !!text.trim() : !!(compressed || privateKey))
  const mapPins=point ? [{id:'draft',title:'Proposed pin',point}] : []

  function patchReview(patch: Partial<Review>) {
    setReview(current=>({...current,...patch}))
  }

  function renderLineValue(line: (typeof costs.lines)[number]) {
    if (line.amount !== null) return formatMoney(line.amount)
    if (line.state === 'included') return 'Included'
    if (line.state === 'zero') return formatMoney(0)
    return 'Not quoted yet'
  }

  return (
    <div className="n2-shell">
      <header className="n2-header">
        <div className="n2-header-left">
          <Link to={curation ? '/curator' : '/hunt'} className="n2-back">
            <span aria-hidden="true">←</span>
            <span>{curation ? 'Back to curation' : 'Back to My Hunt'}</span>
          </Link>
          <div className="n2-title-block">
            <span className="n2-kicker">{curation ? 'Curator intake' : 'Any Indian city'}</span>
            <h1>{curation ? 'Import a listing' : 'AI Import'}</h1>
            <p>
              Extract a listing and review its costs before saving.
            </p>
          </div>
        </div>

        <div className="n2-header-right">
          <span className="n2-status-tag">
            {savedLeadId ? 'Saved to My Hunt' : 'Private draft'}
          </span>
          {!curation && draft && editable && <DeleteDraftAction owner={owner} id={draft.id}
            label="Delete draft" sourceKey={privateKey} disabled={working || preparing}
            onDeleted={()=>navigate('/import',{replace:true})}/>}
        </div>
      </header>
      {recentDrafts && <ImportSources entries={recentDrafts} deleteOwner={owner}/>}

      <section
        className={`n2-drawer ${drawerOpen ? 'is-open' : 'is-collapsed'}`}
        aria-labelledby="n2-source-heading"
      >
        <div className="n2-drawer-bar">
          <div className="n2-drawer-bar-left">
            <h2 id="n2-source-heading">Source Intake</h2>
          <div className="n2-tabs" role="tablist" aria-label="Import source type">
            {tabs.map(([value,label])=><button type="button" role="tab" key={value} id={'tab-'+value}
              aria-selected={kind===value} aria-controls="source-pane" tabIndex={kind===value?0:-1} className={kind===value ? 'n2-tab is-active' : 'n2-tab'} disabled={sourceDisabled || (!!draft && kind!==value)}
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
          </div>

          <div className="n2-drawer-bar-right">
            <span className="n2-source-meta">{sourceSummary}</span>
            <button
              type="button"
              className="n2-drawer-toggle"
              aria-expanded={drawerOpen}
              aria-controls="source-pane"
              onClick={() => setDrawerOpen((o) => !o)}
            >
              {drawerOpen ? 'Collapse source' : 'Expand source'}
            </button>
          </div>
        </div>

        {drawerOpen && (
          <div className="n2-drawer-body" id="source-pane" role="tabpanel" aria-labelledby={'tab-'+kind}>
            <div className="n2-composer-input">
              {kind === 'paste' ? (
                <div className="n2-paste-box">
                  <textarea
                    id="n2-source-text"
                    aria-label="Raw listing text"
                    className="n2-textarea"
                    rows={5}
                    maxLength={12000}
                    disabled={sourceDisabled}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="Paste any group message, portal text, or flatmate post — rent, deposit, maintenance, locality, society…"
                  />
                  <span className="n2-num-meta n2-textarea-count" aria-hidden="true">
                    {text.length.toLocaleString('en-IN')} / 12,000
                  </span>
                </div>
              ) : (
                <div className="n2-upload-box">
                  <input
                    ref={fileInput}
                    aria-label="Source image"
                    disabled={sourceDisabled}
                    type="file"
                    accept="image/*"
                    capture={kind === 'board' ? 'environment' : undefined}
                    onChange={chooseFile}
                    className="n2-sr-file"
                    tabIndex={-1}
                  />

                  <div className="n2-upload-row">
                    <button
                      type="button"
                      className={preview || privateKey ? 'n2-upload-trigger is-compact' : 'n2-upload-trigger'}
                      disabled={sourceDisabled}
                      onClick={() => fileInput.current?.click()}
                    >
                      <span className="n2-upload-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="#995116" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          {kind === 'board' ? (
                            <>
                              <path d="M3 6h4l2-3h6l2 3h4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z" />
                              <circle cx="12" cy="13" r="3.5" />
                            </>
                          ) : (
                            <path d="M12 16V3m-5 5 5-5 5 5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
                          )}
                        </svg>
                      </span>
                      <span className="n2-upload-copy">
                        <strong>
                          {preview || privateKey
                            ? 'Replace image'
                            : kind === 'board'
                              ? 'Upload or snap To-Let board'
                              : 'Upload listing screenshot'}
                        </strong>
                        <span>Compressed locally · stays private</span>
                      </span>
                    </button>

                    {kind === 'board' && (
                      <div className="n2-gps-strip">
                        <div className="n2-gps-copy">
                          <strong>Add board location (optional)</strong>
                          {locationNotice && (
                            <span className="n2-gps-msg" role="status">
                              {locationNotice}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          className="n2-btn-secondary"
                          disabled={locating || sourceDisabled}
                          onClick={locate}
                        >
                          {locating ? 'Locating…' : 'Use current location'}
                        </button>
                      </div>
                    )}
                  </div>

                  {preparing && (
                    <p className="n2-preparing" role="status">
                      Preparing image…
                    </p>
                  )}

                  {preview && (
                    <div className="n2-preview-strip">
                      <img
                        src={preview}
                        alt="Compressed source preview"
                        className="n2-preview-img"
                      />
                      <div className="n2-preview-info">
                        <span className="n2-preview-filename">
                          {file?.name ?? 'Private source image'}
                        </span>
                        <div className="n2-inline-actions">
                          {file && editable && (
                            <button
                              type="button"
                              className="n2-text-link"
                              disabled={sourceDisabled}
                              aria-expanded={cropping}
                              onClick={() => setCropping(!cropping)}
                            >
                              {cropping ? 'Hide crop' : 'Crop image'}
                            </button>
                          )}
                          {privateKey && (
                            <button
                              type="button"
                              className="n2-text-link is-danger"
                              disabled={working}
                              onClick={removeSource}
                            >
                              Remove source image
                            </button>
                          )}
                        </div>

                        {cropping && file && (
                          <div className="n2-crop-bar">
                            <div className="n2-crop-inputs">
                              {margins.map((side) => (
                                <label key={side} className="n2-crop-cell">
                                  <span>{side}</span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={49}
                                    step={1}
                                    value={crop[side]}
                                    disabled={sourceDisabled}
                                    onChange={(e) =>
                                      setCrop({
                                        ...crop,
                                        [side]: Math.max(
                                          0,
                                          Math.min(49, Number(e.target.value) || 0),
                                        ),
                                      })
                                    }
                                  />
                                </label>
                              ))}
                            </div>
                            <button
                              type="button"
                              className="n2-btn-secondary n2-btn-sm"
                              disabled={sourceDisabled}
                              onClick={() => void prepare(file,crop)}
                            >
                              Apply crop
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {privateKey && !preview && (
                    <div className="n2-private-bar">
                      <span>Private source image stored</span>
                      <div className="n2-inline-actions">
                        <button
                          type="button"
                          className="n2-text-link"
                          disabled={working}
                          onClick={getSource}
                        >
                          View source image
                        </button>
                        <button
                          type="button"
                          className="n2-text-link is-danger"
                          disabled={working}
                          onClick={removeSource}
                        >
                          Remove source image
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="n2-composer-action">
              <p className="n2-privacy-note">
                Source images stay private and expire automatically. AI extraction sends the
                selected source to OpenAI, where separate retention applies. You can also enter
                the details manually.
              </p>
              {editable && <button
                type="button"
                className={`n2-btn-honey${extracted ? ' is-extracted' : ''}`}
                disabled={!canExtract || extracting || extracted || working || preparing}
                aria-busy={extracting}
                onClick={() => triggerAction('ai')}
              >
                {extracting && <span className="n2-extract-spinner" aria-hidden="true" />}
                {extracting ? 'Extracting with AI…' : extracted ? 'Extracted' : extractError ? 'Try again with AI' : 'Extract with AI'}
              </button>}
              {extracting && <>
                <div className="n2-extract-progress" role="progressbar" aria-label="Extracting listing details with AI"
                  aria-valuetext="Reading source and extracting rent details…">
                  <span className="n2-extract-bar" />
                </div>
                <p className="n2-extract-caption">Reading your listing and extracting rent, deposit &amp; details…</p>
              </>}
              {extractError && !extracting && <ErrorState size="inline" kind="inline" title={extractError}
                description="Edit your source, click Try again with AI, or continue manually below." />}
            </div>
          </div>
        )}
      </section>

      {failure && failure !== extractError && !working && <ErrorState size="inline" kind="inline" title={failure} />}
      {feedback && (
        <div
          className={`n2-banner ${!working && statusMessage(draft?.status) ? 'is-warn' : 'is-ok'}`}
          role="status"
        >
          {feedback}
        </div>
      )}

      <div className="n2-desk">
        <form id="n2-review-form" className="n2-canvas" onSubmit={submit}>
          <fieldset className="n2-section" disabled={!editable || working}>
            <div className="n2-sec-head">
              <span className="n2-sec-num">01</span>
              <div>
                <h2>Property &amp; Location</h2>
                <p>Works for any Indian city — pick a quick chip or type your own.</p>
              </div>
            </div>

            <div className="n2-field">
              <label htmlFor="n2-title">Title</label>
              <input
                id="n2-title"
                type="text"
                maxLength={180}
                value={review.title ?? ''}
                onChange={(e) => patchReview({ title: e.target.value })}
                placeholder="e.g. 1 private room in 3BHK · Balewadi High Street"
              />
            </div>

            <div className="n2-row-2">
              <div className="n2-field">
                <label htmlFor="n2-city">City</label>
                <input
                  id="n2-city"
                  type="text"
                  maxLength={120}
                  value={review.city ?? ''}
                  onChange={(e) => patchReview({ city: e.target.value })}
                  placeholder="City name"
                />
                <div className="n2-city-row" aria-label="Quick city selection">
                  {QUICK_CITIES.map((city) => (
                    <button
                      key={city}
                      type="button"
                      className={`n2-city-pill ${review.city === city ? 'is-active' : ''}`}
                      onClick={() => patchReview({ city })}
                    >
                      {city}
                    </button>
                  ))}
                </div>
              </div>

              <div className="n2-field">
                <label htmlFor="n2-locality">Locality</label>
                <input
                  id="n2-locality"
                  type="text"
                  value={review.locality ?? ''}
                  onChange={(e) => patchReview({ locality: e.target.value })}
                  placeholder="Neighbourhood or landmark"
                />
              </div>
            </div>

            <div className="n2-row-2">
              <div className="n2-field">
                <label htmlFor="n2-category">Category</label>
                <select
                  id="n2-category"
                  value={review.category ?? 'room'}
                  onChange={(e) => patchReview({ category: e.target.value as Category })}
                >
                  {(Object.entries(categories) as [Category, string][]).map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="n2-field">
                <label htmlFor="n2-rent-basis">Rent basis</label>
                <select
                  id="n2-rent-basis"
                  value={review.rent_basis ?? ''}
                  onChange={(e) =>
                    patchReview({
                      rent_basis: (e.target.value || null) as RentBasis | null,
                    })
                  }
                >
                  <option value="">Unknown</option>
                  <option value="room">Per room</option>
                  <option value="flat">Whole flat</option>
                  <option value="bed">Per bed</option>
                </select>
              </div>
            </div>

            {review.location_candidates && review.location_candidates.length > 0 && (
              <div className="n2-candidates-box">
                <span className="n2-candidates-label">AI location matches</span>
                <div className="n2-candidates-list">
                  {review.location_candidates.map((cand, idx) => (
                    <button
                      key={`${cand.name}-${idx}`}
                      type="button"
                      className="n2-cand-btn"
                      disabled={!editable || working}
                      onClick={() => {
                        setPoint(cand.point)
                        patchReview({
                          city: cand.city,
                          locality: cand.name,
                        })
                      }}
                    >
                      Use {cand.name} approximate area
                    </button>
                  ))}
                </div>
              </div>
            )}

            <details
              className="n2-disclosure"
              open={review.society || review.phone ? true : undefined}
            >
              <summary>Society and source contact</summary>
              <div className="n2-row-2 n2-disclosure-grid">
                <div className="n2-field">
                  <label htmlFor="n2-society">Society</label>
                  <input
                    id="n2-society"
                    type="text"
                    value={review.society ?? ''}
                    onChange={(e) => patchReview({ society: e.target.value })}
                    placeholder="Building or gated society"
                  />
                </div>
                <div className="n2-field">
                  <label htmlFor="n2-phone">Phone from source</label>
                  <input
                    id="n2-phone"
                    type="text"
                    value={review.phone ?? ''}
                    onChange={(e) => patchReview({ phone: e.target.value })}
                    placeholder="Phone number or handle (private)"
                  />
                </div>
              </div>
            </details>
          </fieldset>

          <fieldset className="n2-section" disabled={!editable || working}>
            <div className="n2-sec-head">
              <span className="n2-sec-num">02</span>
              <div>
                <h2>Five Honest Charges</h2>
                <p>
                  Every edit updates your receipt rail live. Leave unmentioned costs as “Not
                  quoted yet”.
                </p>
              </div>
            </div>

            <div className="n2-charges-wrap">
              <ImportCharges charges={charges} onChange={charges => patchReview({charges})} />
            </div>
          </fieldset>

          <div className="n2-section">
            <div className="n2-sec-head n2-sec-head-split">
              <div className="n2-sec-head-inner">
                <span className="n2-sec-num">03</span>
                <div>
                  <h2>Map Pin &amp; Private Notes</h2>
                  <p>
                    {point
                      ? `Pinned at ${point[1].toFixed(4)}, ${point[0].toFixed(4)}`
                      : 'Optional location pin and private call checklist.'}
                  </p>
                </div>
              </div>
              <div className="n2-map-btns">
                <button
                  type="button"
                  className="n2-btn-secondary n2-btn-sm"
                  aria-expanded={showMap}
                  onClick={() => setShowMap(!showMap)}
                >
                  {showMap ? 'Hide map' : 'Drop pin on map'}
                </button>
                {showMap && (longitude || latitude) && editable && (
                  <button
                    type="button"
                    className="n2-text-link is-danger"
                    disabled={working}
                    onClick={() => { setLatitude(''); setLongitude('') }}
                  >
                    Clear pin
                  </button>
                )}
              </div>
            </div>

            {showMap && (
              <div className="n2-map-box">
                <ErrorBoundary variant="inline" message="Map couldn't load right now.">
                  <HuntMap
                    pins={mapPins}
                    onPlace={editable && !working ? setPoint : undefined}
                  />
                </ErrorBoundary>
                <div className="n2-row-2">
                  <div className="n2-field">
                    <label htmlFor="n2-lat">Pin latitude</label>
                    <input
                      id="n2-lat"
                      type="number" min={-90} max={90} step="any"
                      value={latitude}
                      disabled={!editable || working}
                      onChange={(e) => setLatitude(e.target.value)}
                      placeholder="18.5718"
                    />
                  </div>
                  <div className="n2-field">
                    <label htmlFor="n2-lng">Pin longitude</label>
                    <input
                      id="n2-lng"
                      type="number" min={-180} max={180} step="any"
                      value={longitude}
                      disabled={!editable || working}
                      onChange={(e) => setLongitude(e.target.value)}
                      placeholder="73.7798"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="n2-field">
              <label htmlFor="n2-notes" className="n2-field-label-row">
                <span>Private notes</span>
                <span className="n2-num-meta" aria-hidden="true">
                  {(review.notes ?? '').length.toLocaleString('en-IN')} / 4,000
                </span>
              </label>
              <textarea
                id="n2-notes"
                className="n2-textarea n2-textarea-notes"
                rows={4}
                maxLength={4000}
                disabled={!editable || working}
                value={review.notes ?? ''}
                onChange={(e) => patchReview({ notes: e.target.value })}
                placeholder="Call checklist, electricity/maid split, visit reminders…"
              />
            </div>
          </div>
        </form>

        <aside className="n2-rail" aria-label="Honest cost receipt and save actions">
          <div className="n2-receipt-card">
            <div className="n2-receipt-head">
              <div>
                <span className="n2-receipt-kicker">HONEST COST RECEIPT</span>
                <h3>{review.title?.trim() || 'Untitled rental lead'}</h3>
              </div>
              <span className="n2-readiness-count">{quotedCount}/5</span>
            </div>

            <div className="n2-readiness-row" aria-label="Lead readiness">
              <span className={`n2-ready-pill ${hasTitle ? 'is-ready' : ''}`}>Title</span>
              <span className={`n2-ready-pill ${hasCity ? 'is-ready' : ''}`}>City</span>
              <span className={`n2-ready-pill ${quotedCount > 0 ? 'is-ready' : ''}`}>
                Charges ({quotedCount}/5)
              </span>
              <span className={`n2-ready-pill ${point ? 'is-ready' : ''}`}>Map pin</span>
            </div>

            <div className="n2-totals-stack">
              <div className="n2-total-box">
                <span className="n2-total-label">All-in monthly</span>
                <strong className="n2-total-num">
                  <CostValue total={costs.monthly} fallback="Not quoted yet" />
                  {costs.monthly.quoted && review.rent_basis && (
                    <span className="n2-total-basis">/{review.rent_basis}</span>
                  )}
                </strong>
                <span className="n2-total-desc">
                  {costs.monthly.description || 'No monthly charges quoted yet'}
                </span>
              </div>

              <div className="n2-total-box">
                <span className="n2-total-label">Move-in cash</span>
                <strong className="n2-total-num">
                  <CostValue total={costs.signing} fallback="Not quoted yet" />
                </strong>
                <span className="n2-total-desc">
                  {costs.signing.description || 'No signing charges quoted yet'}
                </span>
              </div>
            </div>

            <div className="n2-ledger-section">
              <span className="n2-ledger-heading">ITEMIZED BREAKDOWN</span>
              <dl className="n2-ledger-list">
                {costs.lines.length > 0
                  ? costs.lines.map((line, idx) => {
                      const unquoted = line.state === 'unknown'
                      return (
                        <div key={`${line.type}-${idx}`} className="n2-ledger-row">
                          <dt>
                            <span>{chargeLabels[line.type]}</span>
                            {line.due && (
                              <small className="n2-due-tag">{timingLabels[line.due]}</small>
                            )}
                          </dt>
                          <dd className={unquoted ? 'is-unquoted' : ''}>
                            {renderLineValue(line)}
                          </dd>
                        </div>
                      )
                    })
                  : STANDARD_CHARGE_TYPES.map((type) => (
                      <div key={type} className="n2-ledger-row">
                        <dt>{chargeLabels[type]}</dt>
                        <dd className="is-unquoted">Not quoted yet</dd>
                      </div>
                    ))}
              </dl>
            </div>

            {review.uncertainty && review.uncertainty.length > 0 && (
              <div className="n2-rail-caveats">
                <span className="n2-ledger-heading">AI CAVEATS TO VERIFY</span>
                <ul>
                  {review.uncertainty.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            {review.charge_evidence && review.charge_evidence.length > 0 && (
              <details className="n2-rail-evidence">
                <summary>Source excerpts ({review.charge_evidence.length})</summary>
                <ul>
                  {review.charge_evidence.map((ev, idx) => (
                    <li key={idx}>“{ev.excerpt}”</li>
                  ))}
                </ul>
              </details>
            )}

            <div className="n2-rail-actions">
              {editable ? (
                <>
                  {!curation && (
                    <button
                      type="button"
                      className="n2-btn-honey n2-btn-full"
                      disabled={working || preparing}
                      onClick={() => triggerAction('hunt')}
                    >
                      Save to My Hunt
                    </button>
                  )}
                  <button
                    type="submit"
                    form="n2-review-form"
                    className="n2-btn-secondary n2-btn-full"
                    disabled={working || preparing}
                  >
                    Save draft
                  </button>
                </>
              ) : (
                savedLeadId && (
                  <Link to={'/hunt/' + savedLeadId} className="n2-btn-espresso n2-btn-full">
                    Open saved lead →
                  </Link>
                )
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}
