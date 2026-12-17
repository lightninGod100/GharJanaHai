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
  return user ? <HuntAccess>{owner=><div className="post-page-root"><WorkspaceHeader owner={owner} path={path} spareRoom={spareRoom}/>{children(owner)}</div>}</HuntAccess> : <main className="hunt-shell"><p role="status">Checking your session…</p></main>
}

function WorkspaceHeader({owner,path,spareRoom}:{owner:string;path:'/post'|'/requests';spareRoom:boolean}) {
  const listings=useQuery({queryKey:['hunt',owner,'owned-listings'],queryFn:({signal})=>myListings(signal),retry:false})
  const pending=listings.data?.reduce((n,room)=>n+room.requests.filter(r=>r.state==='pending').length,0)
  return <div className="page-head"><div><p className="eyebrow">Tenant workspace · {spareRoom?'Occupied flat · Pune':'Pune'}</p>
    <h1>{spareRoom?'Post a spare room':path==='/post'?'Post a room':'Intro requests'}</h1>
    <p className="sub">{spareRoom?'Looking for a flatmate for your occupied Pune flat? Free direct listing with ₹0 brokerage. Your contact stays private until you approve an intro.'
      :path==='/post'?'Free direct room listing with ₹0 brokerage. Your contact stays private until you approve an intro.'
      :'Manage your Pune rooms and approve seekers before sharing your private contact.'}</p></div>
    <nav className="ws-tabs" aria-label="Tenant workspace"><NavLink to={spareRoom?'/post?intent=flatmate':'/post'}>Post a Room</NavLink>
      <NavLink to="/requests">Intro Requests{!!pending && <span className="ws-badge">{pending}</span>}</NavLink></nav></div>
}
