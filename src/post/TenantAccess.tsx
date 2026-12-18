import { useEffect,type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { myListings } from '../connect/data'
import './post.css'
import { NavLink, useNavigate, useSearchParams } from 'react-router-dom'
import { HuntAccess } from '../hunt/Hunt'
import { setIntent } from '../auth/intent'
import { useAuth } from '../auth/session'

export function TenantAccess({path,children}:{path:'/post'|'/requests';children:(user:string)=>ReactNode}) {
  const {ready,user}=useAuth()
  const navigate=useNavigate()
  const [params]=useSearchParams()
  const spareRoom=path==='/post' && params.get('intent')==='flatmate'
  const destination=spareRoom?'/post?intent=flatmate':path
  useEffect(()=>{
    if(ready && !user) {
      setIntent({kind:'tenant',path:destination})
      navigate('/choose',{replace:true})
    }
  },[navigate,destination,ready,user])
  return user ? <HuntAccess>{owner=><div className="post-page-root">{path==='/requests' && <WorkspaceHeader owner={owner}/>}{children(owner)}</div>}</HuntAccess> : <main className="hunt-shell"><p role="status">Checking your session…</p></main>
}

function WorkspaceHeader({owner}:{owner:string}) {
  const listings=useQuery({queryKey:['hunt',owner,'owned-listings'],queryFn:({signal})=>myListings(signal),retry:false})
  const pending=listings.data?.reduce((n,room)=>n+room.requests.filter(r=>r.state==='pending').length,0)
  return <div className="page-head"><div><p className="eyebrow">Tenant workspace · Pune</p>
    <h1>Intro requests</h1>
    <p className="sub">Manage your Pune rooms and approve seekers before sharing your private contact.</p></div>
    <nav className="ws-tabs" aria-label="Tenant workspace"><NavLink to="/post">Post a Room</NavLink>
      <NavLink to="/requests">Intro Requests{!!pending && <span className="ws-badge">{pending}</span>}</NavLink></nav></div>
}
