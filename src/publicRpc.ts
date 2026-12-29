import { supabase } from './supabase'

type PublicName = 'city_summary' | 'homepage_listings' | 'homepage_testimonials' | 'commute_context'

export async function edgeRead(name: PublicName, params: Record<string, string>, anonymous: boolean, signal?: AbortSignal) {
  if (!anonymous) return undefined
  try {
    const query = new URLSearchParams(params)
    query.sort()
    const response = await fetch('/api/public/' + name + (query.size ? '?' + query : ''), {
      credentials: 'omit', signal, redirect: 'error',
    })
    if (response.ok && response.headers.get('Content-Type')?.includes('application/json'))
      return await response.json() as unknown
  } catch {
    signal?.throwIfAborted()
  }
  return undefined
}

export async function publicRead(name: PublicName, params: Record<string, string>, signal?: AbortSignal) {
  if (!import.meta.env.PROD || !supabase) return undefined
  const {data, error} = await supabase.auth.getSession()
  return edgeRead(name, params, !error && !data.session, signal)
}
