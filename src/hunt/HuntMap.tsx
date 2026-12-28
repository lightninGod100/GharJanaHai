import { useEffect, useRef, useState } from 'react'
import { LngLatBounds, Map, Marker, NavigationControl, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { ErrorState } from '../components/ui/ErrorState'
import 'maplibre-gl/dist/maplibre-gl.css'

setWorkerUrl(workerUrl)

type Point = [number, number]
export type HuntPin = { id: string; point: Point; title: string; label?: string; precision?: string }

export default function HuntMap({ pins, onPlace, plainAttribution = false }: {
  pins: HuntPin[]
  onPlace?: (point: Point) => void
  plainAttribution?: boolean
}) {
  const container = useRef<HTMLDivElement>(null)
  const activeMap = useRef<Map | null>(null)
  const initialPins = useRef(pins)
  const place = useRef(onPlace)
  const markers = useRef<Marker[]>([])
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => { place.current = onPlace }, [onPlace])

  useEffect(() => {
    if (!container.current) return
    let map: Map
    try {
      map = new Map({
        container: container.current,
        style: 'https://tiles.openfreemap.org/styles/liberty',
        center: initialPins.current[0]?.point ?? [78.9, 20.6],
        zoom: initialPins.current.length ? 11 : 4,
        attributionControl: plainAttribution ? false : { compact: true },
        renderWorldCopies: false,
      })
    } catch {
      const timer = window.setTimeout(() => setFailed(true))
      return () => window.clearTimeout(timer)
    }
    activeMap.current = map
    const fail = () => { setFailed(true); setReady(false) }
    const deadline = window.setTimeout(fail, 9000)
    map.addControl(new NavigationControl({ showCompass: false }))
    map.on('error', fail)
    map.on('webglcontextlost', fail)
    map.once('load', () => {
      window.clearTimeout(deadline)
      setFailed(false)
      setReady(true)
    })
    map.on('click', ({ lngLat }) => {
      const { lng, lat } = lngLat.wrap()
      place.current?.([Number(lng.toFixed(5)), Number(lat.toFixed(5))])
    })

    return () => {
      window.clearTimeout(deadline)
      markers.current.forEach((marker) => marker.remove())
      markers.current = []
      activeMap.current = null
      map.remove()
    }
  }, [attempt, plainAttribution])

  useEffect(() => {
    const map = activeMap.current
    if (!map || !ready) return
    markers.current.forEach((marker) => marker.remove())
    if (!place.current && pins.length) {
      const bounds = new LngLatBounds()
      pins.forEach(pin => bounds.extend(pin.point))
      map.fitBounds(bounds, { padding: 48, maxZoom: 13.5, duration: 0 })
      const areas: { type: 'FeatureCollection'; features: { type: 'Feature'; properties: Record<string, never>; geometry: { type: 'Polygon'; coordinates: number[][][] } }[] } = { type:'FeatureCollection', features:[] }
      for (const pin of pins.filter(pin => pin.precision === 'approx_area')) {
        const [lng,lat] = pin.point
        const latitudeRadius = 600 / 6371000 * 180 / Math.PI
        const longitudeRadius = latitudeRadius / Math.cos(lat * Math.PI / 180)
        const ring = Array.from({length:41}, (_, i) => {
          const angle = 2 * Math.PI * (i % 40) / 40
          return [lng + longitudeRadius * Math.cos(angle), lat + latitudeRadius * Math.sin(angle)]
        })
        areas.features.push({type:'Feature',properties:{},geometry:{type:'Polygon',coordinates:[ring]}})
      }
      const source = map.getSource<GeoJSONSource>('hunt-areas')
      if (source) source.setData(areas)
      else {
        map.addSource('hunt-areas',{type:'geojson',data:areas})
        map.addLayer({id:'hunt-area-fill',source:'hunt-areas',type:'fill',paint:{'fill-color':'#995116','fill-opacity':0.12}})
        map.addLayer({id:'hunt-area-edge',source:'hunt-areas',type:'line',paint:{'line-color':'#995116','line-width':1.6,'line-dasharray':[3,3]}})
      }
    }
    markers.current = pins.map(({ id, point, title, label, precision }) => {
      const element = label ? document.createElement('button') : undefined
      if (element && label) {
        element.type = 'button'
        element.className = 'lpin' + (precision === 'approx_area' ? ' approx' : '')
        element.textContent = label
        element.onclick = () => document.getElementById('lead-'+id)?.scrollIntoView({block:'center',behavior:'smooth'})
      }
      const marker = new Marker({ element, color: '#995116' }).setLngLat(point).addTo(map)
      marker.getElement().setAttribute('aria-label', title)
      return marker
    })
  }, [pins, ready])

  return <div className="hunt-map" role="region" aria-label={onPlace ? 'Pin placement map' : 'Private listing map'}>
    <div className="hunt-map-canvas" ref={container} />
    {ready && plainAttribution && <small className="hunt-map-credit">OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors</small>}
    {failed ? <div className="hunt-map-error"><ErrorState size="inline" kind="load" title="Map unavailable."
      description={onPlace ? 'Enter coordinates below.' : 'Open a listing to see its coordinates.'}
      onRetry={() => {
        initialPins.current = pins
        setFailed(false)
        setAttempt(current => current + 1)
      }} /></div>
      : !ready && <p className="hunt-map-message" role="status">Loading map…</p>}
  </div>
}
