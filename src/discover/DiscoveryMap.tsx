import { useEffect, useRef, useState } from 'react'
import type { FeatureCollection, Point } from 'geojson'
import { Map, NavigationControl, setWorkerUrl, type GeoJSONSource, type MapMouseEvent } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { catalogKey, formatMoney, precisionLabel, rentText, PUNE_EXTENT, type Extent, type Pin } from './catalog'
import type { Point as OfficePoint } from '../commute/data'

const style = 'https://tiles.openfreemap.org/styles/liberty'
const pinSource = 'catalog-pins'
const focusedSource = 'focused-catalog-pin'
const officeSource = 'office-destination'

setWorkerUrl(workerUrl)

type Props = {
  pins: Pin[]
  selected: Pin | null
  onSelect: (pin: Pin) => void
  onViewport: (extent: Extent) => void
  officePoint: OfficePoint | null
  onOfficePoint?: (point: OfficePoint) => void
}

function dataFor(pins: Pin[]): FeatureCollection<Point> {
  return {
    type: 'FeatureCollection',
    features: pins.map((pin) => ({
      type: 'Feature',
      id: catalogKey(pin),
      geometry: { type: 'Point', coordinates: pin.point },
      properties: {
        catalogKey: catalogKey(pin),
        precision: precisionLabel(pin),
        price: pin.rent_inr === null ? pin.kind === 'place' ? 'PG' : 'Price unknown' : formatMoney(pin.rent_inr),
      },
    })),
  }
}

function officeData(point: OfficePoint | null): FeatureCollection<Point> {
  return {
    type: 'FeatureCollection',
    features: point ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: point }, properties: {} }] : [],
  }
}

export default function DiscoveryMap(props: Props) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<Map | null>(null)
  const latest = useRef(props)
  const [generation, setGeneration] = useState(0)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => { latest.current = props }, [props])

  useEffect(() => {
    if (!container.current) return
    let map: Map
    // Infrastructure failures leave the results and filters available.
    try {
      map = new Map({
        cooperativeGestures: true,
        container: container.current,
        style,
        bounds: [[PUNE_EXTENT[0], PUNE_EXTENT[1]], [PUNE_EXTENT[2], PUNE_EXTENT[3]]],
        fitBoundsOptions: { padding: 22, duration: 0 },
        maxPitch: 0,
        renderWorldCopies: false,
        attributionControl: { compact: true },
      })
    } catch {
      const timer = window.setTimeout(() => setFailed(true), 0)
      return () => window.clearTimeout(timer)
    }
    mapRef.current = map
    const fail = () => { setFailed(true); setReady(false) }
    const loadingDeadline = window.setTimeout(fail, 9000)
    map.on('error', fail)
    map.on('webglcontextlost', fail)
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right')

    map.once('load', () => {
      const markReady = () => {
        if (!map.getSource(pinSource) || !map.isSourceLoaded(pinSource)) return
        window.clearTimeout(loadingDeadline)
        map.off('sourcedata', markReady)
        setReady(true)
      }
      map.on('sourcedata', markReady)
      map.addSource(pinSource, {
        type: 'geojson', data: dataFor(latest.current.pins), cluster: true, clusterRadius: 50, clusterMaxZoom: 14,
      })
      map.addSource(focusedSource, { type: 'geojson', data: dataFor([]) })
      map.addSource(officeSource, { type: 'geojson', data: officeData(latest.current.officePoint) })
      map.addLayer({
        id: 'catalog-clusters', type: 'circle', source: pinSource,
        filter: ['has', 'point_count'],
        paint: { 'circle-radius': 19, 'circle-color': '#163d55', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
      })
      map.addLayer({
        id: 'catalog-discrete', type: 'circle', source: pinSource,
        filter: ['!', ['has', 'point_count']],
        paint: { 'circle-radius': 12, 'circle-color': '#9e4316', 'circle-stroke-width': 2, 'circle-stroke-color': '#fff7e8' },
      })
      if (map.getStyle().glyphs) {
        const textPaint = { 'text-color': '#ffffff' }
        map.addLayer({
          id: 'catalog-cluster-count', type: 'symbol', source: pinSource, filter: ['has', 'point_count'],
          layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Regular'], 'text-size': 12 },
          paint: textPaint,
        })
        map.addLayer({
          id: 'catalog-price', type: 'symbol', source: pinSource, filter: ['!', ['has', 'point_count']],
          layout: { 'text-field': ['get', 'price'], 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-offset': [0, -1.5] },
          paint: { 'text-color': '#212b32', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
        })
      }
      map.addLayer({
        id: 'catalog-focus', type: 'circle', source: focusedSource,
        paint: { 'circle-radius': 16, 'circle-stroke-width': 3, 'circle-color': '#fff3df', 'circle-stroke-color': '#9e4316' },
      })
      map.addLayer({
        id: 'office-marker', type: 'circle', source: officeSource,
        paint: { 'circle-radius': 9, 'circle-color': '#13614f', 'circle-stroke-width': 3, 'circle-stroke-color': '#fff' },
      })

      function choose(event: MapMouseEvent) {
        if (latest.current.onOfficePoint) {
          const { lng, lat } = event.lngLat.wrap()
          latest.current.onOfficePoint([Number(lng.toFixed(5)), Number(lat.toFixed(5))])
          return
        }
        const feature = map.queryRenderedFeatures(event.point, { layers: ['catalog-focus', 'catalog-discrete', 'catalog-clusters'] })[0]
        if (!feature) return
        const clusterId: unknown = feature.properties.cluster_id
        if (typeof clusterId === 'number' && feature.geometry.type === 'Point') {
          const [lng, lat] = feature.geometry.coordinates
          if (lng === undefined || lat === undefined) return
          void map.getSource<GeoJSONSource>(pinSource)?.getClusterExpansionZoom(clusterId)
            .then((zoom) => { if (mapRef.current === map) map.easeTo({ center: [lng, lat], zoom }) })
            .catch(fail)
          return
        }
        const key: unknown = feature.properties.catalogKey
        const pin = latest.current.pins.find((candidate) => catalogKey(candidate) === key) ?? latest.current.selected
        if (pin && catalogKey(pin) === key) latest.current.onSelect(pin)
      }
      map.on('click', choose)
      map.on('moveend', () => {
        const bounds = map.getBounds()
        const extent: Extent = [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]
        latest.current.onViewport(extent.map((value) => Number(value.toFixed(5))) as Extent)
      })
    })

    return () => {
      window.clearTimeout(loadingDeadline)
      map.remove()
      mapRef.current = null
    }
  }, [generation])

  useEffect(() => {
    if (ready) mapRef.current?.getSource<GeoJSONSource>(pinSource)?.setData(dataFor(props.pins))
  }, [props.pins, ready])

  useEffect(() => {
    if (ready) mapRef.current?.getSource<GeoJSONSource>(focusedSource)?.setData(dataFor(props.selected ? [props.selected] : []))
  }, [props.selected, ready])

  useEffect(() => {
    if (ready) mapRef.current?.getSource<GeoJSONSource>(officeSource)?.setData(officeData(props.officePoint))
  }, [props.officePoint, ready])

  return (
    <div className="map-surface" role="region" aria-label="Pune listing map" data-office-placement={!!props.onOfficePoint}>
      <div className="map-canvas" ref={container} />
      {!ready && <div className="map-notice">
        {failed ? <><strong>Map unavailable</strong><button type="button" onClick={() => {
          setFailed(false)
          setGeneration((attempt) => attempt + 1)
        }}>Retry map</button></> : <span role="status">Loading map…</span>}
      </div>}
      {ready && props.selected && <div className="pin-readout" role="status" aria-label="Selected map pin">
        <strong>{props.selected.title}</strong>
        <span>{rentText(props.selected)} · {precisionLabel(props.selected)}</span>
      </div>}
    </div>
  )
}
