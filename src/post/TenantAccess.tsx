import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { myListings } from '../connect/data'
import './post.css'
import { NavLink } from 'react-router-dom'
import { HuntAccess } from '../hunt/Hunt'

export function TenantAccess({path,children}:{path:'/post'|'/requests';children:(user:string)=>ReactNode}) {
  const isRequests = path === '/requests'
  return <HuntAccess>{owner=><div className={isRequests ? 'post-page-root requests-page' : 'post-page-root'}>
    {isRequests && <WorkspaceHeader owner={owner}/>}
    {children(owner)}
  </div>}</HuntAccess>
}

function WorkspaceHeader({owner}:{owner:string}) {
  const listings=useQuery({queryKey:['hunt',owner,'owned-listings'],queryFn:({signal})=>myListings(signal),staleTime:0,refetchOnWindowFocus:true,retry:false})
  const pending=listings.data?.reduce((n,room)=>n+room.requests.filter(r=>r.state==='pending').length,0)
  return <div className="page-head"><div><p className="eyebrow">Tenant workspace · Pune</p>
    <h1>Intro requests</h1>
    <p className="sub">Manage your Pune rooms and approve seekers before sharing your private contact.</p></div>
    <nav className="ws-tabs" aria-label="Tenant workspace"><NavLink to="/post">Post a Room</NavLink>
      <NavLink to="/requests">Intro Requests{!!pending && <span className="ws-badge">{pending}</span>}</NavLink></nav></div>
}
