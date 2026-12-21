import { useRef, useState, type RefObject } from 'react'
import { useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { supabase } from '../supabase'
import type { CatalogPage } from './catalog'
import { Icon } from './ExploreIcon'
import './dev-tools.css'

export function DevUnpublish({ id, reportId, compact = false, onSuccess, reviewAction }: {
  id: string
  reportId?: string
  compact?: boolean
  onSuccess?: () => void
  reviewAction?: { lock: RefObject<boolean>; busy: boolean; setBusy: (busy: boolean) => void }
}) {
  const cache = useQueryClient()
  const locked = useRef(false)
  const restoreFocus = useRef(false)
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)

  const actionLock = reviewAction?.lock ?? locked
  const disabled = reviewAction?.busy ?? pending
  const label = reviewAction ? 'Unpublish' : 'Delete listing'
  const confirmLabel = reviewAction ? 'Confirm unpublish' : 'Confirm'
  const pendingLabel = reviewAction ? 'Unpublishing…' : 'Deleting…'

  async function unpublish() {
    if (!supabase || actionLock.current) return
    actionLock.current = true
    reviewAction?.setBusy(true)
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
      for (const key of [['explore'], ['catalog'], ['public-catalog'], ['city-summary'], ['similar-pool'], ['home', 'vacancies']]) {
        void cache.invalidateQueries({ queryKey: key })
      }
      const reviews = cache.invalidateQueries({ queryKey: ['dev-listing-reviews'] })
      if (reviewAction) await reviews
      onSuccess?.()
    } catch {
      setError(true)
    } finally {
      actionLock.current = false
      reviewAction?.setBusy(false)
      setPending(false)
    }
  }

  return <div className="dev-unpublish">
    {confirming ? <>
      <button type="button" className="dev-button" autoFocus disabled={disabled}
        onClick={e => { e.stopPropagation(); void unpublish() }}>{pending ? pendingLabel : confirmLabel}</button>
      <button type="button" className="dev-button" disabled={disabled}
        onClick={e => {
          e.stopPropagation()
          restoreFocus.current = true
          setConfirming(false)
          setError(false)
        }}>Cancel</button>
    </> : <button type="button" className="dev-button" aria-label={label} title={label} disabled={disabled}
      ref={button => {
        if (button && restoreFocus.current) {
          restoreFocus.current = false
          button.focus()
        }
      }}
      onClick={e => { e.stopPropagation(); setConfirming(true) }}>{compact ? <Icon name="trash"/> : label}</button>}
    {error && <span role="alert">{reviewAction ? 'Could not unpublish listing. Try again.' : 'Could not delete listing. Try again.'}</span>}
  </div>
}
