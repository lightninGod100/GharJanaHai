import { useEffect, useState } from 'react'
import { catalogPath } from '../discover/catalog'
import { supabase } from '../supabase'
import { getSessionId, trackEvent, type ListingKind } from './track'

const pendingLeaves = new Map<string, Promise<unknown>>()

export function useListingEngagement(kind: ListingKind, id: string | undefined) {
  const topic = id && `listing:${kind}:${id}`
  const [views, setViews] = useState<{ topic: string; count: number }>()
  const [presence, setPresence] = useState<{ topic: string; count: number }>()

  useEffect(() => {
    const client = supabase
    if (!client || !topic || !id) return

    let active = true
    let channel: ReturnType<typeof client.channel> | undefined

    async function loadViews(client: NonNullable<typeof supabase>, topic: string, id: string) {
      const total = await trackEvent({
        eventType: 'listing_view', path: catalogPath({ kind, id }), listingKind: kind, listingId: id,
      })
      if (!active) return
      if (total !== undefined) {
        setViews({ topic, count: total })
        return
      }
      const { data, error } = await client.rpc('listing_view_count', {
        p_listing_kind: kind, p_listing_id: id,
      })
      if (active && !error && typeof data === 'number') setViews({ topic, count: data })
    }

    async function join(client: NonNullable<typeof supabase>, topic: string) {
      // The client reuses channels by topic, so wait for a previous subscription to leave.
      await pendingLeaves.get(topic)
      if (!active) return
      const subscription = client.channel(topic, { config: { presence: { key: getSessionId() } } })
      channel = subscription
      const update = () => {
        if (active) setPresence({ topic, count: Object.keys(subscription.presenceState()).length })
      }
      subscription
        .on('presence', { event: 'sync' }, update)
        .on('presence', { event: 'join' }, update)
        .on('presence', { event: 'leave' }, update)
        .subscribe(status => {
          if (!active) return
          if (status === 'SUBSCRIBED') {
            void subscription.track({ viewed_at: new Date().toISOString() }).catch(() => {})
          } else {
            setPresence({ topic, count: 0 })
          }
        })
    }

    void loadViews(client, topic, id).catch(() => {})
    void join(client, topic).catch(() => {})
    return () => {
      active = false
      if (!channel) return
      const leaving = client.removeChannel(channel).catch(() => {})
      pendingLeaves.set(topic, leaving)
      void leaving.then(() => {
        if (pendingLeaves.get(topic) === leaving) pendingLeaves.delete(topic)
      })
    }
  }, [kind, id, topic])

  return {
    totalViews: views?.topic === topic ? views?.count ?? 0 : 0,
    liveViewers: presence?.topic === topic ? presence?.count ?? 0 : 0,
  }
}
