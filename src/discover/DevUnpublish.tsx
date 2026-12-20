import { useRef, useState } from 'react'
import { useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { supabase } from '../supabase'
import type { CatalogPage } from './catalog'
import { Icon } from './ExploreIcon'
import './dev-tools.css'

export function DevUnpublish({ id, reportId, compact = false, onSuccess }: {
  id: string
  reportId?: string
  compact?: boolean
  onSuccess?: () => void
}) {
  const cache = useQueryClient()
  const locked = useRef(false)
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)

  async function unpublish() {
    if (!supabase || locked.current) return
    locked.current = true
    setPending(true)
    setError(false)
    try {
      const { error } = reportId
        ? await supabase.rpc('resolve_report', { p_report: reportId, p_action: 'remove' })
        : await supabase.rpc('dev_unpublish_listing', { p_listing_id: id })
      if (error) throw error
      const detailKey = ['public-listing', 'vacancy', id]
      await Promise.all([
        cache.cancelQueries({ queryKey: ['explore'] }),
        cache.cancelQueries({ queryKey: detailKey }),
      ])
      const keep = (entry: { kind: string; id: string }) => entry.kind !== 'vacancy' || entry.id !== id
      cache.setQueriesData<InfiniteData<CatalogPage>>({ queryKey: ['explore'] }, previous => previous && ({
        ...previous,
        pages: previous.pages.map(page => ({ ...page, cards: page.cards.filter(keep), pins: page.pins.filter(keep) })),
      }))
      cache.setQueryData(detailKey, null)
      for (const key of [['explore'], ['catalog'], ['public-catalog'], ['city-summary'], ['similar-pool'], ['home', 'vacancies'], ['dev-listing-reviews']]) {
        void cache.invalidateQueries({ queryKey: key })
      }
      onSuccess?.()
    } catch {
      setError(true)
    } finally {
      locked.current = false
      setPending(false)
    }
  }

  return <div className="dev-unpublish">
    {confirming ? <>
      <button type="button" className="dev-button" autoFocus disabled={pending}
        onClick={e => { e.stopPropagation(); void unpublish() }}>{pending ? 'Deleting…' : 'Confirm'}</button>
      <button type="button" className="dev-button" disabled={pending}
        onClick={e => { e.stopPropagation(); setConfirming(false); setError(false) }}>Cancel</button>
    </> : <button type="button" className="dev-button" aria-label="Delete listing" title="Delete listing"
      onClick={e => { e.stopPropagation(); setConfirming(true) }}>{compact ? <Icon name="trash"/> : 'Delete listing'}</button>}
    {error && <span role="alert">Could not delete listing. Try again.</span>}
  </div>
}
