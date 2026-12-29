import { useQuery } from '@tanstack/react-query'
import type { ListingReport } from '../curation/data'
import { supabase } from '../supabase'

export const reviewKey = ['dev-listing-reviews']
export type Review = {
  listing_id: string; revision: string; title: string; reason: string
  source_url: string | null; final_url: string | null; checked_at: string; is_test: boolean
}
export type UserReport = ListingReport & { created_at: string; listing_available: boolean; is_test: boolean }

export function useListingReviews(devUserId: string | undefined, showTest = false) {
  return useQuery({
    enabled: !!devUserId && !!supabase,
    queryKey: [...reviewKey, devUserId, showTest],
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const [automated, submitted] = await Promise.all([
        supabase!.rpc('dev_listing_review_queue', { p_include_test: showTest }).abortSignal(signal),
        supabase!.rpc('dev_listing_report_queue', { p_include_test: showTest }).abortSignal(signal),
      ])
      if (automated.error || submitted.error || !Array.isArray(automated.data) || !Array.isArray(submitted.data)) {
        throw new Error('Could not load listing reviews')
      }
      return { automated: automated.data as Review[], submitted: submitted.data as UserReport[] }
    },
  })
}
