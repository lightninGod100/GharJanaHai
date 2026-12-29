const ttl = { city_summary: 120, homepage_listings: 60, homepage_testimonials: 900, commute_context: 1800 }
const cities = new Set(['pune', 'bengaluru', 'hyderabad', 'mumbai', 'delhi_ncr', 'chennai'])

export function publicRequest(name: string, params: URLSearchParams) {
  if (!Object.hasOwn(ttl, name)) return null
  const allowed = name === 'homepage_listings' ? ['p_city', 'p_limit', 'p_category']
    : name === 'commute_context' ? ['p_city'] : []
  for (const key of params.keys()) {
    if (!allowed.includes(key) || params.getAll(key).length !== 1) return null
  }
  const city = params.get('p_city') ?? ''
  if (allowed.length && !cities.has(city)) return null
  let args: object = {}
  if (name === 'homepage_listings') {
    const limit = params.get('p_limit') ?? '12'
    const category = params.get('p_category')
    if (!/^(?:[1-9]|[1-4][0-9]|50)$/.test(limit) || (category !== null && category !== 'room')) return null
    params.set('p_limit', limit)
    args = { p_city: city, p_limit: Number(limit), ...(category ? {p_category: category} : {p_extent: null}) }
  } else if (name === 'commute_context') {
    args = { p_refs: [], p_destination: city === 'pune' ? null : {kind: 'city', slug: city} }
  }
  params.sort()
  return { args, search: params.toString(), ttl: ttl[name as keyof typeof ttl] }
}

type Context = {
  request: Request
  params: { rpc: string }
  env: { SUPABASE_URL?: string; VITE_SUPABASE_URL?: string; SUPABASE_PUBLISHABLE_KEY?: string; VITE_SUPABASE_PUBLISHABLE_KEY?: string }
  waitUntil(promise: Promise<unknown>): void
}

export async function onRequest({ request, params, env, waitUntil }: Context) {
  if (request.method !== 'GET') return new Response(null, {status: 405, headers: {Allow: 'GET'}})
  if (request.headers.has('Authorization') || request.headers.has('Cookie')) return new Response(null, {status: 403})
  const url = new URL(request.url)
  const read = publicRequest(params.rpc, url.searchParams)
  if (!read) return new Response(null, {status: 400})
  const origin = (env.SUPABASE_URL || env.VITE_SUPABASE_URL)?.replace(/\/$/, '')
  const key = env.SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY
  if (!origin || !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(origin) || !key?.startsWith('sb_publishable_'))
    return new Response(null, {status: 503})

  url.search = read.search
  const cache = (caches as CacheStorage & {default: Cache}).default
  const cacheKey = new Request(url)
  // Store one extra TTL at the edge for stale reads. Browsers always revalidate.
  const deliver = (response: Response) => new Response(response.body, {
    headers: {'Content-Type': 'application/json', 'Cache-Control': 'private, no-store'},
  })
  const refresh = async () => {
    const result = await fetch(origin + '/rest/v1/rpc/' + params.rpc, {
      method: 'POST', headers: {apikey: key, 'Content-Type': 'application/json'},
      body: JSON.stringify(read.args), redirect: 'manual', signal: AbortSignal.timeout(8000),
    })
    if (!result.ok || !result.headers.get('Content-Type')?.includes('application/json')) throw new Error('RPC failed')
    const response = Response.json(await result.json(), { headers: {
      'Cache-Control': 'public, max-age=' + read.ttl * 2, 'X-Fetched-At': String(Date.now()),
    } })
    await cache.put(cacheKey, response.clone()).catch(() => {})
    return response
  }
  try {
    const hit = await cache.match(cacheKey)
    if (hit) {
      if (Date.now() - Number(hit.headers.get('X-Fetched-At')) >= read.ttl * 1000)
        waitUntil(refresh().catch(() => {}))
      return deliver(hit)
    }
    return deliver(await refresh())
  } catch {
    return new Response(null, {status: 502})
  }
}
