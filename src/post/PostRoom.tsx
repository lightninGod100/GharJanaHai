import { formatBhk } from '../listingLayout'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { ErrorState } from '../components/ui/ErrorState'
import { lazyMap } from '../components/lazyMap'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, NavLink, useNavigate, useSearchParams } from 'react-router-dom'
import { loadTenantLocalities, myListings, publishRoom, type ContactChannel } from '../connect/data'
import { extractDraft, loadDraft, saveDraft, type Draft } from '../import/data'
import { calculateCosts, type Charge, type ChargeType } from '../domain/costs'
import { formatMoney } from '../discover/catalog'
import { uploadRoomPhoto } from './RoomPhoto'

import './post-room.css'

const MAX_PHOTOS=4
const HuntMap=lazyMap(()=>import('../hunt/HuntMap'), <p role="status">Loading map…</p>)
const charge=(type:ChargeType, amount:number|null, due:Charge['due']):Charge=>({
  type,state:amount===null?'unknown':amount===0?'zero':'amount',amount_inr:amount===0?null:amount,due,
  multiplier_months:null,multiplier_basis:null,first_payment_at_signing:due==='monthly'?true:null,
})
const value=(amount:string)=>amount===''?null:Number(amount)

const validInteger=(amount:number|null,min:number,max:number)=>
  amount!==null && Number.isInteger(amount) && amount>=min && amount<=max

export function PostRoom({owner}:{owner:string}) {
  const [key]=useState(()=>crypto.randomUUID())
  const [sourceKey]=useState(()=>crypto.randomUUID())
  const [source,setSource]=useState<Draft|null>(null)
  const [text,setText]=useState('')
  const [params]=useSearchParams()
  const spareRoom=params.get('intent')==='flatmate'
  const [title,setTitle]=useState(spareRoom?'Looking for a flatmate — ':'')
  const [rent,setRent]=useState('')
  const [extras,setExtras]=useState<Charge[]>(()=>[
    charge('maintenance',null,'monthly'),charge('deposit',null,'signing'),charge('setup',null,'signing'),
  ])
  const [photos,setPhotos]=useState<{file:File;url:string}[]>([])
  const photoPreviewUrl=photos[0]?.url
  const previewUrls=useRef(new Set<string>())
  useEffect(()=>{
    const urls=previewUrls.current
    return ()=>urls.forEach(url=>URL.revokeObjectURL(url))
  },[])
  function choosePhotos(files:FileList|null) {
    const next=Array.from(files ?? []).slice(0,MAX_PHOTOS-photos.length)
    if (!next.length) return
    const additions=next.map(file=>{
      const url=URL.createObjectURL(file)
      previewUrls.current.add(url)
      return {file,url}
    })
    setPhotos([...photos,...additions])
    setConsent(false)
  }
  function removePhoto(url:string) {
    URL.revokeObjectURL(url)
    previewUrls.current.delete(url)
    setPhotos(photos.filter(photo=>photo.url!==url))
  }
  function makeCover(photo:(typeof photos)[number]) {
    setPhotos([photo,...photos.filter(item=>item!==photo)])
  }
  const [consent,setConsent]=useState(false)
  const [published,setPublished]=useState('')
  const [bhk,setBhk]=useState('')
  const [locality,setLocality]=useState('')
  const [lng,setLng]=useState('')
  const [lat,setLat]=useState('')
  const [precision,setPrecision]=useState<'approx_area'|'exact_society'>('approx_area')
  const [channel,setChannel]=useState<ContactChannel>('telegram')
  const [handle,setHandle]=useState('')
  const [working,setWorking]=useState(false)
  const [pick,setPick]=useState(false)
  const [notice,setNotice]=useState('')
  const [formError,setFormError]=useState('')
  const localities=useQuery({queryKey:['hunt',owner,'post-localities'],queryFn:({signal})=>loadTenantLocalities(signal),retry:false})
  const listings=useQuery({queryKey:['hunt',owner,'owned-listings'],queryFn:({signal})=>myListings(signal),staleTime:0,refetchOnWindowFocus:true,retry:false})
  const pendingRequests=listings.data?.reduce((n,room)=>n+room.requests.filter(r=>r.state==='pending').length,0) ?? 0
  const area=localities.data?.find(item=>item.id===locality)
  const navigate=useNavigate()
  const cache=useQueryClient()
  const pin:[number,number]|null=lng.trim()&&lat.trim()&&Number.isFinite(Number(lng))&&Number.isFinite(Number(lat))
    ?[Number(lng),Number(lat)]:null

  function setPin([x,y]:[number,number]) {setLng(String(x));setLat(String(y))}
  function chooseLocality(id:string) {
    setLocality(id)
    const next=localities.data?.find(item=>item.id===id)
    setPrecision('approx_area')
    if(next?.point) setPin(next.point)
    else {setLng('');setLat('')}
  }
  async function autofill() {
    if(working || !text.trim()) return
    setWorking(true);setNotice('');setStepNotice('');setFormError('')
    try {
      const draft=await saveDraft(source?{id:source.id,text}:{create_key:sourceKey,input_kind:'paste',text})
      setSource(draft)
      const result=await extractDraft(draft.id,crypto.randomUUID())
      if(result!=='completed') {
        setFormError('AI autofill is unavailable. Your text is saved and you can review the room manually.')
        return
      }
      const filled=await loadDraft(draft.id)
      const review=filled?.review
      if(!review) {
        setFormError('Could not autofill. You can enter the room manually.')
        return
      }
      setSource(filled)
      if(review.title) setTitle(review.title)
      const amounts=review.charges ?? []
      const monthly=amounts.find(c=>c.type==='rent')?.amount_inr
      if(review.rent_basis==='room' && typeof monthly==='number') setRent(String(monthly))
      setExtras(current=>current.map(c=>{
        const match=amounts.find(item=>item.type===c.type)
        if(!match || (match.type==='deposit' && review.rent_basis!=='room' && match.amount_inr)) return c
        return match
      }))
      const match=localities.data?.find(item=>item.name.toLowerCase()===(review.locality ?? '').toLowerCase())
      if(match) chooseLocality(match.id)
      setNotice('Autofill ready. Review the costs and confirm a Pune pin.')
    } catch {
      setFormError('Could not autofill. You can enter the room manually.')
    } finally {setWorking(false)}
  }

  const charges=[charge('rent',value(rent),'monthly'),...extras,charge('brokerage',0,'signing')]
  const costs=calculateCosts(charges,'room')
  const precisionLabel=precision==='approx_area'?'Approximate area':'Exact society'
  const channelDisplay={telegram:'Telegram',whatsapp:'Messaging app',linkedin:'LinkedIn',instagram:'Instagram'}[channel]
  const chargeLabels={maintenance:'Maintenance',deposit:'Security deposit',setup:'One-time setup'} as const
  function editCharge(index:number,change:Partial<Charge>) {
    setExtras(current=>current.map((item,i)=>i===index?{...item,...change,multiplier_months:null,multiplier_basis:null}:item))
  }
  async function publish() {
    if(working || published || (photos.length > 0 && !consent)) return
    setNotice('')
    setFormError('')
    if(!pin) {setFormError('Choose or enter a valid Pune pin.');return}
    setWorking(true)
    try {
      const result=await publishRoom(key,{
        title,locality_id:locality,point:pin,precision,contact:{channel,handle},
        charges,bhk:bhk?Number(bhk):null,
      })
      setPublished(result.id)
      await Promise.all([
        cache.invalidateQueries({queryKey:['hunt',owner,'owned-listings']}),
        cache.invalidateQueries({queryKey:['public-catalog']}),
      ])
      if(photos.length) {
        let failed=0
        for(const [position,photo] of photos.entries()) {
          try {
            await uploadRoomPhoto(result.id,photo.file,position)
          } catch {
            failed++
          }
        }
        await Promise.all([
          cache.invalidateQueries({queryKey:['listing-photos']}),
          cache.invalidateQueries({queryKey:['public-catalog']}),
        ])
        if(failed) {
          setFormError(`Your room is published. ${photos.length-failed} of ${photos.length} selected photos uploaded.`)
          return
        }
      }
      navigate(`/listing/${result.id}`,{replace:true})
    } catch(error) {
      setFormError(error instanceof Error ? error.message : 'Could not publish this room.')
    } finally {setWorking(false)}
  }

  const [openChapter, setOpenChapter] = useState(0)
  const [afOpen, setAfOpen] = useState(false)
  const [stepNotice, setStepNotice] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const disabled = working || !!published

  const roomReady = Boolean(title.trim() && locality && (!bhk || validInteger(Number(bhk), 1, 10)))
  const costReady = validInteger(Number(rent), 1, 999999999) && extras.every(item =>
    item.state !== 'amount' || item.multiplier_months !== null || validInteger(item.amount_inr, 0, 999999999),
  )
  const pinReady = Boolean(pin && pin[0] >= 73.59 && pin[0] <= 74.16 && pin[1] >= 18.35 && pin[1] <= 18.76)
  const photoReady = photos.length === 0 || consent
  const contactReady = Boolean(handle.trim())

  const readyCount = [roomReady, costReady, pinReady, contactReady].filter(Boolean).length

  const chapters = [
    {
      num: 'I',
      title: 'Room & flat',
      summary: title.trim()
        ? `${area?.name ?? 'Pune'}${bhk ? ` · ${formatBhk(Number(bhk))}` : ''} · ${title.trim().slice(0, 34)}`
        : 'Title, Pune locality & bedrooms',
      done: roomReady,
      optional: false,
    },
    {
      num: 'II',
      title: 'Honest charges',
      summary: rent
        ? `${formatMoney(Number(rent))} rent · ${formatMoney(costs.monthly.amount)} ${costs.monthly.complete ? 'all-in/mo' : 'known/mo'}`
        : 'Monthly rent, maintenance, deposit & ₹0 brokerage',
      done: costReady,
      optional: false,
    },
    {
      num: 'III',
      title: 'Location & pin',
      summary: pin ? `${area?.name ?? 'Pune'} · ${precisionLabel}` : 'Approximate area or exact society pin',
      done: pinReady,
      optional: false,
    },
    {
      num: 'IV',
      title: 'Room photos',
      summary: photos.length ? `${photos.length}/${MAX_PHOTOS} photos ? ${consent ? 'Ready' : 'Confirm permission'}` : 'Optional ? add up to four room photos',
      done: photos.length > 0 && consent,
      optional: true,
    },
    {
      num: 'V',
      title: 'Private contact',
      summary: handle.trim() ? `${channelDisplay} · Hidden until approved` : 'Telegram or messaging handle',
      done: contactReady,
      optional: false,
    },
  ]

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (disabled) return
    setStepNotice('')
    setFormError('')
    if (!roomReady) {
      setOpenChapter(0)
      setStepNotice('Check the title, Pune locality, and optional bedroom count (1–10) in “Room & flat”.')
      return
    }
    if (!costReady) {
      setOpenChapter(1)
      setStepNotice('Check the monthly rent and any selected charge amounts in “Honest charges”.')
      return
    }
    if (!pinReady) {
      setOpenChapter(2)
      setStepNotice('Confirm a Pune map pin in “Location & pin” to publish.')
      return
    }
    if (!photoReady) {
      setOpenChapter(3)
      setStepNotice('Tick the photo permission checkbox in “Room photo” to publish.')
      return
    }
    if (!contactReady) {
      setOpenChapter(4)
      setStepNotice('Add your private contact handle in “Private contact” to publish.')
      return
    }
    void publish()
  }

  return (
    <div className="post-room-desk">
      <div className="c2-wrap">
        <header className="c2-head">
          <div>
            <p className="c2-eyebrow">{spareRoom ? 'OCCUPIED FLAT · PUNE' : 'TENANT WORKSPACE · PUNE'}</p>
            <h1>{spareRoom ? 'Post a spare room' : 'Post a room'}</h1>
            <p className="c2-sub">One calm chapter at a time. ₹0 brokerage, honest costs upfront, private intro approvals.</p>
          </div>

          <div className="c2-head-right">
            <nav className="c2-tabs" aria-label="Tenant workspace">
              <NavLink to={spareRoom ? '/post?intent=flatmate' : '/post'}>Post a Room</NavLink>
              <NavLink to="/requests">
                Intro Requests
                {pendingRequests > 0 && <span className="c2-badge">{pendingRequests}</span>}
              </NavLink>
            </nav>
            <div className="c2-progress" aria-label={`${readyCount} of 4 required chapters ready`}>
              <span><strong>{readyCount}/4</strong> ready</span>
              <div className="c2-bars">
                {[roomReady, costReady, pinReady, contactReady].map((ok, i) => (
                  <i key={i} className={ok ? 'ok' : ''} />
                ))}
              </div>
            </div>
          </div>
        </header>

        <nav className="c2-ribbon" aria-label="Listing chapters">
          {chapters.map((ch, idx) => (
            <button
              key={ch.num}
              type="button"
              className={(openChapter === idx ? 'open' : '') + (ch.done ? ' done' : '')}
              aria-pressed={openChapter === idx}
              onClick={() => setOpenChapter(idx)}
            >
              <span>{ch.num}</span>
              <b>{ch.title}</b>
            </button>
          ))}
          <button type="button" className={'c2-af-pill' + (afOpen ? ' open' : '')} aria-expanded={afOpen} onClick={() => setAfOpen((v) => !v)}>
            ✦ Autofill from text
          </button>
        </nav>

        {afOpen && (
          <div className="c2-af-box">
            <textarea
              aria-label="Listing text"
              rows={3}
              value={text}
              maxLength={12000}
              placeholder="Paste your existing social media post to prefill title, rent, deposit, and Pune locality…"
              onChange={(e) => setText(e.target.value)}
            />
            <div className="c2-af-acts">
              <span>AI prefills the chapters — review everything before publishing.</span>
              <button type="button" className="c2-btn-honey" disabled={disabled || !text.trim()} onClick={() => void autofill()}>
                {working ? 'Extracting…' : 'Autofill'}
              </button>
            </div>
          </div>
        )}

        <form className="c2-grid" onSubmit={handleSubmit} noValidate>
          <fieldset className="c2-chapters" disabled={disabled} aria-label="Room listing">
            {chapters.map((ch, idx) => {
              const isOpen = openChapter === idx
              return (
                <section key={ch.num} className={'c2-ch' + (isOpen ? ' is-open' : '')}>
                  <button type="button" className="c2-ch-head" aria-expanded={isOpen} onClick={() => setOpenChapter(idx)}>
                    <span className="c2-roman">{ch.num}</span>
                    <span className="c2-ch-text">
                      <strong>{ch.title}</strong>
                      {!isOpen && <small>{ch.summary}</small>}
                    </span>
                    <span className={'c2-state' + (ch.done ? ' ok' : '')}>
                      {ch.done ? 'Done' : ch.optional ? 'Optional' : isOpen ? 'Editing' : 'To do'}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="c2-ch-body">
                      {idx === 0 && (
                        <div className="c2-fields">
                          <label className="c2-fld c2-full">
                            <span>Listing title</span>
                            <input
                              aria-label="Title"
                              maxLength={180}
                              value={title}
                              onChange={(e) => setTitle(e.target.value)}
                              placeholder={spareRoom ? 'e.g. Looking for a flatmate — spare room in 3BHK' : 'e.g. Private room with balcony in 2BHK'}
                            />
                          </label>
                          <label className="c2-fld">
                            <span>Pune locality</span>
                            <select aria-label="Locality" value={locality} onChange={(e) => chooseLocality(e.target.value)}>
                              <option value="">Choose a Pune locality</option>
                              {localities.data?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                            </select>
                          </label>
                          <label className="c2-fld">
                            <span>Bedrooms in flat (optional)</span>
                            <input type="number" min="1" max="10" placeholder="e.g. 2" value={bhk} onChange={(e) => setBhk(e.target.value)} />
                          </label>
                          {localities.isError && <div className="c2-full"><ErrorState size="inline" kind="inline"
                            title="Could not load Pune localities." onRetry={() => void localities.refetch()} retrying={localities.isFetching} /></div>}
                        </div>
                      )}

                      {idx === 1 && (
                        <div className="c2-ledger">
                          <div className="c2-lrow">
                            <label htmlFor="c2-rent">Monthly rent (per room)</label>
                            <div className="c2-underline-in">
                              <span>₹</span>
                              <input id="c2-rent" type="number" min="1" max="999999999" step="1" placeholder="14500" value={rent} onChange={(e) => setRent(e.target.value)} />
                            </div>
                          </div>
                          {extras.map((item, i) => {
                            const label = chargeLabels[item.type as keyof typeof chargeLabels] ?? item.type
                            const states: Charge['state'][] = item.type === 'maintenance' || item.state === 'included' ? ['amount', 'included', 'zero', 'unknown'] : ['amount', 'zero', 'unknown']
                            return (
                              <div className="c2-lrow" key={item.type}>
                                <div>
                                  <label htmlFor={`c2-c-${item.type}`}>{label}</label>
                                  <div className="c2-pills">
                                    {states.map((st) => (
                                      <button
                                        key={st}
                                        type="button"
                                        aria-pressed={item.state === st}
                                        onClick={() => editCharge(i, { state: st, amount_inr: st === 'amount' ? item.amount_inr : null })}
                                      >
                                        {st === 'amount' ? 'Amount' : st === 'included' ? 'Included' : st === 'zero' ? '₹0' : 'Not quoted'}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                {item.state === 'amount' ? (
                                  <div className="c2-underline-in">
                                    <span>₹</span>
                                    <input
                                      id={`c2-c-${item.type}`}
                                      type="number"
                                      min="0"
                                      max="999999999"
                                      step="1"
                                      placeholder={item.multiplier_months !== null ? `${item.multiplier_months}× rent` : "0"}
                                      value={item.amount_inr ?? ''}
                                      onChange={(e) => editCharge(i, { amount_inr: e.target.value === '' ? null : Number(e.target.value) })}
                                    />
                                  </div>
                                ) : (
                                  <span className="c2-lval">{item.state === 'included' ? 'Included' : item.state === 'zero' ? '₹0' : 'Not quoted'}</span>
                                )}
                              </div>
                            )
                          })}
                          <div className="c2-lrow">
                            <span>Brokerage (direct tenant)</span>
                            <span className="c2-lval c2-green">₹0</span>
                          </div>
                        </div>
                      )}

                      {idx === 2 && (
                        <div className="c2-stack">
                          <div className="c2-radio-list" role="radiogroup" aria-label="Location precision">
                            {(['approx_area', 'exact_society'] as const).map((kind) => (
                              <label key={kind} className={precision === kind ? 'on' : ''}>
                                <input type="radio" name="c2-prec" checked={precision === kind} onChange={() => setPrecision(kind)} />
                                <span>
                                  <strong>{kind === 'approx_area' ? 'Approx. area (~600 m) · Recommended' : 'Exact society'}</strong>
                                  <small>{kind === 'approx_area' ? 'Keeps your exact gate private with a dashed area circle.' : 'Best for large townships where seekers check commute.'}</small>
                                </span>
                              </label>
                            ))}
                          </div>
                          <div className="c2-pin-row">
                            <span>{pin ? `Pinned · ${pin[1].toFixed(4)}, ${pin[0].toFixed(4)}` : 'No pin set yet'}</span>
                            <button type="button" className="c2-btn-line" aria-expanded={pick} onClick={() => setPick(!pick)}>
                              {pick ? 'Hide map' : 'Open map pin picker'}
                            </button>
                          </div>
                          {pick && (
                            <div className="c2-map">
                              <ErrorBoundary variant="inline" message="Map couldn't load right now.">
                                <HuntMap plainAttribution pins={pin ? [{ id: 'room', point: pin, title: 'Room location', precision: precision }] : []} onPlace={setPin} />
                              </ErrorBoundary>
                            </div>
                          )}
                          <details className="c2-coords">
                            <summary>Adjust coordinates manually</summary>
                            {area?.point && <button className="c2-btn-line" type="button" onClick={() => chooseLocality(area.id)}>Use {area.name} approximate pin</button>}
                            <div className="c2-fields">
                              <label className="c2-fld"><span>Longitude</span><input type="number" min="73.59" max="74.16" step="any" value={lng} onChange={(e) => setLng(e.target.value)} /></label>
                              <label className="c2-fld"><span>Latitude</span><input type="number" min="18.35" max="18.76" step="any" value={lat} onChange={(e) => setLat(e.target.value)} /></label>
                            </div>
                          </details>
                        </div>
                      )}

                      {idx === 3 && (
                        <div className="c2-stack">
                          <input
                            ref={fileRef}
                            className="c2-sr"
                            aria-label="Room photos"
                            type="file"
                            accept="image/*"
                            multiple
                            onChange={(e) => {
                              choosePhotos(e.target.files)
                              e.target.value = ''
                            }}
                          />
                          {photos.length > 0 ? (
                            <>
                              <div className="c2-photo-grid">
                                {photos.map((photo, index) => (
                                  <div className="c2-photo-tile" key={photo.url}>
                                    <img src={photo.url} alt={photo.file.name} />
                                    <div className="c2-photo-actions">
                                      {index === 0 ? <span>Cover</span> :
                                        <button type="button" onClick={() => makeCover(photo)}>Make cover</button>}
                                      <button type="button" aria-label={`Remove photo ${index+1}`} onClick={() => removePhoto(photo.url)}>×</button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                              {photos.length < MAX_PHOTOS && (
                                <button type="button" className="c2-btn-line" onClick={() => fileRef.current?.click()}>
                                  + Add photos ({photos.length}/{MAX_PHOTOS})
                                </button>
                              )}
                              <label className="c2-consent">
                                <input type="checkbox" required checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                                <span>I have permission to publish these photos</span>
                              </label>
                            </>
                          ) : (
                            <button type="button" className="c2-upload" onClick={() => fileRef.current?.click()}>
                              <strong>Upload daylight room photos</strong>
                              <small>Optional · compressed automatically before upload</small>
                            </button>
                          )}
                        </div>
                      )}

                      {idx === 4 && (
                        <div className="c2-stack">
                          <div className="c2-pills">
                            <button type="button" aria-pressed={channel === 'telegram'} onClick={() => setChannel('telegram')}>Telegram</button>
                            <button type="button" aria-pressed={channel !== 'telegram'} onClick={() => setChannel('whatsapp')}>Messaging app</button>
                          </div>
                          {channel !== 'telegram' && (
                            <div className="c2-pills">
                              {([['whatsapp', 'Mobile number'], ['linkedin', 'LinkedIn'], ['instagram', 'Instagram']] as [ContactChannel, string][]).map(([val, lbl]) => (
                                <button key={val} type="button" aria-pressed={channel === val} onClick={() => setChannel(val)}>{lbl}</button>
                              ))}
                            </div>
                          )}
                          <label className="c2-fld">
                            <span>Private contact handle</span>
                            <input maxLength={180} value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@username or number" />
                          </label>
                          <p className="c2-priv">Hidden until you read and approve a seeker’s intro request.</p>
                        </div>
                      )}

                      {idx < chapters.length - 1 && (
                        <div className="c2-next">
                          <button type="button" onClick={() => setOpenChapter(idx + 1)}>
                            Continue to {chapters[idx + 1]!.title} →
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )
            })}
          </fieldset>

          {/* Gallery-Framed Proof Stage */}
          <aside className="c2-stage">
            <div className="c2-frame">
              <div className="c2-matte">
                {photoPreviewUrl ? (
                  <>
                    <img src={photoPreviewUrl} alt="Framed room preview" />
                    {photos.length > 1 && <span className="c2-photo-count">{photos.length} photos</span>}
                  </>
                ) : (
                  <div className="c2-elevation" aria-hidden="true">
                    <svg viewBox="0 0 180 104" fill="none" stroke="currentColor" strokeWidth="1.3">
                      <path d="M22 88h136M38 88V44l52-26 52 26v44M78 88V58h24v30" />
                      <circle cx="144" cy="24" r="8" fill="#ffce51" stroke="none" />
                    </svg>
                    <span>{area?.name || 'Pune'} · Direct room</span>
                  </div>
                )}
              </div>

              <div className="c2-plaque">
                <small>{area?.name || 'Pune'} · {precisionLabel}</small>
                <h3>{title.trim() || 'Untitled Pune room'}</h3>
              </div>

              <div className="c2-receipt">
                <div><span>All-in monthly</span><strong>{rent ? `${costs.monthly.complete ? '' : 'Known '}${formatMoney(costs.monthly.amount)}` : '—'}</strong></div>
                <div><span>Move-in cash</span><strong>{rent ? `${costs.signing.complete ? '' : 'Known '}${formatMoney(costs.signing.amount)}` : '—'}</strong></div>
                <div><span>Brokerage</span><strong className="c2-green">₹0</strong></div>
                <div><span>Contact</span><strong>Hidden until approved</strong></div>
              </div>
            </div>

            <button className="c2-publish" type="submit" disabled={disabled}>
              {published ? 'Room published' : working ? 'Publishing…' : 'Publish room →'}
            </button>

            {(stepNotice || notice) && <p className="c2-notice" role="status">{stepNotice || notice}</p>}
            {formError && <ErrorState size="inline" kind="inline" title={formError} />}
            {published && <Link className="c2-btn-line c2-manage" to="/requests">Manage published room →</Link>}
          </aside>
        </form>
      </div>
    </div>
  )
}
