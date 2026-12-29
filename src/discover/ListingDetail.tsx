import { ErrorState } from '../components/ui/ErrorState'
import { cityAtPoint, type CityConfig } from '../cities'
import { formatListingTitle } from '../listingLayout'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { lazyMap } from '../components/lazyMap'
import { Fragment, useEffect, useRef, useState } from 'react'
import { Bone, LoadingStatus } from '../components/Skeleton'
import { Navbar, scrollToTop } from '../components/Navbar'
import { SiteFooter } from '../components/SiteFooter'
import { NoPhotoBackdrop } from '../components/NoPhotoBackdrop'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useIsDev } from '../auth/useIsDev'
import { DevUnpublish } from './DevUnpublish'
import { DevFeatureHome } from './DevFeatureHome'
import { SaveListing } from '../hunt/SaveListing'
import { Contact } from '../connect/Contact'
import { PublicActions } from '../curation/PublicActions'
import { photoURL, usePhotos } from '../connect/data'
import { categories, catalogPath, listingDetailOptions, formatCatalogDate, type Card, type CatalogRef, type Detail } from './catalog'
import { DetailIcon as I } from './DetailIcon'
import { HomeReceipt, receiptFor, Total, TotalCard } from './DetailReceipt'
import { trackEvent } from '../analytics/track'
import { useListingEngagement } from '../analytics/useListingEngagement'
import { SimilarListings } from './SimilarListings'
import { isMagicBricksDetailUrl } from '../../supabase/functions/_shared/ingest/magicbricks'
import './detail.css'

const DetailLocation = lazyMap(() => import('./DetailLocation'),
  <section className="sec" aria-busy="true">
    <div aria-hidden="true"><div className="sh"><span className="num"><Bone w="24px" /></span><h2><Bone w="180px" /></h2></div>
      <div className="mapbox skel-fill skel-wave" />
    </div>
  </section>)
const Brand=({close}:{close:()=>void})=><Link className="brand" to="/" onClick={e=>{
  if(e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return
  close()
  if(window.location.pathname==='/')scrollToTop(true)
}}><I name="home"/>GharJanaHai</Link>
const external={target:'_blank',rel:'noopener noreferrer'}
function trackOutbound(listing: Detail) {
  void trackEvent({ eventType: 'contact_click', path: catalogPath(listing), listingKind: listing.kind, listingId: listing.id })
}
function relative(date:string){
  const m=Math.max(0,Math.round((Date.now()-Date.parse(date))/60000))
  return m<60?m+' min ago':m<1440?Math.floor(m/60)+'h ago':Math.floor(m/1440)+'d ago'
}
function Head({l,city}:{l:Detail;city:CityConfig}){
  const title = formatListingTitle(l.title)
  const parts=title.split(' · ')
  const at=title.lastIndexOf(' at ')
  const suffix=', '+l.locality
  const [first,second]=parts.length>1?[parts[0],parts.slice(1).join(' · ')]:
    at>0?[title.slice(0,at+3),title.slice(at+4)]:
    title.endsWith(suffix)?[title.slice(0,-suffix.length),l.locality]:l.locality&&title.toLowerCase().endsWith(' '+l.locality.toLowerCase())?[title.slice(0,-l.locality.length).trimEnd(),l.locality]:[title,l.locality]
  const place=l.kind==='place',approx=l.precision==='approx_area'
  const magicBricks=isMagicBricksDetailUrl(l.source_url)
  return <div className="head"><div className="pills"><span className="pill cat">{categories[l.category]}</span>
    <span className={'pill '+(approx?'approx':'')}><i/>{approx?'Approx. area (~600 m)':place?'Exact location':'Exact society'}</span>
    {place?<span className="pill dir">OpenStreetMap directory · Call to verify</span>:<span className="pill fresh"><i/>{magicBricks?'Availability unverified':l.last_confirmed_at?(l.posted_at?'Confirmed ':'Seen ')+relative(l.last_confirmed_at):'Freshness unconfirmed'}</span>}
    {l.is_broker&&<span className="pill broker">Brokerage applicable</span>}{l.source_url&&<span className="pill src">{magicBricks?'MagicBricks':'Social media source'}</span>}
    {l.is_demo&&<span className="pill">Demo listing</span>}</div><h1 className="ttl"><span>{first}</span> <span className="t2">{second}</span></h1>
    <div className="sub"><span><I name="pin"/><span><b>{l.locality}</b>, {city.name}</span></span><span>{place?'OpenStreetMap directory entry':magicBricks?'Asking rent from MagicBricks':l.poster_name?'Posted by '+l.poster_name:l.source_url?'From a social media post':l.contact_kind==='tenant_request'?'Posted by a tenant':'Poster listing'}</span></div></div>
}
function EngagementStrip({l,confirmed}:{l:Detail;confirmed:boolean}){
  const { liveViewers, totalViews } = useListingEngagement(l.kind, confirmed ? l.id : undefined)
  if(liveViewers<2 && totalViews<1) return null
  return <div className="eng-strip" aria-label="Listing activity">
    <span className="eng-left">{liveViewers>=2&&<span className="pill live-viewers"><i aria-hidden="true"/>{liveViewers} viewing now</span>}</span>
    <span className="eng-right">{totalViews>=1&&<span className="pill view-count">{totalViews} {totalViews===1?'view':'views'}</span>}</span>
  </div>
}
function Freshness({l}:{l:Detail}){
  const magicBricks=isMagicBricksDetailUrl(l.source_url)
  const seen = magicBricks || (!l.posted_at && l.kind !== 'place')
  return <div className="fresh3">{[[seen?'First seen':'Posted',l.posted_at??l.last_confirmed_at],
    ['Bumped',l.bumped_at],['Last confirmed',seen?null:l.last_confirmed_at]].map(([label,date])=>
    <div key={label}><div className="eyebrow">{label}</div>{date?<><div className="v">{formatCatalogDate(date)} <small>· {new Date(date).toLocaleTimeString('en-IN',{hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'})}</small></div>
    <div className={'rel '+(Date.now()-Date.parse(date)<86400000?'hot':'')}><i/>{relative(date)}</div></>:<div className="v nc">{label==='Posted'&&l.kind==='place'?'Not posted · directory entry':label==='Bumped'?'Not bumped yet':'Not confirmed'}</div>}</div>)}</div>
}
type ListingPhoto = NonNullable<ReturnType<typeof usePhotos>['data']>[string]

function Gallery({l,modal,photo}:{l:Detail;modal:boolean;photo?:ListingPhoto}){
  const fallback=photo?.detail_key ?? l.thumbnail_key
  const gallery=photo?.gallery?.length ? photo.gallery :
    fallback ? [{detail_key:fallback,thumbnail_key:photo?.thumbnail_key ?? fallback}] : []
  const [selected,setSelected]=useState(0)
  const active=Math.min(selected,gallery.length-1)
  const [expanded,setExpanded]=useState(false)
  const trigger=useRef<HTMLButtonElement>(null)
  const closeBtn=useRef<HTMLButtonElement>(null)
  const viewer=useRef<HTMLDivElement>(null)
  function close(){setExpanded(false);trigger.current?.focus({preventScroll:true})}
  useEffect(()=>{
    if(!expanded)return
    closeBtn.current?.focus()
    function key(e:KeyboardEvent){
      if(e.key==='Escape'){
        e.preventDefault()
        e.stopImmediatePropagation()
        close()
      }
      if(e.key==='ArrowLeft' || e.key==='ArrowRight'){
        e.preventDefault()
        if(gallery.length) setSelected(index=>(Math.min(index,gallery.length-1)+(e.key==='ArrowRight'?1:-1)+gallery.length)%gallery.length)
      }
      if(e.key==='Tab'){
        const controls=Array.from(viewer.current?.querySelectorAll('button') ?? [])
        const index=controls.indexOf(document.activeElement as HTMLButtonElement)
        e.preventDefault()
        controls[(index+(e.shiftKey?-1:1)+controls.length)%controls.length]?.focus()
      }
    }
    window.addEventListener('keydown',key,true)
    return ()=>window.removeEventListener('keydown',key,true)
  },[expanded,gallery.length])
  const empty=<div className="empty empty-backdrop"><NoPhotoBackdrop category={l.category} size="hero"/></div>
  const img=gallery[active] && <img fetchPriority="high" decoding="async" src={photoURL(gallery[active].detail_key)} alt={'Room photo · '+formatListingTitle(l.title)}/>
  const count=`${active+1} / ${gallery.length}`
  const thumbs=gallery.map((item,index)=><button key={item.detail_key} type="button" aria-label={`Show room photo ${index+1}`}
    aria-current={index===active ? 'true' : undefined} onClick={()=>setSelected(index)}>
    <img loading="lazy" decoding="async" src={photoURL(item.thumbnail_key)} alt=""/>
  </button>)
  const strip=l.source_url&&<a className="src-link-strip" href={l.source_url} {...external} onClick={()=>trackOutbound(l)}><span>Original post may have extra photos, room videos, or live availability.</span><b>Original post ↗</b></a>
  return <>{modal?<div className="gal">{img?<><div className="stage"><button className="photo-trigger" ref={trigger} onClick={()=>setExpanded(true)}>{img}</button><button className="chip exp" onClick={()=>setExpanded(true)}>Expand ⤢</button><span className="chip cnt">{count} photos</span></div>
    <div className="thumbs">{thumbs}</div></>:empty}{strip}</div>:
    <><div className="mosaic one">{img?<><button className="ph" ref={trigger} onClick={()=>setExpanded(true)}>{img}</button><button className="chip exp" onClick={()=>setExpanded(true)}><I name="expand"/>{gallery.length>1?'View photos':'View photo'}</button></>:empty}</div>
    {gallery.length>1&&<div className="thumbs">{thumbs}</div>}{strip}</>}
    {expanded&&img&&<div ref={viewer} id="lb" className="on" role="dialog" aria-modal="true" aria-label="Photo viewer"><div className="lb-top"><span>{formatListingTitle(l.title)} · {count}</span><button ref={closeBtn} className="lb-x" aria-label="Close photos" onClick={close}>×</button></div><div className="lb-stage">{img}</div><div className="lb-strip">{thumbs}</div></div>}</>
}
function DetailBody({l,close,confirmed,photo}:{l:Detail;close?:()=>void;confirmed:boolean;photo?:ListingPhoto}){
  const modal=!!close
  const city=cityAtPoint(l.point)
  const explorePath=city.slug==='pune'?'/explore':'/explore?city='+city.slug
  const isDev=useIsDev()
  const navigate=useNavigate()
  const devActions=isDev&&confirmed&&l.kind==='vacancy'&&<div className="detail-dev-actions">
    <DevUnpublish id={l.id} onSuccess={close??(()=>navigate(explorePath,{replace:true}))}/>
  </div>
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
  const feature=isDev&&confirmed&&l.kind==='vacancy'&&<DevFeatureHome card={l}/>
  const source=href&&<a className="fullbtn" href={href} {...external} onClick={()=>trackOutbound(l)}>{sourceLabel} ↗</a>
  const full=<a className="tbtn" href={path} {...external} aria-label="Open full page"><I name="ext"/><span className="lbl">Open full page</span></a>
  const r=receiptFor(l)
  const totals=<TotalCard receipt={r}/>
  const report=l.kind==='vacancy'&&<PublicActions id={l.id} thirdParty={false} view="report"/>
  const contact=<div className="contact" id="contact"><h3>{place?'Verify this directory PG':l.source_url?'Contact the original poster':l.contact_kind==='poster_permission'?(l.is_broker?'Broker desk contact':'Poster contact'):'Request a private intro'}</h3>
    <p className="lt">{place?'Visit or call to confirm rent per bed, vacancy and house rules.':l.source_url?'Open the original listing for contact details and current availability.':l.contact_kind==='tenant_request'?'The tenant reviews your request before sharing contact details.':'Contact details are shared with the poster’s permission.'}</p>
    {href?<a className="btn gold" href={href} {...external} onClick={()=>trackOutbound(l)}><I name={place?'pin':'ext'}/>{sourceLabel} ↗</a>:l.contact_kind==='tenant_request'?<Contact id={l.id}/>:l.contact_kind==='poster_permission'&&!l.is_demo?<PublicActions id={l.id} thirdParty view="contact"/>:<p>Contact unavailable</p>}
    <p className="guard"><I name="lock"/><span>GharJanaHai never collects tokens or deposits. Pay only after you've seen the home.</span></p></div>
  const sections=<><EngagementStrip l={l} confirmed={confirmed}/><Freshness l={l}/><HomeReceipt listing={l} receipt={r}/><ErrorBoundary variant="inline" message="Map couldn't load right now."><DetailLocation listing={l}/></ErrorBoundary></>
  return <>{modal&&<header className="bar"><Brand close={close}/><span className="loc">{l.locality}</span><span className="sp"/>{share}{save}{feature}{full}<button className="xbtn" aria-label="Close property details" onClick={close}>×</button></header>}
    <div id="scroller">{modal?<div className="wrap"><Head l={l} city={city}/>{devActions}<div className="hero"><Gallery key={l.id} l={l} photo={photo} modal/>{totals}</div>{sections}
    {report&&<div style={{marginTop:24}}>{report}</div>}
    <p className="endnote">Listing {l.id} · GharJanaHai · Honest rentals for {city.name}</p></div>:
    <><Navbar surface="app" /><div className="crumbbar"><Link className="backbtn" to={explorePath}><I name="back"/>Back to Explore</Link>
    <span className="crumbs">Explore {city.name} / {l.locality} / <b>{l.precision==='approx_area'?'Approx. area':formatListingTitle(l.title)}</b></span><span className="sp"/>{source}{share}{save}{feature}</div>
    <main className="fp"><Head l={l} city={city}/>{devActions}<div className="fp-grid"><div className="fp-main"><Gallery key={l.id} l={l} photo={photo} modal={false}/>{sections}<div style={{marginTop:28}}>{report}</div></div>
    <aside className="rail" aria-label="Receipt and contact">{totals}{contact}</aside></div>
    <SimilarListings listing={l}/></main>
    <SiteFooter mode="full" onBackToTop={() => document.getElementById('scroller')?.scrollTo({ top: 0, behavior: 'smooth' })} /></>}</div>
    <footer className="dock"><div className={'dk-tot'+(place?' onq':'')}>{r.summary.map((row,i)=><Fragment key={row.label}>{i===1&&<span className="sepv"/>}<div><small>{row.partial&&<span className="kn">Known · </span>}<span className="ll">{row.label}</span><span className="ls">{i?'Move-in':'Monthly'}</span></small><b className={row.quoted?'':'onq'}><Total row={row}/></b></div></Fragment>)}</div>
    <span className="sp"/><SaveListing source={{kind:l.kind,id:l.id}} variant="savebtn"/>
    {l.source_url?<a className="btn gold" href={l.source_url} {...external} onClick={()=>trackOutbound(l)}><span className="lbl">Go to original post ↗</span><span className="lbs">View post ↗</span></a>:
    href?<a className="btn gold" href={href} {...external} onClick={()=>trackOutbound(l)}>{place?'Verify on site':'Get in touch'}</a>:
    <a className="btn gold" href={path+'#contact'} {...external}>Get in touch</a>}</footer>
    <div id="toast" className={toast?'on':''} role="status">{toast}</div></>
}

function DetailPending({close}: {close?: () => void}) {
  const heading = <div className="head skel-wave" aria-hidden="true">
    <div className="pills"><span className="pill"><Bone w="35px" kind="pill" /></span>
      <span className="pill"><Bone w="118px" kind="pill" /></span>
      <span className="pill"><Bone w="105px" kind="pill" /></span>
      <span className="pill"><Bone w="92px" kind="pill" /></span></div>
    <h1 className="ttl"><span><Bone w="min(380px, 84%)" /></span><span className="t2"><Bone w="min(230px, 52%)" /></span></h1>
    <div className="sub"><span><span><Bone w="140px" /></span></span><span><span><Bone w="90px" /></span></span></div>
  </div>
  const receipt = <div className="tcard skel-wave" aria-hidden="true">
    <h2><Bone w="65%" /></h2><p><Bone w="88%" /></p><p><Bone w="72%" /></p>
  </div>
  return <>
    {close && <header className="bar"><Brand close={close} /><span className="loc" aria-hidden="true"><Bone w="70px" /></span>
      <span className="sp" /><button className="xbtn" aria-label="Close property details" onClick={close}>×</button>
    </header>}
    <LoadingStatus>Loading listing…</LoadingStatus>
    <div className="skel-scroller" aria-busy="true">{close ? <div className="wrap">{heading}
      <div className="hero"><div className="gal"><div className="stage skel-fill skel-wave" aria-hidden="true" /></div>{receipt}</div>
    </div> : <>
      <Navbar surface="app" />
      <div className="crumbbar" aria-hidden="true">
        <span className="backbtn skel-wave"><Bone w="100px" /></span>
        <span className="crumbs"><Bone w="145px" /></span><span className="sp" />
        <span className="fullbtn skel-wave"><Bone w="105px" /></span>
        <span className="tbtn"><Bone w="17px" /></span><span className="tbtn"><Bone w="17px" /></span>
      </div>
      <main className="fp">{heading}<div className="fp-grid">
        <div className="fp-main"><div className="mosaic one skel-fill skel-wave" aria-hidden="true" /></div>
        <div className="rail">{receipt}</div>
      </div></main>
    </>}</div>
  </>
}

export function ListingDetail({kind,modalId,initialCard,onClose,returnFocus}:{kind:CatalogRef['kind'];modalId?:string;initialCard?:Card;onClose?:()=>void;returnFocus?:HTMLElement}){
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
  const photos=usePhotos(valid&&kind==='vacancy'?[id]:[], 60_000)
  const shell=useRef<HTMLDivElement>(null)
  const closeRef=useRef(onClose)
  useEffect(()=>{
    if(modalId)return
    window.scrollTo(0,0)
    shell.current?.querySelector('#scroller')?.scrollTo(0,0)
  },[modalId,id,kind])
  useEffect(()=>{closeRef.current=onClose},[onClose])
  useEffect(()=>{
    const dialog = shell.current
    if (!modalId || !dialog) return
    const prior = returnFocus ?? document.activeElement as HTMLElement | null
    dialog.focus({preventScroll:true})
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (e.key === 'Escape') {
        e.preventDefault()
        closeRef.current?.()
        return
      }
      const active = document.activeElement
      if (e.key !== 'Tab' || active?.closest('[role="dialog"]') !== dialog) return
      const controls = [...dialog.querySelectorAll<HTMLElement>('a[href],button,input,select,textarea,summary,[tabindex]')]
        .filter(element => element.tabIndex >= 0 && !element.matches(':disabled') && !element.closest('[inert]') &&
          element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible')
      const first = controls[0]
      const last = controls.at(-1)
      if (!first || (e.shiftKey ? active === first || active === dialog : active === last)) {
        e.preventDefault()
        const next = e.shiftKey ? last : first
        next?.focus()
      }
    }
    document.addEventListener('keydown',key)
    return ()=>{document.removeEventListener('keydown',key);prior?.focus({preventScroll:true})}
  },[modalId,returnFocus])
  const unavailable = !detail.data && (!valid || !detail.isPending)
  const exit = onClose ? { label: 'Back to results', onClick: onClose } : { label: 'Explore Pune', to: '/explore' }
  const errorState = <ErrorState size={onClose ? 'panel' : 'page'} kind={detail.isError ? 'load' : 'missing'}
    title={detail.isError ? <>This listing <em>couldn’t load</em>.</> : <>This listing is <em>no longer available</em>.</>}
    description={detail.isError ? 'Try again to open this listing.' : onClose
      ? 'It may have expired or been removed. Close this listing to return to your search.'
      : 'It may have expired or been removed. You can still browse current listings in Pune.'}
    onRetry={detail.isError ? () => void detail.refetch() : undefined}
    retrying={detail.isFetching}
    primary={exit}
    secondary={detail.isError
      ? onClose ? exit : { label: 'Back to Explore', to: '/explore' }
      : onClose ? undefined : { label: 'Back to homepage', to: '/' }} />
  return <div className={modalId?'detail-modal-root':'detail-page-root'}>{onClose&&<div id="scrim" onClick={onClose}/>}
    <div ref={shell} id="shell" className={unavailable ? "detail-error-shell" : undefined} tabIndex={-1} role={modalId?'dialog':undefined} aria-modal={modalId?true:undefined} aria-label={detail.data?.title??'Property details'}>
    {detail.data?<DetailBody key={detail.data.kind+":"+detail.data.id} l={detail.data} confirmed={!detail.isPlaceholderData} photo={photos.data?.[detail.data.id]} close={onClose}/>:valid && detail.isPending ? <DetailPending close={onClose} /> : onClose ? <>
      <header className="bar"><Brand close={onClose} /><span className="sp" />
        <button type="button" className="xbtn" aria-label="Close property details" onClick={onClose}>×</button>
      </header>
      <div id="scroller"><div className="detail-error-panel">{errorState}</div></div>
    </> :
      <><Navbar surface="app" /><div id="scroller"><main className="fp">{errorState}</main></div></>}</div></div>
}
