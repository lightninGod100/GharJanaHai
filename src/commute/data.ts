import { publicRead } from '../publicRpc'
import { useQueries, useQuery } from '@tanstack/react-query'
import { catalogKey, type CatalogRef } from '../discover/catalog'
import type { CitySlug } from '../cities'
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

type Route = {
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
}

type Nearby = { pois: Amenities[]; nearest_metro?: NearestMetro | null }
export type Commute = Route & Nearby
type Context = { hubs: Hub[]; entries: Record<string, Commute> }
type ListingContext = Nearby & { hubs: Hub[]; entries: Record<string, Route> }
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

function isRoute(value: unknown): value is Route {
  if (!record(value)) return false
  const baseline = value.baseline
  return (baseline === null || (record(baseline) && baseline.precision === 'locality' &&
    baseline.direction === 'home_to_office' && (baseline.car_seconds === null || distance(baseline.car_seconds)) &&
    (baseline.motorbike_seconds === null || distance(baseline.motorbike_seconds)) &&
    (baseline.distance_m === undefined || baseline.distance_m === null || distance(baseline.distance_m)))) &&
    (value.straight_line_m === null || distance(value.straight_line_m)) &&
    (value.distance_kind === null || value.distance_kind === 'straight_line') &&
    value.peak_available === false && typeof value.is_demo === 'boolean'
}

function isNearby(value: unknown): value is Nearby {
  if (!record(value)) return false
  const metro = value.nearest_metro
  return (metro === undefined || metro === null || (record(metro) &&
      typeof metro.name === 'string' && typeof metro.line === 'string' &&
      distance(metro.distance_m) && (metro.distance_kind === 'road' || metro.distance_kind === 'straight_line'))) &&
    Array.isArray(value.pois) && value.pois.every((poi: unknown) => record(poi) &&
      typeof poi.category === 'string' && Object.hasOwn(amenityLabels, poi.category) &&
      typeof poi.name === 'string' && distance(poi.distance_m) && poi.distance_kind === 'straight_line')
}

function isHub(value: unknown): value is Hub {
  return record(value) && typeof value.slug === 'string' && typeof value.name === 'string' && isPoint(value.point)
}

async function request(refs: CatalogRef[], destination: Destination | { kind: 'city'; slug: CitySlug } | null, signal: AbortSignal, includePois = true): Promise<Context> {
  if (!supabase) throw new Error('Office context unavailable.')
  const cached = !refs.length && (!destination || destination.kind === 'city')
    ? await publicRead('commute_context', {p_city: destination?.slug ?? 'pune'}, signal) : undefined
  const { data, error } = cached === undefined ? await supabase.rpc('commute_context', {
    p_refs: refs.map(({ kind, id }) => ({ kind, id })), p_destination: destination,
    ...(!includePois && { p_include_pois: false }),
  }).abortSignal(signal) : {data: cached, error: null}
  if (error) throw new Error('Office context unavailable.')
  if (!record(data) || !Array.isArray(data.hubs) || !data.hubs.every(isHub) ||
    !record(data.entries) || !Object.values(data.entries).every(entry => isRoute(entry) && isNearby(entry))) {
    throw new Error('Unexpected office context.')
  }
  return data as Context
}

export function useHubs(city: CitySlug = 'pune', enabled = true) {
  return useQuery({ queryKey: ['office-hubs', city], queryFn: ({ signal }) =>
    request([], city === 'pune' ? null : { kind: 'city', slug: city }, signal),
    enabled, staleTime: 30 * 60_000, retry: false })
}

export function commuteQuery(refs: CatalogRef[], destination: Destination | null, includePois = true) {
  return {
    queryKey: ['commute', refs.map(catalogKey), destination, includePois],
    queryFn: async ({ signal }: {signal:AbortSignal}) => {
      const batches = Array.from({ length: Math.ceil(refs.length / 250) }, (_, index) =>
        request(refs.slice(index * 250, index * 250 + 250), destination, signal, includePois),
      )
      return Object.assign({}, ...(await Promise.all(batches)).map(({ entries }) => entries)) as Context['entries']
    },
    enabled: refs.length > 0,
    retry: false,
  }
}

export function useCommute(refs: CatalogRef[], destination: Destination | null) {
  return useQuery(commuteQuery(refs, destination))
}

export function mergeCommutePages(pages: { data?: Context['entries'] }[]): Context['entries'] {
  return Object.assign({}, ...pages.map(page => page.data))
}

export function useCommutePages(pages: readonly { cards: CatalogRef[] }[], destination: Destination | null) {
  return useQueries({
    queries: destination ? pages.map(({ cards }) => ({
      ...commuteQuery(cards, destination, false),
      staleTime: 15 * 60_000,
    })) : [],
    combine: mergeCommutePages,
  })
}

export function useListingCommute({kind, id}: CatalogRef) {
  return useQuery({
    queryKey: ['listing-commute-all-hubs', kind, id],
    queryFn: async ({ signal }): Promise<ListingContext | null> => {
      if (!supabase) throw new Error('Office context unavailable.')
      const { data, error } = await supabase.rpc('listing_commute_all_hubs', { p_ref: { kind, id } }).abortSignal(signal)
      if (error) throw new Error('Office context unavailable.')
      if (data === null) return null
      if (!record(data) || !Array.isArray(data.hubs) || !data.hubs.every(isHub) ||
        !record(data.entries) || !Object.values(data.entries).every(isRoute) || !isNearby(data)) {
        throw new Error('Unexpected listing commute context.')
      }
      return data as ListingContext
    },
    staleTime: 15 * 60_000,
    retry: false,
  })
}
