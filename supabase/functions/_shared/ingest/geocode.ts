import { cities, type IngestCity } from '../geo-cities.ts'
import { isRecord } from '../import-gateway.ts'
import { matchLocality, normSocietyName, normText, sha256Hex, type Locality } from './normalize.ts'

export type Rpc = (name: string, params?: object) => Promise<unknown>
type Point = [number, number]
type Pin = { point: Point; precision: 'approx_area' | 'exact_society'; society_id: string | null }

export type { IngestCity } from '../geo-cities.ts'

const sector = /\bsector\s*(\d+)\b/
const suburbs = /\b(?:greater noida|noida|gurgaon)\b/g
const gurgaonLandmark = /\b(?:cyber city|cyber hub|golf course (?:road|extension)|sohna road|huda city centre|millennium city centre|dlf phase|udyog vihar|palam vihar|iffco chowk|sikanderpur|subhash chowk)\b/
const suburbSector = new RegExp(String.raw`(${suburbs.source}) (sector \d+)\b`, 'g')
const sectorSuburb = new RegExp(String.raw`\b(sector \d+) (?:in )?(${suburbs.source})`, 'g')
const nonCityNoida = /\bnoida (?:(?:greater noida )?expressway|extension)\b/g
const broadNcr = /^(?:delhi(?: ncr)?|new delhi|ncr|gurgaon|noida|greater noida)$/

const genericDirection = /^(?:east|west|north|south|central|(?:north|south) ?(?:east|west))$/
const genericHighway = /^(?:(?:(?:outer|inner) )?ring road|orr|hosur road|nice road|airport road|nh ?[0-9]+[a-z]?)$/

function isVaguePlace(normalized: string) {
  return genericDirection.test(normalized) || genericHighway.test(normalized) || normalized === 'nandi hills'
}

function normalizeSector(text: string) {
  return normText(text).replace(/\bsector\s*(\d+)\b/g, 'sector $1').replace(/\bgurugram\b/g, 'gurgaon')
}

function sectorContext(text: string) {
  const normalized = normalizeSector(text)
  const labels = new Set(normalized.match(/\bsector \d+\b/g))
  const places = new Set(normalized.match(suburbs))
  return { labels, places }
}

function qualifiedSector(extracted: string, raw: string) {
  const source = sectorContext(raw)
  const place = sectorContext(extracted)
  if (place.labels.size > 1 || place.places.size > 1) return null
  const [extractedLabel] = place.labels
  const [extractedSuburb] = place.places
  const adjacent = new Set<string>()
  for (const line of raw.split(/[\n;|•!?[\]]|\.(?=\s|$)/)) {
    const address = normalizeSector(line).replace(nonCityNoida, ' ')
    for (const [, label, suburb] of address.matchAll(sectorSuburb)) {
      if (!extractedLabel || label === extractedLabel) adjacent.add(label + ' ' + suburb)
    }
    for (const [, suburb, label] of address.matchAll(suburbSector)) {
      if (!extractedLabel || label === extractedLabel) adjacent.add(label + ' ' + suburb)
    }
  }
  if (adjacent.size > 1) return null
  const [explicit] = adjacent
  if (explicit && source.labels.size === 1) return explicit
  if (extractedLabel && extractedSuburb) {
    if ((source.labels.size && !source.labels.has(extractedLabel)) ||
      (source.places.size && !source.places.has(extractedSuburb))) return null
    const qualified = extractedLabel + ' ' + extractedSuburb
    return explicit && explicit !== qualified ? null : qualified
  }
  if (source.labels.size > 1 || source.places.size > 1) return null
  const [rawLabel] = source.labels
  const [rawSuburb] = source.places
  if (rawLabel && extractedLabel && rawLabel !== extractedLabel) return null
  const label = rawLabel ?? extractedLabel
  const suburb = rawSuburb ?? extractedSuburb ?? (gurgaonLandmark.test(normalizeSector(raw)) ? 'gurgaon' : null)
  return label && suburb ? label + ' ' + suburb : null
}

function broadNcrMatch(extracted: string, raw: string, localities: readonly Locality[]) {
  const places = sectorContext(extracted + ' ' + raw).places
  if (places.size > 1) return null
  const [suburb] = places
  const broad = localities.filter(area => {
    const name = normalizeSector(area.name)
    return suburb ? name === suburb : broadNcr.test(name)
  })
  return matchLocality(extracted, broad) ?? matchLocality(raw, broad)
}

export function resolveIngestLocality(
  extracted: string | null, text: string, localities: readonly Locality[], city: IngestCity, society: string | null = null,
) {
  const place = extracted ?? ''
  const ordinaryMatch = () => matchLocality(place, localities) ?? matchLocality(text, localities)
  if (city !== 'delhi_ncr') return ordinaryMatch()

  const qualified = qualifiedSector(place, text)
  const exact = qualified && localities.find(area => qualifiedSector(area.name, '') === qualified)
  if (exact) return exact
  const hasSector = sector.test(normalizeSector(place)) || sector.test(normalizeSector(text))
  const specific = localities.filter(area => {
    const name = normalizeSector(area.name)
    return !broadNcr.test(name) && (!hasSector || !sector.test(name))
  })
  return matchLocality(place, specific) ?? matchLocality(text, specific) ??
    (hasSector || specificFallbackPlaces(extracted, society, text, city).length ? null : ordinaryMatch())
}

function specificFallbackPlaces(locality: string | null, society: string | null, text: string, city: IngestCity) {
  const places = city === 'delhi_ncr' ? [qualifiedSector(locality ?? '', text), locality, society] : [locality, society]
  const distinct = new Map<string, string>()
  for (const place of places) {
    if (!place) continue
    const key = city === 'delhi_ncr' ? normalizeSector(place) : normText(place)
    if (key.length < 3 || isVaguePlace(key) || key === normText(cities[city].name) ||
      (city === 'delhi_ncr' && (broadNcr.test(key) || sector.test(key) && key !== places[0]))) continue
    if (!distinct.has(key)) distinct.set(key, place)
  }
  return [...distinct.values()]
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function withinCity(point: Point, city: IngestCity) {
  const [lng, lat] = point
  const [west, south, east, north] = cities[city].bounds
  return lng >= west && lng <= east && lat >= south && lat <= north
}

function withinLocality(locality: Locality, point: Point, city: IngestCity) {
  if (!withinCity(point, city)) return false
  const [lng, lat] = point
  const radians = Math.PI / 180
  const a = Math.sin((lat - locality.lat) * radians / 2) ** 2 +
    Math.cos(locality.lat * radians) * Math.cos(lat * radians) * Math.sin((lng - locality.lng) * radians / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1, a))) <= 5_000
}

async function approximate(locality: Locality, seed: string, city: IngestCity): Promise<Pin> {
  const [west, south, east, north] = cities[city].bounds
  const hash = await sha256Hex(locality.id + ':' + seed)
  const offset = (start: number) => (Number.parseInt(hash.slice(start, start + 4), 16) / 65535 * 2 - 1) * 0.002
  return {
    point: [
      Math.max(west, Math.min(east, locality.lng + offset(0))),
      Math.max(south, Math.min(north, locality.lat + offset(4))),
    ],
    precision: 'approx_area', society_id: null,
  }
}

async function geoapify(
  locality: Locality | null, name: string, key: string, fetcher: typeof fetch, city: IngestCity,
): Promise<{ point: Point | null; confidence: number | null } | null> {
  const params = new URLSearchParams({
    text: [name, locality?.name, cities[city].name, 'India'].filter(Boolean).join(', '),
    filter: 'rect:' + cities[city].bounds.join(',') + '|countrycode:in',
    limit: '1',
    apiKey: key,
  })
  if (locality) params.set('bias', 'proximity:' + locality.lng + ',' + locality.lat)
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
  if (!body.features.length) return { point: null, confidence: null }
  const feature: unknown = body.features[0]
  if (!isRecord(feature)) return null
  const properties = isRecord(feature.properties) ? feature.properties : {}
  const geometry = isRecord(feature.geometry) ? feature.geometry : {}
  const coordinates = Array.isArray(geometry.coordinates) ? geometry.coordinates : []
  const { lon = coordinates[0], lat = coordinates[1], rank, country_code, result_type } = properties
  const score = isRecord(rank) ? rank.confidence : null
  const confidence = isNumber(score) && score >= 0 && score <= 1 ? score : null
  const point: Point | null = isNumber(lon) && isNumber(lat) ? [lon, lat] : null
  const broad = typeof result_type === 'string' &&
    ['country', 'state', 'county', 'city', 'postcode'].includes(result_type)
  const accepted = point && confidence !== null && confidence >= 0.75 &&
    (country_code === undefined || country_code === 'in') &&
    (locality ? withinLocality(locality, point, city) : !broad)
  return { confidence, point: accepted ? point : null }
}

export async function resolvePlaceFallback(
  extracted: string | null, society: string | null, text: string, localities: readonly Locality[],
  city: IngestCity, rpc: Rpc, key: string | undefined, fetcher: typeof fetch,
) {
  function resolved(result: unknown) {
    if (!isRecord(result) || result.status !== 'hit' || !isNumber(result.lng) || !isNumber(result.lat)) return null
    const locality = localities.find(area => area.id === result.locality_id)
    const point: Point = [result.lng, result.lat]
    if (!locality || !withinCity(point, city)) return null
    const pin: Pin = { point, precision: 'approx_area', society_id: null }
    return { locality, pin }
  }

  const lookups = []
  for (const place of specificFallbackPlaces(extracted, society, text, city)) {
    const cached = await rpc('ingest_resolve_place_fallback', { p_city_slug: city, p_place: place })
    const match = resolved(cached)
    if (match) return match
    if (isRecord(cached) && cached.status === 'lookup') lookups.push(place)
  }
  for (const place of lookups) {
    if (!key || await rpc('ingest_reserve_budget', { p_scope: 'ingest_geocode', p_count: 1 }) !== true) break
    const result = await geoapify(null, place, key, fetcher, city)
    if (!result) continue
    const match = resolved(await rpc('ingest_cache_locality_resolution', {
      p_city_slug: city, p_place: place, p_lng: result.point?.[0] ?? null, p_lat: result.point?.[1] ?? null,
    }))
    if (match) return match
  }
  const locality = city === 'delhi_ncr' ? broadNcrMatch(extracted ?? '', text, localities) : null
  return locality ? { locality, pin: null } : null
}

export async function resolvePin(
  locality: Locality, societyName: string | null, rpc: Rpc, geoapifyKey?: string,
  fetcher: typeof fetch = fetch, offsetSeed = '', sourcePoint?: Point, city: IngestCity = 'pune',
): Promise<Pin> {
  const normName = societyName ? normSocietyName(societyName) : ''
  const fallback = () => approximate(locality, normName || offsetSeed, city)
  // Portal coordinates are useful for placement but do not verify an exact society.
  if (sourcePoint && withinLocality(locality, sourcePoint, city)) {
    return { point: sourcePoint, precision: 'approx_area', society_id: null }
  }
  if (!normName || !societyName || isVaguePlace(normName)) return fallback()

  const cached = await rpc('ingest_lookup_society', { p_locality_id: locality.id, p_norm_name: normName, p_city: city })
  if (isRecord(cached) && cached.hit === true) {
    if (cached.miss !== true && typeof cached.id === 'string' && isNumber(cached.lng) && isNumber(cached.lat)) {
      const point: Point = [cached.lng, cached.lat]
      if (withinLocality(locality, point, city)) return { point, precision: 'exact_society', society_id: cached.id }
    }
    return fallback()
  }

  if (!geoapifyKey || await rpc('ingest_reserve_budget', {
    p_scope: 'ingest_geocode', p_count: 1, p_society_pin: true,
  }) !== true) return fallback()
  const result = await geoapify(locality, societyName, geoapifyKey, fetcher, city)
  // Provider outages and unparseable responses should not poison future lookups.
  if (!result) return fallback()
  const societyId = await rpc('ingest_cache_society', {
    p_locality_id: locality.id, p_name: societyName, p_norm_name: normName, p_city: city,
    p_lng: result.point?.[0] ?? null, p_lat: result.point?.[1] ?? null,
    p_provider: 'geoapify', p_confidence: result.confidence, p_miss: result.point === null,
  })
  return result.point && typeof societyId === 'string'
    ? { point: result.point, precision: 'exact_society', society_id: societyId }
    : fallback()
}
