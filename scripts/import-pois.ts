import { readFile, writeFile } from 'node:fs/promises'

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

const names = {
  market: 'Market', pharmacy: 'Pharmacy', nightlife: 'Club or pub', cafe: 'Café',
  fitness: 'Gym', transit: 'Metro or transit',
} as const

function category(tags: Record<string, string>): keyof typeof names | null {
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

function inPune({ lon, lat }: Point) {
  return lon >= 73.59 && lon <= 74.16 && lat >= 18.35 && lat <= 18.76
}

function extract(elements: Element[]) {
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
    if (!location || !inPune(location)) continue
    const taggedName = entry.tags['name:en'] ?? entry.tags.name
    const name = typeof taggedName === 'string' && taggedName.trim()
      ? Array.from(taggedName.replace(/\0/g, '').trim()).slice(0, 180).join('')
      : names[group]
    rows.set(`${entry.type}:${entry.id}`, {
      type: entry.type, id: entry.id, category: group, name: name || names[group],
      lng: location.lon, lat: location.lat,
    })
  }
  return [...rows.values()]
}

async function main() {
  const [source, output] = process.argv.slice(2)
  if (!source || !output) throw new Error('Usage: node --experimental-strip-types scripts/import-pois.ts osm-extract.json import.sql')
  const data: unknown = JSON.parse((await readFile(source, 'utf8')).replace(/^\uFEFF/, ''))
  if (typeof data !== 'object' || data === null || !('elements' in data) || !Array.isArray(data.elements)) {
    throw new Error('Expected an OpenStreetMap extract with an elements array.')
  }
  const rows = extract(data.elements)
  if (!rows.length || rows.length > 10_000) throw new Error('Expected between 1 and 10,000 supported Pune amenities.')
  const payload = JSON.stringify(rows).replaceAll("'", "''")
  await writeFile(output, `-- OpenStreetMap contributors, ODbL. Apply to the reviewed project.\nselect private.import_pois('${payload}'::jsonb,false);\n`, { flag: 'wx' })
  console.log(`Prepared ${rows.length} OpenStreetMap amenities. Review the generated SQL before applying it.`)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Amenity extraction failed.')
  process.exitCode = 1
})
