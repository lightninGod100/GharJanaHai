import { ErrorState } from '../components/ui/ErrorState'
import { useEffect,useRef,useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { clearIntent,readIntent } from '../auth/intent'
import { useSignIn } from '../auth/useSignIn'
import { useAuth } from '../auth/session'
import { revealContact,type Handle } from '../connect/data'
import { submitReport,type ReportKind } from './data'
import { DetailIcon } from '../discover/DetailIcon'
import './curation.css'

type Props={id:string;thirdParty:boolean;view?:'contact'|'report'}
export function PublicActions({id,thirdParty,view}:Props) {
  const {user,ready}=useAuth()
  return <Actions key={`${user?.id ?? 'guest'}:${id}`} id={id} signedIn={!!user} ready={ready} thirdParty={thirdParty} view={view}/>
}
function Actions({id,signedIn,ready,thirdParty,view}:Props & {signedIn:boolean;ready:boolean}) {
  const signIn=useSignIn()
  const [open,setOpen]=useState(false)
  const [handle,setHandle]=useState<Handle|null>(null)
  const resumed=useRef(false)
  const report=useMutation({mutationFn:({kind,reason}:{kind:ReportKind;reason:string})=>submitReport(id,kind,reason)})
  const reveal=useMutation({mutationFn:()=>revealContact(id),onSuccess:setHandle})
  const revealNow=reveal.mutate
  useEffect(()=>{
    const intent=readIntent()
    if(!signedIn || resumed.current || (intent?.kind!=='report'&&intent?.kind!=='reveal') || intent.source.id!==id) return
    if ((view==='contact' && intent.kind==='report') || (view==='report' && intent.kind==='reveal')) return
    resumed.current=true
    clearIntent()
    if(intent.kind==='report') setOpen(true)
    else if(thirdParty) revealNow()
  },[signedIn,id,thirdParty,revealNow,view])

  function action(kind:'report'|'reveal') {
    if(!signedIn) {
      signIn({kind,source:{kind:'vacancy',id}})
    } else if(kind==='report') setOpen(!open)
    else reveal.mutate()
  }

  if(view==='report') return <section className="report" aria-label="Listing actions">
    <button type="button" className="rep-toggle" aria-expanded={open} onClick={()=>setOpen(!open)}>
      <DetailIcon name="flag"/>Something off? Report or claim this listing<span className="chev"><DetailIcon name="chev"/></span></button>
    {report.isSuccess ? <p className="rep-done" role="status"><DetailIcon name="check"/>Report received for review</p> :
      open && <form className="rep-body" onSubmit={event=>{
        event.preventDefault()
        if(!signedIn){action('report');return}
        const fields=new FormData(event.currentTarget)
        report.mutate({kind:fields.get('kind') as ReportKind,reason:String(fields.get('reason')??'')})
      }}>
        <div className="reasons" role="radiogroup" aria-label="Report type">
          {Object.entries({claim:'Claim this listing',taken:'Mark taken',remove:'Remove listing'}).map(([kind,label])=>
            <label key={kind}><input required name="kind" value={kind} type="radio"/><span>{label}</span></label>)}</div>
        <textarea aria-label="Reason or verification details" placeholder="Optional details" maxLength={500} name="reason"/>
        <button className="btn dark" disabled={!ready||report.isPending}>Send report</button>
        {report.error&&<ErrorState size="inline" kind="inline" title={report.error.message} />}
      </form>}</section>
  return <section className={view==='contact'?'contact-actions':'curation-card'} aria-label="Listing actions">
    <div className="hunt-actions">
      {thirdParty&&!handle && <button className={view==='contact'?'btn gold':'hunt-primary'} type="button" disabled={!ready||reveal.isPending}
        onClick={()=>action('reveal')}>Reveal contact</button>}
      {view!=='contact' && <button aria-expanded={open} className="hunt-secondary" type="button" disabled={!ready}
        onClick={()=>action('report')}>Report listing</button>}
    </div>
    {handle && <p><strong>{handle.channel==='whatsapp'?'social media':handle.channel}</strong> {handle.handle}</p>}
    {reveal.error && <ErrorState size="inline" kind="inline" title={reveal.error.message} />}
    {open && <form className="hunt-form" onSubmit={event=>{
      event.preventDefault()
      if(!signedIn){action('report');return}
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
      {report.error && <ErrorState size="inline" kind="inline" title={report.error.message} />}
      {report.isSuccess && <p role="status">Report received for review.</p>}
    </form>}
  </section>
}
