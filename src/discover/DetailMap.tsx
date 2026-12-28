import { ErrorState } from '../components/ui/ErrorState'
import { cityAtPoint } from '../cities'
import { useEffect, useRef, useState } from 'react'
import { Map, Marker, LngLatBounds, NavigationControl, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { Hub } from '../commute/data'
import type { Detail } from './catalog'

setWorkerUrl(workerUrl)
export default function DetailMap({listing,hub}:{listing:Detail;hub?:Hub}){
  const slot=useRef<HTMLDivElement>(null)
  const [map,setMap]=useState<Map|null>(null)
  const [failed,setFailed]=useState(false)
  const [generation, setGeneration] = useState(0)
  const approx=listing.precision==='approx_area'
  useEffect(()=>{
    let instance:Map
    try {
      instance=new Map({container:slot.current!,style:'https://tiles.openfreemap.org/styles/liberty',
        center:listing.point,zoom:13,attributionControl:{compact:true}})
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
      instance.addSource('tether',{type:'geojson',data:{type:'FeatureCollection',features:[]}})
      instance.addLayer({id:'tether',type:'line',source:'tether',filter:['==',['geometry-type'],'LineString'],paint:{'line-color':'#995116','line-width':2.6,'line-dasharray':[1.6,1.8]}})
      instance.addLayer({id:'tether-dots',type:'circle',source:'tether',filter:['==',['geometry-type'],'Point'],paint:{'circle-radius':4.5,'circle-color':'#995116','circle-stroke-color':'#fff','circle-stroke-width':1.8}})
      setFailed(false);setMap(instance)
    })
    const observer=new ResizeObserver(()=>instance.resize())
    observer.observe(slot.current!)
    return ()=>{clearTimeout(timer);observer.disconnect();instance.remove()}
  },[listing,approx,generation])
  useEffect(()=>{
    if(!map)return
    const hubAbove=!hub || hub.point[1]>=listing.point[1]
    const pin=document.createElement('div')
    pin.className=approx?'areamk':'pinmk'
    if(approx)pin.textContent='Approx. area · '+listing.locality
    const listingMarker=new Marker(
      approx
        ? {element:pin,anchor:hubAbove?'top':'bottom',offset:[0,hubAbove?12:-12]}
        : {element:pin,anchor:'bottom'}
    ).setLngLat(listing.point).addTo(map)
    if(!hub){
      map.getSource<GeoJSONSource>('tether')?.setData({type:'FeatureCollection',features:[]})
      return ()=>{listingMarker.remove()}
    }
    map.getSource<GeoJSONSource>('tether')?.setData({
      type:'FeatureCollection',
      features:[
        {type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[listing.point,hub.point]}},
        {type:'Feature',properties:{},geometry:{type:'Point',coordinates:listing.point}},
        {type:'Feature',properties:{},geometry:{type:'Point',coordinates:hub.point}},
      ],
    })
    const el=document.createElement('div')
    el.className='hubmk'
    el.append(document.createElement('i'),hub.name)
    const hubMarker=new Marker({
      element:el,
      anchor:hubAbove?'bottom':'top',
      offset:[0,hubAbove?-10:10],
    }).setLngLat(hub.point).addTo(map)
    const bounds=new LngLatBounds(listing.point,listing.point).extend(hub.point)
    if(approx){const [lng,lat]=listing.point;bounds.extend([lng-.008,lat-.006]);bounds.extend([lng+.008,lat+.006])}
    map.fitBounds(bounds,{padding:{top:96,bottom:60,left:56,right:80},maxZoom:14.2,duration:0})
    return ()=>{listingMarker.remove();hubMarker.remove()}
  },[hub,map,listing,approx])
  return <div className="mapbox"><div ref={slot} className="mapslot" aria-label={'Map of '+listing.locality}/>
    <div className="maplegend"><span><i className={approx?'lg-area':'lg-pin'}/>{approx?'~600 m approximate area':listing.kind==='place'?'Directory location':'Exact society pin'}</span>
    {hub&&<span><i className="lg-teth"/>Commute tether to {hub.name}</span>}</div>
    {failed && <div className="mapfall">
      <ErrorState size="panel" kind="load" icon="map" title="The map is unavailable."
        description="Try loading the map again."
        note={`${approx ? 'Approximate coordinates' : 'Coordinates'} · ${listing.locality}, ${cityAtPoint(listing.point).name} · ${listing.point.slice().reverse().join(', ')}`}
        retryLabel="Retry map" onRetry={() => { setFailed(false); setGeneration(value => value + 1) }} />
    </div>}</div>
}
