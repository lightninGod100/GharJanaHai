import { useEffect, useRef, useState } from 'react'
import { LngLatBounds, Map, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'

setWorkerUrl(workerUrl)

type Point = [number, number]
export type HuntPin = { id: string; point: Point; title: string }

export default function HuntMap({ pins, onPlace }: {
  pins: HuntPin[]
  onPlace?: (point: Point) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const activeMap = useRef<Map | null>(null)
  const initialPins = useRef(pins)
  const place = useRef(onPlace)
  const markers = useRef<Marker[]>([])
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => { place.current = onPlace }, [onPlace])

  useEffect(() => {
    if (!container.current) return
    let map: Map
    try {
      map = new Map({
        cooperativeGestures: true,
        container: container.current,
        style: 'https://tiles.openfreemap.org/styles/liberty',
        center: initialPins.current[0]?.point ?? [78.9, 20.6],
        zoom: initialPins.current.length ? 11 : 4,
        attributionControl: { compact: true },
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
      setReady(true)
      if (!place.current && initialPins.current.length > 1) {
        const bounds = new LngLatBounds()
        initialPins.current.forEach((pin) => bounds.extend(pin.point))
        map.fitBounds(bounds, { padding: 42, maxZoom: 13, duration: 0 })
      }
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
  }, [])

  useEffect(() => {
    const map = activeMap.current
    if (!map || !ready) return
    markers.current.forEach((marker) => marker.remove())
    markers.current = pins.map(({ point, title }) => {
      const marker = new Marker({ color: '#9e4316' }).setLngLat(point).addTo(map)
      marker.getElement().setAttribute('aria-label', title)
      return marker
    })
  }, [pins, ready])

  return <div className="hunt-map" role="region" aria-label={onPlace ? 'Pin placement map' : 'Private lead map'}>
    <div className="hunt-map-canvas" ref={container} />
    {!ready && <p className="hunt-map-message" role="status">{failed
      ? onPlace ? 'Map unavailable. Enter coordinates below.' : 'Map unavailable. Open a lead to see its coordinates.'
      : 'Loading map…'}</p>}
  </div>
}
