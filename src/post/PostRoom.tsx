import { lazy, Suspense, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { loadTenantLocalities, publishRoom, type ContactChannel } from '../connect/data'
import { extractDraft, loadDraft, saveDraft, type Draft } from '../import/data'
import { calculateCosts, chargeAmount, type Charge, type ChargeType } from '../domain/costs'
import { formatMoney } from '../discover/catalog'
import { RoomPhoto, uploadRoomPhoto } from './RoomPhoto'

const HuntMap=lazy(()=>import('../hunt/HuntMap'))
const charge=(type:ChargeType, amount:number|null, due:Charge['due']):Charge=>({
  type,state:amount===null?'unknown':amount===0?'zero':'amount',amount_inr:amount===0?null:amount,due,
  multiplier_months:null,multiplier_basis:null,first_payment_at_signing:due==='monthly'?true:null,
})
const value=(amount:string)=>amount===''?null:Number(amount)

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
  const [file,setFile]=useState<File|null>(null)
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
  const localities=useQuery({queryKey:['hunt',owner,'post-localities'],queryFn:({signal})=>loadTenantLocalities(signal),retry:false})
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
    setWorking(true);setNotice('')
    try {
      const draft=await saveDraft(source?{id:source.id,text}:{create_key:sourceKey,input_kind:'paste',text})
      setSource(draft)
      const result=await extractDraft(draft.id,crypto.randomUUID())
      if(result!=='completed') {
        setNotice('AI autofill is unavailable. Your text is saved and you can review the room manually.')
        return
      }
      const filled=await loadDraft(draft.id)
      const review=filled?.review
      if(!review) return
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
      setNotice('Could not autofill. You can enter the room manually.')
    } finally {setWorking(false)}
  }

  const charges=[charge('rent',value(rent),'monthly'),...extras,charge('brokerage',0,'signing')]
  const costs=calculateCosts(charges,'room')
  function chargeDescription(item:Charge) {
    const amount=chargeAmount(item,value(rent),'room')
    if(item.state==='included') return item.type+' included'
    return amount===null?item.type+' not quoted':formatMoney(amount)+' '+item.type
  }
  const monthlyDetail=[rent?formatMoney(Number(rent))+'/room':'Rent not quoted',...extras.filter(c=>c.due==='monthly').map(chargeDescription)].join(' + ')
  const signingDetail=['First month',...extras.filter(c=>c.due==='signing' && c.state!=='zero').map(chargeDescription)].join(' + ')+' · ₹0 brokerage'
  const precisionLabel=precision==='approx_area'?'Approximate area':'Exact society'
  const channels={telegram:'Telegram',whatsapp:'Messaging app',linkedin:'LinkedIn',instagram:'Instagram'}
  const chargeLabels={maintenance:'Maintenance',deposit:'Deposit',setup:'One-time setup cost'} as const
  function editCharge(index:number,change:Partial<Charge>) {
    setExtras(current=>current.map((item,i)=>i===index?{...item,...change,multiplier_months:null,multiplier_basis:null}:item))
  }
  async function publish(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(working || published || (file && !consent)) return
    setNotice('')
    if(!pin) {setNotice('Choose or enter a valid Pune pin.');return}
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
      if(file) {
        try {
          await uploadRoomPhoto(result.id,file)
          await cache.invalidateQueries({queryKey:['listing-photos']})
        } catch {
          setNotice('Your room is published. Add the photo from Intro Requests to finish.')
          return
        }
      }
      navigate(`/listing/${result.id}`,{replace:true})
    } catch(error) {
      setNotice(error instanceof Error ? error.message : 'Could not publish this room.')
    } finally {setWorking(false)}
  }

  return <>
    <section className="autofill"><div className="af-head"><h2>Already wrote a post elsewhere? Autofill from listing text</h2></div>
      <div className="af-row"><textarea aria-label="Listing text" value={text} maxLength={12000}
        placeholder="Paste your existing social media listing text here and click Autofill…" onChange={e=>setText(e.target.value)}/>
        <button className="btn gold" aria-label="Autofill from text" disabled={working||!!published||!text.trim()} onClick={()=>void autofill()}>Autofill</button></div></section>
    <form className="post-grid" onSubmit={publish}>
      <fieldset className="card" aria-label="Room listing" disabled={working||!!published}>
        <div className="sec-h"><h2>Room &amp; flat details</h2>
          {spareRoom && <span className="zero-tag">Looking for a flatmate · Occupied flat</span>}</div>
        <div className="fgrid"><label className="fld full">Listing title<input aria-label="Title" required maxLength={180} value={title}
          onChange={e=>setTitle(e.target.value)} placeholder={spareRoom?'e.g. Looking for a flatmate — spare room in 2BHK':'e.g. Private room with balcony in 2BHK'}/></label>
          <label className="fld">Pune locality<select aria-label="Locality" required value={locality} onChange={e=>chooseLocality(e.target.value)}><option value="">Choose a Pune locality</option>{localities.data?.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="fld">Bedrooms in flat (optional)<input type="number" min="1" max="10" value={bhk} onChange={e=>setBhk(e.target.value)}/></label></div>
        {localities.isError && <p role="alert">Could not load Pune localities. <button type="button" onClick={()=>void localities.refetch()}>Retry</button></p>}
        <div className="sec-h"><h2>Honest charges</h2><span className="zero-tag">Direct tenant · ₹0 brokerage</span></div>
        <div className="charges"><div className="crow"><label htmlFor="room-rent">Monthly rent</label>
          <select disabled aria-label="Rent basis"><option>per room (₹)</option></select>
          <input id="room-rent" required type="number" min="1" max="999999999" step="1" value={rent} onChange={e=>setRent(e.target.value)}/></div>
          {extras.map((item,i)=>{
            const label=chargeLabels[item.type as keyof typeof chargeLabels]
            return <div className="crow" key={item.type}><label htmlFor={'cost-'+item.type}>{label}</label>
              <select aria-label={label+' state'} value={item.state} onChange={e=>editCharge(i,{state:e.target.value as Charge['state'],amount_inr:null})}>
                <option value="amount">Amount (₹)</option>{(item.type==='maintenance'||item.state==='included') && <option value="included">Included in rent</option>}
                <option value="zero">₹0</option><option value="unknown">Not quoted yet</option></select>
              <input id={'cost-'+item.type} type="number" min="0" max="999999999" step="1" required={item.state==='amount' && item.multiplier_months===null}
                disabled={item.state!=='amount'} placeholder={item.multiplier_months!==null?item.multiplier_months+'× rent':'—'}
                value={item.amount_inr??''} onChange={e=>editCharge(i,{amount_inr:value(e.target.value)})}/></div>
          })}
          <div className="crow"><label htmlFor="brokerage">Brokerage</label><select aria-label="Brokerage basis" disabled><option>Direct tenant</option></select><input id="brokerage" disabled value="₹0"/></div>
        </div>
        <div className="sec-h"><h2>Location &amp; pin precision</h2></div>
        <div className="prec-grid" role="radiogroup" aria-label="Location precision">{(['approx_area','exact_society'] as const).map(kind=><label key={kind} className={'prec-opt'+(precision===kind?' on':'')}>
          <input type="radio" name="precision" checked={precision===kind} onChange={()=>setPrecision(kind)}/><span>
            <strong>{kind==='approx_area'?<>Approx. area (~600 m) <span className="rec-pill">Recommended</span></>:'Exact society'}</strong>
            <small>{kind==='approx_area'?'Shows a dashed neighbourhood circle so your exact gate stays private.':'Best for large gated townships where seekers check exact commute times.'}</small></span></label>)}</div>
        <div className="pin-panel"><div className="pin-top"><span>Map pin (Pune)</span>
          <button type="button" className="btn line sm" aria-expanded={pick} onClick={()=>setPick(!pick)}>{pick?'Hide map pin picker':'Open map pin picker'}</button></div>
          {pick && <Suspense fallback={<p role="status">Loading map…</p>}><HuntMap pins={pin?[{id:'room',point:pin,title:'Room location',precision}]:[]} onPlace={setPin}/></Suspense>}
          <details className="pin-foot"><summary>Pin coordinates{pin?' · '+pin[1].toFixed(4)+', '+pin[0].toFixed(4):''}</summary>{area?.point && <button className="btn line sm" type="button" onClick={()=>{setPin(area.point!);setPrecision('approx_area')}}>Use {area.name} approximate pin</button>}
            <div className="fgrid"><label className="fld">Pin longitude<input required type="number" min="73.59" max="74.16" step="any" value={lng} onChange={e=>setLng(e.target.value)}/></label>
              <label className="fld">Pin latitude<input required type="number" min="18.35" max="18.76" step="any" value={lat} onChange={e=>setLat(e.target.value)}/></label></div></details></div>
        <div className="sec-h"><h2>Room photo (optional)</h2></div>
        <RoomPhoto file={file} consent={consent} onFile={setFile} onConsent={setConsent}/>
        <div className="sec-h"><h2>Private contact handle</h2></div>
        <div className="fgrid"><label className="fld">Preferred channel<select aria-label="Contact channel" value={channel==='telegram'?'telegram':'messaging'} onChange={e=>setChannel(e.target.value==='telegram'?'telegram':'whatsapp')}>
          <option value="telegram">Telegram</option><option value="messaging">Messaging app</option></select></label>
          {channel!=='telegram' && <label className="fld">App or account<select value={channel} onChange={e=>setChannel(e.target.value as ContactChannel)}>
            <option value="whatsapp">Mobile number</option><option value="linkedin">LinkedIn</option><option value="instagram">Instagram</option></select></label>}
          <label className="fld">Contact handle<input required maxLength={180} value={handle} onChange={e=>setHandle(e.target.value)} placeholder="@username or number"/></label></div>
        <div className="priv-note"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
          Your contact stays hidden until you approve a seeker’s intro request.</div>
      </fieldset>
      <aside className="sticky-col"><div className="preview-card">
        <div className="prev-top"><small>Live seeker preview · Pune</small><h3>{title.trim()||'Untitled Pune room'}</h3>
          <p>{area?.name||'Pune'} · {precisionLabel}</p></div>
        <div className="prev-ledger">{([['All-in monthly',costs.monthly],['Move-in cash',costs.signing]] as const).map(([label,total])=><div key={label}>
          <small>{label}</small><b>{!total.complete && <span className="known">Known</span>}{rent?formatMoney(total.amount):'—'}</b>
          <em>{label==='All-in monthly'?monthlyDetail:signingDetail}</em></div>)}</div>
        <div className="prev-list"><div><span>Brokerage</span><b>₹0 (Direct room)</b></div><div><span>Location shown</span><b>{precisionLabel}</b></div>
          <div><span>Contact visibility</span><b>Hidden until approved</b></div><div><span>Private channel</span><b>{channel==='telegram'?'Telegram':'Messaging app'}{(channel==='linkedin'||channel==='instagram') && ' · '+channels[channel]}{handle.trim() && ' · '+handle.trim()}</b></div></div></div>
        <button className="btn dark" type="submit" disabled={working||!!published}>{working?'Working…':'Publish room'}</button>
        {notice && <p role="status">{notice}</p>}{published && <Link className="btn line" to="/requests">Manage published room</Link>}</aside>
    </form></>
}
