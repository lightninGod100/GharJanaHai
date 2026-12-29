import type { ContactChannel, ContactState, Handle } from '../connect/data'
import { formatMoney, type Card } from '../discover/catalog'
import { supabase } from '../supabase'

export const seekerModeLabels = { team_up: 'Team up', room_seeker: 'Looking for a room' } as const
export type SeekerMode = keyof typeof seekerModeLabels

export type BuddyCard = {
  id: string
  city_slug: string
  seeker_mode: SeekerMode
  display_name: string
  role_blurb: string
  preferred_areas: string[]
  budget_min_inr: number | null
  budget_max_inr: number | null
  move_in: string
  tags: string[]
  gender: Card['gender']
  is_demo: boolean
  created_at: string
  is_owner: boolean
  connection_state: ContactState | null
  source_url?: string | null
  source_label?: string | null
}

export function formatBuddyBudget(buddy: Pick<BuddyCard, 'budget_min_inr' | 'budget_max_inr'>) {
  const { budget_min_inr: min, budget_max_inr: max } = buddy
  if (min !== null && max !== null) return formatMoney(min) + '–' + formatMoney(max)
  if (max !== null) return 'Up to ' + formatMoney(max)
  return min !== null ? 'From ' + formatMoney(min) : 'Open'
}

export type BuddyInput = Pick<BuddyCard, 'display_name' | 'role_blurb' | 'preferred_areas' | 'move_in' | 'seeker_mode'> &
  Partial<Pick<BuddyCard, 'city_slug' | 'budget_min_inr' | 'budget_max_inr' | 'tags' | 'gender'>> & {
    contact_channel: Extract<ContactChannel, 'whatsapp' | 'telegram'> | 'phone'
    contact_handle: string
  }

type Connection = { id: string; state: ContactState }
export type BuddyRequest = Connection & { intro_note: string; created_at: string }
export const buddyStateLabels = { active: 'Active', closed: 'Closed', pending_review: 'Pending review', rejected: 'Rejected' } as const
export const ownedBuddiesKey = (owner: string) => ['hunt', owner, 'owned-buddies'] as const
export type OwnedBuddy = BuddyCard & { state: keyof typeof buddyStateLabels; expires_at: string; requests: BuddyRequest[] }

async function call<T>(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  if (!supabase) throw new Error('Search buddies are unavailable.')
  const query = supabase.rpc(name, args)
  const { data, error } = await (signal ? query.abortSignal(signal) : query)
  if (error) throw error
  return data as T
}

export const listSearchBuddies = (city = 'pune', mode?: SeekerMode, signal?: AbortSignal) =>
  call<BuddyCard[]>('list_search_buddies', { p_city: city, p_mode: mode ?? null }, signal)

export type BuddySort = 'newest' | 'budget-asc' | 'budget-desc'

type BuddyPageCursor = {
  scope: Record<string, string | number | null>
  sort_budget: number
  created_at: string
  id: string
}

export type BuddyPageQuery = {
  city: string
  mode: SeekerMode | null
  area: string
  gender: 'female' | 'male' | null
  max_budget: number | null
  sort: BuddySort
  page_size: number
  cursor: BuddyPageCursor | null
}

export type BuddyPage = { items: BuddyCard[]; total: number; next_cursor: BuddyPageCursor | null }

export const listSearchBuddiesPage = (query: BuddyPageQuery, signal?: AbortSignal) =>
  call<BuddyPage>('list_search_buddies_page', { p_query: query }, signal)

export const postSearchBuddy = (input: BuddyInput) =>
  call<{ id: string }>('post_search_buddy', { p_input: input })

export const requestBuddyConnect = (buddy: string, intro: string) =>
  call<Connection>('request_buddy_connect', { p_buddy: buddy, p_intro: intro })

export const decideBuddyConnect = (request: string, decision: 'accepted' | 'declined') =>
  call<Connection>('decide_buddy_connect', { p_request: request, p_decision: decision })

export const revealBuddyContact = (buddy: string) => call<Handle>('reveal_buddy_contact', { p_buddy: buddy })

export const mySearchBuddies = (signal?: AbortSignal) => call<OwnedBuddy[]>('my_search_buddies', {}, signal)

export const deleteSearchBuddy = (buddy: string) => call<{ deleted: boolean }>('delete_search_buddy', { p_buddy: buddy })
