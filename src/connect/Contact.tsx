import { ErrorState } from '../components/ui/ErrorState'
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { clearIntent, readIntent } from '../auth/intent'
import { useSignIn } from '../auth/useSignIn'
import { useAuth } from '../auth/session'
import { getContactState, requestContact, revealContact, type Handle } from './data'

export function Contact({id}:{id:string}) {
  const {user,ready}=useAuth()
  return <ContactAction key={`${id}:${user?.id ?? 'guest'}`} id={id} userId={user?.id} ready={ready}/>
}

function ContactAction({id,userId,ready}:{id:string;userId?:string;ready:boolean}) {
  const signIn=useSignIn()
  const queryClient=useQueryClient()
  const [contact,setContact]=useState<Handle|null>(null)
  const [intro,setIntro]=useState('')
  const pending=useRef(false)
  const key=['hunt',userId,'contact',id]
  const current=useQuery({queryKey:key,queryFn:({signal})=>getContactState(id,signal),enabled:!!userId,staleTime:0,refetchOnWindowFocus:true,retry:false})
  const request=useMutation({
    mutationFn:(note:string)=>requestContact(id,note.trim() || undefined),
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
      requestNow(intent.intro??'')
    }
  },[id,requestNow,userId])
  if(current.data?.is_owner) return null
  const state=current.data?.state
  return <section className="hunt-actions" aria-label="Room contact">
    {state==='pending' && <p role="status">Request pending</p>}
    {state==='declined' && <p role="status">Request declined</p>}
    {state==='accepted' && !contact && <button className="hunt-primary" type="button" disabled={reveal.isPending}
      onClick={()=>reveal.mutate()}>Reveal contact</button>}
    {contact && state==='accepted' && <div><strong>{contact.channel==='whatsapp'?'social media':contact.channel}</strong><p>{contact.handle}</p></div>}
    {!state && <><textarea aria-label="Optional intro note" maxLength={500} value={intro} onChange={e=>setIntro(e.target.value)}
      placeholder="Optional: who you are, move-in month, where you work…"/>
      <button className="btn gold" type="button" disabled={!ready||request.isPending||(!!userId&&current.isPending)}
      onClick={()=>{
        if(userId) request.mutate(intro)
        else signIn({kind:'contact',source:{kind:'vacancy',id},intro})
      }}>Request private intro</button></>}
    {(request.error || reveal.error) && <ErrorState size="inline" kind="inline" title={(request.error || reveal.error)?.message} />}
  </section>
}
