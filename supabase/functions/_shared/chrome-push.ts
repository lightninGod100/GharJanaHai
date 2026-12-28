import { isRecord } from './import-gateway.ts'
import { cities, ingestCityFromHandle, isIngestCity, normalizeIngestCity, type IngestCity } from './geo-cities.ts'
import { createIngestProcessor, dailyLlmBudgetExhausted, matchesSecret, type IngestConfig } from './ingest/runner.ts'
import { createIngestedPhotoStorage, downloadPhoto, selectIngestedPhotos } from './ingested-photo.ts'
import { normText, sha256Hex } from './ingest/normalize.ts'
import type { R2Config } from './r2.ts'

const capturePhotoHosts = ['fbcdn.net', 'redd.it', 'whatsapp.net']
const reservedFacebookGroups = new Set(['feed', 'discover', 'joins', 'search', 'notifications', 'create'])
const maxPosts = 200
const maxBytes = 2_000_000
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-ingest-secret, x-gjh-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}

function parseUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048 || !URL.canParse(value)) return null
  const url = new URL(value)
  return url.protocol === 'https:' && !url.port && !url.username && !url.password ? url : null
}

function postedDate(value: unknown) {
  if (typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null
  const day = new Date(value.slice(0, 10) + 'T00:00:00Z')
  if (!Number.isFinite(day.valueOf()) || day.toISOString().slice(0, 10) !== value.slice(0, 10)) return null
  const instant = Date.parse(value)
  return Number.isFinite(instant) ? new Date(instant).toISOString() : null
}

const accessLabels = {
  reddit: 'Public Reddit post',
  facebook: 'Facebook group post',
  wa_channel: 'Channel post',
}
type BackfillCandidate = {
  listing_id: string
  platform: string
  photos: string[]
  seen_at: string
}
type InboxItem = NonNullable<Awaited<ReturnType<typeof normalizePost>>> & {
  id: string; attempts: number; claimed_at: string; created_at?: string
}

function withinBudget(signal: AbortSignal, requestSignal?: AbortSignal | null) {
  return requestSignal ? AbortSignal.any([requestSignal, signal]) : signal
}

function captureSort(value: unknown) {
  return typeof value === 'string' ? value.slice(0, 64).replaceAll('\0', '').replace(/\p{Surrogate}/gu, '') || null : null
}

function normalizeCity(value: unknown): IngestCity | null {
  return normalizeIngestCity(value) ?? null
}

function captureCity(handle: string): IngestCity {
  return ingestCityFromHandle(handle) ?? 'pune'
}

function facebookGroup(value: string) {
  const key = value.toLowerCase()
  return /^[a-z0-9._-]{1,120}$/.test(key) && !reservedFacebookGroups.has(key) ? key : null
}

function channelLabel(value: unknown) {
  if (typeof value !== 'string') return null
  const clean = value.replace(/[\p{Cc}\p{Surrogate}]/gu, '').trim()
  return Array.from(clean).slice(0, 120).join('').trim() || null
}

function captureIdentity(value: Record<string, unknown>, defaultCity: IngestCity = 'pune') {
  const url = parseUrl(value.url)
  const host = url?.hostname ?? ''
  const path = url?.pathname ?? ''
  const reddit = /^(?:(?:www|old|new)\.)?reddit\.com$/.test(host)
  const facebook = /^(?:(?:www|m)\.)?facebook\.com$/.test(host)
  const channel = /^(?:(?:www|web)\.)?whatsapp\.com$/.test(host) && /^\/channel\//i.test(path)
  const platform = value.platform ?? (reddit ? 'reddit' : facebook ? 'facebook' : channel ? 'wa_channel' : null)
  const city = normalizeCity(value.city) ?? defaultCity
  let handle: string
  let canonical = ''
  let externalId = ''
  let urlChannelKey: string | null
  let suppliedChannelKey: string | null
  const groupValue = typeof value.group === 'string' ? value.group : ''
  const suppliedId = typeof value.postId === 'string' && /^[a-z0-9_.:-]{1,160}$/i.test(value.postId) ? value.postId : ''
  if (platform === 'reddit') {
    const match = reddit ? path.match(/^\/r\/([a-z0-9_]+)\/comments\/([a-z0-9]+)(?:\/([a-z0-9_-]+))?\/?$/i) : null
    const suppliedGroup = groupValue.replace(/^\/?r\//i, '')
    const urlGroup = match?.[1] ?? (reddit ? path.match(/^\/r\/([^/]+)(?:\/|$)/i)?.[1] : undefined)
    const group = urlGroup ?? suppliedGroup
    if (!/^[a-z0-9_]{1,64}$/i.test(group)) return null
    const subreddit = group.toLowerCase()
    urlChannelKey = urlGroup ? subreddit : null
    suppliedChannelKey = suppliedGroup.toLowerCase() || null
    if (city !== 'pune') handle = 'reddit_chrome_' + city
    else if (subreddit === 'puneclassifieds') handle = 'PuneClassifieds'
    else if (subreddit === 'puneflat_flatmates') handle = 'PuneFlat_Flatmates'
    else handle = 'reddit_chrome_pune'
    const id = (match?.[2] ?? suppliedId.replace(/^t3_/i, '')).toLowerCase()
    if (/^[a-z0-9]+$/.test(id)) {
      externalId = id
      // Match the Reddit connector's canonical URL so both entry points deduplicate.
      if (match) canonical = 'https://www.reddit.com/r/' + subreddit + '/comments/' + id
    }
  } else if (platform === 'facebook') {
    handle = 'fb_chrome_' + city
    urlChannelKey = facebook ? facebookGroup(path.match(/^\/groups\/([a-z0-9._-]+)(?:\/|$)/i)?.[1] ?? '') : null
    suppliedChannelKey = facebookGroup(groupValue)
    const match = facebook && path.match(/^\/(groups\/[a-z0-9._-]+\/|[a-z0-9._-]+\/)?(?:posts|permalink)\/([0-9]+|pfbid[a-z0-9]+)\/?$/i)
    const group = facebook && path.match(/^\/groups\/([a-z0-9._-]+)\/?$/i)
    const multiId = group ? url?.searchParams.get('multi_permalinks') : null
    if (match && match[2]) {
      externalId = match[2]
      canonical = 'https://www.facebook.com/' + (match[1] ?? '') + 'posts/' + externalId
    } else if (group && multiId && /^(?:[0-9]+|pfbid[a-z0-9]+)$/i.test(multiId)) {
      externalId = multiId
      canonical = 'https://www.facebook.com/groups/' + group[1] + '/posts/' + externalId
    } else {
      externalId = suppliedId
    }
  } else if (platform === 'wa_channel') {
    handle = 'wa_channel_' + city
    const match = channel ? path.match(/^\/channel\/([a-z0-9_-]+)(?:\/([0-9]+))?\/?$/i) : null
    urlChannelKey = channel ? path.match(/^\/channel\/([a-z0-9_-]+)(?:\/|$)/i)?.[1] ?? null : null
    suppliedChannelKey = /^[a-z0-9_-]{1,120}$/i.test(groupValue) ? groupValue : null
    if (match) {
      canonical = 'https://whatsapp.com/channel/' + match[1] + (match[2] ? '/' + match[2] : '')
    }
    externalId = match && match[2] ? match[1] + ':' + match[2] : suppliedId
  } else return null

  const channelKey = urlChannelKey ?? suppliedChannelKey
  const label = channelKey && (!suppliedChannelKey || suppliedChannelKey === channelKey) ? channelLabel(value.groupLabel) : null
  return { platform, handle, canonical, externalId, channelKey, label } as const
}

async function normalizePost(value: Record<string, unknown>, identity: NonNullable<ReturnType<typeof captureIdentity>>) {
  if (typeof value.text !== 'string') return null
  const { platform, handle, canonical, externalId, channelKey, label } = identity
  const text = value.text.trim().slice(0, 12_000).replaceAll('\0', '').replace(/\p{Surrogate}/gu, '').trim()
  if (!text) return null
  const receivedAt = Date.now()
  const capturedAt = Date.parse(postedDate(value.captured_at) ?? '')
  const seenAt = Number.isFinite(capturedAt)
    ? new Date(Math.min(receivedAt, Math.max(receivedAt - 48 * 3_600_000, capturedAt))).toISOString() : null
  return {
    source_handle: handle,
    platform,
    canonical_url: canonical || null,
    channel_key: channelKey,
    channel_label: label,
    external_id: externalId || 'capture:' + await sha256Hex(normText(text)),
    posted_at: postedDate(value.postedAt),
    seen_at: seenAt,
    sort: captureSort(value.sort),
    date_source: value.dateSource === 'graphql' || value.dateSource === 'fiber' || value.dateSource === 'dom'
      ? value.dateSource : null,
    raw_text: text,
    photos: Array.isArray(value.photos) ? value.photos.slice(0, 20)
      .filter((photo): photo is string => parseUrl(photo) !== null) : [],
  }
}

class PayloadTooLarge extends Error {}

async function readPayload(request: Request): Promise<unknown> {
  if (Number(request.headers.get('content-length')) > maxBytes) throw new PayloadTooLarge()
  const reader = request.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return JSON.parse(text + decoder.decode()) as unknown
      size += value.byteLength
      if (size > maxBytes) throw new PayloadTooLarge()
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export function createChromePushHandler(config: IngestConfig & { r2?: R2Config }) {
  const { rpc, loadLocalities, processCandidate, externalFetch } = createIngestProcessor(config)
  const reply = (data: object, status: number) => Response.json(data, { status, headers: cors })

  function capturedPhotoAttacher(signal: AbortSignal, photoSignal = signal) {
    const providerFetch: typeof fetch = (input, init) =>
      externalFetch(input, { ...init, signal: withinBudget(photoSignal, init?.signal) })
    const photoFetch: typeof fetch = async (input, init) => {
      photoSignal.throwIfAborted()
      const response = await providerFetch(input, init)
      if (response.status !== 429) return response
      await response.body?.cancel().catch(() => {})
      await new Promise(resolve => setTimeout(resolve, 1_000 + Math.random() * 1_000))
      withinBudget(photoSignal, init?.signal).throwIfAborted()
      return providerFetch(input, init)
    }
    const backendFetch = config.backendFetch ?? fetch
    const { attachPhoto } = createIngestedPhotoStorage(config, (name, args) => rpc(name, args, signal),
      (input, init) => backendFetch(input, init?.method === 'DELETE' ? init : { ...init, signal: withinBudget(signal, init?.signal) }))

    return async function attachCapturedPhoto(item: { platform: string; photos: string[] }, listingId: string, openAIKey: string) {
      const warn = () => console.warn('Chrome push photo attempt failed', { listingId, platform: item.platform })
      const selected = await selectIngestedPhotos(item.photos, {
        download: url => downloadPhoto(url, providerFetch, capturePhotoHosts),
        openAIKey, fetcher: photoFetch, signal: photoSignal, onError: warn,
        onScoringFallback: () => console.warn('Chrome push photo scoring unavailable', { listingId, platform: item.platform }),
      })
      let attached = 0
      try {
        for (const [position, { url, photo, score }] of selected.entries()) {
          if (photoSignal.aborted) break
          await attachPhoto(listingId, item.platform, url, photo, score, position)
          attached++
        }
      } catch {
        warn()
      }
      return attached
    }
  }

  async function backfillChromePhotos(limit: number, after: string | null, afterListingId: string | null, openAIKey: string) {
    const signal = AbortSignal.timeout(75_000)
    const candidates = await rpc('ingest_chrome_photo_backfill_candidates', {
      p_limit: limit, p_after: after, p_after_listing_id: afterListingId,
    }, signal) as BackfillCandidate[]
    const attachCapturedPhoto = capturedPhotoAttacher(signal)
    let scanned = 0
    let listingsEnriched = 0
    let photosAttached = 0
    async function worker() {
      while (scanned < candidates.length && !signal.aborted) {
        const candidate = candidates[scanned++]!
        const attached = await attachCapturedPhoto(candidate, candidate.listing_id, openAIKey)
        if (attached > 0) listingsEnriched++
        photosAttached += attached
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, candidates.length) }, worker))
    const done = scanned === candidates.length && candidates.length < limit
    const cursor = !done && scanned > 0 ? candidates[scanned - 1] : undefined
    return {
      scanned, listings_enriched: listingsEnriched, photos_attached: photosAttached,
      failed_or_expired: scanned - listingsEnriched,
      next_after_seen_at: done ? null : cursor?.seen_at ?? after,
      next_after_listing_id: done ? null : cursor?.listing_id ?? afterListingId,
      done,
    }
  }

  async function drain(limit: number) {
    // Leave room for Storage cleanup and reporting the final inbox outcomes.
    const signal = AbortSignal.timeout(90_000)
    const llmPause = new AbortController()
    const budgetPause = new Error(dailyLlmBudgetExhausted)
    const providerPause = new Error('Ingest LLM provider temporarily unavailable')
    const captureCities = Object.keys(cities).filter(isIngestCity)
    const localitiesByCity = new Map<IngestCity, ReturnType<typeof loadLocalities>>()
    function localitiesFor(city: IngestCity) {
      let pending = localitiesByCity.get(city)
      if (!pending) {
        pending = loadLocalities(city, signal)
        localitiesByCity.set(city, pending)
        // Later items must be able to retry a failed lookup.
        pending.catch(() => localitiesByCity.delete(city))
      }
      return pending
    }
    const items = await rpc('claim_chrome_push_batch', { p_limit: limit }, signal) as InboxItem[]
    const summary = {
      drained: items.length, published: 0, photos_attached: 0, queued: 0, held: 0, duplicate: 0, skipped: 0, deferred: 0, errors: 0,
    }
    const sources = new Map<string, Promise<unknown>>()
    const stats = { llm_calls: 0, llm_tokens: 0, geocode_calls: 0 }
    const providerFetch: typeof fetch = (input, init) =>
      externalFetch(input, { ...init, signal: withinBudget(signal, init?.signal) })
    const attachCapturedPhoto = capturedPhotoAttacher(signal, AbortSignal.any([signal, llmPause.signal]))

    async function finish(item: InboxItem, state: string, error: string | null, count: Exclude<keyof typeof summary, 'drained' | 'photos_attached'>) {
      const finished = await rpc('finish_chrome_push_item', {
        p_id: item.id, p_state: state, p_error: error, p_attempt: item.attempts, p_claimed_at: item.claimed_at,
      }).catch((cause: unknown) => {
        console.warn('Chrome push outcome update failed', { inboxId: item.id, step: 'finish_chrome_push_item',
          error: cause instanceof Error ? cause.message : 'Unknown error' })
        return false
      })
      summary[finished === true ? count : 'errors']++
    }

    async function processItem(item: InboxItem) {
      let state = 'pending'
      let error: string | null
      let count: 'published' | 'held' | 'queued' | 'duplicate' | 'skipped' | 'errors' = 'errors'
      try {
        signal.throwIfAborted()
        if (!sources.has(item.source_handle)) {
          sources.set(item.source_handle, rpc('ingest_chrome_source', { p_handle: item.source_handle }, signal))
        }
        const sourceId = await sources.get(item.source_handle)
        if (typeof sourceId !== 'string') throw new Error('Capture source unavailable')
        const city = captureCity(item.source_handle)
        const [localities, otherLocalities] = await Promise.all([
          localitiesFor(city),
          Promise.all(captureCities.filter(other => other !== city).map(localitiesFor)),
        ])
        const canonical = item.canonical_url ?? ''
        const outcome = await processCandidate({ source_id: sourceId, run_id: null, city }, {
          canonical_url: canonical,
          verification_url: item.platform === 'wa_channel' && !/\/\d+$/.test(canonical) ? '' : undefined,
          external_id: item.external_id,
          posted_at: item.posted_at,
          source_dated: item.posted_at !== null,
          seenAt: item.seen_at ?? item.created_at,
          allowDateEstimate: item.platform === 'facebook' &&
            (item.sort === 'CHRONOLOGICAL' || item.sort === 'CHRONOLOGICAL_LISTINGS'),
          raw_text: item.raw_text,
          access: accessLabels[item.platform],
          photo_urls: item.photos,
        }, localities, stats, providerFetch, {
          skipSourceFetch: true, chromeLinkHeal: item.platform === 'facebook', budgetSignal: signal, llmPauseSignal: llmPause.signal,
          otherCityLocalities: otherLocalities.flat(),
        })
        if ('defer' in outcome) {
          if (outcome.defer === dailyLlmBudgetExhausted) {
            llmPause.abort(budgetPause)
            return finish(item, 'deferred', null, 'deferred')
          }
          if (outcome.retryable) {
            llmPause.abort(providerPause)
            const age = item.created_at ? Date.now() - Date.parse(item.created_at) : 0
            if (age < 86_400_000) return finish(item, 'provider_deferred', outcome.defer, 'deferred')
            state = 'failed'
          }
          error = outcome.defer
        } else if (outcome.stage === 'failed') {
          state = 'failed'
          error = 'Ingest pipeline rejected the extraction'
        } else {
          state = 'done'
          error = null
          const stage = outcome.stage
          count = outcome.held ? 'held' : stage === 'published' || stage === 'queued' || stage === 'duplicate' ? stage : 'skipped'
          if (stage === 'published' && outcome.listingId && item.photos.length && config.openAIKey) {
            summary.photos_attached += await attachCapturedPhoto(item, outcome.listingId, config.openAIKey)
          }
        }
      } catch (cause) {
        if (cause === budgetPause) return finish(item, 'deferred', null, 'deferred')
        if (cause === providerPause) return finish(item, 'released', null, 'deferred')
        const stepError = cause instanceof Error ? cause.message : 'Unknown error'
        console.warn('Ingest item processing failed', { inboxId: item.id, source: item.source_handle, error: stepError })
        error = signal.aborted ? 'Drain time budget exceeded' : `Ingest item processing failed: ${stepError}`
      }
      await finish(item, state, error, count)
    }

    let next = 0
    async function worker() {
      while (next < items.length && !llmPause.signal.aborted && !signal.aborted) {
        await processItem(items[next++]!)
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, items.length) }, worker))
    await Promise.all(items.slice(next).map(item =>
      finish(item, llmPause.signal.reason === budgetPause ? 'deferred' : 'released', null, 'deferred')))
    return summary
  }

  return async (request: Request) => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405)
    const secret = request.headers.get('x-ingest-secret') ?? request.headers.get('x-gjh-secret')
    if (!matchesSecret(secret, config.invocationSecret)) return reply({ error: 'Unauthorized' }, 401)
    if (!config.url || !config.serviceKey) return reply({ error: 'Ingest not configured' }, 503)

    let body: unknown
    try {
      body = await readPayload(request)
    } catch (error) {
      return error instanceof PayloadTooLarge ? reply({ error: 'Payload too large' }, 413) : reply({ error: 'Invalid JSON' }, 400)
    }
    if (isRecord(body) && body.action === 'drain') {
      const limit = body.limit ?? 15
      if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1) {
        return reply({ error: 'Expected a positive integer limit' }, 400)
      }
      if (!config.phonePepper) return reply({ error: 'Ingest not configured' }, 503)
      try {
        return reply(await drain(Math.min(limit, 25)), 200)
      } catch {
        return reply({ error: 'Ingest worker unavailable' }, 503)
      }
    }
    if (isRecord(body) && body.action === 'backfill_chrome_photos') {
      const limit = body.limit ?? 20
      if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1) {
        return reply({ error: 'Expected a positive integer limit' }, 400)
      }
      const after = body.after_seen_at ?? null
      const afterListingId = body.after_listing_id ?? null
      if (after !== null && (typeof after !== 'string' || !postedDate(after))) {
        return reply({ error: 'Expected an ISO timestamp for after_seen_at' }, 400)
      }
      if (afterListingId !== null && (after === null || typeof afterListingId !== 'string' ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(afterListingId))) {
        return reply({ error: 'Expected a listing UUID with after_seen_at' }, 400)
      }
      if (!config.openAIKey) return reply({ error: 'Ingest not configured' }, 503)
      try {
        return reply(await backfillChromePhotos(Math.min(limit, 40), after, afterListingId, config.openAIKey), 200)
      } catch {
        return reply({ error: 'Ingest photo backfill unavailable' }, 503)
      }
    }
    if (!isRecord(body) || !Array.isArray(body.posts)) return reply({ error: 'Expected a posts array' }, 400)
    if (body.posts.length > maxPosts) return reply({ error: 'At most 200 posts per request' }, 413)

    const defaultCity = normalizeCity(body.city) ?? 'pune'
    const received = body.posts.length
    const captures = body.posts.filter(isRecord).map(post => ({ post, identity: captureIdentity(post, defaultCity) }))
    const items = (await Promise.all(captures.map(({ post, identity }) => identity && normalizePost(post, identity))))
      .filter(item => item !== null)
    const errors = received - items.length
    const sources = items.length ? items.map(item => ({ platform: item.platform, handle: item.source_handle }))
      : captures.flatMap(({ identity }) => identity ? [identity] : [])
    const platforms = new Set(sources.map(source => source.platform))
    const handles = new Set(sources.map(source => source.handle))
    const sort = captures.map(({ post }) => captureSort(post.sort) ?? '').sort().at(-1) || null

    try {
      const result = await rpc('enqueue_chrome_push_batch', {
        p_items: items,
        p_meta: {
          received, rejected: errors,
          platform: platforms.size > 1 ? 'mixed' : platforms.values().next().value ?? 'unknown',
          source_handle: handles.size > 1 ? 'mixed' : handles.values().next().value ?? 'unknown',
          sort,
        },
      })
      if (!isRecord(result) || typeof result.enqueued !== 'number' || typeof result.duplicate !== 'number' ||
        !Number.isInteger(result.enqueued) || !Number.isInteger(result.duplicate) ||
        result.enqueued < 0 || result.duplicate < 0 || result.enqueued + result.duplicate !== items.length) {
        throw new Error('Invalid enqueue response')
      }
      return reply({ accepted: true, received, enqueued: result.enqueued, duplicate: result.duplicate, errors }, 202)
    } catch {
      return reply({ error: 'Ingest inbox unavailable' }, 503)
    }
  }
}
