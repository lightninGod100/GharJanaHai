import { useEffect,type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { HuntAccess } from '../hunt/Hunt'
import { setIntent } from '../auth/intent'
import { useAuth } from '../auth/session'

export function TenantAccess({path,children}:{path:'/post'|'/requests';children:(user:string)=>ReactNode}) {
  const {ready,user}=useAuth()
  const navigate=useNavigate()
  useEffect(()=>{
    if(ready && !user) {
      setIntent({kind:'tenant',path})
      navigate('/choose',{replace:true})
    }
  },[navigate,path,ready,user])
  return user ? <HuntAccess>{children}</HuntAccess> : <main className="hunt-shell"><p role="status">Checking your session…</p></main>
}
