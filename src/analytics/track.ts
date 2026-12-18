import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { supabase } from '../supabase'

type EventType = 'page_view' | 'listing_view' | 'save_listing' | 'contact_click' | 'import_complete'
export type ListingKind = 'vacancy' | 'place'

let sessionId: string | undefined

export function getSessionId() {
  if (sessionId) return sessionId
  try {
    sessionId = sessionStorage.getItem('ghj_sid') || undefined
  } catch {
    // Storage can be unavailable in restricted browsing contexts.
  }
  if (!sessionId) {
    sessionId = crypto.randomUUID()
    try {
      sessionStorage.setItem('ghj_sid', sessionId)
    } catch {
      // Keep a per-document ID when storage is unavailable.
    }
  }
  return sessionId
}

export async function trackEvent({ eventType, path, listingKind, listingId }: {
  eventType: EventType
  path: string
  listingKind?: ListingKind
  listingId?: string
}): Promise<number | undefined> {
  if (!supabase) return
  try {
    const { data, error } = await supabase.rpc('track_event', {
      p_event_type: eventType,
      p_path: path,
      p_listing_kind: listingKind,
      p_listing_id: listingId,
      p_session_id: getSessionId(),
    })
    if (!error && typeof data?.total_views === 'number') return data.total_views
  } catch {
    // Analytics must never interrupt browsing.
  }
}

export function usePageView() {
  const { pathname } = useLocation()
  useEffect(() => {
    void trackEvent({ eventType: 'page_view', path: pathname })
  }, [pathname])
}
