import { useEffect, useRef, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { Map, Marker, LngLatBounds, NavigationControl, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { amenityLabels, commuteQuery, useHubs, type Hub } from '../commute/data'
import { useOffice } from '../commute/Office'
import { catalogKey, type Detail } from './catalog'
import { DetailIcon as I } from './DetailIcon'

setWorkerUrl(workerUrl)
function DetailMap({listing,hub}:{listing:Detail;hub?:Hub}){
  const slot=useRef<HTMLDivElement>(null)
  const [map,setMap]=useState<Map|null>(null)
  const [failed,setFailed]=useState(false)
  const approx=listing.precision==='approx_area'
  useEffect(()=>{
    let instance:Map
    try {
      instance=new Map({container:slot.current!,style:'https://tiles.openfreemap.org/styles/liberty',
        center:listing.point,zoom:13,cooperativeGestures:true,attributionControl:{compact:true}})
    } catch {setFailed(true);return}
    instance.addControl(new NavigationControl({showCompass:false}),'top-right')
    const timer=setTimeout(()=>setFailed(true),20000)
    instance.on('error',()=>{if(!instance.getStyle()?.sources)setFailed(true)})
    instance.on('load',()=>{
      clearTimeout(timer)
      const [lng,lat]=listing.point
      if(approx){
        const ring=Array.from({length:65},(_,n)=>{
          const a=n*Math.PI/32
          return [lng+600/111320/Math.cos(lat*Math.PI/180)*Math.cos(a),lat+600/111320*Math.sin(a)]
        })
        instance.addSource('area',{type:'geojson',data:{type:'Polygon',coordinates:[ring]}})
        instance.addLayer({id:'area-fill',type:'fill',source:'area',paint:{'fill-color':'#995116','fill-opacity':0.12}})
        instance.addLayer({id:'area-line',type:'line',source:'area',paint:{'line-color':'#995116','line-width':2,'line-dasharray':[2,2]}})
      }
      const pin=document.createElement('div')
      pin.className=approx?'areamk':'pinmk'
      if(approx)pin.textContent='Approx. area · '+listing.locality
      new Marker({element:pin,anchor:approx?'center':'bottom'}).setLngLat(listing.point).addTo(instance)
      instance.addSource('tether',{type:'geojson',data:{type:'FeatureCollection',features:[]}})
      instance.addLayer({id:'tether',type:'line',source:'tether',paint:{'line-color':'#995116','line-width':2.6,'line-dasharray':[1.6,1.8]}})
      setFailed(false);setMap(instance)
    })
    const observer=new ResizeObserver(()=>instance.resize())
    observer.observe(slot.current!)
    return ()=>{clearTimeout(timer);observer.disconnect();instance.remove()}
  },[listing,approx])
  useEffect(()=>{
    if(!map || !hub)return
    map.getSource<GeoJSONSource>('tether')?.setData({type:'LineString',coordinates:[listing.point,hub.point]})
    const el=document.createElement('div')
    el.className='hubmk'
    el.append(document.createElement('i'),hub.name)
    const marker=new Marker({element:el}).setLngLat(hub.point).addTo(map)
    const bounds=new LngLatBounds(listing.point,listing.point).extend(hub.point)
    if(approx){const [lng,lat]=listing.point;bounds.extend([lng-.008,lat-.006]);bounds.extend([lng+.008,lat+.006])}
    map.fitBounds(bounds,{padding:{top:82,bottom:40,left:38,right:80},maxZoom:14.2,duration:0})
    return ()=>{marker.remove()}
  },[hub,map,listing,approx])
  return <div className="mapbox"><div ref={slot} className="mapslot" aria-label={'Map of '+listing.locality}/>
    <div className="maplegend"><span><i className={approx?'lg-area':'lg-pin'}/>{approx?'~600 m approximate area':listing.kind==='place'?'Directory location':'Exact society pin'}</span>
    {hub&&<span><i className="lg-teth"/>Commute tether to {hub.name}</span>}</div>
    {failed&&<div className="mapfall on"><b>Map unavailable</b>{listing.locality}, Pune · {listing.point.slice().reverse().join(', ')}</div>}</div>
}

const distance=(m:number)=>m<1000?m+' m':(m/1000).toFixed(1)+' km'
const minutes=(s:number|null|undefined)=>s==null?'—':Math.max(1,Math.round(s/60))

export default function DetailLocation({listing}:{listing:Detail}){
  const hubs=useHubs().data?.hubs??[]
  const {destination}=useOffice()
  const [slug,select]=useState(destination?.kind==='hub'?destination.slug:'')
  const queries=useQueries({queries:hubs.map(h=>commuteQuery([listing],{kind:'hub',slug:h.slug}))})
  const rows=hubs.map((hub,i)=>({hub,context:queries[i]?.data?.[catalogKey(listing)]}))
    .sort((a,b)=>(a.context?.baseline?.motorbike_seconds??Infinity)-(b.context?.baseline?.motorbike_seconds??Infinity))
  const selected=rows.find(r=>r.hub.slug===slug)??rows[0]
  const context=selected?.context
  const max=Math.max(1,...rows.map(r=>r.context?.baseline?.car_seconds??0))
  return <section className="sec"><div className="sh"><span className="num">03</span><h2>Location &amp; commute</h2><span className="aside">
    {listing.precision==='approx_area'?'Approx. area · ~600 m':'Exact pin · tap a hub to compare'}</span></div>
    <DetailMap listing={listing} hub={selected?.hub}/>
    <div className="cgrid"><div className="hubs" role="group" aria-label="Choose your IT hub">{rows.map(({hub,context:c})=>
      <button key={hub.slug} className="hub" aria-pressed={hub===selected?.hub} onClick={()=>select(hub.slug)}>
      <span className="nm">{hub.name}</span><span className="bar2"><i style={{width:Math.min(100,(c?.baseline?.motorbike_seconds??0)/max*100)+'%'}}/></span>
      <span className="mins">{minutes(c?.baseline?.motorbike_seconds)} <small>/ {minutes(c?.baseline?.car_seconds)} min</small></span></button>)}</div>
    <div className="readout"><div className="eyebrow">Your office</div><h3>{selected?.hub.name??'IT hub unavailable'}</h3>
    <div className="modes">{(['motorbike','car'] as const).map(mode=><div key={mode}><I name={mode==='car'?'car':'bike'}/><b>{minutes(context?.baseline?.[mode==='car'?'car_seconds':'motorbike_seconds'])}<small> min</small></b><span>{mode==='car'?'Car':'Motorbike'}</span></div>)}</div>
    <p className="fine">{context?.baseline?'Locality estimate · Free-flow baseline · Morning, home to office':context?.straight_line_m!=null?distance(context.straight_line_m)+' straight-line distance':'Baseline commute unavailable'} · Peak estimate unavailable</p>
    <p className="cred">Routing: <a href="https://www.geoapify.com/">Geoapify</a> · © OpenStreetMap contributors</p></div></div>
    <div className="sh" style={{margin:'26px 0 0'}}><h3>Nearby essentials</h3></div>
    <div className="pois">{context?.pois.map(p=><div className="poi" key={p.category+p.name}><span className="pi"><I name={({market:'grocery',pharmacy:'pharmacy',fitness:'gym',transit:'transit',cafe:'pin',nightlife:'pin'} as const)[p.category]}/></span>
    <div><small>{amenityLabels[p.category]}</small><span>{p.name}</span></div><b>{distance(p.distance_m)}</b></div>)}</div>
    {!context?.pois.length&&<p className="fine">Nearby essentials unconfirmed.</p>}
    <p className="foot"><span>Straight-line distances from {listing.precision==='approx_area'?listing.locality+' area':'the location'}</span><a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a></p>
  </section>
}
