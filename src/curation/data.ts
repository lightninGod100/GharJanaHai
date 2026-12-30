import { supabase } from '../supabase'
import { queryOptions } from '@tanstack/react-query'
import type { BuddyCard, OwnedBuddy } from '../buddies/data'
import type { ContactChannel, OwnedListing } from '../connect/data'
import type { PublicTestimonial } from '../testimonials'
import type { CitySlug } from '../cities'
import type { Charge,RentBasis } from '../domain/costs'
import type { Card, Category, Platform } from '../discover/catalog'

export type PublicPreview={title:string;locality_id:string;category:Category;rent_basis:RentBasis|null;point:[number,number];charges:Charge[];
  precision:'approx_area'|'exact_society';source_url?:string;posted_on?:string;property_id?:string;broker_hint?:boolean;society?:string;
  bhk?:number|null;pg_sharing?:number|null;gender?:string|null;furnishing?:string|null}
export type ReviewState='private'|'pending'|'needs_changes'|'approved'|'revoked'|'dismissed'
export type ShareStatus={id:string;state:ReviewState;reason?:string|null;listing_id?:string|null}
export type QueueItem=ShareStatus & {
  preview:PublicPreview; input_kind:string; flags:string[]; reviewer_contact:string|null; claimable:boolean;
  duplicates:{id:string;title:string}[];
  platform:Platform;source_label:string|null;locality_name:string|null;canonical_url:string|null;
  posted_at:string|null;created_at:string;fetched_at?:string|null;is_test?:boolean;city?:CitySlug|null;
}
export type ReportKind='claim'|'taken'|'remove'
export type ListingReport={id:string;listing_id:string;kind:ReportKind;title:string;reason:string|null;created_at?:string|null;is_test?:boolean;city?:CitySlug|null}
export type IncompleteIngest={id:string;source:string;canonical_url:string|null;flags:string[];seen_at:string;excerpt:string|null;is_test?:boolean;city:CitySlug}
export type Location={id:string;name:string;point:[number,number]|null}
export type PgPlace={id:string;title:string;locality_id:string;point:[number,number]}

async function call<T>(name:string,args:Record<string,unknown>,signal?:AbortSignal):Promise<T> {
  if(!supabase) throw Error('Curation is unavailable.')
  const query=supabase.rpc(name,args)
  const result=await (signal ? query.abortSignal(signal):query)
  if(result.error) throw Error(result.status===400||result.status===409
    ? result.error.message : 'Could not complete this curation action.')
  return result.data as T
}
type TestimonialStatus = 'pending' | 'approved' | 'dismissed'
type ModerationFields = { show_on_home: boolean; status: TestimonialStatus; reviewed_at: string | null }
export type CuratorTestimonial = PublicTestimonial & ModerationFields & { is_signed_in: boolean }
export type TestimonialUpdate = { p_show_on_home?: boolean; p_curator_tag?: string; p_status?: TestimonialStatus }

export const curatorQueryOptions = { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 }
export const tabCountsKey = (owner: string) => ['hunt', owner, 'curator-tab-counts']
type TabCounts = Record<'incomplete' | 'reports' | 'room_posts' | 'buddy_posts' | 'testimonials', number>
export const getTabCounts = (showTest: boolean, city: CitySlug | undefined, signal: AbortSignal) =>
  call<TabCounts>('curator_tab_counts', { p_show_test: showTest, p_city: city ?? null }, signal)

export const curatorTestimonialsOptions = (owner: string) => ({
  queryKey: ['hunt', owner, 'curator-testimonials'] as const,
  queryFn: async ({ signal }: { signal: AbortSignal }) => {
    const rows = await call<CuratorTestimonial[]>('curator_list_testimonials', {}, signal)
    if (!Array.isArray(rows)) throw new Error('Invalid testimonials response.')
    return rows
  },
  ...curatorQueryOptions,
})

export const updateTestimonial = (id: string, changes: TestimonialUpdate) =>
  call<PublicTestimonial & ModerationFields>('curator_update_testimonial', { p_id: id, ...changes })

type PostTimestamps = { created_at: string }
export type CuratorRoomPost = Pick<OwnedListing, 'id' | 'title' | 'state'> & PostTimestamps &
  Pick<Card, 'gender' | 'furnishing' | 'bhk' | 'rent_inr' | 'attached_washroom'> & {
    city_slug: CitySlug
    city_name: string
    locality: string
    charges: Charge[]
    available_on: string | null
    contact_channel: ContactChannel | null
    expires_at: string | null
    thumbnail_key: string | null
  }
export type CuratorBuddyPost = Pick<BuddyCard, 'id' | 'city_slug' | 'seeker_mode' | 'display_name' |
  'role_blurb' | 'preferred_areas' | 'budget_min_inr' | 'budget_max_inr' | 'move_in' | 'tags' | 'gender'> &
  Pick<OwnedBuddy, 'state' | 'expires_at'> & PostTimestamps
export type PostReviewDecision = 'approve' | 'reject' | 'publish' | 'unpublish'

export const curatorRoomPostsOptions = (owner: string) => queryOptions({
  queryKey: ['hunt', owner, 'curator-room-posts'],
  queryFn: ({ signal }) => call<CuratorRoomPost[]>('curator_list_room_posts', {}, signal),
  ...curatorQueryOptions,
})

export const curatorBuddyPostsOptions = (owner: string) => queryOptions({
  queryKey: ['hunt', owner, 'curator-buddy-posts'],
  queryFn: ({ signal }) => call<CuratorBuddyPost[]>('curator_list_buddy_posts', {}, signal),
  ...curatorQueryOptions,
})

export const reviewRoomPost = (id: string, decision: PostReviewDecision) =>
  call<null>('curator_review_room_post', { p_id: id, p_decision: decision })

export const reviewBuddyPost = (id: string, decision: PostReviewDecision) =>
  call<null>('curator_review_buddy_post', { p_id: id, p_decision: decision })

export const isCurator=(signal?:AbortSignal)=>call<boolean>('curation_role',{},signal)
export type QueueStatus = 'pending' | 'needs_changes' | 'approved' | 'dismissed' | 'expired'
export type QueueSort = 'fetched_desc' | 'fetched_asc'
export type QueueCursor = { created_at: string; id: string; sort_at?: string }
export type QueueFilters = { status: QueueStatus; q?: string; platform?: Platform; city?: CitySlug; flag?: string; show_test?: boolean; sort?: QueueSort }
type CityCount = { city: CitySlug; count: number }
type FlagCount = { flag: string; count: number }
type CityQueue<T> = { items: T[]; filtered_total: number; available_cities: CityCount[] }
const pageSize = 20
type IncompleteQueue = Omit<CityQueue<IncompleteIngest>, 'filtered_total'> & {
  filtered_total: number | null
  available_flags: FlagCount[]
  next_cursor?: number | null
}
export type IncompleteCursor = number | IncompleteQueue
export type QueuePage = {
  items: QueueItem[]
  next_cursor: QueueCursor | null
  counts: Record<Exclude<QueueStatus, 'dismissed' | 'expired'> | 'filtered_total', number> & { dismissed?: number; expired?: number } | null
  available_flags: FlagCount[]
  available_platforms?: { platform: Platform; count: number }[]
  available_cities?: CityCount[]
}
type CurationDetail = Pick<QueueItem, 'id' | 'canonical_url' | 'source_label' | 'platform' | 'posted_at' | 'created_at' | 'reviewer_contact'> & {
  raw_text: string | null
}

export const curationKey = (owner: string) => ['hunt', owner, 'curation-v2']
export const reportOptions = (owner: string, includeTest?: boolean, city?: CitySlug, sort: QueueSort = 'fetched_desc') => ({
  queryKey: includeTest === undefined ? ['hunt', owner, 'reports'] : ['hunt', owner, 'reports', includeTest, city, sort],
  queryFn: async ({ signal }: { signal: AbortSignal }): Promise<CityQueue<ListingReport>> => {
    if (includeTest !== undefined) {
      return call('dev_listing_report_queue', { p_include_test: includeTest, p_city: city ?? null, p_sort: sort }, signal)
    }
    const items = await getReports(signal)
    return { items, filtered_total: items.length, available_cities: [] }
  },
  ...curatorQueryOptions,
})
export const getQueue = (filters: QueueFilters, cursor: QueueCursor | null, signal?: AbortSignal) =>
  call<QueuePage>('list_curation_v2', { p_query: { ...filters, cursor, limit: pageSize } }, signal)
export const getCurationDetail = (id: string, signal?: AbortSignal) =>
  call<CurationDetail | null>('get_curation_detail', { p_request_id: id }, signal)
export async function getIncompleteIngest(includeTest: boolean, city: CitySlug | undefined, flag: string | undefined,
  sort: QueueSort, cursor: IncompleteCursor, signal: AbortSignal) {
  // The first call works on both schemas. Older servers return up to 100 items without a cursor.
  const page = typeof cursor === 'number' ? await call<IncompleteQueue>('curator_incomplete_ingest', {
    p_include_test: includeTest, p_city: city ?? null, p_flag: flag, p_sort: sort,
    ...(cursor ? { p_offset: cursor, p_limit: pageSize } : {}),
  }, signal) : cursor
  const remaining = page.items.length > pageSize ? { ...page, items: page.items.slice(pageSize) } : undefined
  return { ...page, items: page.items.slice(0, pageSize), nextPage: page.next_cursor ?? remaining }
}
export const getShare=(lead:string,signal?:AbortSignal)=>call<ShareStatus|null>('share_status',{p_lead:lead},signal)
export const curationLocalities=(signal?:AbortSignal)=>call<Location[]>('tenant_localities',{},signal)
export const pgPlaces=(locality:string,signal?:AbortSignal)=>call<PgPlace[]>('curation_pg_places',{p_locality:locality},signal)
export const submitShare=(lead:string,key:string,preview:PublicPreview,contact:string|null)=>
  call<ShareStatus>('submit_share',{p_key:key,p_lead:lead,p_preview:preview,p_consent:true,p_reviewer_contact:contact})
export const submitIntake=(draft:string,key:string,preview:PublicPreview)=>
  call<ShareStatus>('submit_intake',{p_key:key,p_draft:draft,p_preview:preview})
export const decideShare=(id:string,action:'approve'|'needs_changes'|'dismiss'|'revoke',evidence:object)=>
  call<ShareStatus>('review_share',{p_request:id,p_action:action,p_evidence:evidence})
export const claimShare=(id:string)=>call<boolean>('claim_curation',{p_request:id})
export const getReports=(signal?:AbortSignal)=>call<ListingReport[]>('list_reports',{},signal)
export const submitReport=(listing:string,kind:ReportKind,reason:string)=>
  call('report_listing',{p_listing:listing,p_kind:kind,p_reason:reason})
export const resolveReport=(report:string,action:'dismiss'|'taken'|'remove')=>call('resolve_report',{p_report:report,p_action:action})
export const listingAction=(listing:string,action:'bump'|'reconfirm'|'withdraw')=>
  call('curator_listing_action',{p_listing:listing,p_action:action})
