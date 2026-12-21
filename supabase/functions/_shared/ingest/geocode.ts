import { isRecord } from '../import-gateway.ts'
import { normSocietyName, sha256Hex, type Locality } from './normalize.ts'

export type Rpc = (name: string, params?: object) => Promise<unknown>
type Point = [number, number]
type Pin = { point: Point; precision: 'approx_area' | 'exact_society'; society_id: string | null }

const pune = { west: 73.59, south: 18.35, east: 74.16, north: 18.76 }

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function withinLocality(locality: Locality, point: Point) {
  const [lng, lat] = point
  if (lng < pune.west || lng > pune.east || lat < pune.south || lat > pune.north) return false
  const radians = Math.PI / 180
  const a = Math.sin((lat - locality.lat) * radians / 2) ** 2 +
    Math.cos(locality.lat * radians) * Math.cos(lat * radians) * Math.sin((lng - locality.lng) * radians / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1, a))) <= 5_000
}

async function approximate(locality: Locality, seed: string): Promise<Pin> {
  const hash = await sha256Hex(locality.id + ':' + seed)
  const offset = (start: number) => (Number.parseInt(hash.slice(start, start + 4), 16) / 65535 * 2 - 1) * 0.002
  return {
    point: [
      Math.max(pune.west, Math.min(pune.east, locality.lng + offset(0))),
      Math.max(pune.south, Math.min(pune.north, locality.lat + offset(4))),
    ],
    precision: 'approx_area', society_id: null,
  }
}

async function geoapify(
  locality: Locality, name: string, key: string, fetcher: typeof fetch,
): Promise<{ point: Point | null; confidence: number | null } | null> {
  const params = new URLSearchParams({
    text: name + ', ' + locality.name + ', Pune, India',
    filter: 'rect:73.59,18.35,74.16,18.76',
    bias: 'proximity:' + locality.lng + ',' + locality.lat,
    limit: '1',
    apiKey: key,
  })
  let body: unknown
  try {
    const response = await fetcher('https://api.geoapify.com/v1/geocode/search?' + params, {
      signal: AbortSignal.timeout(8_000), redirect: 'error',
    })
    if (!response.ok) return null
    body = await response.json()
  } catch {
    return null
  }
  if (!isRecord(body) || !Array.isArray(body.features)) return null
  const feature: unknown = body.features[0]
  const properties = isRecord(feature) && isRecord(feature.properties) ? feature.properties : {}
  const geometry = isRecord(feature) && isRecord(feature.geometry) ? feature.geometry : {}
  const coordinates = Array.isArray(geometry.coordinates) ? geometry.coordinates : []
  const { lon = coordinates[0], lat = coordinates[1], rank } = properties
  const score = isRecord(rank) ? rank.confidence : null
  const confidence = isNumber(score) && score >= 0 && score <= 1 ? score : null
  const point: Point | null = isNumber(lon) && isNumber(lat) ? [lon, lat] : null
  return { confidence, point: point && confidence !== null && confidence >= 0.75 && withinLocality(locality, point) ? point : null }
}

export async function resolvePin(
  locality: Locality, societyName: string | null, rpc: Rpc, geoapifyKey?: string,
  fetcher: typeof fetch = fetch, offsetSeed = '', sourcePoint?: Point,
): Promise<Pin> {
  const normName = societyName ? normSocietyName(societyName) : ''
  const fallback = () => approximate(locality, normName || offsetSeed)
  // Portal coordinates are useful for placement but do not verify an exact society.
  if (sourcePoint && withinLocality(locality, sourcePoint)) {
    return { point: sourcePoint, precision: 'approx_area', society_id: null }
  }
  if (!normName || !societyName) return fallback()

  const cached = await rpc('ingest_lookup_society', { p_locality_id: locality.id, p_norm_name: normName })
  if (isRecord(cached) && cached.hit === true) {
    if (cached.miss !== true && typeof cached.id === 'string' && isNumber(cached.lng) && isNumber(cached.lat)) {
      const point: Point = [cached.lng, cached.lat]
      if (withinLocality(locality, point)) return { point, precision: 'exact_society', society_id: cached.id }
    }
    return fallback()
  }

  if (!geoapifyKey || await rpc('ingest_reserve_budget', { p_scope: 'ingest_geocode', p_count: 1 }) !== true) return fallback()
  const result = await geoapify(locality, societyName, geoapifyKey, fetcher)
  // Provider outages and unparseable responses should not poison future lookups.
  if (!result) return fallback()
  const societyId = await rpc('ingest_cache_society', {
    p_locality_id: locality.id, p_name: societyName, p_norm_name: normName,
    p_lng: result.point?.[0] ?? null, p_lat: result.point?.[1] ?? null,
    p_provider: 'geoapify', p_confidence: result.confidence, p_miss: result.point === null,
  })
  return result.point && typeof societyId === 'string'
    ? { point: result.point, precision: 'exact_society', society_id: societyId }
    : fallback()
}
