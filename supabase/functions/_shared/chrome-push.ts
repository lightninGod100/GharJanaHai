import { isRecord } from './import-gateway.ts'
import { createIngestProcessor, matchesSecret, type IngestConfig } from './ingest/runner.ts'
import { normText, sha256Hex } from './ingest/normalize.ts'

const maxPosts = 50
const maxBytes = 1_000_000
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

async function toCandidate(value: unknown) {
  if (!isRecord(value) || typeof value.text !== 'string' || !value.text.trim()) return null
  const url = parseUrl(value.url)
  const host = url?.hostname ?? ''
  const path = url?.pathname ?? ''
  const reddit = /^(?:(?:www|old|new)\.)?reddit\.com$/.test(host)
  const facebook = /^(?:(?:www|m)\.)?facebook\.com$/.test(host)
  const channel = /^(?:(?:www|web)\.)?whatsapp\.com$/.test(host) && /^\/channel\//i.test(path)
  const platform = value.platform ?? (reddit ? 'reddit' : facebook ? 'facebook' : channel ? 'wa_channel' : null)
  let handle: string
  let access: string
  let canonical = ''
  let verificationUrl: string | undefined
  let externalId = ''
  const suppliedId = typeof value.postId === 'string' && /^[a-z0-9_.:-]{1,160}$/i.test(value.postId) ? value.postId : ''
  if (platform === 'reddit') {
    const match = reddit ? path.match(/^\/r\/([a-z0-9_]+)\/comments\/([a-z0-9]+)(?:\/([a-z0-9_-]+))?\/?$/i) : null
    const sub = match?.[1] ?? (typeof value.group === 'string' ? value.group.replace(/^\/?r\//i, '') : '')
    const lower = sub.toLowerCase()
    if (lower !== 'puneflat_flatmates' && lower !== 'puneclassifieds') return null
    handle = lower === 'puneclassifieds' ? 'PuneClassifieds' : 'PuneFlat_Flatmates'
    access = 'Public Reddit post'
    const id = (match?.[2] ?? suppliedId.replace(/^t3_/i, '')).toLowerCase()
    if (/^[a-z0-9]+$/.test(id)) {
      externalId = id
      // Match the Reddit connector's canonical URL so both entry points deduplicate.
      canonical = 'https://www.reddit.com/r/' + lower + '/comments/' + id
      if (match && match[3]) verificationUrl = canonical + '/' + match[3] + '/'
    }
  } else if (platform === 'facebook') {
    handle = 'fb_chrome_pune'
    access = 'Facebook group post'
    const match = facebook && path.match(/^\/(groups\/[a-z0-9._-]+\/|[a-z0-9._-]+\/)?(?:posts|permalink)\/([0-9]+)\/?$/i)
    if (match) canonical = 'https://www.facebook.com/' + (match[1] ?? '') + 'posts/' + match[2]
    externalId = (match ? match[2] : suppliedId) ?? ''
  } else if (platform === 'wa_channel') {
    handle = 'wa_channel_pune'
    access = 'Channel post'
    const match = channel && path.match(/^\/channel\/([a-z0-9_-]+)(?:\/([0-9]+))?\/?$/i)
    if (match) {
      canonical = 'https://whatsapp.com/channel/' + match[1] + (match[2] ? '/' + match[2] : '')
      if (!match[2]) verificationUrl = ''
    }
    externalId = match && match[2] ? match[1] + ':' + match[2] : suppliedId
  } else return null

  const text = value.text.trim().slice(0, 12_000)
  const postedAt = postedDate(value.postedAt)
  return {
    handle,
    candidate: {
      canonical_url: canonical,
      verification_url: verificationUrl,
      external_id: externalId || 'capture:' + await sha256Hex(normText(text)),
      posted_at: postedAt,
      source_dated: postedAt !== null,
      raw_text: text,
      access,
      photo_urls: Array.isArray(value.photos) ? value.photos.slice(0, 20)
        .flatMap(photo => parseUrl(photo)?.href ?? []) : [],
    },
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

export function createChromePushHandler(config: IngestConfig) {
  const { rpc, loadLocalities, processCandidate, externalFetch } = createIngestProcessor(config)
  const reply = (data: object, status: number) => Response.json(data, { status, headers: cors })
  return async (request: Request) => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405)
    const secret = request.headers.get('x-ingest-secret') ?? request.headers.get('x-gjh-secret')
    if (!matchesSecret(secret, config.invocationSecret)) return reply({ error: 'Unauthorized' }, 401)
    if (!config.url || !config.serviceKey || !config.phonePepper) return reply({ error: 'Ingest not configured' }, 503)

    let body: unknown
    try {
      body = await readPayload(request)
    } catch (error) {
      return error instanceof PayloadTooLarge ? reply({ error: 'Payload too large' }, 413) : reply({ error: 'Invalid JSON' }, 400)
    }
    if (!isRecord(body) || !Array.isArray(body.posts)) return reply({ error: 'Expected a posts array' }, 400)
    if (body.posts.length > maxPosts) return reply({ error: 'At most 50 posts per request' }, 413)

    const summary = { received: body.posts.length, published: 0, queued: 0, duplicate: 0, skipped: 0, errors: 0 }
    if (!summary.received) return reply(summary, 200)
    const localities = await loadLocalities().catch(() => null)
    if (!localities) return reply({ error: 'Ingest queue unavailable' }, 503)
    const sources = new Map<string, unknown>()
    const stats = { llm_calls: 0, llm_tokens: 0, geocode_calls: 0 }
    const signal = AbortSignal.timeout(115_000)
    const providerFetch: typeof fetch = (input, init) => externalFetch(input, {
      ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
    })
    for (const value of body.posts) {
      if (signal.aborted) {
        summary.errors++
        continue
      }
      try {
        const post = await toCandidate(value)
        if (!post) {
          summary.skipped++
          continue
        }
        const { handle, candidate } = post
        if (!sources.has(handle)) sources.set(handle, await rpc('ingest_chrome_source', { p_handle: handle }))
        const sourceId = sources.get(handle)
        if (typeof sourceId !== 'string') {
          summary.errors++
          continue
        }
        const outcome = await processCandidate({ source_id: sourceId, run_id: null }, candidate, localities, stats, providerFetch)
        if ('defer' in outcome || outcome.stage === 'failed') summary.errors++
        else if (outcome.stage === 'published' || outcome.stage === 'queued' || outcome.stage === 'duplicate') summary[outcome.stage]++
        else summary.skipped++
      } catch {
        summary.errors++
      }
    }
    return reply(summary, 200)
  }
}
