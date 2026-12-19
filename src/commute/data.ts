import { useQuery } from '@tanstack/react-query'
import { catalogKey, type CatalogRef } from '../discover/catalog'
import { supabase } from '../supabase'

export type Point = [number, number]
export type Destination = { kind: 'hub'; slug: string } | { kind: 'custom'; point: Point }
export type Hub = { slug: string; name: string; point: Point }
export const amenityLabels = {
  market: 'Markets', pharmacy: 'Pharmacies', nightlife: 'Clubs and pubs', cafe: 'Cafés',
  fitness: 'Gyms', transit: 'Metro and transit',
} as const
type Amenities = { category: keyof typeof amenityLabels; name: string; distance_m: number; distance_kind: 'straight_line' }
export type NearestMetro = { name: string; line: string; distance_m: number; distance_kind: 'road' | 'straight_line' }

export type Commute = {
  baseline: {
    car_seconds: number | null
    motorbike_seconds: number | null
    distance_m?: number | null
    precision: 'locality'
    direction: 'home_to_office'
  } | null
  straight_line_m: number | null
  distance_kind: 'straight_line' | null
  peak_available: false
  is_demo: boolean
  pois: Amenities[]
  nearest_metro?: NearestMetro | null
}

type Context = { hubs: Hub[]; entries: Record<string, Commute> }
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isPoint(value: unknown): value is Point {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) &&
    Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90
}

function distance(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isCommute(value: unknown): value is Commute {
  if (!record(value)) return false
  const baseline = value.baseline
  const metro = value.nearest_metro
  return (baseline === null || (record(baseline) && baseline.precision === 'locality' &&
    baseline.direction === 'home_to_office' && (baseline.car_seconds === null || distance(baseline.car_seconds)) &&
    (baseline.motorbike_seconds === null || distance(baseline.motorbike_seconds)) &&
    (baseline.distance_m === undefined || baseline.distance_m === null || distance(baseline.distance_m)))) &&
    (value.straight_line_m === null || distance(value.straight_line_m)) &&
    (value.distance_kind === null || value.distance_kind === 'straight_line') &&
    value.peak_available === false && typeof value.is_demo === 'boolean' &&
    (metro === undefined || metro === null || (record(metro) &&
      typeof metro.name === 'string' && typeof metro.line === 'string' &&
      distance(metro.distance_m) && (metro.distance_kind === 'road' || metro.distance_kind === 'straight_line'))) &&
    Array.isArray(value.pois) && value.pois.every((poi: unknown) => record(poi) &&
      typeof poi.category === 'string' && Object.hasOwn(amenityLabels, poi.category) &&
      typeof poi.name === 'string' && distance(poi.distance_m) && poi.distance_kind === 'straight_line')
}

async function request(refs: CatalogRef[], destination: Destination | null, signal: AbortSignal): Promise<Context> {
  if (!supabase) throw new Error('Office context unavailable.')
  const { data, error } = await supabase.rpc('commute_context', {
    p_refs: refs.map(({ kind, id }) => ({ kind, id })), p_destination: destination,
  }).abortSignal(signal)
  if (error) throw new Error('Office context unavailable.')
  if (!record(data) || !Array.isArray(data.hubs) || !data.hubs.every((hub: unknown) =>
    record(hub) && typeof hub.slug === 'string' && typeof hub.name === 'string' && isPoint(hub.point)) ||
    !record(data.entries) || !Object.values(data.entries).every(isCommute)) {
    throw new Error('Unexpected office context.')
  }
  return data as Context
}

export function useHubs() {
  return useQuery({ queryKey: ['office-hubs'], queryFn: ({ signal }) => request([], null, signal),
    staleTime: 5 * 60_000, retry: false })
}

export function commuteQuery(refs: CatalogRef[], destination: Destination | null, enabled = true) {
  return {
    queryKey: ['commute', refs.map(catalogKey), destination],
    queryFn: async ({ signal }: {signal:AbortSignal}) => {
      const batches = Array.from({ length: Math.ceil(refs.length / 250) }, (_, index) =>
        request(refs.slice(index * 250, index * 250 + 250), destination, signal),
      )
      return Object.assign({}, ...(await Promise.all(batches)).map(({ entries }) => entries)) as Context['entries']
    },
    enabled: enabled && refs.length > 0,
    retry: false,
  }
}

export function useCommute(refs: CatalogRef[], destination: Destination | null, enabled = true) {
  return useQuery(commuteQuery(refs,destination,enabled))
}
