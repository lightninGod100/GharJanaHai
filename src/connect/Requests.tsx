import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { compressSource } from '../import/compress'
import { ListingReports } from '../curation/Queue'
import { decideContact, manageRoom, myListings, photoOperation, usePhotos, withdrawPhoto, type OwnedListing } from './data'
import '../post/post.css'

const labels={pending:'Pending',accepted:'Accepted',declined:'Declined'}
export function Requests({owner}:{owner:string}) {
  const cache=useQueryClient()
  const key=['hunt',owner,'owned-listings']
  const query=useQuery({queryKey:key,queryFn:({signal})=>myListings(signal),retry:false})
  async function refresh() {
    await Promise.all([cache.invalidateQueries({queryKey:key}),cache.invalidateQueries({queryKey:['listing-photos']}),
      cache.invalidateQueries({queryKey:['public-listing']}),cache.invalidateQueries({queryKey:['public-catalog']})])
  }
  return <div className="tenant-requests">
    <div className="hunt-title"><div><h1>My listings</h1><p>Manage your rooms and contact requests.</p></div>
      <Link className="hunt-primary" to="/post">Post a room</Link></div>
    {query.isPending && <p role="status">Loading your rooms…</p>}
    {query.isError && <p role="alert">{query.error.message}</p>}
    {query.data?.length===0 && <p>No rooms posted yet.</p>}
    {query.data?.map(item=><OwnedRoom key={item.id} item={item} refresh={refresh}/>)}
    <ListingReports owner={owner}/>
  </div>
}

function OwnedRoom({item,refresh}:{item:OwnedListing;refresh:()=>Promise<void>}) {
  const [pending,setPending]=useState(false)
  const [notice,setNotice]=useState('')
  const [file,setFile]=useState<File|null>(null)
  const [consent,setConsent]=useState(false)
  const photos=usePhotos(item.is_live?[item.id]:[])
  async function run(action:()=>Promise<string>) {
    if(pending) return
    setNotice('');setPending(true)
    try {const message=await action();await refresh();setNotice(message)}
    catch(error) {setNotice(error instanceof Error?error.message:'Action unavailable. Try again.')}
    finally {setPending(false)}
  }
  async function cleanup(message:string) {
    try {await photoOperation({listing_id:item.id});return message}
    catch {return `${message}. Photo cleanup can be retried.`}
  }
  async function upload() {
    if(!file||!consent) throw Error('Choose a photo and confirm permission.')
    let [thumb,detail]=await Promise.all([
      compressSource(file,undefined,{maxEdge:480,targetSize:50_000}),
      compressSource(file,undefined,{maxEdge:1200,targetSize:200_000}),
    ])
    if(thumb.type!==detail.type) [thumb,detail]=await Promise.all([
      compressSource(file,undefined,{maxEdge:480,targetSize:50_000,jpegOnly:true}),
      compressSource(file,undefined,{maxEdge:1200,targetSize:200_000,jpegOnly:true}),
    ])
    const body=new FormData()
    body.set('listing_id',item.id)
    body.set('consent','true')
    body.set('thumbnail',thumb,thumb.type==='image/webp'?'thumb.webp':'thumb.jpg')
    body.set('detail',detail,detail.type==='image/webp'?'detail.webp':'detail.jpg')
    const result=await photoOperation(body)
    setFile(null);setConsent(false)
    return result?.cleanup_pending?'Public photo added. Previous photo cleanup can be retried.':'Public photo added'
  }
  return <article className="hunt-panel managed-room" aria-label={item.title}>
    <section aria-label={`Manage ${item.title}`}>
      <h2>{item.title}</h2>
      <p>{item.is_live?'Published':item.state==='taken'?'Taken':item.state==='published'?'Expired or unavailable':'Unpublished'}</p>
      {item.state==='published' && <div className="hunt-actions">
          {item.is_live && <><Link to={`/listing/${item.id}`}>View public room</Link>
          <button className="hunt-secondary" disabled={pending} type="button" onClick={()=>void run(async()=>{
            await manageRoom(item.id,'reconfirm');return 'Availability reconfirmed'
          })}>Reconfirm</button></>}
          <button className="hunt-secondary" disabled={pending} type="button" onClick={()=>void run(async()=>{
            await manageRoom(item.id,'taken');return cleanup('Room marked taken')
          })}>Mark taken</button>
          <button className="hunt-secondary" disabled={pending} type="button" onClick={()=>void run(async()=>{
            await manageRoom(item.id,'unpublish');return cleanup('Room unpublished')
          })}>Unpublish</button>
          <button className="hunt-secondary" disabled={pending} type="button" onClick={()=>void run(async()=>{
            await manageRoom(item.id,'withdraw_contact');return cleanup('Contact withdrawn and room removed')
          })}>Withdraw contact</button>
      </div>}
      {item.is_live && <fieldset className="hunt-form" disabled={pending}>
          <legend>Public room photo</legend>
          <label>Room photo<input type="file" accept="image/*" onChange={event=>setFile(event.target.files?.[0]??null)}/></label>
          <label className="tenant-consent"><input type="checkbox" checked={consent} onChange={event=>setConsent(event.target.checked)}/>
            I have permission to publish this photo</label>
          <button className="hunt-secondary" type="button" disabled={!file||!consent}
            onClick={()=>void run(upload)}>Upload public photo</button>
          {!!photos.data?.[item.id] && <button className="hunt-secondary" type="button" onClick={()=>void run(async()=>{
            await withdrawPhoto(item.id);return cleanup('Public photo withdrawn')
          })}>Withdraw photo</button>}
      </fieldset>}
      <button className="text-control" disabled={pending} type="button" onClick={()=>void run(()=>cleanup('Photo cleanup checked'))}>Retry photo cleanup</button>
      {notice && <p role="status">{notice}</p>}
    </section>
    <section aria-label={`Requests for ${item.title}`}>
      <h3>Contact requests</h3>
      {!item.requests.length && <p>No requests yet.</p>}
      <ul className="tenant-request-list">
        {item.requests.map((request,index)=><li key={request.id}>
          <span>Seeker {index+1} · {labels[request.state]}</span>
          {request.state==='pending'&&item.is_live && <div className="hunt-actions">
            <button className="hunt-secondary" disabled={pending} type="button" onClick={()=>void run(async()=>{
              await decideContact(request.id,'accepted');return 'Request accepted'
            })}>Accept</button>
            <button className="hunt-secondary" disabled={pending} type="button" onClick={()=>void run(async()=>{
              await decideContact(request.id,'declined');return 'Request declined'
            })}>Decline</button>
          </div>}
        </li>)}
      </ul>
    </section>
  </article>
}
