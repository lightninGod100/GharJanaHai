type Point = [number, number]
type Location = { id: string; point: Point }
export type Route = {
  locality_id: string; hub_id: string; direction: 'home_to_office'; mode: 'car' | 'motorbike'
  seconds: number | null; distance_m: number | null
}

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function locations(input: unknown, label: string): Location[] {
  const ids = new Set<string>()
  if (!Array.isArray(input) || !input.length) throw new Error(`No ${label} in the commute manifest.`)
  return input.map((location: unknown) => {
    if (!record(location) || typeof location.id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(location.id) ||
      ids.has(location.id) || !Array.isArray(location.point) || location.point.length !== 2 ||
      !location.point.every(Number.isFinite) || Math.abs(location.point[0]) > 180 || Math.abs(location.point[1]) > 90) {
      throw new Error(`Invalid or duplicate ${label} in the commute manifest.`)
    }
    ids.add(location.id)
    return { id: location.id, point: [location.point[0], location.point[1]] }
  })
}

export function rows(input: unknown, origins: Location[], hubs: Location[], mode: Route['mode']): Route[] {
  if (!record(input) || !Array.isArray(input.sources_to_targets) || input.sources_to_targets.length !== origins.length) {
    throw new Error('Geoapify did not return a complete matrix. Existing cache remains active.')
  }
  const matrix = input.sources_to_targets
  return origins.flatMap((origin, sourceIndex) => {
    const cells: unknown = matrix[sourceIndex]
    if (!Array.isArray(cells) || cells.length !== hubs.length) {
      throw new Error('Geoapify returned a partial route row. Existing cache remains active.')
    }
    return hubs.map((hub, targetIndex) => {
      const cell: unknown = cells[targetIndex]
      const route: Route = {
        locality_id: origin.id, hub_id: hub.id, direction: 'home_to_office', mode, seconds: null, distance_m: null,
      }
      if (cell === null) return route
      if (!record(cell) || cell.source_index !== sourceIndex || cell.target_index !== targetIndex) {
        throw new Error('Geoapify returned an unexpected route index. Existing cache remains active.')
      }
      if (cell.time === null && cell.distance === null) return route
      if (typeof cell.time !== 'number' || !Number.isFinite(cell.time) || cell.time < 0 ||
          typeof cell.distance !== 'number' || !Number.isFinite(cell.distance) || cell.distance < 0) {
        throw new Error('Geoapify returned invalid distance or duration. Existing cache remains active.')
      }
      return { ...route, seconds: Math.round(cell.time), distance_m: Math.round(cell.distance) }
    })
  })
}

export async function provider(key: string, sources: Location[], targets: Location[], travelMode: string, fetcher: typeof fetch = fetch) {
  const url = new URL('https://api.geoapify.com/v1/routematrix')
  url.searchParams.set('apiKey', key)
  let response: Response
  try {
    response = await fetcher(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(30_000), redirect: 'error',
      body: JSON.stringify({
        sources: sources.map(({ point }) => ({ location: point })),
        targets: targets.map(({ point }) => ({ location: point })),
        mode: travelMode, traffic: 'free_flow', units: 'metric',
      }),
    })
  } catch {
    throw new Error('Geoapify could not be reached. Existing cache remains active.')
  }
  if (!response.ok) throw new Error(`Geoapify matrix request failed with HTTP ${response.status}. Existing cache remains active.`)
  try {
    return await response.json() as unknown
  } catch {
    throw new Error('Geoapify returned malformed JSON. Existing cache remains active.')
  }
}
