import { useState,type ReactNode } from 'react'
import { useMutation,useQuery,useQueryClient } from '@tanstack/react-query'
import { Link, NavLink } from 'react-router-dom'
import { claimShare,decideShare,getIncompleteIngest,getQueue,getReports,isCurator,listingAction,resolveReport,type QueueItem } from './data'
import './curation.css'

export function CuratorOnly({owner,children}:{owner:string;children:ReactNode}) {
  const role=useQuery({queryKey:['hunt',owner,'curator-role'],queryFn:({signal})=>isCurator(signal),retry:false})
  if (role.isPending) return <p role="status">Checking curator access…</p>
  if (!role.data) return <section className="hunt-panel"><h1>Curator access required</h1><Link to="/hunt">Back to My Hunt</Link></section>
  return <>{children}</>
}
export function CuratorNav({owner}:{owner:string}) {
  const role=useQuery({queryKey:['hunt',owner,'curator-role'],queryFn:({signal})=>isCurator(signal),retry:false})
  return role.data ? <NavLink className={({isActive})=>isActive ? "nav-a active" : "nav-a"} to="/curator">Curation</NavLink> : null
}

export function CuratorQueue({owner}:{owner:string}) {
  const cache=useQueryClient()
  const key=['hunt',owner,'curation']
  const queue=useQuery({queryKey:key,queryFn:({signal})=>getQueue(signal),retry:false})
  const incomplete=useQuery({queryKey:['hunt',owner,'incomplete-ingest'],queryFn:({signal})=>getIncompleteIngest(signal),retry:false})
  async function refresh() {
    await Promise.all([cache.invalidateQueries({queryKey:key}),cache.invalidateQueries({queryKey:['public-catalog']}),
      cache.invalidateQueries({queryKey:['public-listing']})])
  }
  return <div className="curation-shell">
    <div className="hunt-title"><h1>Curation queue</h1><Link className="hunt-primary" to="/curator/intake">Start source intake</Link></div>
    {queue.isPending && <p role="status">Loading submissions…</p>}
    {queue.error && <p role="alert">{queue.error.message}</p>}
    {queue.data?.length===0 && <p>No submissions yet.</p>}
    {queue.data?.map(item=><QueueCard key={item.id} item={item} refresh={refresh}/>)}
    <section className="hunt-panel" aria-labelledby="incomplete-intake">
      <h2 id="incomplete-intake">Incomplete imports</h2>
      {incomplete.isPending && <p role="status">Loading incomplete imports…</p>}
      {incomplete.isError && <p role="alert">Could not load incomplete imports. <button className="hunt-secondary" onClick={()=>void incomplete.refetch()}>Try again</button></p>}
      {incomplete.data?.length===0 && <p>No incomplete imports.</p>}
      <ul>{incomplete.data?.map(item=><li key={item.id}>
        <strong>{item.source}</strong>
        <p>{item.flags.map(flag=>flag.replaceAll('_',' ')).join(', ') || 'Extraction needs review'}</p>
        {item.excerpt&&<p>{item.excerpt}</p>}
        {item.canonical_url&&<a href={item.canonical_url} target="_blank" rel="noopener noreferrer">Open original</a>}
      </li>)}</ul>
    </section>
    <ListingReports owner={owner}/>
  </div>
}

function QueueCard({item,refresh}:{item:QueueItem;refresh:()=>Promise<void>}) {
  const [kind,setKind]=useState<'source_url'|'poster_permission'>(item.preview.source_url?'source_url':'poster_permission')
  const [reason,setReason]=useState('')
  const command=useMutation({mutationFn:async(action:()=>Promise<unknown>)=>{await action();await refresh()}})
  return <article className="hunt-panel curation-card">
    <h2>{item.preview.title}</h2>
    <p>{item.input_kind} · {item.state.replace('_',' ')} · {item.preview.category}</p>
    <p>{item.preview.posted_on ? `Posted ${item.preview.posted_on}` : 'Original posting date unknown'}</p>
    <p>Public pin {item.preview.point.join(', ')}</p>
    {!!item.preview.charges.length && <ul>{item.preview.charges.map((charge,index)=><li key={index}>
      {charge.type}: {charge.amount_inr!==null ? `₹${charge.amount_inr.toLocaleString('en-IN')}`
        : charge.multiplier_months!==null ? `${charge.multiplier_months}× rent` : charge.state}
    </li>)}</ul>}
    {!!item.flags.length && <p>Review flags: {item.flags.map(flag=>flag.replace('_',' ')).join(', ')}</p>}
    {!!item.duplicates.length && <ul aria-label="Possible duplicate listings">{item.duplicates.map(duplicate=><li key={duplicate.id}>
      <Link to={`/listing/${duplicate.id}`}>{duplicate.title}</Link>
    </li>)}</ul>}
    {item.claimable && <button className="hunt-secondary" disabled={command.isPending} onClick={()=>command.mutate(()=>claimShare(item.id))}>
      Assign verification to me
    </button>}
    {item.reviewer_contact && <p>Reviewer-only contact: {item.reviewer_contact}</p>}
    {item.state==='pending' && <form className="hunt-form" onSubmit={event=>{
      event.preventDefault()
      const data=new FormData(event.currentTarget)
      const evidence=kind==='source_url'
        ? {kind,url:String(data.get('url')).trim(),access:String(data.get('access')),verified:data.get('verified')==='on'}
        : {kind,channel:data.get('channel'),handle:String(data.get('handle')).trim(),permission:String(data.get('permission')).trim()}
      command.mutate(()=>decideShare(item.id,'approve',{...evidence,confirmed_on:data.get('confirmed')||null}))
    }}>
      <label>Verification method<select value={kind} onChange={event=>setKind(event.target.value as typeof kind)}>
        <option value="source_url">Verified source post</option><option value="poster_permission">Documented poster permission</option>
      </select></label>
      {kind==='source_url' ? <>
        <label>Verified post URL<input name="url" type="url" maxLength={512} defaultValue={item.preview.source_url}/></label>
        <label>Source access label<input name="access" placeholder="Open post, group access required…" maxLength={120}/></label>
        <label className="curation-check"><input type="checkbox" name="verified"/> I opened this specific post and verified a usable contact route</label>
      </> : <>
        <label>Contact channel<select name="channel" defaultValue="telegram">
          <option value="telegram">Telegram</option><option value="whatsapp">Social media</option>
          <option value="linkedin">LinkedIn</option><option value="instagram">Instagram</option>
        </select></label>
        <label>Poster-approved handle<input name="handle" maxLength={180}/></label>
        <label>Permission evidence<input name="permission" maxLength={500}/></label>
      </>}
      <label>Availability confirmed on<input type="date" name="confirmed"/></label>
      <label>Reason to request changes<input maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label>
      <div className="hunt-actions">
        <button className="hunt-primary" disabled={command.isPending} type="submit">Approve publication</button>
        <button className="hunt-secondary" disabled={command.isPending} type="button"
          onClick={()=>command.mutate(()=>decideShare(item.id,'needs_changes',{reason}))}>Request changes</button>
      </div>
    </form>}
    {item.state==='approved' && item.listing_id && <div className="hunt-actions">
      <Link to={`/listing/${item.listing_id}`}>View published vacancy</Link>
      <button type="button" className="hunt-secondary" disabled={command.isPending}
        onClick={()=>command.mutate(()=>listingAction(item.listing_id!,'bump'))}>Bump</button>
      <button type="button" className="hunt-secondary" disabled={command.isPending}
        onClick={()=>command.mutate(()=>listingAction(item.listing_id!,'reconfirm'))}>Reconfirm availability</button>
      <button type="button" className="hunt-secondary" disabled={command.isPending}
        onClick={()=>command.mutate(()=>decideShare(item.id,'revoke',{}))}>Revoke contact and hide</button>
    </div>}
    {command.error && <p role="alert">{command.error.message}</p>}
  </article>
}

export function ListingReports({owner}:{owner:string}) {
  const cache=useQueryClient()
  const key=['hunt',owner,'reports']
  const reports=useQuery({queryKey:key,queryFn:({signal})=>getReports(signal),retry:false})
  const handle=useMutation({mutationFn:async ({id,action}:{id:string;action:'dismiss'|'taken'|'remove'})=>{
    await resolveReport(id,action)
    await Promise.all([cache.invalidateQueries({queryKey:key}),cache.invalidateQueries({queryKey:['public-catalog']}),
      cache.invalidateQueries({queryKey:['public-listing']}),cache.invalidateQueries({queryKey:['hunt',owner,'owned-listings']})])
  }})
  if(!reports.data?.length) return null
  return <section className="hunt-panel curation-card" aria-label="Listing reports">
    <h2>Listing reports</h2>
    <ul>{reports.data.map(report=><li key={report.id}>
      <strong>{report.title} · {report.kind}</strong>
      {report.reason && <p>{report.reason}</p>}
      {report.kind==='claim' && <p>A claim does not change the current owner.</p>}
      <div className="hunt-actions">
        <button className="hunt-secondary" disabled={handle.isPending} onClick={()=>handle.mutate({id:report.id,action:'dismiss'})}>Dismiss</button>
        {report.kind!=='claim' && <>
          <button className="hunt-secondary" disabled={handle.isPending} onClick={()=>handle.mutate({id:report.id,action:'taken'})}>Confirm taken</button>
          <button className="hunt-secondary" disabled={handle.isPending} onClick={()=>handle.mutate({id:report.id,action:'remove'})}>Remove vacancy</button>
        </>}
      </div>
    </li>)}</ul>
    {handle.error && <p role="alert">{handle.error.message}</p>}
  </section>
}
