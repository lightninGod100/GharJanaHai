import { useState } from 'react'
import { useMutation,useQuery,useQueryClient } from '@tanstack/react-query'
import { Link,useNavigate } from 'react-router-dom'
import { categories } from '../discover/catalog'
import { ChargesEditor } from '../hunt/charges'
import type { HuntItem } from '../hunt/data'
import type { Draft } from '../import/data'
import type { Charge,RentBasis } from '../domain/costs'
import { curationLocalities, getShare, pgPlaces, submitIntake, submitShare, type PublicPreview } from './data'

const statusCopy={private:'We’ll keep this lead private. Add a usable post link or allow a curator to contact the poster.',
  pending:'Waiting for curator review.',needs_changes:'The curator requested changes.',approved:'Approved.',dismissed:'The curator dismissed this submission.',revoked:'The public listing was removed.'}

export function SharePanel({lead,owner}:{lead:HuntItem;owner:string}) {
  const [open,setOpen]=useState(false)
  const cache=useQueryClient()
  const key=['hunt',owner,'share',lead.id]
  const status=useQuery({queryKey:key,queryFn:({signal})=>getShare(lead.id,signal),staleTime:0,refetchOnWindowFocus:true,retry:false})
  return <section className="curation-card" aria-label="Public share preview">
    {!open && <button type="button" className="hunt-secondary" onClick={()=>setOpen(true)}>
      Preview public share
    </button>}
    {status.data && <p>{statusCopy[status.data.state]} {status.data.reason}</p>}
    {status.data?.state==='approved' && status.data.listing_id &&
      <Link to={`/listing/${status.data.listing_id}`}>Open published listing</Link>}
    {open && !['pending','approved'].includes(status.data?.state ?? '') && <PublicFields
      owner={owner} title={lead.title} category={lead.category} rentBasis={lead.rent_basis}
      point={lead.point} charges={lead.charges} fromShare onSubmit={async (keyValue,preview,contact)=>{
        const row=await submitShare(lead.id,keyValue,preview,contact)
        cache.setQueryData(key,row)
        return row.state
      }}/>}
  </section>
}

export function IntakePreview({draft,owner}:{draft:Draft;owner:string}) {
  const navigate=useNavigate()
  return <section className="curation-card" aria-label="Curated vacancy preview">
    <h2>Review public vacancy fields</h2>
    <PublicFields owner={owner} title={draft.review.title ?? ''} category={draft.review.category ?? 'room'}
      rentBasis={draft.review.rent_basis ?? null} point={draft.review.point ?? null} charges={draft.review.charges ?? []}
      onSubmit={async (key,preview)=>{
        const row=await submitIntake(draft.id,key,preview)
        navigate('/curator')
        return row.state
      }}/>
  </section>
}

function PublicFields({owner,title,category,rentBasis,point,charges,fromShare,onSubmit}:{
  owner:string;title:string;category:PublicPreview['category'];rentBasis:RentBasis|null;point:[number,number]|null;charges:Charge[];
  fromShare?:boolean;onSubmit:(key:string,preview:PublicPreview,contact:string|null)=>Promise<string>;
}) {
  const localities=useQuery({queryKey:['hunt',owner,'post-localities'],queryFn:({signal})=>curationLocalities(signal),retry:false})
  const [kind,setKind]=useState(category)
  const [place,setPlace]=useState('')
  const [locality,setLocality]=useState('')
  const defaultLocality=fromShare ? localities.data?.find(l=>l.name==='Pune')?.id ?? '' : ''
  const [approved,setApproved]=useState(false)
  const [allowContact,setAllowContact]=useState(false)
  const [costs,setCosts]=useState(charges)
  const [lng,setLng]=useState(point?.[0].toString() ?? '')
  const [lat,setLat]=useState(point?.[1].toString() ?? '')
  const [key,setKey]=useState(()=>crypto.randomUUID())
  const places=useQuery({
    queryKey:['hunt',owner,'curator-pg',locality],queryFn:({signal})=>pgPlaces(locality,signal),
    enabled:!fromShare && kind==='pg' && !!locality,retry:false,
  })
  const submission=useMutation({mutationFn:async (values:FormData)=>{
    const chosen=String(values.get('locality') ?? '')
    const area=localities.data?.find(l=>l.id===chosen)
    const longitude=String(values.get('longitude') ?? '').trim()
    const latitude=String(values.get('latitude') ?? '').trim()
    const valid=longitude && latitude ? [Number(longitude),Number(latitude)] as [number,number] : area?.point
    if(!chosen || !valid || !valid.every(Number.isFinite)) throw Error('Choose a Pune locality and confirm a point.')
    const state=await onSubmit(key,{
      title:String(values.get('title')).trim(),category:kind,locality_id:chosen,point:valid,
      rent_basis:(values.get('rentBasis')||null) as RentBasis|null,precision:'approx_area',charges:costs,
      source_url:String(values.get('sourceUrl')??'').trim() || undefined,
      posted_on:String(values.get('postedOn')??'') || undefined,
      property_id:place||undefined,broker_hint:values.get('broker')==='on'||undefined,
    },allowContact ? String(values.get('contact')??'').trim() || null : null)
    setKey(crypto.randomUUID())
    return state
  }})
  return <form className="hunt-form" onSubmit={event=>{event.preventDefault();submission.mutate(new FormData(event.currentTarget))}}>
    <div className="hunt-field-grid">
      <label>Public title<input name="title" required maxLength={180} defaultValue={title}/></label>
      <div className="tenant-field"><label htmlFor="curation-category">Listing type</label>
        <select id="curation-category" value={kind} onChange={event=>{setKind(event.target.value as PublicPreview['category']);setPlace('')}}>
          {Object.entries(categories).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></div>
      <div className="tenant-field"><label htmlFor="curation-locality">Pune locality</label>
        <select name="locality" id="curation-locality" required
          value={locality || defaultLocality} onChange={event=>{setLocality(event.target.value);setPlace('')}}>
          <option value="">Choose a locality</option>
          {localities.data?.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
        </select></div>
      {!fromShare && kind==='pg' && locality && <div className="tenant-field"><label htmlFor="curation-property">Linked PG place</label>
        <select id="curation-property" value={place} onChange={event=>{
          setPlace(event.target.value)
          const chosen=places.data?.find(p=>p.id===event.target.value)
          if(chosen){setLng(String(chosen.point[0]));setLat(String(chosen.point[1]))}
        }}><option value="">No linked place</option>
          {places.data?.map(p=><option value={p.id} key={p.id}>{p.title}</option>)}
        </select></div>}
      <div className="tenant-field"><label htmlFor="curation-basis">Rent basis</label>
        <select id="curation-basis" name="rentBasis" defaultValue={rentBasis ?? ''}>
          <option value="">Unknown</option><option value="room">Per room</option><option value="bed">Per bed</option><option value="flat">Whole flat</option>
        </select></div>
      <label>Pin longitude<input name="longitude" type="number" step="any" min="73.59" max="74.16"
        value={lng} onChange={event=>setLng(event.target.value)}/></label>
      <label>Pin latitude<input name="latitude" type="number" step="any" min="18.35" max="18.76"
        value={lat} onChange={event=>setLat(event.target.value)}/></label>
      <label>Specific source post URL<input name="sourceUrl" type="url" maxLength={512}/></label>
      <label>Original posting date<input name="postedOn" type="date"/></label>
    </div>
    <ChargesEditor charges={costs} onChange={setCosts}/>
    {!fromShare && <label className="curation-check"><input name="broker" type="checkbox"/> Broker or broker fee indicated</label>}
    {fromShare && <>
      <label className="curation-check"><input type="checkbox" checked={allowContact} onChange={event=>setAllowContact(event.target.checked)}/>
        I permit the assigned curator to use the poster’s contact to verify permission</label>
      {allowContact && <label>Reviewer-only contact<input name="contact" maxLength={180}/></label>}
      <label className="curation-check"><input type="checkbox" checked={approved} onChange={event=>setApproved(event.target.checked)}/>
        I consent to share the reviewed fields</label>
    </>}
    {submission.error && <p role="alert">{submission.error.message}</p>}
    <button className="hunt-primary" type="submit" disabled={submission.isPending || localities.isPending || (!!fromShare && !approved)}>
      Submit for review
    </button>
  </form>
}
