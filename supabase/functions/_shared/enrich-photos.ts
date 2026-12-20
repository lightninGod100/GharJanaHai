import { timingSafeEqual } from 'node:crypto'
import { locations, provider, record, rows } from './commute-matrix.ts'
import { fetchPortalSearch } from './ingest/connectors.ts'
import { isMagicBricksPropertyPhoto, magicBricksPropertyId } from './ingest/magicbricks.ts'
import { moderateImage, scoreRoomPhoto } from './photo-guard.ts'

type Config = {
  url: string
  serviceKey: string
  anonKey?: string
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
const browserHeaders = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' }

function attribute(tag: string, name: string) {
  for (const [, key, double, single] of tag.matchAll(/([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    if (key?.toLowerCase() === name) return double ?? single ?? ''
  }
  return ''
}

function noBrokerPhotos(html: string, url: URL) {
  const propertyId = url.pathname.match(/\/([a-f0-9]{32})\/detail\/?$/i)?.[1]?.toLowerCase()
  if (!propertyId) return []
  const cover = [...html.matchAll(/<meta\b[^>]*>/gi)].find(([tag]) => attribute(tag, 'property').toLowerCase() === 'og:image')?.[0]
  const gallery = html.match(/https:\/\/images\.nobroker\.in\/images\/[a-f0-9]{32}\/[a-z0-9_.-]+\.(?:jpe?g|webp)/gi) ?? []
  const photos = new Map<string, string>()
  for (const value of [cover ? attribute(cover, 'content') : '', ...gallery]) {
    if (!URL.canParse(value)) continue
    const image = new URL(value)
    const prefix = `/images/${propertyId}/${propertyId}_`
    if (image.origin !== 'https://images.nobroker.in' || image.username || image.password || !image.pathname.startsWith(prefix)) continue
    const name = image.pathname.slice(prefix.length)
    if (!/^[a-z0-9_.-]+\.(jpe?g|webp)$/i.test(name)) continue
    const key = name.replace(/_(?:large|medium|small)(?=\.)/i, '')
    if (!photos.has(key)) photos.set(key, image.href)
    if (photos.size === 4) break
  }
  return [...photos.values()]
}

function nextFlatListingId(url: URL) {
  if (url.protocol !== 'https:' || !/^(?:www\.)?nextflat\.in$/.test(url.hostname) ||
      url.port || url.username || url.password) return
  return url.pathname.match(/^\/listing\/([a-z0-9_-]+)\/?$/i)?.[1]
}

function nextFlatGallery(value: unknown, id: string): unknown[] {
  if (Array.isArray(value)) return value.flatMap(entry => nextFlatGallery(entry, id))
  if (!record(value)) return []
  if (value.uid === id || value.id === id || value.listing_id === id) {
    return [value.featured_picture, ...[value.pictures, value.images, value.photos]
      .flatMap(gallery => Array.isArray(gallery) ? gallery : [])]
  }
  return Object.values(value).flatMap(entry => nextFlatGallery(entry, id))
}

function nextFlatPhotos(html: string, url: URL): string[] {
  const id = nextFlatListingId(url)
  if (!id) return []
  const candidates: unknown[] = []
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? ''
  for (const [tag] of head.matchAll(/<link\b[^>]*>/gi)) {
    if (attribute(tag, 'rel').toLowerCase() !== 'preload' || attribute(tag, 'as').toLowerCase() !== 'image') continue
    candidates.push(...attribute(tag, 'imagesrcset').split(',').map(entry => entry.trim().split(/\s+/, 1)[0]))
    candidates.push(attribute(tag, 'href'))
  }

  // Flight rows contain the detail listing and related listings side by side.
  // Match the page ID before reading any gallery fields.
  let flight = ''
  for (const [, payload] of html.matchAll(/<script\b[^>]*>\s*self\.__next_f\.push\((\[[\s\S]*?\])\)\s*;?\s*<\/script>/gi)) {
    if (!payload) continue
    try {
      const [type, chunk] = JSON.parse(payload)
      if (type === 1 && typeof chunk === 'string') flight += chunk
    } catch {
      continue
    }
  }
  for (const row of flight.split('\n')) {
    const data = row.match(/^[a-f0-9]+:([\[{].*)$/i)?.[1]
    if (!data) continue
    try {
      candidates.push(...nextFlatGallery(JSON.parse(data), id))
    } catch {
      continue
    }
  }

  const photos = new Map<string, string>()
  for (const entry of candidates) {
    const raw = record(entry) ? entry.file_path ?? entry.url ?? entry.src : entry
    if (typeof raw !== 'string') continue
    let value = raw.replaceAll('&amp;', '&').replaceAll('\\/', '/')
    try {
      if (/^https%3a/i.test(value)) value = decodeURIComponent(value)
      if (value.startsWith('/_next/image?')) value = new URL(value, url).searchParams.get('url') ?? ''
      if (value.startsWith('/uploads/')) value = 'https://v1apinffk.svc.nextflat.in/api' + value
      if (!/^https:\/\/(?:[a-z0-9-]+\.)+svc\.nextflat\.in\//i.test(value)) continue
      const image = new URL(value)
      if (!/^\/(?:api\/)?uploads\//.test(image.pathname)) continue
      const name = decodeURIComponent(image.pathname.split('/').at(-1) ?? '').toLowerCase()
      if (!/^[a-z0-9_.-]+\.(?:jpe?g|webp)$/.test(name) ||
          /placeholder|default|no[-_]?photo|no[-_]?image|logo|(?:^|[-_.])og(?:[-_.]|$)/.test(name)) continue
      const key = name.replace(/_(?:sm|md|lg|small|medium|large)(?=\.)/, '').replace(/\.jpeg$/, '.jpg')
      if (!photos.has(key)) photos.set(key, image.href)
      if (photos.size === 4) break
    } catch {
      continue
    }
  }
  return [...photos.values()]
}

async function findPhotos(item: Listing, portalPhotos: Map<string, string>, fetcher: typeof fetch): Promise<string[]> {
  if (item.source_origin === 'magicbricks') {
    const propertyId = magicBricksPropertyId(item.source_url)
    const photo = propertyId && portalPhotos.get('magicbricks:' + propertyId)
    return photo && propertyId && isMagicBricksPropertyPhoto(photo, propertyId) ? [photo] : []
  }
  const url = new URL(item.source_url)
  const telegram = item.source_origin === 'telegram'
  const nextflat = item.source_origin === 'nextflat'
  if (nextflat) {
    if (!/^https:\/\/(?:www\.)?nextflat\.in\//i.test(item.source_url) || !nextFlatListingId(url)) return []
  } else {
    const validHost = telegram ? url.hostname === 't.me' : /^(?:[\w-]+\.)*nobroker\.in$/.test(url.hostname)
    if (!validHost || url.protocol !== 'https:' || url.port || url.username || url.password) return []
  }
  if (telegram) url.searchParams.set('embed', '1')
  const response = await fetcher(url.href, {
    headers: browserHeaders, redirect: 'error', signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok) throw new Error('Listing page request failed')
  const html = await response.text()
  if (nextflat) return nextFlatPhotos(html, url)
  if (!telegram) return noBrokerPhotos(html, url)
  for (const [tag] of html.matchAll(/<[\w-]+\b[^>]*>/gi)) {
    if (!attribute(tag, 'class').split(/\s+/).includes('tgme_widget_message_photo_wrap')) continue
    const photo = attribute(tag, 'style').match(/background-image\s*:\s*url\(\s*(['"]?)(https:\/\/[^\s'"<>]+?)\1\s*\)/i)?.[2]
    if (photo) return [photo.replaceAll('&amp;', '&')]
  }
  return []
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
  const supportedType = !header || ['image/jpeg', 'image/jpg', 'image/webp', 'text/plain', 'application/octet-stream'].includes(header)
  if (!supportedType || !response.body) {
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
  const jpeg = jpegSize(bytes, view)
  const size = jpeg ?? webpSize(bytes, view)
  if (!size) return null
  const [width, height] = size
  if (width < 280 || height < 180 || height / width < 0.4 || height / width > 2.1) return null
  return { bytes, mime: jpeg ? 'image/jpeg' as const : 'image/webp' as const }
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

  async function rpc<T>(name: string, args = {}, requestHeaders = headers) {
    const response = await fetcher(config.url + '/rest/v1/rpc/' + name, {
      method: 'POST', headers: { ...requestHeaders, 'Content-Type': 'application/json' },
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
    const retryIds: unknown = body?.action === 'retry_nobroker_photos' ? body.listing_ids : undefined
    if (body?.action === 'retry_nobroker_photos' && (
      !Array.isArray(retryIds) || retryIds.length < 1 || retryIds.length > 3 ||
      !retryIds.every(id => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))
    )) return Response.json({ error: 'Provide one to three listing IDs' }, { status: 400 })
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
    if (!Array.isArray(retryIds)) try {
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
      if (Array.isArray(retryIds)) {
        if (!config.anonKey) return Response.json({ error: 'Public catalog key is unavailable' }, { status: 503 })
        items = []
        for (const id of new Set<string>(retryIds)) {
          const detail = await rpc<unknown>('listing_detail', { p_ref: { kind: 'vacancy', id } }, { apikey: config.anonKey })
          if (record(detail) && detail.is_demo === false && detail.thumbnail_key === null &&
            typeof detail.source_url === 'string' && /^https:\/\/(?:www\.)?nobroker\.in\/property\//i.test(detail.source_url)) {
            items.push({ id, source_url: detail.source_url, source_origin: 'nobroker' })
          }
        }
      } else {
        items = await rpc<Listing[]>('listings_needing_photos', { p_limit: limit })
      }
    } catch {
      summary.errors++
      return Response.json(summary)
    }

    const portalPhotos = new Map<string, string>()
    let magicbricksSearchFailed = false
    if (items.some(item => item.source_origin === 'magicbricks')) {
      const search = await fetchPortalSearch('magicbricks_pune', {}, fetcher)
      magicbricksSearchFailed = search.status !== 'ok'
      if (magicbricksSearchFailed) summary.errors++
      for (const item of search.items) {
        const propertyId = magicBricksPropertyId(item.canonical_url)
        if (propertyId && item.photo_urls?.[0]) portalPhotos.set('magicbricks:' + propertyId, item.photo_urls[0])
      }
    }
    for (const item of items) {
      if (item.source_origin === 'magicbricks' && magicbricksSearchFailed) continue
      summary.processed++
      try {
        const photoUrls = await findPhotos(item, portalPhotos, fetcher)
        let rejection: { status: 'no_photo_found' | 'rejected_quality' | 'flagged_nsfw'; url: string } = {
          status: 'no_photo_found', url: photoUrls[0] ?? '',
        }
        let approved: { photo: NonNullable<Awaited<ReturnType<typeof downloadPhoto>>>; url: string; score: number } | null = null
        let downloadFailed = false
        for (const url of photoUrls) {
          const photo = await downloadPhoto(url, fetcher).catch(error => {
            if (item.source_origin !== 'nobroker' && item.source_origin !== 'nextflat') throw error
            downloadFailed = true
            return null
          })
          if (!photo) continue
          const moderation = await moderateImage(photo.bytes, photo.mime, config.openAIKey, fetcher)
          if (moderation.flaggedCategories.includes('moderation_unavailable')) throw new Error('Photo moderation unavailable')
          if (!moderation.safe) {
            rejection = { status: 'flagged_nsfw', url }
            break
          }
          const score = await scoreRoomPhoto(photo.bytes, photo.mime, config.openAIKey, fetcher)
          if (!score.is_real_room || score.is_flyer_or_screenshot || score.quality_score < 3) {
            rejection = { status: 'rejected_quality', url }
            continue
          }
          approved = { photo, url, score: score.quality_score }
          break
        }
        if (!approved) {
          if (downloadFailed && rejection.status !== 'flagged_nsfw') {
            summary.errors++
            continue
          }
          // Search coverage is partial, and a missing rendition can be temporary.
          // Missing IDs and matched photos that fail validation can be ruled out without relying on search coverage.
          if (item.source_origin !== 'magicbricks' || rejection.url || !magicBricksPropertyId(item.source_url)) await rpc('record_photo_rejection', {
            p_listing: item.id, p_source_origin: item.source_origin,
            p_status: rejection.status, p_source_image_url: rejection.url,
          }).catch(() => { summary.errors++ })
          summary[rejection.status === 'no_photo_found' ? 'skipped' : rejection.status]++
          continue
        }

        const { bytes, mime } = approved.photo
        const args = { p_listing: item.id, p_source_origin: item.source_origin, p_source_image_url: approved.url }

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
          p_thumbnail_hash: hash, p_detail_hash: hash, p_quality_score: approved.score,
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
