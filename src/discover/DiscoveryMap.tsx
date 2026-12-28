import { formatListingTitle } from '../listingLayout'
import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Map, Marker, NavigationControl, LngLatBounds, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { formatMoney, type Pin, type Extent } from './catalog'
import type { CityConfig } from '../cities'
import type { Hub, Point } from '../commute/data'
import { Icon } from './ExploreIcon'
import { ErrorState } from '../components/ui/ErrorState'

setWorkerUrl(workerUrl)
type Props = {
  city: CityConfig; cards: Pin[]; hubs: Hub[]; office?: Point; officeName: string
  selected?: Pin; hover: string | null; placing: boolean
  onHover: (id: string | null) => void; onSelect: (c: Pin) => void
  onHub: (h: Hub) => void; onPlace: (p: Point) => void
  onArea: (area: Extent | null) => void; resetKey: number; focusKey: number
}
function MapMarker({map, point, cls, children}: {map: Map; point: Point; cls: string; children: ReactNode}) {
  const [element] = useState(() => document.createElement('div'))
  useEffect(() => {
    const marker = new Marker({ element, anchor: 'bottom' }).setLngLat(point).addTo(map)
    return () => { marker.remove() }
  }, [map, point, element])
  useEffect(() => { element.className = 'maplibregl-marker ' + cls }, [element, cls])
  return createPortal(children, element)
}

const PinMarker = memo(function PinMarker({map,pin,isHovered,isSelected,placing,onHover,onSelect}: {
  map:Map; pin:Pin; isHovered:boolean; isSelected:boolean; placing:boolean
  onHover:Props['onHover']; onSelect:Props['onSelect']
}) {
  return <MapMarker map={map} point={pin.point} cls={'pin-wrap'+(isHovered?' is-hl':isSelected?' is-sel':'')}>
    <button className={['pin',pin.kind==='place'?'dir':pin.precision==='approx_area'?'ap':'',
      isSelected?'sel':isHovered?'on':''].join(' ')}
      aria-label={formatListingTitle(pin.title)} onMouseEnter={()=>onHover(pin.id)} onMouseLeave={()=>onHover(null)}
      onClick={e=>{if(!placing){e.stopPropagation();onSelect(pin)}}}>
      {pin.rent_inr!==null?formatMoney(pin.rent_inr):pin.kind==='place'?'PG':'Inquire'}
    </button>
  </MapMarker>
})

export default memo(function DiscoveryMap(props: Props) {
  const {center, zoom, extent} = props.city
  const container = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  useEffect(() => { latest.current = props }, [props])
  const [map, setMap] = useState<Map | null>(null)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [generation, retry] = useState(0)
  const [moved, setMoved] = useState(false)
  useEffect(() => {
    if (!container.current) return
    let instance: Map
    try {
      instance = new Map({container: container.current, style:'https://tiles.openfreemap.org/styles/liberty',
        center, zoom, maxBounds:[[extent[0]-0.25,extent[1]-0.25],[extent[2]+0.25,extent[3]+0.25]], maxZoom:16, maxPitch:0, attributionControl:{compact:true}, renderWorldCopies:false})
    } catch { const timer = setTimeout(() => setFailed(true)); return () => clearTimeout(timer) }
    instance.addControl(new NavigationControl({showCompass:false}), 'top-right')
    let loaded = false
    const timer = setTimeout(() => setFailed(true), 20000)
    instance.on('error', () => {
      if (!loaded && !instance.getStyle()?.sources) setFailed(true)
    })
    instance.on('load', () => {
      loaded = true
      clearTimeout(timer)
      instance.addSource('approx-halo',{type:'geojson',data:{type:'FeatureCollection',features:[]}})
      instance.addLayer({id:'approx-halo-fill',type:'fill',source:'approx-halo',paint:{'fill-color':'#9e4316','fill-opacity':0.11}})
      instance.addLayer({id:'approx-halo-line',type:'line',source:'approx-halo',paint:{'line-color':'#9e4316','line-width':1.8,'line-dasharray':[3,3]}})
      instance.addSource('commute-tether', {type:'geojson',data:{type:'FeatureCollection',features:[]}})
      instance.addLayer({id:'commute-tether',type:'line',source:'commute-tether',
        paint:{'line-color':'#13614f','line-width':3,'line-dasharray':[2,2]}})
      setFailed(false); setReady(true); setMap(instance)
    })
    instance.on('click', e => { if (latest.current.placing) latest.current.onPlace([e.lngLat.lng,e.lngLat.lat]) })
    instance.on('moveend', e => { if (e.originalEvent) setMoved(true) })
    const observer = new ResizeObserver(() => instance.resize())
    observer.observe(container.current)
    return () => { clearTimeout(timer); observer.disconnect(); instance.remove() }
  }, [center, zoom, extent, generation])
  useEffect(() => {
    if (!map || latest.current.selected) return
    if (!props.cards.length) {
      map.jumpTo({center, zoom})
      return
    }
    const bounds = new LngLatBounds()
    props.cards.forEach(c => bounds.extend(c.point))
    if (props.office) bounds.extend(props.office)
    if (map.getContainer().clientWidth) map.fitBounds(bounds, {padding:45, maxZoom:14, duration:0})
  }, [center, zoom, map, props.cards, props.office, props.resetKey])
  const lastFocused = useRef(0)
  useEffect(() => {
    if (!map || !props.focusKey || props.focusKey === lastFocused.current) return
    const pin = latest.current.selected
    if (!pin) return
    lastFocused.current = props.focusKey
    const zoom = pin.precision === 'approx_area' ? 14.2 : 15.2
    map.flyTo({ center: pin.point, zoom, duration: 600, essential: true })
  }, [map, props.focusKey])
  const target = props.cards.find(c => c.id === props.hover) ?? props.selected ?? props.cards[0]
  useEffect(() => {
    const focused=props.hover||props.selected
    const ring=focused && target?.precision==='approx_area' ? Array.from({length:49},(_,i)=>{
      const angle=i*Math.PI/24
      const latitudeRadius=600/6371000*180/Math.PI
      return [target.point[0]+Math.cos(angle)*latitudeRadius/Math.cos(target.point[1]*Math.PI/180),
        target.point[1]+Math.sin(angle)*latitudeRadius]
    }):null
    map?.getSource<GeoJSONSource>('approx-halo')?.setData({type:'FeatureCollection',features:
      ring?[{type:'Feature',properties:{},geometry:{type:'Polygon',coordinates:[ring]}}]:[]})
    map?.getSource<GeoJSONSource>('commute-tether')?.setData({type:'FeatureCollection',features:
      props.office && target ? [{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[props.office,target.point]}}] : []})
  }, [map, props.office, target, props.selected, props.hover])
  return <>
    <div id="map" ref={container} aria-label={'Interactive street map of '+props.city.name+' listings'}>
      {map && props.cards.map(pin => <PinMarker key={pin.id} map={map} pin={pin}
        isHovered={props.hover===pin.id} isSelected={props.selected?.id===pin.id}
        placing={props.placing} onHover={props.onHover} onSelect={props.onSelect}/>)}
      {map && props.hubs.map(h => <MapMarker key={h.slug} map={map} point={h.point} cls="hub-wrap">
        <button className="hubm" aria-label={h.name} onClick={() => props.onHub(h)}><Icon name="hub"/><span className="htip">{h.name}</span></button>
      </MapMarker>)}
      {map && props.office && <MapMarker map={map} point={props.office} cls="office"><i className="ring"/><span className="core"><Icon name="case"/></span><span className="olabel">{props.officeName}</span></MapMarker>}
    </div>
    {moved && map && <div className="area-control"><button className="mtool primary" onClick={() => {
      const b = map.getBounds(); props.onArea([b.getWest(),b.getSouth(),b.getEast(),b.getNorth()]); setMoved(false)
    }}>Search this area</button></div>}
    {!ready && <div className="map-status">{failed
      ? <ErrorState size="panel" kind="load" icon="map" title="The map is unavailable."
        description="The listings are still available."
        retryLabel="Retry map" onRetry={() => { setFailed(false); retry(n => n + 1) }} />
      : 'Loading '+props.city.name+' street map…'}</div>}
  </>
})
