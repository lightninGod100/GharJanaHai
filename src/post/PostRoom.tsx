import { lazy, Suspense, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { loadTenantLocalities, publishRoom, type ContactChannel } from '../connect/data'
import { extractDraft, loadDraft, saveDraft, type Draft } from '../import/data'
import type { Charge, ChargeType } from '../domain/costs'
import './post.css'

const HuntMap=lazy(()=>import('../hunt/HuntMap'))
const charge=(type:ChargeType, amount:number|null, due:Charge['due']):Charge=>({
  type,state:amount===null?'unknown':amount===0?'zero':'amount',amount_inr:amount===0?null:amount,due,
  multiplier_months:null,multiplier_basis:null,first_payment_at_signing:type==='rent'?true:null,
})
const value=(amount:string)=>amount===''?null:Number(amount)

export function PostRoom({owner}:{owner:string}) {
  const [key]=useState(()=>crypto.randomUUID())
  const [sourceKey]=useState(()=>crypto.randomUUID())
  const [source,setSource]=useState<Draft|null>(null)
  const [text,setText]=useState('')
  const [title,setTitle]=useState('')
  const [rent,setRent]=useState('')
  const [deposit,setDeposit]=useState('')
  const [setup,setSetup]=useState('')
  const [depositRule,setDepositRule]=useState<Charge|null>(null)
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
      const findAmount=(kind:ChargeType)=>amounts.find(item=>item.type===kind)?.amount_inr
      const monthly=findAmount('rent'),depositValue=findAmount('deposit'),setupValue=findAmount('setup')
      if(review.rent_basis==='room' && typeof monthly==='number') setRent(String(monthly))
      if(typeof depositValue==='number' && (review.rent_basis==='room'||depositValue===0)) setDeposit(String(depositValue))
      const depositGuess=amounts.find(item=>item.type==='deposit' && item.multiplier_months!==null)
      if(depositGuess) setDepositRule(depositGuess)
      if(typeof setupValue==='number') setSetup(String(setupValue))
      const match=localities.data?.find(item=>item.name.toLowerCase()===(review.locality ?? '').toLowerCase())
      if(match) setLocality(match.id)
      setNotice('Autofill ready. Review the costs and confirm a Pune pin.')
    } catch {
      setNotice('Could not autofill. You can enter the room manually.')
    } finally {setWorking(false)}
  }

  async function publish(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(working) return
    setNotice('')
    if(!pin) {setNotice('Choose or enter a valid Pune pin.');return}
    setWorking(true)
    try {
      const result=await publishRoom(key,{
        title,locality_id:locality,point:pin,precision,contact:{channel,handle},
        charges:[charge('rent',value(rent),'monthly'),deposit===''&&depositRule
          ?depositRule:charge('deposit',value(deposit),'signing'),charge('setup',value(setup),'signing')],
      })
      await Promise.all([
        cache.invalidateQueries({queryKey:['hunt',owner,'owned-listings']}),
        cache.invalidateQueries({queryKey:['public-catalog']}),
      ])
      navigate(`/listing/${result.id}`,{replace:true})
    } catch(error) {
      setNotice(error instanceof Error ? error.message : 'Could not publish this room.')
    } finally {setWorking(false)}
  }

  return <section className="hunt-panel tenant-editor">
    <div className="hunt-title"><h1>Post a room</h1><Link to="/requests">My listings</Link></div>
    <form className="hunt-form" onSubmit={(event)=>void publish(event)}>
      <div className="hunt-notes"><label htmlFor="tenant-source">Listing text</label>
        <textarea id="tenant-source" value={text} rows={4} maxLength={12000} onChange={event=>setText(event.target.value)}/>
      </div>
      <button className="hunt-secondary" type="button" disabled={working||!text.trim()} onClick={()=>void autofill()}>Autofill from text</button>
      <fieldset disabled={working}>
        <legend>Review the public room</legend>
        <div className="hunt-field-grid">
          <label>Title<input required maxLength={180} value={title} onChange={event=>setTitle(event.target.value)}/></label>
          <div className="tenant-field"><label htmlFor="room-locality">Locality</label>
            <select id="room-locality" required value={locality} onChange={event=>setLocality(event.target.value)}>
              <option value="">Choose a Pune locality</option>
              {localities.data?.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
            </select></div>
          <label>Monthly rent<input required type="number" min="1" max="999999999" step="1" value={rent} onChange={event=>setRent(event.target.value)}/></label>
          <label>Deposit<input type="number" min="0" max="999999999" step="1" value={deposit} onChange={event=>setDeposit(event.target.value)}/></label>
          <label>One-time setup cost<input type="number" min="0" max="999999999" step="1" value={setup} onChange={event=>setSetup(event.target.value)}/></label>
        </div>
        {!deposit && depositRule && <p>Deposit from source: {depositRule.multiplier_months}× rent. Enter a confirmed amount to replace it.</p>}
        <p>Rent per room · ₹0 brokerage</p>
        <div className="hunt-actions">
          {area?.point && <button className="hunt-secondary" type="button" onClick={()=>{setPin(area.point!);setPrecision('approx_area')}}>
            Use {area.name} approximate pin</button>}
          <button className="hunt-secondary" type="button" onClick={()=>setPick(!pick)}>{pick?'Close map':'Choose on map'}</button>
        </div>
        {pick && <Suspense fallback={<p role="status">Loading map…</p>}>
          <HuntMap pins={pin?[{id:'room',point:pin,title:'Room location'}]:[]} onPlace={setPin}/>
        </Suspense>}
        <div className="hunt-field-grid">
          <label>Pin longitude<input required type="number" min="73.59" max="74.16" step="any" value={lng} onChange={event=>setLng(event.target.value)}/></label>
          <label>Pin latitude<input required type="number" min="18.35" max="18.76" step="any" value={lat} onChange={event=>setLat(event.target.value)}/></label>
          <div className="tenant-field"><label htmlFor="room-precision">Pin precision</label>
            <select id="room-precision" value={precision} onChange={event=>setPrecision(event.target.value as typeof precision)}>
              <option value="approx_area">Approximate area</option><option value="exact_society">Exact society</option>
            </select></div>
        </div>
      </fieldset>
      <fieldset disabled={working}><legend>Contact shared only after you accept</legend>
        <div className="hunt-field-grid">
          <div className="tenant-field"><label htmlFor="room-channel">Contact channel</label>
            <select id="room-channel" value={channel} onChange={event=>setChannel(event.target.value as ContactChannel)}>
              <option value="telegram">Telegram</option><option value="whatsapp">WhatsApp</option>
              <option value="linkedin">LinkedIn</option><option value="instagram">Instagram</option>
            </select></div>
          <label>Contact handle<input required maxLength={180} value={handle} onChange={event=>setHandle(event.target.value)}/></label>
        </div>
      </fieldset>
      {notice && <p role="status">{notice}</p>}
      <button className="hunt-primary" type="submit" disabled={working}>Publish room</button>
    </form>
  </section>
}
