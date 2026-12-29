import { publicRead } from '../publicRpc'
import { queryOptions } from '@tanstack/react-query'
import type { Charge, RentBasis } from '../domain/costs'
import { supabase } from '../supabase'

export const PUNE_EXTENT: Extent = [73.7, 18.4, 74.05, 18.7]
export type Extent = [number, number, number, number]
export type Category = 'room' | 'flat' | 'pg'
export type Furnishing = NonNullable<Card['furnishing']> | 'unknown'
type Kind = 'vacancy' | 'place'
type Precision = 'exact_society' | 'approx_area'
export type CatalogRef = { kind: Kind; id: string }

export type Pin = CatalogRef & {
  title: string
  category: Category
  point: [number, number]
  precision: Precision
  rent_inr: number | null
  rent_basis: RentBasis | null
}

export const platforms = {
  nobroker: 'NoBroker',
  magicbricks: 'MagicBricks',
  nextflat: 'NextFlat',
  rentmeup: 'RentMeUp',
  telegram: 'Telegram',
  reddit: 'Reddit',
  facebook: 'Facebook',
  channel: 'Channel',
  flatmate: 'FlatMate.in',
  direct: 'Direct',
} as const
export type Platform = keyof typeof platforms

export type Card = Pin & {
  charges: Charge[]
  thumbnail_key: string | null
  locality: string
  cost_complete: boolean
  is_demo: boolean
  is_test?: boolean
  is_broker: boolean | null
  contact_kind: 'tenant_request' | 'source_url' | 'poster_permission' | null
  bhk: number | null
  pg_sharing: number | null
  gender: 'male' | 'female' | 'any' | null
  furnishing: 'unfurnished' | 'semi_furnished' | 'furnished' | null
  available_on: string | null
  diet: 'veg_only' | 'veg_preferred' | 'no_restriction' | null
  no_smoking: boolean | null
  no_alcohol: boolean | null
  attached_washroom: boolean | null
  vibe: 'peaceful' | 'balanced' | 'social' | null
  platform?: Platform
  source_url?: string | null
  homepage_featured_at?: string | null
  sort_at?: string | null
  posted_at: string | null
  bumped_at: string | null
  last_confirmed_at: string | null
}

const socialPlatforms = new Set<Platform>(['facebook', 'reddit', 'telegram', 'channel'])
const rentalPlatforms = new Set<Platform>(['nobroker', 'magicbricks', 'nextflat', 'rentmeup', 'flatmate'])
const socialHosts = /(^|\.)(facebook\.com|reddit\.com|t\.me|whatsapp\.com)$/
const rentalHosts = /(^|\.)(nobroker\.in|magicbricks\.com|nextflat\.in|rentmeup\.in|flatmate\.in)$/

export function sourceGroupLabel(
  { kind, platform, source_url }: Pick<Card, 'platform' | 'source_url' | 'kind'>,
): 'Social media' | 'Rental site' | null {
  if (kind === 'place' || platform === 'direct') return null
  if (platform && socialPlatforms.has(platform)) return 'Social media'
  if (platform && rentalPlatforms.has(platform)) return 'Rental site'
  if (!source_url) return null

  try {
    const { hostname } = new URL(source_url)
    if (socialHosts.test(hostname)) return 'Social media'
    if (rentalHosts.test(hostname)) return 'Rental site'
  } catch {
    return null
  }
  return null
}

export type Detail = Card & { source_url: string | null; source_access: string | null; poster_note?: string; poster_name?: string }
export type CitySummary = { slug: string; name: string; public_enabled: boolean; live_count: number }
type Cursor = { sort_at: string; key: string; scope: object }
export type CatalogPage = {
  cards: Card[]
  pins: Pin[]
  pins_truncated: boolean
  next_cursor: Cursor | null
  total_vacancies?: number | null
  total_places?: number | null
}

export type CatalogSort = 'recommended' | 'fresh' | 'monthly_asc' | 'monthly_desc' | 'signing_asc' | 'signing_desc'
type CatalogOptions = { sort?: CatalogSort; include_pins?: boolean; page_size?: number }

export type Filters = Partial<{
  locations: string[]
  source_type: 'social' | 'portal'
  has_contact: boolean
  has_photos: boolean
  monthly_budget: boolean
  photo_mode: 'with' | 'without'
  show_test: boolean
  platform: Platform
  min_rent: number
  max_rent: number
  bhk: number
  pg_sharing: number
  gender: NonNullable<Card['gender']>
  furnishing: Furnishing | readonly Furnishing[]
  move_in_by: string
  show_brokers: boolean
  veg_only: boolean
  no_smoking: boolean
  no_alcohol: boolean
  attached_washroom: boolean
  vibe: NonNullable<Card['vibe']>
}>

const catalogCategories = new Set(['room', 'flat', 'pg'])
const rentBases = new Set(['bed', 'room', 'flat'])
const chargeTypes = new Set(['rent', 'maintenance', 'deposit', 'setup', 'brokerage'])
const chargeStates = new Set(['amount', 'included', 'zero', 'unknown'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPin(value: unknown): value is Pin {
  return isRecord(value) && (value.kind === 'place' || value.kind === 'vacancy') &&
    typeof value.id === 'string' && typeof value.title === 'string' &&
    typeof value.category === 'string' && catalogCategories.has(value.category) &&
    (value.precision === 'exact_society' || value.precision === 'approx_area') &&
    (value.rent_inr === null || Number.isInteger(value.rent_inr)) &&
    (value.rent_basis === null || (typeof value.rent_basis === 'string' && rentBases.has(value.rent_basis))) &&
    Array.isArray(value.point) && value.point.length === 2 && value.point.every(Number.isFinite)
}

function isCard(value: unknown): value is Card {
  return isRecord(value) && typeof value.locality === 'string' &&
    Array.isArray(value.charges) && value.charges.every(isCharge) &&
    (value.thumbnail_key === null || typeof value.thumbnail_key === 'string') &&
    (value.homepage_featured_at == null || typeof value.homepage_featured_at === 'string') &&
    (value.kind !== 'place' || (value.charges.length === 0 && value.thumbnail_key === null)) &&
    'cost_complete' in value && typeof value.cost_complete === 'boolean' &&
    'is_demo' in value && typeof value.is_demo === 'boolean' && 'is_broker' in value &&
    (value.is_broker === null || typeof value.is_broker === 'boolean') && isPin(value)
}

function isCursor(value: unknown): value is Cursor {
  return isRecord(value) && typeof value.sort_at === 'string' && typeof value.key === 'string' && isRecord(value.scope)
}

export function isCharge(value: unknown): value is Charge {
  return isRecord(value) && typeof value.type === 'string' && chargeTypes.has(value.type) &&
    typeof value.state === 'string' && chargeStates.has(value.state) && (value.amount_inr === null || Number.isInteger(value.amount_inr)) &&
    (value.due === null || value.due === 'signing' || value.due === 'monthly' || value.due === 'later') &&
    (value.multiplier_months === null || Number.isFinite(value.multiplier_months)) &&
    (value.multiplier_basis === null || (typeof value.multiplier_basis === 'string' && rentBases.has(value.multiplier_basis))) &&
    (value.first_payment_at_signing === null || typeof value.first_payment_at_signing === 'boolean')
}

async function request(name: 'discover' | 'listing_detail' | 'city_summary' | 'homepage_listings', payload: object, signal?: AbortSignal): Promise<unknown> {
  if (!supabase) throw new Error('Set the hosted Supabase URL and publishable key to load the catalog.')
  if (name === 'city_summary') {
    const cached = await publicRead(name, {}, signal)
    if (cached !== undefined) return cached
  }
  const query = supabase.rpc(name, payload)
  const { data, error } = await (signal ? query.abortSignal(signal) : query)
  if (error) throw new Error('The catalog could not be loaded. Try again.')
  return data
}

export async function fetchHomepageListings(city: string, extent: Extent, limit: number, signal: AbortSignal): Promise<Card[]> {
  const response = await publicRead('homepage_listings', {p_city: city, p_limit: String(limit)}, signal) ??
    await request('homepage_listings', { p_city: city, p_extent: extent, p_limit: limit }, signal)
  if (!Array.isArray(response) || !response.every(isCard)) throw new Error('Unexpected homepage listings response.')
  return response
}

export async function fetchFlatmates(limit: number, signal: AbortSignal): Promise<Card[]> {
  if (!supabase) throw new Error('Catalog unavailable.')
  if (import.meta.env.DEV && import.meta.env.VITE_HOMEPAGE_CATEGORY_RPC !== 'true') {
    // Before the category migration reaches this environment, read at most one page.
    const page = await fetchCatalog(PUNE_EXTENT, 'room', {}, null, signal, {include_pins: false, page_size: 24})
    return page.cards.filter(c => c.kind === 'vacancy' && !c.is_demo && c.rent_inr !== null &&
      (c.contact_kind !== 'source_url' || !!c.source_url) && !/nobroker\.in|magicbricks\.com/i.test(c.source_url ?? '')).slice(0, limit)
  }
  const args = {p_city: 'pune', p_limit: limit, p_category: 'room'}
  const cached = await publicRead('homepage_listings', {...args, p_limit: String(limit)}, signal)
  const {data, error} = cached === undefined
    ? await supabase.rpc('homepage_listings', args).abortSignal(signal)
    : {data: cached, error: null}
  if (error || !Array.isArray(data) || !data.every(isCard)) throw new Error('Unexpected room listings response.')
  return data
}

export async function fetchCatalog(
  extent: Extent, category: Category | Category[] | null, filters: Filters, cursor: Cursor | null, signal: AbortSignal,
  options?: CatalogOptions,
): Promise<CatalogPage> {
  const categoryQuery = Array.isArray(category)
    ? category.length > 1 ? { categories: category } : { category: category[0] ?? null }
    : { category }
  const response = await request('discover', { p_query: { extent, ...categoryQuery, filters, cursor, ...options } }, signal)
  if (!isRecord(response) || !Array.isArray(response.cards) || !response.cards.every(isCard) ||
    !Array.isArray(response.pins) || !response.pins.every(isPin) || typeof response.pins_truncated !== 'boolean' ||
    (response.next_cursor !== null && !isCursor(response.next_cursor))) throw new Error('Unexpected catalog response.')
  return {
    cards: response.cards, pins: response.pins,
    pins_truncated: response.pins_truncated, next_cursor: response.next_cursor,
    ...(typeof response.total_vacancies === 'number' && { total_vacancies: response.total_vacancies }),
    ...(typeof response.total_places === 'number' && { total_places: response.total_places }),
  }
}

async function fetchCitySummary(signal?: AbortSignal): Promise<CitySummary[]> {
  const cities = await request('city_summary', {}, signal)
  if (!Array.isArray(cities) || !cities.every((city): city is CitySummary =>
    isRecord(city) && typeof city.slug === 'string' && typeof city.name === 'string' &&
    typeof city.public_enabled === 'boolean' && typeof city.live_count === 'number' &&
    Number.isSafeInteger(city.live_count) && city.live_count >= 0)) throw new Error('Unexpected city summary.')
  return cities
}

export const citySummaryOptions = queryOptions({
  queryKey: ['city-summary'],
  queryFn: ({ signal }) => fetchCitySummary(signal),
  staleTime: 5 * 60_000,
})

export async function fetchDetail(ref: CatalogRef, signal: AbortSignal): Promise<Detail | null> {
  const response = await request('listing_detail', { p_ref: ref }, signal)
  if (response === null) return null
  if (!isRecord(response) ||
    (response.source_url !== null && (typeof response.source_url !== 'string' || !response.source_url.startsWith('https://'))) ||
    (response.source_access !== null && typeof response.source_access !== 'string') || !isCard(response)) {
    throw new Error('Unexpected listing response.')
  }
  return response as Detail
}

export const listingDetailOptions = (kind: Kind, id: string | undefined) => queryOptions({
  queryKey: ['public-listing', kind, id],
  queryFn: ({ signal }) => fetchDetail({ kind, id: id! }, signal),
  staleTime: 0,
  retry: false,
})

export const catalogKey = (ref: CatalogRef) => `${ref.kind}:${ref.id}`
export const catalogPath = (ref: CatalogRef) => `/${ref.kind === 'place' ? 'place' : 'listing'}/${ref.id}`
export const precisionLabel = (pin: Pin) => pin.precision === 'exact_society' ? 'Exact Society' : 'Approx. Area'
export const categories: Record<Category, string> = { room: 'Room', flat: 'Full flat', pg: 'PG' }

const dates = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' })
export const formatCatalogDate = (timestamp: string) => dates.format(new Date(timestamp))

const money = new Intl.NumberFormat('en-IN')
export const formatMoney = (value: number) => `₹${money.format(value)}`
export const formatRentBasis = (basis: RentBasis | null) => basis === 'flat' ? 'whole flat' : basis
export function rentText(pin: Pin) {
  if (pin.rent_inr === null) return 'Rent not listed'
  const basis = formatRentBasis(pin.rent_basis)
  return `${formatMoney(pin.rent_inr)}${basis ? ` / ${basis}` : ''}`
}
