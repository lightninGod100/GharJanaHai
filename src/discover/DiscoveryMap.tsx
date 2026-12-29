import { formatListingTitle } from '../listingLayout'
import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Map, Marker, NavigationControl, LngLatBounds, setWorkerUrl, type GeoJSONSource, type MapMouseEvent } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { catalogKey, formatMoney, type Pin, type Extent } from './catalog'
import { partitionMapPins } from './mapPins'
import type { CityConfig } from '../cities'
import type { Hub, Point } from '../commute/data'
import { Icon } from './ExploreIcon'
import { ErrorState } from '../components/ui/ErrorState'

setWorkerUrl(workerUrl)
const dotsSource = 'listing-dots'
const dotsLayer = 'listing-dots-layer'
const dotHitRadius = 7

type Props = {
  city: CityConfig; cards: Pin[]; hubs: Hub[]; office?: Point; officeName: string
  localities: ReadonlyMap<string, string>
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
  const [pills, setPills] = useState<Pin[]>([])
  const previousDots = useRef<{ map: Map; pins: Pin[] }>(null)
  const { cards, hover, localities } = props
  const selectedId = props.selected?.id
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
      instance.addSource(dotsSource, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      instance.addLayer({
        id: dotsLayer, type: 'circle', source: dotsSource,
        paint: {
          'circle-radius': 5,
          'circle-color': ['case', ['get', 'muted'], '#2f261d', '#8f4418'],
          'circle-opacity': ['case', ['get', 'muted'], 0.72, 1],
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#ffffff',
        },
      })
      setFailed(false); setReady(true); setMap(instance)
    })
    const canvas = instance.getCanvas()
    const canvasContainer = instance.getCanvasContainer()
    let hoveredDot: Pin | undefined
    const setDotHover = (pin?: Pin) => {
      const previous = hoveredDot
      hoveredDot = pin
      canvasContainer.style.cursor = pin ? 'pointer' : ''
      if (pin?.id !== previous?.id && (pin || latest.current.hover === previous?.id)) {
        latest.current.onHover(pin?.id ?? null)
      }
    }
    const dotAt = (point: MapMouseEvent['point']) => {
      if (!loaded) return
      const { cards, hover } = latest.current
      // Retain the hit area when a hover replaces the circle with a bottom-anchored pill.
      if (hoveredDot && hover === hoveredDot.id && cards.includes(hoveredDot) &&
        instance.project(hoveredDot.point).dist(point) <= dotHitRadius) return hoveredDot

      const key = instance.queryRenderedFeatures(point, { layers: [dotsLayer] })[0]?.properties.key
      return key ? cards.find(pin => catalogKey(pin) === key) : undefined
    }
    instance.on('mousemove', e => {
      if (latest.current.placing) setDotHover()
      else if (e.originalEvent.target === canvas) setDotHover(dotAt(e.point))
      else if (!(e.originalEvent.target instanceof Element && e.originalEvent.target.closest('.pin'))) setDotHover()
    })
    const leaveCanvas = () => setDotHover()
    canvasContainer.addEventListener('mouseleave', leaveCanvas)
    instance.on('click', e => {
      const { placing, onPlace, onSelect } = latest.current
      if (placing) onPlace([e.lngLat.lng, e.lngLat.lat])
      else if (e.originalEvent.target === canvas) {
        const pin = dotAt(e.point)
        if (pin) onSelect(pin)
      }
    })
    instance.on('moveend', e => { if (e.originalEvent) setMoved(true) })
    const observer = new ResizeObserver(() => instance.resize())
    observer.observe(container.current)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
      canvasContainer.removeEventListener('mouseleave', leaveCanvas)
      instance.remove()
    }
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
  useEffect(() => {
    if (!map) return
    const refresh = () => {
      const bounds = map.getBounds()
      const next = partitionMapPins(cards, {
        bounds: [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()],
        zoom: map.getZoom(), project: point => map.project(point), localities,
        hoveredId: hover, selectedId,
      })
      setPills(previous => previous.length === next.pills.length &&
        previous.every((pin, i) => pin === next.pills[i]) ? previous : next.pills)

      const previous = previousDots.current
      if (previous?.map === map && previous.pins.length === next.dots.length &&
        previous.pins.every((pin, i) => pin === next.dots[i])) return
      previousDots.current = { map, pins: next.dots }
      map.getSource<GeoJSONSource>(dotsSource)?.setData({
        type: 'FeatureCollection',
        features: next.dots.map(pin => ({
          type: 'Feature',
          properties: { key: catalogKey(pin), muted: pin.kind === 'place' || pin.precision === 'approx_area' },
          geometry: { type: 'Point', coordinates: pin.point },
        })),
      })
    }
    let frame = 0
    const scheduleRefresh = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(refresh)
    }
    refresh()
    map.on('moveend', scheduleRefresh)
    map.on('zoomend', scheduleRefresh)
    return () => {
      cancelAnimationFrame(frame)
      map.off('moveend', scheduleRefresh)
      map.off('zoomend', scheduleRefresh)
    }
  }, [map, cards, localities, hover, selectedId])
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
      {map && pills.map(pin => <PinMarker key={catalogKey(pin)} map={map} pin={pin}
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
