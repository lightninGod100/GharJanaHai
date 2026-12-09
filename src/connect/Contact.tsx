import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { clearIntent, readIntent, setIntent } from '../auth/intent'
import { useAuth } from '../auth/session'
import { getContactState, requestContact, revealContact, type Handle } from './data'

export function Contact({id}:{id:string}) {
  const {user,ready}=useAuth()
  return <ContactAction key={`${id}:${user?.id ?? 'guest'}`} id={id} userId={user?.id} ready={ready}/>
}

function ContactAction({id,userId,ready}:{id:string;userId?:string;ready:boolean}) {
  const navigate=useNavigate()
  const queryClient=useQueryClient()
  const [contact,setContact]=useState<Handle|null>(null)
  const pending=useRef(false)
  const key=['hunt',userId,'contact',id]
  const current=useQuery({queryKey:key,queryFn:({signal})=>getContactState(id,signal),enabled:!!userId,retry:false})
  const request=useMutation({
    mutationFn:()=>requestContact(id),
    onSuccess:()=>{
      const intent=readIntent()
      if(intent?.kind==='contact' && intent.source.id===id) clearIntent()
      void queryClient.invalidateQueries({queryKey:key})
    },
  })
  const reveal=useMutation({mutationFn:()=>revealContact(id),onSuccess:setContact})
  const requestNow=request.mutate
  useEffect(()=>{
    const intent=readIntent()
    if(userId && !pending.current && intent?.kind==='contact' && intent.source.id===id) {
      pending.current=true
      requestNow()
    }
  },[id,requestNow,userId])
  if(current.data?.is_owner) return null
  const state=current.data?.state
  return <section className="hunt-actions" aria-label="Room contact">
    {state==='pending' && <p role="status">Request pending</p>}
    {state==='declined' && <p role="status">Request declined</p>}
    {state==='accepted' && !contact && <button className="hunt-primary" type="button" disabled={reveal.isPending}
      onClick={()=>reveal.mutate()}>Reveal contact</button>}
    {contact && state==='accepted' && <div><strong>{contact.channel}</strong><p>{contact.handle}</p></div>}
    {!state && <button className="hunt-secondary" type="button" disabled={!ready||request.isPending||(!!userId&&current.isPending)}
      onClick={()=>{
        if(userId) request.mutate()
        else { setIntent({kind:'contact',source:{kind:'vacancy',id}});navigate('/choose') }
      }}>Request contact</button>}
    {(request.error || reveal.error) && <p role="alert">{(request.error || reveal.error)?.message}</p>}
  </section>
}
