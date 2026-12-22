import { useState } from 'react'
import { amenityLabels, useListingCommute } from '../commute/data'
import { useOffice } from '../commute/Office'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { lazyMap } from '../components/lazyMap'
import { useNearViewport } from '../components/useNearViewport'
import type { Detail } from './catalog'
import { DetailIcon as I } from './DetailIcon'

const mapPlaceholder = <div className="mapbox" aria-hidden="true" />
const DetailMap = lazyMap(() => import('./DetailMap'), mapPlaceholder)

const distance=(m:number)=>m<1000?m+' m':(m/1000).toFixed(1)+' km'
const minutes=(s:number|null|undefined)=>s==null?'—':Math.max(1,Math.round(s/60))
const bikeMinutes=(bikeSeconds:number|null|undefined)=>
  bikeSeconds==null?'—':Math.max(1,Math.round(bikeSeconds/60))+2
const carMinutes=(bikeSeconds:number|null|undefined,carSeconds:number|null|undefined)=>
  bikeSeconds!=null?Math.max(1,Math.round((Math.max(1,Math.round(bikeSeconds/60))+2)*1.4)):minutes(carSeconds)

export default function DetailLocation({listing}:{listing:Detail}){
  const { data }=useListingCommute(listing)
  const [mapRef, mapNear]=useNearViewport()
  const {destination}=useOffice()
  const [slug,select]=useState(destination?.kind==='hub'?destination.slug:'')
  const rows=(data?.hubs??[]).map(hub=>({hub,context:data?.entries[hub.slug]}))
    .sort((a,b)=>(a.context?.baseline?.distance_m??a.context?.baseline?.motorbike_seconds??Infinity)-(b.context?.baseline?.distance_m??b.context?.baseline?.motorbike_seconds??Infinity))
  const selected=rows.find(r=>r.hub.slug===slug)??rows[0]
  const context=selected?.context
  const nearestMetro=data?.nearest_metro
  const approx=listing.precision==='approx_area'
  const maxDist=Math.max(1,...rows.map(r=>r.context?.baseline?.distance_m??0))
  return <section className="sec"><div className="sh"><span className="num">03</span><h2>Location &amp; commute</h2><span className="aside">
    {listing.precision==='approx_area'?'Approx. area · ~600 m':'Exact pin · tap a hub to compare'}</span></div>
    <div ref={mapRef}>{mapNear?
      <ErrorBoundary variant="inline" message="Map couldn't load right now.">
        <DetailMap listing={listing} hub={selected?.hub}/>
      </ErrorBoundary>:mapPlaceholder}</div>
    <div className="cgrid"><div className="hubs" role="group" aria-label="Choose your IT hub">{rows.map(({hub,context:c})=>{
      const roadM=c?.baseline?.distance_m
      return <button key={hub.slug} className="hub" aria-pressed={hub===selected?.hub} onClick={()=>select(hub.slug)}>
      <span className="nm">{hub.name}</span><span className="bar2"><i style={{width:Math.min(100,(roadM??0)/maxDist*100)+'%'}}/></span>
      <span className="mins">{roadM!=null?distance(roadM):'—'}</span></button>})}</div>
    <div className="cside">
    <div className="readout"><div className="eyebrow">Your office</div><h3>{selected?.hub.name??'IT hub unavailable'}</h3>
    <div className="modes">{(['motorbike','car'] as const).map(mode=><div key={mode}><I name={mode==='car'?'car':'bike'}/><b>{mode==='car'?carMinutes(context?.baseline?.motorbike_seconds,context?.baseline?.car_seconds):bikeMinutes(context?.baseline?.motorbike_seconds)}<small> min</small></b><span>{mode==='car'?'Car':'Motorbike'}</span></div>)}</div>
    <p className="fine">{context?.baseline?'Locality estimate · Free-flow baseline · Morning, home to office':context?.straight_line_m!=null?distance(context.straight_line_m)+' straight-line distance':'Baseline commute unavailable'} · Peak estimate unavailable</p>
    <p className="cred">Routing: <a href="https://www.geoapify.com/">Geoapify</a> · © OpenStreetMap contributors</p></div>
    <section className="metro-card" aria-label="Nearest metro">
      <div className="metro-top">
        <span className="eyebrow">Nearest metro</span>
        {nearestMetro&&<span className="metro-line" data-line={nearestMetro.line}>{nearestMetro.line}</span>}
      </div>
      {nearestMetro?<><div className="metro-main">
        <span className="metro-ico" aria-hidden="true"><I name="transit"/></span>
        <strong>{nearestMetro.name}</strong>
        <b className="metro-dist">{approx?'~':''}{distance(nearestMetro.distance_m)}</b>
      </div>
      <p className="metro-note">{nearestMetro.distance_kind==='road'?`Road distance from ${listing.locality}`:`Straight-line from ${approx?`approx. ${listing.locality} area`:listing.kind==='place'?'directory pin':'society pin'}`}</p></>
      :<p className="metro-note">Nearest metro unavailable</p>}
    </section></div></div>
    <div className="sh" style={{margin:'32px 0 0'}}><span className="num">04</span><h2>Nearby essentials</h2></div>
    <div className="pois">{data?.pois.map(p=><div className="poi" key={p.category+p.name}><span className="pi"><I name={({market:'grocery',pharmacy:'pharmacy',fitness:'gym',transit:'transit',cafe:'pin',nightlife:'pin'} as const)[p.category]}/></span>
    <div><small>{amenityLabels[p.category]}</small><span>{p.name}</span></div><b>{distance(p.distance_m)}</b></div>)}</div>
    {!data?.pois.length&&<p className="fine">Nearby essentials unconfirmed.</p>}
    <p className="foot"><span>Straight-line distances from {listing.precision==='approx_area'?listing.locality+' area':'the location'}</span><a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a></p>
  </section>
}
