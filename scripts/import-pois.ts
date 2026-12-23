import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { cities, cityOptions, normalizeIngestCity, type IngestCity } from '../supabase/functions/_shared/geo-cities.ts'
import { cityArgument } from './geo-city.ts'

type Point = { lon: number; lat: number }
type Element = {
  type: 'node' | 'way' | 'relation'
  id: number
  lon?: number
  lat?: number
  center?: Point
  geometry?: Point[]
  nodes?: number[]
  tags?: Record<string, string>
}

const selectors = {
  market: ['["amenity"="marketplace"]', '["shop"="supermarket"]'],
  pharmacy: ['["amenity"="pharmacy"]', '["shop"="chemist"]'],
  nightlife: ['["amenity"~"^(pub|bar|nightclub)$"]'],
  cafe: ['["amenity"="cafe"]'],
  fitness: ['["leisure"="fitness_centre"]', '["sport"="fitness"]'],
  transit: [
    '["railway"~"^(station|subway_entrance)$"]',
    '["public_transport"="station"]["bus"!="yes"]',
    '["amenity"="bus_station"]',
  ],
} as const

function category(tags: Record<string, string>): keyof typeof selectors | null {
  if (tags.amenity === 'marketplace' || tags.shop === 'supermarket') return 'market'
  if (tags.amenity === 'pharmacy' || tags.shop === 'chemist') return 'pharmacy'
  if (['pub', 'bar', 'nightclub'].includes(tags.amenity ?? '')) return 'nightlife'
  if (tags.amenity === 'cafe') return 'cafe'
  if (tags.leisure === 'fitness_centre' || tags.sport === 'fitness') return 'fitness'
  if (tags.railway === 'station' || tags.railway === 'subway_entrance' ||
      (tags.public_transport === 'station' && tags.bus !== 'yes') || tags.amenity === 'bus_station') return 'transit'
  return null
}

function point(value: unknown): value is Point {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Point
  return Number.isFinite(candidate.lon) && Number.isFinite(candidate.lat)
}

function extract(elements: Element[], [west, south, east, north]: readonly [number, number, number, number]) {
  const nodes = new Map<number, Point>()
  const rows = new Map<string, { type: Element['type']; id: number; category: string; name: string; lng: number; lat: number }>()
  for (const entry of elements) {
    if (entry?.type === 'node' && point(entry)) nodes.set(entry.id, entry)
  }
  for (const entry of elements) {
    if (!entry || !['node', 'way', 'relation'].includes(entry.type) ||
      !Number.isSafeInteger(entry.id) || entry.id <= 0 || !entry.tags || typeof entry.tags !== 'object') continue
    const group = category(entry.tags)
    if (!group) continue
    const names = [entry.tags['name:en'], entry.tags.name]
      .map(value => typeof value === 'string' ? value.replace(/\0/g, '').trim() : '')
    const name = names.find(Boolean)
    if (!name || names.some(value => /\b(?:construction|proposed|unnamed)\b|\(\s*u\/c\s*\)/i.test(value)) ||
      Object.entries(entry.tags).some(([key, value]) =>
        (/^(construction|proposed)(:|$)/.test(key) && value !== 'no') ||
        /^(construction|proposed)$/.test(value)
      )) continue
    let location: Point | undefined
    if (point(entry)) location = entry
    else if (point(entry.center)) location = entry.center
    else {
      const geometry = Array.isArray(entry.geometry) ? entry.geometry.filter(point)
        : Array.isArray(entry.nodes) ? entry.nodes.map((id) => nodes.get(id)).filter(point) : []
      if (geometry.length) {
        const bounds = geometry.reduce((acc, step) => ({
          west: Math.min(acc.west, step.lon), south: Math.min(acc.south, step.lat),
          east: Math.max(acc.east, step.lon), north: Math.max(acc.north, step.lat),
        }), { west: 180, south: 90, east: -180, north: -90 })
        location = { lon: (bounds.west + bounds.east) / 2, lat: (bounds.south + bounds.north) / 2 }
      }
    }
    if (!location || location.lon < west || location.lon > east || location.lat < south || location.lat > north) continue
    rows.set(`${entry.type}:${entry.id}`, {
      type: entry.type, id: entry.id, category: group, name: Array.from(name).slice(0, 180).join(''),
      lng: location.lon, lat: location.lat,
    })
  }
  return [...rows.values()]
}

function readExtract(data: unknown) {
  if (typeof data !== 'object' || data === null || 'remark' in data || 'error' in data ||
      !('elements' in data) || !Array.isArray(data.elements)) {
    throw new Error('Expected a complete OpenStreetMap extract with an elements array.')
  }
  return data.elements as Element[]
}

async function fetchExtract(city: IngestCity, output: string, retries = 0) {
  const [west, south, east, north] = cities[city].bounds
  const midLat = (south + north) / 2
  const midLng = (west + east) / 2
  const quadrants = [
    ['SW', south, west, midLat, midLng],
    ['SE', south, midLng, midLat, east],
    ['NW', midLat, west, north, midLng],
    ['NE', midLat, midLng, north, east],
  ] as const
  const mirrors = [
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass-api.de/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://lz4.overpass-api.de/api/interpreter',
  ]

  const elements: Element[] = []
  for (const [group, clauses] of Object.entries(selectors)) {
    for (const [quadrant, ...bounds] of quadrants) {
      const bbox = bounds.map(value => value.toFixed(6)).join(',')
      const query = `[out:json][timeout:60];(${clauses.map(clause => 'nwr' + clause + '(' + bbox + ');').join('')});out center;`
      try {
        let batch: Element[] | null = null
        let lastError = 'Unknown error'
        for (let attempt = 0; attempt <= retries; attempt++) {
          const endpoint = retries > 0 ? mirrors[attempt % mirrors.length]! : 'https://overpass-api.de/api/interpreter'
          try {
            const response = await fetch(endpoint, {
              method: 'POST',
              headers: {
                Accept: 'application/json',
                'User-Agent': 'GharJanaHai/1.0 (+https://gharjanahai.pages.dev)',
              },
              body: new URLSearchParams({ data: query }),
              signal: AbortSignal.timeout(75_000),
            })
            if (response.ok) {
              batch = readExtract(await response.json())
              break
            }
            lastError = `HTTP ${response.status}`
          } catch (fetchError) {
            lastError = fetchError instanceof Error ? fetchError.message : 'Unknown error'
          }
          if (attempt < retries) await new Promise(resolve => setTimeout(resolve, 1500 + attempt * 500))
        }
        if (!batch) throw new Error(lastError)
        for (const element of batch) elements.push(element)
        if (retries > 0) await new Promise(resolve => setTimeout(resolve, 600))
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Unknown error'
        throw new Error(`Overpass ${city} ${group} ${quadrant} failed (${detail}).`, { cause: error })
      }
    }
  }

  await writeFile(output, JSON.stringify({ city, elements }) + '\n', { flag: 'wx' })
  console.log(`Saved all Overpass slices for ${city}.`)
}

async function main() {
  const { values, positionals } = parseArgs({
    options: { city: { type: 'string' }, fetch: { type: 'boolean' }, retries: { type: 'string' } },
    allowPositionals: true,
  })
  const city = cityArgument(values.city, positionals)
  const retries = values.retries ? Math.max(0, Number.parseInt(values.retries, 10) || 0) : 0
  const [source, output] = positionals
  if (values.fetch && positionals.length === 1 && source) return fetchExtract(city, source, retries)
  if (values.fetch || positionals.length !== 2 || !source || !output) {
    throw new Error(`Usage: import-pois.ts [--city ${cityOptions}] extract.json import.sql or --fetch [--city ${cityOptions}] extract.json`)
  }

  const data: unknown = JSON.parse((await readFile(source, 'utf8')).replace(/^\uFEFF/, ''))
  const elements = readExtract(data)
  if (typeof data === 'object' && data !== null && 'city' in data && normalizeIngestCity(data.city) !== city) {
    throw new Error('Extract city does not match the requested city.')
  }
  const rows = extract(elements, cities[city].bounds)
  if (!rows.length || rows.length > 10_000) {
    throw new Error(`Expected between 1 and 10,000 supported amenities for ${city}.`)
  }
  const payload = JSON.stringify(rows).replaceAll("'", "''")
  await writeFile(output, `-- OpenStreetMap contributors, ODbL. Apply to the reviewed project.\nselect private.import_city_pois('${city}', '${payload}'::jsonb, false);\n`, { flag: 'wx' })
  console.log(`Prepared ${rows.length} OpenStreetMap amenities for ${city}.`)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Amenity extraction failed.')
  process.exitCode = 1
})
