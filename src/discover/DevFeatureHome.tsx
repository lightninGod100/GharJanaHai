import { useRef } from 'react'
import { useIsMutating, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { RatingStar } from '../components/ui/RatingStar'
import { supabase } from '../supabase'
import type { Card, CatalogPage, Detail } from './catalog'
import './dev-tools.css'

export function DevFeatureHome({ card, compact = false }: { card: Card; compact?: boolean }) {
  const cache = useQueryClient()
  const locked = useRef(false)
  const mutationKey = ['dev-homepage-featured', card.id]
  const busy = useIsMutating({ mutationKey, exact: true }) > 0
  const featured = Boolean(card.homepage_featured_at)
  const label = featured ? 'Featured on homepage (click to remove)' : 'Feature on homepage'
  const toggle = useMutation({
    mutationKey,
    mutationFn: async (next: boolean): Promise<string | null> => {
      if (!supabase) throw new Error('Supabase is unavailable')
      const { data, error } = await supabase.rpc('dev_set_homepage_featured', { p_listing: card.id, p_featured: next })
      if (error) throw error
      const featuredAt = data?.homepage_featured_at
      if (next ? typeof featuredAt !== 'string' : featuredAt !== null) throw new Error('Unexpected feature response')
      return featuredAt
    },
    onSuccess: async homepage_featured_at => {
      const explore = { queryKey: ['explore'] }
      const detail = { queryKey: ['public-listing', 'vacancy', card.id] }
      await Promise.all([cache.cancelQueries(explore), cache.cancelQueries(detail)])
      cache.setQueryData<Detail | null>(detail.queryKey, listing => listing && ({ ...listing, homepage_featured_at }))
      cache.setQueriesData<InfiniteData<CatalogPage>>(explore, data => data && ({
        ...data,
        pages: data.pages.map(page => ({
          ...page,
          cards: page.cards.map(listing => listing.kind === 'vacancy' && listing.id === card.id
            ? { ...listing, homepage_featured_at }
            : listing),
        })),
      }))
      for (const query of [explore, detail, { queryKey: ['home', 'vacancies'] }]) {
        void cache.invalidateQueries(query)
      }
    },
    onSettled: () => { locked.current = false },
  })

  return <div className="dev-feature-home" onClick={event => event.stopPropagation()}>
    <button type="button" className={compact ? 'dev-button' : 'tbtn'} title={label} aria-label={label}
      aria-pressed={featured} disabled={busy} onClick={() => {
        if (locked.current || cache.isMutating({ mutationKey, exact: true })) return
        locked.current = true
        toggle.mutate(!featured)
      }}>
      <RatingStar filled={featured}/>
      {!compact && <span className="lbl">{featured ? 'Featured on home' : 'Feature on home'}</span>}
    </button>
    {toggle.isError && <span role="alert">Could not update homepage feature. Try again.</span>}
  </div>
}
