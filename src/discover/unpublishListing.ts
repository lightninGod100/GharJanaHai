import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import { supabase } from '../supabase'
import type { CatalogPage } from './catalog'

export async function unpublishListing(id: string, reportId?: string) {
  if (!supabase) throw new Error('Supabase is unavailable')
  const { error } = reportId
    ? await supabase.rpc('resolve_report', { p_report: reportId, p_action: 'remove' })
    : await supabase.rpc('dev_unpublish_listing', { p_listing_id: id })
  if (error) throw error
}

export async function refreshUnpublishedListings(cache: QueryClient, ids: ReadonlySet<string>) {
  void cache.invalidateQueries({ predicate: query => query.queryKey[0] === 'hunt' && query.queryKey[2] === 'owned-listings' })
  const detailKeys = [...ids].map(id => ['public-listing', 'vacancy', id])
  await Promise.all([
    cache.cancelQueries({ queryKey: ['explore'] }),
    ...detailKeys.map(queryKey => cache.cancelQueries({ queryKey })),
  ])
  const keep = (entry: { kind: string; id: string }) => entry.kind !== 'vacancy' || !ids.has(entry.id)
  cache.setQueriesData<InfiniteData<CatalogPage>>({ queryKey: ['explore'] }, previous => previous && ({
    ...previous,
    pages: previous.pages.map(page => ({ ...page, cards: page.cards.filter(keep), pins: page.pins.filter(keep) })),
  }))
  for (const key of detailKeys) cache.setQueryData(key, null)
  for (const queryKey of [['explore'], ['catalog'], ['public-catalog'], ['city-summary'], ['similar-pool'], ['home', 'vacancies']]) {
    void cache.invalidateQueries({ queryKey })
  }
}
