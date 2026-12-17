import { Fragment, lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/session'
import { loadHunt } from '../hunt/data'
import { SaveListing } from '../hunt/SaveListing'
import { Contact } from '../connect/Contact'
import { PublicActions } from '../curation/PublicActions'
import { photoURL, usePhotos } from '../connect/data'
import { categories, catalogPath, listingDetailOptions, fetchCitySummary, formatCatalogDate, type Card, type CatalogRef, type Detail } from './catalog'
import { DetailIcon as I } from './DetailIcon'
import { HomeReceipt, receiptFor, Total, TotalCard } from './DetailReceipt'
import './detail.css'

const DetailLocation=lazy(()=>import('./DetailLocation'))
const Brand=()=><Link className="brand" to="/"><I name="home"/>GharJanaHai</Link>
const external={target:'_blank',rel:'noopener noreferrer'}
function Site(){
  const {user}=useAuth()
  const nav=useNavigate()
  const [menu,setMenu]=useState(false)
  const cities=useQuery({queryKey:['city-summary'],queryFn:({signal})=>fetchCitySummary(signal)})
  const hunt=useQuery({queryKey:['hunt',user?.id,'list'],queryFn:({signal})=>loadHunt(signal),enabled:!!user})
  const count=cities.data?.find(c=>c.slug==='pune')?.live_count
  return <header className="site"><Brand/><span className="citypill"><i/>Pune <span>{count!=null&&'· '+count+' live'}</span></span>
    <nav className={'snav'+(menu?' open':'')} aria-label="Primary"><button className="on" onClick={()=>nav('/explore')}>Explore</button>
    <button onClick={()=>location.assign('/#popular-cities')}>Cities</button><button onClick={()=>nav(user?'/hunt':'/choose')}>{user?'My account':'Sign in'}</button></nav>
    <Link className="hunt" to="/hunt"><I name="heart"/><span className="htxt">My Hunt</span><b>{hunt.data?.filter(h=>h.source_ref).length??0}</b></Link>
    <button className="menubtn" aria-label="Toggle navigation" aria-expanded={menu} onClick={()=>setMenu(v=>!v)}>☰</button></header>
}
function relative(date:string){
  const m=Math.max(0,Math.round((Date.now()-Date.parse(date))/60000))
  return m<60?m+' min ago':m<1440?Math.floor(m/60)+'h ago':Math.floor(m/1440)+'d ago'
}
function Head({l}:{l:Detail}){
  const parts=l.title.split(' · ')
  const at=l.title.lastIndexOf(' at ')
  const suffix=', '+l.locality
  const [first,second]=parts.length>1?[parts[0],parts.slice(1).join(' · ')]:
    at>0?[l.title.slice(0,at+3),l.title.slice(at+4)]:
    l.title.endsWith(suffix)?[l.title.slice(0,-suffix.length),l.locality]:l.locality&&l.title.toLowerCase().endsWith(' '+l.locality.toLowerCase())?[l.title.slice(0,-l.locality.length).trimEnd(),l.locality]:[l.title,l.locality]
  const place=l.kind==='place',approx=l.precision==='approx_area'
  return <div className="head"><div className="pills"><span className="pill cat">{categories[l.category]}</span>
    <span className={'pill '+(approx?'approx':'')}><i/>{approx?'Approx. area (~600 m)':place?'Exact location':'Exact society'}</span>
    {place?<span className="pill dir">OpenStreetMap directory · Call to verify</span>:<span className="pill fresh"><i/>{l.last_confirmed_at?'Confirmed '+relative(l.last_confirmed_at):'Freshness unconfirmed'}</span>}
    {l.is_broker&&<span className="pill broker">Broker listing</span>}{l.source_url&&<span className="pill src">Social media source</span>}
    {l.is_demo&&<span className="pill">Demo listing</span>}</div><h1 className="ttl"><span>{first}</span> <span className="t2">{second}</span></h1>
    <div className="sub"><span><I name="pin"/><span><b>{l.locality}</b>, Pune</span></span><span>{place?'OpenStreetMap directory entry':l.poster_name?'Posted by '+l.poster_name:l.source_url?'From a social media post':l.contact_kind==='tenant_request'?'Posted by a tenant':'Poster listing'}</span></div></div>
}
function Freshness({l}:{l:Detail}){
  return <div className="fresh3">{[['Posted',l.posted_at],['Bumped',l.bumped_at],['Last confirmed',l.last_confirmed_at]].map(([label,date])=>
    <div key={label}><div className="eyebrow">{label}</div>{date?<><div className="v">{formatCatalogDate(date)} <small>· {new Date(date).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'})}</small></div>
    <div className={'rel '+(Date.now()-Date.parse(date)<86400000?'hot':'')}><i/>{relative(date)}</div></>:<div className="v nc">{label==='Posted'&&l.kind==='place'?'Not posted · directory entry':label==='Bumped'?'Not bumped yet':'Not confirmed'}</div>}</div>)}</div>
}
function Gallery({l,modal}:{l:Detail;modal:boolean}){
  const photos=usePhotos(l.kind==='vacancy'?[l.id]:[], 60_000)
  const photo=photos.data?.[l.id]?.detail_key ?? l.thumbnail_key
  const [expanded,setExpanded]=useState(false)
  const trigger=useRef<HTMLButtonElement>(null)
  const closeBtn=useRef<HTMLButtonElement>(null)
  function close(){setExpanded(false);trigger.current?.focus({preventScroll:true})}
  useEffect(()=>{
    if(!expanded)return
    closeBtn.current?.focus()
    function key(e:KeyboardEvent){if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close()}if(e.key==='Tab')e.preventDefault()}
    window.addEventListener('keydown',key,true)
    return ()=>window.removeEventListener('keydown',key,true)
  },[expanded])
  const empty=<div className="empty"><span className="emb"><I name="building"/></span><strong>No confirmed photos</strong>
    <p>{l.kind==='place'?'This PG comes from the OpenStreetMap directory. Visit or call to see the rooms, rent per bed and availability.':'No room photos have been confirmed for this listing. Ask the poster for current photos before arranging a visit.'}</p>
    {l.kind==='place'&&<small>© OpenStreetMap contributors</small>}</div>
  const img=photo&&<img src={photoURL(photo)} alt={'Room photo · '+l.title}/>
  const strip=l.source_url&&<a className="src-link-strip" href={l.source_url} {...external}><span>Original post may have extra photos, room videos, or live availability.</span><b>Original post ↗</b></a>
  return <>{modal?<div className="gal">{photo?<><div className="stage"><button className="photo-trigger" ref={trigger} onClick={()=>setExpanded(true)}>{img}</button><button className="chip exp" onClick={()=>setExpanded(true)}>Expand ↗</button><span className="chip cnt">1 / 1 photos</span></div>
    <div className="thumbs"><button aria-label="Open room photo" aria-current="true" onClick={()=>setExpanded(true)}>{img}</button></div></>:empty}{strip}</div>:
    <><div className="mosaic one">{photo?<><button className="ph" ref={trigger} onClick={()=>setExpanded(true)}>{img}</button><button className="chip exp" onClick={()=>setExpanded(true)}><I name="expand"/>View photo</button></>:empty}</div>{strip}</>}
    {expanded&&<div id="lb" className="on" role="dialog" aria-modal="true" aria-label="Photo viewer"><div className="lb-top"><span>{l.title} · 1 / 1</span><button ref={closeBtn} className="lb-x" aria-label="Close photos" onClick={close}>×</button></div><div className="lb-stage">{img}</div><div className="lb-strip">{img}</div></div>}</>
}
function DetailBody({l,close}:{l:Detail;close?:()=>void}){
  const modal=!!close
  const place=l.kind==='place'
  const href=place?'https://www.openstreetmap.org/?mlat='+l.point[1]+'&mlon='+l.point[0]+'#map=18/'+l.point[1]+'/'+l.point[0]:l.source_url
  const path=catalogPath(l)
  const sourceLabel=place?'Open on OSM':'Go to original post'
  const [toast,setToast]=useState('')
  useEffect(()=>{if(toast){const timer=setTimeout(()=>setToast(''),3000);return ()=>clearTimeout(timer)}},[toast])
  const share=<button className="tbtn" aria-label="Share listing" onClick={async()=>{
    try{await navigator.clipboard.writeText(new URL(path,location.origin).href);setToast('Link copied')}
    catch{setToast('Copy this link: '+new URL(path,location.origin).href)}
  }}><I name="share"/><span className="lbl">Share</span></button>
  const save=<SaveListing source={{id:l.id,kind:l.kind}} variant="tbtn"/>
  const source=href&&<a className="fullbtn" href={href} {...external}>{sourceLabel} ↗</a>
  const full=<Link className={href?'tbtn':'fullbtn'} to={path} aria-label="Open full page">{href&&<I name="ext"/>}<span className={href?'lbl':''}>Open full page ↗</span></Link>
  const r=receiptFor(l)
  const totals=<TotalCard receipt={r}/>
  const report=l.kind==='vacancy'&&<PublicActions id={l.id} thirdParty={false} view="report"/>
  const contact=<div className="contact" id="contact"><h3>{place?'Verify this directory PG':l.source_url?'Contact the original poster':l.contact_kind==='poster_permission'?(l.is_broker?'Broker desk contact':'Poster contact'):'Request a private intro'}</h3>
    <p className="lt">{place?'Visit or call to confirm rent per bed, vacancy and house rules.':l.source_url?'Open the original social media post for contact details and current availability.':l.contact_kind==='tenant_request'?'The tenant reviews your request before sharing contact details.':'Contact details are shared with the poster’s permission.'}</p>
    {href?<a className="btn gold" href={href} {...external}><I name={place?'pin':'ext'}/>{sourceLabel} ↗</a>:l.contact_kind==='tenant_request'?<Contact id={l.id}/>:l.contact_kind==='poster_permission'&&!l.is_demo?<PublicActions id={l.id} thirdParty view="contact"/>:<p>Contact unavailable</p>}
    <p className="guard"><I name="lock"/><span>GharJanaHai never collects tokens or deposits. Pay only after you've seen the home.</span></p></div>
  const sections=<><Freshness l={l}/><HomeReceipt listing={l} receipt={r}/><Suspense fallback={<p>Loading location…</p>}><DetailLocation listing={l}/></Suspense></>
  return <>{modal&&<header className="bar"><Brand/><span className="loc">{l.locality}</span><span className="sp"/>{share}{save}{full}{source}<button className="xbtn" aria-label="Close property details" onClick={close}>×</button></header>}
    <div id="scroller">{modal?<div className="wrap"><Head l={l}/><div className="hero"><Gallery l={l} modal/>{totals}</div>{sections}
    <section className="sec"><div className="sh"><span className="num">04</span><h2>Get in touch</h2></div>{contact}{report}</section>
    <p className="endnote">Listing {l.id} · GharJanaHai · Honest rentals for Pune</p></div>:
    <><Site/><div className="crumbbar"><Link className="backbtn" to="/explore"><I name="back"/>Back to Explore</Link>
    <span className="crumbs">Explore Pune / {l.locality} / <b>{l.precision==='approx_area'?'Approx. area':l.title}</b></span><span className="sp"/>{source}{share}{save}</div>
    <main className="fp"><Head l={l}/><div className="fp-grid"><div className="fp-main"><Gallery l={l} modal={false}/>{sections}<div style={{marginTop:28}}>{report}</div></div>
    <aside className="rail" aria-label="Receipt and contact">{totals}{contact}</aside></div><p className="endnote">{path} · Honest rentals for Pune</p></main></>}</div>
    <footer className="dock"><div className={'dk-tot'+(place?' onq':'')}>{r.summary.map((row,i)=><Fragment key={row.label}>{i===1&&<span className="sepv"/>}<div><small>{row.partial&&<span className="kn">Known · </span>}<span className="ll">{row.label}</span><span className="ls">{i?'Move-in':'Monthly'}</span></small><b className={row.quoted?'':'onq'}><Total row={row}/></b></div></Fragment>)}</div>
    <span className="sp"/><SaveListing source={{kind:l.kind,id:l.id}} variant="savebtn"/>
    {l.source_url?<a className="btn gold" href={l.source_url} {...external}><span className="lbl">Go to original post ↗</span><span className="lbs">View post ↗</span></a>:
    <button className="btn gold" onClick={()=>document.getElementById('contact')?.scrollIntoView({behavior:'smooth',block:'center'})}>{place?'Verify on site':'Get in touch'}</button>}</footer>
    <div id="toast" className={toast?'on':''} role="status">{toast}</div></>
}

export function ListingDetail({kind,modalId,initialCard,onClose}:{kind:CatalogRef['kind'];modalId?:string;initialCard?:Card;onClose?:()=>void}){
  const params=useParams()
  const id=modalId??params.id
  const valid=!!id&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
  const detail=useQuery({
    ...listingDetailOptions(kind,id),
    enabled:valid,
    placeholderData:valid&&initialCard?.id===id&&initialCard?.kind===kind
      ? {...initialCard,source_url:initialCard.source_url??null,source_access:null}
      : undefined,
  })
  const shell=useRef<HTMLDivElement>(null)
  const closeRef=useRef(onClose)
  useEffect(()=>{closeRef.current=onClose},[onClose])
  useEffect(()=>{
    if(!modalId)return
    const prior=document.activeElement as HTMLElement|null
    shell.current?.focus({preventScroll:true})
    function key(e:KeyboardEvent){
      if(e.key==='Escape'&&!e.defaultPrevented){e.preventDefault();closeRef.current?.()}
    }
    document.addEventListener('keydown',key)
    return ()=>{document.removeEventListener('keydown',key);prior?.focus({preventScroll:true})}
  },[modalId])
  return <div className={modalId?'detail-modal-root':'detail-page-root'}>{onClose&&<div id="scrim" onClick={onClose}/>}
    <div ref={shell} id="shell" tabIndex={-1} role={modalId?'dialog':undefined} aria-modal={modalId?true:undefined} aria-label={detail.data?.title??'Property details'}>
    {detail.data?<DetailBody key={detail.data.id} l={detail.data} close={onClose}/>:<div className="wrap"><p role="status">
    {valid&&detail.isPending?'Loading listing…':detail.isError?'Couldn’t load this listing.':'Listing isn’t available'}</p>
    {detail.isError&&<button onClick={()=>void detail.refetch()}>Try again</button>}{onClose?<button onClick={onClose}>Close property details</button>:<Link to="/explore">Back to Explore</Link>}</div>}</div></div>
}
