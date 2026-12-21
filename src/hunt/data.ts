import { isCharge, type CatalogRef, type Category } from '../discover/catalog'
import type { Charge, RentBasis } from '../domain/costs'
import { supabase } from '../supabase'

export const statuses = {
  shortlisted: 'Shortlisted', contacted: 'Contacted', visit_scheduled: 'Visit scheduled',
  visited: 'Visited', rejected: 'Rejected', finalized: 'Selected',
} as const

export type Status = keyof typeof statuses
export type HuntFields = {
  title: string
  category: Category
  city: string
  point: [number, number] | null
  notes: string
  visit_date: string | null
  status: Status
  rent_basis: RentBasis | null
  charges: Charge[]
}
export type HuntItem = HuntFields & {
  id: string
  source_ref: CatalogRef | null
  source_expires_at?: string | null
  snapshot: { title: string; locality: string; precision: 'exact_society' | 'approx_area'; is_demo: boolean } | null
}

export function isExpiredListing(item: HuntItem) {
  return !!item.source_expires_at && Date.parse(item.source_expires_at) <= Date.now()
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isItem(value: unknown): value is HuntItem {
  return record(value) && typeof value.id === 'string' && typeof value.title === 'string' &&
    typeof value.city === 'string' && typeof value.notes === 'string' &&
    (value.category === 'room' || value.category === 'flat' || value.category === 'pg') &&
    (value.point === null || (Array.isArray(value.point) && value.point.length === 2 && value.point.every(Number.isFinite))) &&
    (value.visit_date === null || typeof value.visit_date === 'string') &&
    typeof value.status === 'string' && Object.hasOwn(statuses, value.status) &&
    (value.rent_basis === null || value.rent_basis === 'bed' || value.rent_basis === 'room' || value.rent_basis === 'flat') &&
    Array.isArray(value.charges) && value.charges.every(isCharge) &&
    (value.source_expires_at == null ||
      (typeof value.source_expires_at === 'string' && Number.isFinite(Date.parse(value.source_expires_at)))) &&
    (value.source_ref === null || (record(value.source_ref) &&
      (value.source_ref.kind === 'place' || value.source_ref.kind === 'vacancy') && typeof value.source_ref.id === 'string')) &&
    (value.snapshot === null || (record(value.snapshot) && typeof value.snapshot.title === 'string' &&
      typeof value.snapshot.locality === 'string' && typeof value.snapshot.is_demo === 'boolean' &&
      (value.snapshot.precision === 'exact_society' || value.snapshot.precision === 'approx_area')))
}

async function request(name: string, args: object, signal?: AbortSignal): Promise<unknown> {
  if (!supabase) throw new Error('My Hunt is currently unavailable.')
  const query = supabase.rpc(name, args)
  const { data, error } = await (signal ? query.abortSignal(signal) : query)
  if (error?.code === 'HUNT_SOURCE_UNAVAILABLE') throw new Error('This listing is no longer available to save.')
  if (error) throw new Error('My Hunt couldn’t finish this request. Try again.')
  return data
}

function savedId(response: unknown) {
  if (!record(response) || typeof response.id !== 'string') throw new Error('Unexpected save response.')
  return response.id
}

export async function saveListing({kind,id}: CatalogRef) {
  return savedId(await request('save_listing', { p_ref: {kind,id} }))
}

export async function saveHunt(item: (Partial<HuntFields> & { id: string }) | (HuntFields & { create_key: string })) {
  return savedId(await request('save_hunt', { p_item: item }))
}

export async function deleteLead(id: string) {
  return Boolean(await request('delete_hunt', { p_id: id }))
}

export async function loadHunt(signal: AbortSignal) {
  const value = await request('list_hunt', {}, signal)
  if (!Array.isArray(value) || !value.every(isItem)) throw new Error('Unexpected private tracker response.')
  return value
}

export async function loadLead(id: string, signal: AbortSignal) {
  const value = await request('get_hunt', { p_id: id }, signal)
  if (value === null) return null
  if (!isItem(value)) throw new Error('Unexpected private lead response.')
  return value
}
