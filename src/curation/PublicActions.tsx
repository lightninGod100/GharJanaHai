import { useEffect,useRef,useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { clearIntent,readIntent,setIntent } from '../auth/intent'
import { useAuth } from '../auth/session'
import { revealContact,type Handle } from '../connect/data'
import { submitReport,type ReportKind } from './data'
import './curation.css'

export function PublicActions({id,thirdParty}:{id:string;thirdParty:boolean}) {
  const {user,ready}=useAuth()
  return <Actions key={`${user?.id ?? 'guest'}:${id}`} id={id} signedIn={!!user} ready={ready} thirdParty={thirdParty}/>
}
function Actions({id,signedIn,ready,thirdParty}:{id:string;signedIn:boolean;ready:boolean;thirdParty:boolean}) {
  const navigate=useNavigate()
  const [open,setOpen]=useState(false)
  const [handle,setHandle]=useState<Handle|null>(null)
  const resumed=useRef(false)
  const report=useMutation({mutationFn:({kind,reason}:{kind:ReportKind;reason:string})=>submitReport(id,kind,reason)})
  const reveal=useMutation({mutationFn:()=>revealContact(id),onSuccess:setHandle})
  const revealNow=reveal.mutate
  useEffect(()=>{
    const intent=readIntent()
    if(!signedIn || resumed.current || (intent?.kind!=='report'&&intent?.kind!=='reveal') || intent.source.id!==id) return
    resumed.current=true
    clearIntent()
    if(intent.kind==='report') setOpen(true)
    else if(thirdParty) revealNow()
  },[signedIn,id,thirdParty,revealNow])

  function action(kind:'report'|'reveal') {
    if(!signedIn) {
      setIntent({kind,source:{kind:'vacancy',id}})
      navigate('/choose')
    } else if(kind==='report') setOpen(!open)
    else reveal.mutate()
  }

  return <section className="curation-card" aria-label="Listing actions">
    <div className="hunt-actions">
      {thirdParty&&!handle && <button className="hunt-primary" type="button" disabled={!ready||reveal.isPending}
        onClick={()=>action('reveal')}>Reveal contact</button>}
      <button className="hunt-secondary" type="button" disabled={!ready} onClick={()=>action('report')}>Report listing</button>
    </div>
    {handle && <p><strong>{handle.channel}</strong> {handle.handle}</p>}
    {reveal.error && <p role="alert">{reveal.error.message}</p>}
    {open && <form className="hunt-form" onSubmit={event=>{
      event.preventDefault()
      const fields=new FormData(event.currentTarget)
      report.mutate({kind:fields.get('kind') as ReportKind,reason:String(fields.get('reason')??'')})
    }}>
      <label>Report type<select name="kind">
        <option value="claim">Claim this listing</option>
        <option value="taken">Mark taken</option>
        <option value="remove">Remove listing</option>
      </select></label>
      <label>Reason or verification details<input name="reason" maxLength={500}/></label>
      <button className="hunt-primary" disabled={report.isPending||report.isSuccess}>Send report</button>
      {report.error && <p role="alert">{report.error.message}</p>}
      {report.isSuccess && <p role="status">Report received for review.</p>}
    </form>}
  </section>
}
