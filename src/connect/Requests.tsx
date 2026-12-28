import { Bone, LoadingStatus } from '../components/Skeleton'
import { ErrorState } from '../components/ui/ErrorState'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { decideBuddyConnect, deleteSearchBuddy, formatBuddyBudget, mySearchBuddies, type OwnedBuddy } from '../buddies/data'
import { ListingReports } from '../curation/Queue'
import { RoomPhoto, uploadRoomPhoto } from '../post/RoomPhoto'
import { calculateCosts } from '../domain/costs'
import { fetchDetail, formatMoney } from '../discover/catalog'
import { decideContact, manageRoom, myListings, photoOperation, photoURL, usePhotos, withdrawPhoto, type OwnedListing, type RoomRequest } from './data'
import './requests.css'

const labels={pending:'Pending',accepted:'Approved',declined:'Declined'}
function FlatSearchesPending() {
  return <>
    <LoadingStatus>Loading your flat searches…</LoadingStatus>
    <div className="reqs-grid" aria-busy="true"><div className="req-card skel-wave" aria-hidden="true">
      <div className="req-top"><h3><Bone w="132px" /></h3><span><Bone w="44px" kind="pill" /></span></div>
      <p><Bone w="72%" /></p><p><Bone w="54%" /></p>
    </div></div>
  </>
}

export function Requests({owner}:{owner:string}) {
  const cache=useQueryClient()
  const key=['hunt',owner,'owned-listings']
  const query=useQuery({queryKey:key,queryFn:({signal})=>myListings(signal),staleTime:0,refetchOnWindowFocus:true,retry:false})
  async function refresh() {
    await Promise.all([cache.invalidateQueries({queryKey:key}),cache.invalidateQueries({queryKey:['listing-photos']}),
      cache.invalidateQueries({queryKey:['public-listing']}),cache.invalidateQueries({queryKey:['public-catalog']})])
  }
  const rooms=query.data??[]
  const requests=rooms.flatMap(item=>item.requests)
  const pending=requests.filter(r=>r.state==='pending').length
  const active=rooms.filter(item=>item.is_live).length
  return <div className="req-layout"><section><div className="sec-title"><h2>My posted rooms</h2>
    {query.data && <span>{active} active {active===1?'room':'rooms'} in Pune · {rooms.length} total</span>}</div>
    {query.isError && <ErrorState size={query.data ? 'inline' : 'panel'} kind="load"
      title={query.data ? 'Could not refresh your rooms.' : 'Could not load your rooms.'}
      description={query.data ? 'Showing your last loaded rooms.' : undefined}
      onRetry={() => void query.refetch()} retrying={query.isFetching} />}
    {query.isPending && <>
    <LoadingStatus>Loading your rooms…</LoadingStatus>
    <div className="listings-grid" aria-busy="true"><div className="my-listing skel-wave" aria-hidden="true">
      <div className="ml-thumb skel-fill" /><div className="ml-info">
        <div className="ml-meta"><Bone w="42px" kind="pill" /></div>
        <h3><Bone w="min(180px, 80%)" /></h3><p className="ml-costs"><Bone w="min(135px, 72%)" /></p>
      </div><div className="ml-acts"><span className="btn line sm"><Bone w="90px" /></span></div>
    </div></div>
    </>}
    {query.data && (rooms.length ? <div className="listings-grid">{rooms.map(item=><OwnedRoom key={item.id} item={item} refresh={refresh}/>)}</div> :
      <div className="state-card"><h3>No rooms posted yet</h3><p>Post your room to start receiving private introductions.</p><Link className="btn dark" to="/post">Post a room</Link></div>)}</section>
    {!!rooms.length && <section><div className="sec-title"><h2>Incoming private intro requests</h2><span>{pending} pending · contact stays hidden until you approve</span></div>
      {requests.length ? <div className="reqs-grid">{rooms.filter(item=>item.requests.length).map(item=><section className="reqs-grid" aria-label={'Requests for '+item.title} key={item.id}>
        {item.requests.map((request,i)=><RequestCard key={request.id} request={request} index={i} item={item} refresh={refresh}/>)}</section>)}</div> :
      <div className="state-card"><h3>No intro requests yet</h3><p>Introductions from seekers will appear here.</p><Link className="btn line" to="/post">Post a room</Link></div>}</section>}
    <FlatSearches owner={owner}/>
    <ListingReports owner={owner}/></div>
}

function FlatSearches({owner}: {owner: string}) {
  const cache = useQueryClient()
  const key = ['hunt', owner, 'search-buddies']
  const query = useQuery({queryKey: key, queryFn: ({signal}) => mySearchBuddies(signal), enabled: !!owner, staleTime: 0, refetchOnWindowFocus: true, retry: false})

  async function refresh() {
    await Promise.all([
      cache.invalidateQueries({queryKey: key}),
      cache.invalidateQueries({queryKey: ['home', 'buddies']}),
    ])
  }

  return <section aria-labelledby="my-flat-searches">
    <div className="sec-title"><h2 id="my-flat-searches">My flat searches</h2></div>
    {query.isPending && <FlatSearchesPending />}
    {query.isError && <ErrorState size={query.data ? 'inline' : 'panel'} kind="load"
      title={query.data ? 'Could not refresh your flat searches.' : 'Flat searches could not be loaded.'}
      description={query.data ? 'Showing your last loaded flat searches.' : undefined}
      onRetry={() => void query.refetch()} retrying={query.isFetching} />}
    {query.data && (query.data.length ? <div className="reqs-grid">
        {query.data.map(buddy => <FlatSearch key={buddy.id} buddy={buddy} refresh={refresh}/>)}
      </div> : <p>No flat search posted yet. <a href="/#buddies">Post a flat search</a></p>)}
  </section>
}

function FlatSearch({buddy, refresh}: {buddy: OwnedBuddy; refresh: () => Promise<void>}) {
  const action = useMutation({mutationFn: (run: () => Promise<unknown>) => run(), onSuccess: refresh})

  return <article className="req-card">
    <div className="req-top"><h3>{buddy.display_name}</h3><span>{buddy.state === 'active' ? 'Active' : 'Closed'}</span></div>
    <p>{buddy.preferred_areas.join(', ')}</p>
    <p>Budget per person {formatBuddyBudget(buddy)} · Move-in {buddy.move_in}</p>
    {!!buddy.requests.length && <div>
      <h4>Incoming buddy intro requests</h4>
      {buddy.requests.map(request => <div className="req-note" key={request.id}>
        {request.intro_note && <p>{request.intro_note}</p>}
        <div className="req-foot"><span className="req-for">{labels[request.state]}</span>
          {buddy.state === 'active' && request.state === 'pending' && <div className="req-acts">
            <button className="btn green sm" disabled={action.isPending}
              onClick={() => action.mutate(() => decideBuddyConnect(request.id, 'accepted'))}>Accept</button>
            <button className="btn line sm" disabled={action.isPending}
              onClick={() => action.mutate(() => decideBuddyConnect(request.id, 'declined'))}>Decline</button>
          </div>}
        </div>
      </div>)}
    </div>}
    <button className="btn line sm" disabled={action.isPending} onClick={() => {
      if (window.confirm('Delete this flat search and its intro requests?')) action.mutate(() => deleteSearchBuddy(buddy.id))
    }}>Delete search</button>
    {action.isError && <ErrorState size="inline" kind="inline" title={action.error.message || 'Could not update this flat search.'} />}
  </article>
}

function RequestCard({request,index,item,refresh}:{request:RoomRequest;index:number;item:OwnedListing;refresh:()=>Promise<void>}) {
  const decision=useMutation({mutationFn:(state:'accepted'|'declined')=>decideContact(request.id,state),onSuccess:refresh})
  const status=labels[request.state]
  return <article className="req-card"><div className="req-top"><div className="seeker"><div className="avatar">S{index+1}</div>
    <div><h3>Seeker {index+1}</h3><p><time dateTime={request.at}>{new Date(request.at).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'})}</time></p></div></div>
    <span className={'rstatus '+status.toLowerCase()}>{status}</span></div>
    {request.intro_note && <p className="req-note">“{request.intro_note}”</p>}
    <div className="req-foot"><span className="req-for">For: <b>{item.title}</b></span><div className="req-acts">
      {request.state==='pending' && item.is_live && <><button className="btn green sm" disabled={decision.isPending} onClick={()=>decision.mutate('accepted')}>Accept</button>
        <button className="btn line sm" disabled={decision.isPending} onClick={()=>decision.mutate('declined')}>Decline</button></>}
      {request.state==='accepted' && item.is_live && <span className="shared-pill">Contact shared</span>}
      {request.state==='declined' && <span className="req-for">Contact stays private</span>}</div></div>
    {decision.error && <ErrorState size="inline" kind="inline" title={decision.error.message} />}</article>
}

function OwnedRoom({item,refresh}:{item:OwnedListing;refresh:()=>Promise<void>}) {
  const [file,setFile]=useState<File|null>(null)
  const [consent,setConsent]=useState(false)
  const [confirm,setConfirm]=useState<'taken'|'unpublish'|'withdraw_contact'|null>(null)
  const action=useMutation({mutationFn:(run:()=>Promise<string>)=>run(),onSuccess:refresh})
  const photos=usePhotos(item.is_live?[item.id]:[])
  const photo=photos.data?.[item.id]
  const detail=useQuery({queryKey:['public-listing','vacancy',item.id],queryFn:({signal})=>fetchDetail({kind:'vacancy',id:item.id},signal),enabled:item.is_live,retry:false})
  const costs=detail.data && calculateCosts(detail.data.charges,detail.data.rent_basis)
  const actions={taken:'Mark taken',unpublish:'Unpublish',withdraw_contact:'Withdraw contact'} as const
  async function cleanup(message:string) {
    try {await photoOperation({listing_id:item.id});return message}
    catch {return message+'. Photo cleanup can be retried.'}
  }
  function remove() {
    if(!confirm) return
    const operation=confirm
    action.mutate(async()=>{
      await manageRoom(item.id,operation)
      setConfirm(null)
      return cleanup({taken:'Room marked taken',unpublish:'Room unpublished',withdraw_contact:'Contact withdrawn and room removed'}[operation])
    })
  }
  return <section className={'my-listing'+(item.is_live?'':' filled')} aria-label={'Manage '+item.title}>
    <div className="ml-thumb">{photo?<img src={photoURL(photo.thumbnail_key)} alt="Room photo"/>:'No photo attached'}</div>
    <div className="ml-info"><div className="ml-meta"><span className={'live-pill'+(item.is_live?'':' filled')}>
      {item.is_live?'Live':item.state==='taken'?'Taken':item.state==='published'?'Expired or unavailable':'Unpublished'}</span>
      {detail.data && <span>{detail.data.locality} · {detail.data.precision==='exact_society'?'Exact society':'Approx. area'}</span>}</div>
      <h3>{item.title}</h3>{costs && <div className="ml-costs">All-in monthly: <b>{!costs.monthly.complete && 'Known '}{formatMoney(costs.monthly.amount)}</b> · Move-in: <b>{!costs.signing.complete && 'Known '}{formatMoney(costs.signing.amount)}</b></div>}</div>
    <div className="ml-acts">{item.is_live && <Link className="btn line sm" to={'/listing/'+item.id}>View public room</Link>}
      {item.state==='published' && <button className="btn line sm" disabled={action.isPending} onClick={()=>setConfirm('unpublish')}>Unpublish</button>}</div>
    {confirm && <div className="manage-controls ml-confirm"><p>{actions[confirm]} for this room? Seekers will no longer see the listing.</p>
      <div className="ml-confirm-acts"><button className="btn dark sm" disabled={action.isPending} onClick={remove}>Confirm {actions[confirm].toLowerCase()}</button>
      <button className="btn line sm" disabled={action.isPending} onClick={()=>setConfirm(null)}>Cancel</button></div></div>}
    <details className="manage-controls"><summary>Manage room and photo</summary>
      <div className="ml-acts">{item.is_live && <button className="btn line sm" disabled={action.isPending} onClick={()=>action.mutate(async()=>{
        await manageRoom(item.id,'reconfirm');return 'Availability reconfirmed'
      })}>Reconfirm</button>}
      {item.state==='published' && (['taken','withdraw_contact'] as const).map(key=><button key={key} className="btn line sm" disabled={action.isPending} onClick={()=>setConfirm(key)}>{actions[key]}</button>)}</div>
      {item.is_live && <fieldset disabled={action.isPending}><legend>Public room photo</legend>
        <RoomPhoto file={file} consent={consent} onFile={setFile} onConsent={setConsent}/>
        <div className="ml-acts"><button className="btn line sm" disabled={!file||!consent} onClick={()=>action.mutate(async()=>{
          const result=await uploadRoomPhoto(item.id,file!)
          setFile(null);setConsent(false)
          return result?.cleanup_pending?'Public photo added. Previous photo cleanup can be retried.':'Public photo added'
        })}>Upload public photo</button>
        {photo && <button className="btn line sm" onClick={()=>action.mutate(async()=>{
          await withdrawPhoto(item.id);return cleanup('Public photo withdrawn')
        })}>Withdraw photo</button>}</div></fieldset>}
      <button className="btn line sm" disabled={action.isPending} onClick={()=>action.mutate(()=>cleanup('Photo cleanup checked'))}>Retry photo cleanup</button></details>
    {action.error && <ErrorState size="inline" kind="inline" title={action.error.message} />}
    {action.data && <p role="status">{action.data}</p>}
  </section>
}
