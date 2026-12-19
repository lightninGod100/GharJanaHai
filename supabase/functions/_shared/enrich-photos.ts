import { timingSafeEqual } from 'node:crypto'
import { locations, provider, record, rows } from './commute-matrix.ts'
import { fetchPortalSearch } from './ingest/connectors.ts'
import { moderateImage, scoreRoomPhoto } from './photo-guard.ts'

type Config = {
  url: string
  serviceKey: string
  ingestSecret: string
  openAIKey: string
  geoapifyKey?: string
  fetcher?: typeof fetch
}

type Listing = { id: string; source_url: string; source_origin: 'nobroker' | 'magicbricks' | 'telegram' | 'nextflat' }
type Cleanup = { lease: string; batch: string[][] }

const photoHosts = [
  'telesco.pe', 'cdn-telegram.org', 'nobroker.in', 'magicbricks.com',
  'staticmb.com', 'cloudfront.net', 'googleapis.com', 'redd.it', 'svc.nextflat.in',
]

const maxBytes = 380_000
const portalKey = (url: string) => url.toLowerCase().replace(/\/$/, '')
const browserHeaders = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' }

function attribute(tag: string, name: string) {
  for (const [, key, double, single] of tag.matchAll(/([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    if (key?.toLowerCase() === name) return double ?? single ?? ''
  }
  return ''
}

async function findPhoto(item: Listing, portalPhotos: Map<string, string>, fetcher: typeof fetch) {
  if (item.source_origin === 'magicbricks' || item.source_origin === 'nextflat') {
    return portalPhotos.get(portalKey(item.source_url)) ?? null
  }

  const url = new URL(item.source_url)
  const telegram = item.source_origin === 'telegram'
  const validHost = telegram ? url.hostname === 't.me' : /^(?:[\w-]+\.)*nobroker\.in$/.test(url.hostname)
  if (!validHost || url.protocol !== 'https:' || url.port || url.username || url.password) return null
  if (telegram) url.searchParams.set('embed', '1')
  const response = await fetcher(url.href, {
    headers: browserHeaders, redirect: 'error', signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok) throw new Error('Listing page request failed')
  const html = await response.text()
  for (const [tag] of html.matchAll(telegram ? /<[\w-]+\b[^>]*>/gi : /<meta\b[^>]*>/gi)) {
    if (telegram) {
      if (!attribute(tag, 'class').split(/\s+/).includes('tgme_widget_message_photo_wrap')) continue
      const photo = attribute(tag, 'style').match(/background-image\s*:\s*url\(\s*(['"]?)(https:\/\/[^\s'"<>]+?)\1\s*\)/i)?.[2]
      if (photo) return photo.replaceAll('&amp;', '&')
    } else if (attribute(tag, 'property').toLowerCase() === 'og:image') {
      const photo = attribute(tag, 'content')
      if (photo && !/logo|default|placeholder|no_image|assets\/images/i.test(photo)) return photo.replaceAll('&amp;', '&')
    }
  }
  return null
}

function jpegSize(bytes: Uint8Array, view: DataView) {
  if (view.getUint16(0) !== 0xffd8) return
  let offset = 2
  while (offset < bytes.length && bytes[offset++] === 0xff) {
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker === undefined || marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) return
    const length = view.getUint16(offset)
    if (length < 2 || offset + length > bytes.length) return
    if (marker >= 0xc0 && marker <= 0xc2 && length >= 8) {
      return [view.getUint16(offset + 5), view.getUint16(offset + 3)] as const
    }
    offset += length
  }
}

function webpSize(bytes: Uint8Array, view: DataView) {
  if (view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57454250) return
  const chunkSize = view.getUint32(16, true)
  if (20 + chunkSize > bytes.length) return
  switch (view.getUint32(12)) {
    case 0x56503820: // VP8
      if (chunkSize >= 10 && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) {
        return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff] as const
      }
      return
    case 0x5650384c: { // VP8L
      if (chunkSize < 5 || bytes[20] !== 0x2f) return
      const size = view.getUint32(21, true)
      return [(size & 0x3fff) + 1, ((size >>> 14) & 0x3fff) + 1] as const
    }
    case 0x56503858: // VP8X
      if (chunkSize >= 10) return [(view.getUint32(23, true) & 0xffffff) + 1, (view.getUint32(26, true) & 0xffffff) + 1] as const
  }
}

async function downloadPhoto(photoUrl: string, fetcher: typeof fetch) {
  const url = URL.canParse(photoUrl) ? new URL(photoUrl) : null
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password
    || !photoHosts.some(host => url.hostname === host || url.hostname.endsWith('.' + host))) return null

  const response = await fetcher(url.href, { redirect: 'error', signal: AbortSignal.timeout(8_000) })
  if (!response.ok) throw new Error('Image request failed')
  const header = response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase()
  const mime = header === 'image/jpg' ? 'image/jpeg' : header
  if ((mime !== 'image/jpeg' && mime !== 'image/webp') || !response.body) {
    await response.body?.cancel()
    return null
  }

  const buffer = new Uint8Array(maxBytes)
  const reader = response.body.getReader()
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (length + value.length > maxBytes) {
      await reader.cancel()
      return null
    }
    buffer.set(value, length)
    length += value.length
  }
  if (length < 6000) return null
  const bytes = buffer.subarray(0, length)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const size = mime === 'image/jpeg' ? jpegSize(bytes, view) : webpSize(bytes, view)
  if (!size) return null
  const [width, height] = size
  if (width < 280 || height < 180 || height / width < 0.4 || height / width > 2.1) return null
  return { bytes, mime }
}

export function createEnrichPhotos(config: Config) {
  const fetcher = config.fetcher ?? fetch
  const encoder = new TextEncoder()
  const secret = encoder.encode(config.ingestSecret)
  const headers = {
    apikey: config.serviceKey,
    ...(!config.serviceKey.startsWith('sb_secret_') && { Authorization: 'Bearer ' + config.serviceKey }),
  }
  const storageUrl = config.url + '/storage/v1/object/tenant-listing-photos'

  async function rpc<T>(name: string, args = {}) {
    const response = await fetcher(config.url + '/rest/v1/rpc/' + name, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(args), signal: AbortSignal.timeout(8_000),
    })
    if (!response.ok) throw new Error(name + ' failed')
    return await response.json() as T
  }

  function removeObjects(keys: string[]) {
    return fetcher(storageUrl, {
      method: 'DELETE', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: keys }), signal: AbortSignal.timeout(8_000),
    })
  }

  return async (request: Request) => {
    if (request.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 })
    const supplied = encoder.encode(request.headers.get('x-ingest-secret') ?? '')
    if (secret.length < 32 || secret.length > 128 || supplied.length !== secret.length || !timingSafeEqual(supplied, secret)) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json().catch(() => null)
    if (body?.action === 'refresh_commutes') {
      if (!config.geoapifyKey) return Response.json({ error: 'Geoapify is unavailable' }, { status: 503 })
      try {
        const manifest = await rpc<unknown>('commute_refresh_manifest')
        if (!record(manifest)) throw new Error('Invalid commute manifest')
        const origins = locations(manifest.localities, 'localities')
        const hubs = locations(manifest.hubs, 'hubs')
        if (origins.length * hubs.length > 1000) throw new Error('Geoapify matrix pair limit exceeded')
        const key = config.geoapifyKey
        const [drive, motorcycle] = await Promise.all([
          provider(key, origins, hubs, 'drive', fetcher),
          provider(key, origins, hubs, 'motorcycle', fetcher),
        ])
        const routes = [...rows(drive, origins, hubs, 'car'), ...rows(motorcycle, origins, hubs, 'motorbike')]
        const version = crypto.randomUUID()
        const published = await rpc<number>('apply_commutes', {
          p_version: version, p_source: 'geoapify', p_routes: routes,
        })
        if (published !== routes.length) throw new Error('Unexpected published route count')
        return Response.json({ refreshed: true, version, cells: routes.length })
      } catch {
        return Response.json({ error: 'Commute refresh failed' }, { status: 502 })
      }
    }

    const summary = { cleaned: 0, processed: 0, attached: 0, flagged_nsfw: 0, rejected_quality: 0, skipped: 0, errors: 0 }
    try {
      const { lease, batch } = await rpc<Cleanup>('claim_expired_photo_cleanup')
      if (batch.length) {
        const deleted = await removeObjects(batch.flat()).catch(() => null)
        const success = deleted?.ok === true
        const finished = await rpc<boolean>('finish_expired_photo_cleanup', { p_lease: lease, p_success: success })
        if (!success || !finished) throw new Error('Expired photo cleanup failed')
        summary.cleaned = batch.length
      }
    } catch {
      summary.errors++
    }

    const limit = Number.isFinite(body?.limit) ? Math.min(20, Math.max(1, Math.trunc(body.limit))) : 12
    let items: Listing[]
    try {
      items = await rpc<Listing[]>('listings_needing_photos', { p_limit: limit })
    } catch {
      summary.errors++
      return Response.json(summary)
    }

    const portalPhotos = new Map<string, string>()
    let magicbricksSearchFailed = false
    let nextflatSearchFailed = false
    if (items.some(item => item.source_origin === 'magicbricks')) {
      const search = await fetchPortalSearch('magicbricks_pune', {}, fetcher)
      magicbricksSearchFailed = search.status !== 'ok'
      if (magicbricksSearchFailed) summary.errors++
      for (const item of search.items) {
        if (item.photo_urls?.[0]) portalPhotos.set(portalKey(item.canonical_url), item.photo_urls[0])
      }
    }
    if (items.some(item => item.source_origin === 'nextflat')) {
      const search = await fetchPortalSearch('nextflat_pune', {}, fetcher)
      nextflatSearchFailed = search.status !== 'ok'
      if (nextflatSearchFailed) summary.errors++
      for (const item of search.items) {
        if (item.photo_urls?.[0]) portalPhotos.set(portalKey(item.canonical_url), item.photo_urls[0])
      }
    }

    for (const item of items) {
      if (item.source_origin === 'magicbricks' && magicbricksSearchFailed) continue
      if (item.source_origin === 'nextflat' && nextflatSearchFailed) continue
      summary.processed++
      try {
        const photoUrl = await findPhoto(item, portalPhotos, fetcher)
        const photo = photoUrl && await downloadPhoto(photoUrl, fetcher)
        if (!photoUrl || !photo) {
          await rpc('record_photo_rejection', {
            p_listing: item.id, p_source_origin: item.source_origin,
            p_status: 'no_photo_found', p_source_image_url: photoUrl ?? '',
          }).catch(() => { summary.errors++ })
          summary.skipped++
          continue
        }

        const { bytes, mime } = photo
        const args = { p_listing: item.id, p_source_origin: item.source_origin, p_source_image_url: photoUrl }
        const moderation = await moderateImage(bytes, mime, config.openAIKey, fetcher)
        if (moderation.flaggedCategories.includes('moderation_unavailable')) {
          summary.errors++
          continue
        }
        if (!moderation.safe) {
          await rpc('record_photo_rejection', { ...args, p_status: 'flagged_nsfw' })
          summary.flagged_nsfw++
          continue
        }

        const score = await scoreRoomPhoto(bytes, mime, config.openAIKey, fetcher)
        if (!score.is_real_room || score.is_flyer_or_screenshot || score.quality_score < 3) {
          await rpc('record_photo_rejection', { ...args, p_status: 'rejected_quality' })
          summary.rejected_quality++
          continue
        }

        const digest = await crypto.subtle.digest('SHA-256', bytes)
        const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
        const path = item.id + '/' + crypto.randomUUID()
        const ext = mime === 'image/webp' ? '.webp' : '.jpg'
        const thumbKey = path + '/thumb-' + hash + ext
        const detailKey = path + '/detail-' + hash + ext
        const keys = [thumbKey, detailKey]
        try {
          for (const key of keys) {
            const response = await fetcher(storageUrl + '/' + key, {
              method: 'POST',
              headers: { ...headers, 'Content-Type': mime, 'Cache-Control': 'public, max-age=2592000', 'x-upsert': 'true' },
              body: bytes, signal: AbortSignal.timeout(8_000),
            })
            if (!response.ok) throw new Error('Photo upload failed')
          }
        } catch (error) {
          await removeObjects(keys).catch(() => {})
          throw error
        }
        const attached = await rpc<{ attached: boolean }>('attach_ingested_photo', {
          ...args, p_thumbnail_key: thumbKey, p_detail_key: detailKey,
          p_thumbnail_hash: hash, p_detail_hash: hash, p_quality_score: score.quality_score,
        })
        if (!attached.attached) throw new Error('Photo attachment failed')
        summary.attached++
      } catch {
        summary.errors++
      }
    }

    return Response.json(summary)
  }
}
