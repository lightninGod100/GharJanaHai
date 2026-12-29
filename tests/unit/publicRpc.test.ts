import { afterEach, expect, it, vi } from 'vitest'
import { onRequest, publicRequest } from '../../functions/api/public/[rpc]'
import { edgeRead } from '../../src/publicRpc'

afterEach(() => vi.unstubAllGlobals())

it('allows only public reads and canonicalizes bounded inputs', () => {
  for (const name of ['listing_detail', 'discover', 'my_listings', 'constructor', '__proto__'])
    expect(publicRequest(name, new URLSearchParams())).toBeNull()
  for (const params of ['p_city=pune&p_refs=1', 'p_city=pune&p_city=mumbai', 'p_city=pune&p_limit=51'])
    expect(publicRequest('homepage_listings', new URLSearchParams(params))).toBeNull()
  const read = publicRequest('homepage_listings', new URLSearchParams('p_limit=12&p_city=pune&p_category=room'))
  expect(read?.search).toBe('p_category=room&p_city=pune&p_limit=12')
  expect(read?.ttl).toBe(60)
  expect(publicRequest('commute_context', new URLSearchParams('p_city=pune'))?.args).toEqual({p_refs: [], p_destination: null})
})

it('falls back on errors, HTML or malformed JSON and bypasses signed-in reads', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('oops', {status: 503}))
    .mockResolvedValueOnce(new Response('<html>')).mockResolvedValueOnce(new Response('{', {headers:{'Content-Type':'application/json'}}))
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json([]))
  vi.stubGlobal('fetch', fetcher)
  expect(await edgeRead('city_summary', {}, false)).toBeUndefined()
  expect(fetcher).not.toHaveBeenCalled()
  for (let i = 0; i < 4; i++) expect(await edgeRead('city_summary', {}, true)).toBeUndefined()
  expect(await edgeRead('city_summary', {}, true)).toEqual([])
})

it('rejects unsafe requests before cache access and refreshes stale public data in the background', async () => {
  const url = 'https://example.org/api/public/city_summary'
  const hit = Response.json([], {headers: {'X-Fetched-At': String(Date.now() - 121000)}})
  const match = vi.fn().mockResolvedValue(hit)
  vi.stubGlobal('caches', {default: {match}})
  const fetcher = vi.fn().mockRejectedValue(new Error('offline'))
  vi.stubGlobal('fetch', fetcher)
  const waitUntil = vi.fn()
  const context = {
    params: {rpc: 'city_summary'}, waitUntil,
    env: {SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test'},
  }
  const unsafe: RequestInit[] = [{method:'POST'}, {headers:{Authorization:'Bearer private'}}, {headers:{Cookie:'private'}}]
  for (const init of unsafe) {
    expect((await onRequest({...context, request: new Request(url, init)})).ok).toBe(false)
  }
  expect(match).not.toHaveBeenCalled()
  const response = await onRequest({...context, request: new Request(url)})
  expect(await response.json()).toEqual([])
  expect(waitUntil).toHaveBeenCalledOnce()
  expect(fetcher.mock.calls[0]?.[1].headers).toEqual({apikey:'sb_publishable_test', 'Content-Type':'application/json'})
})
