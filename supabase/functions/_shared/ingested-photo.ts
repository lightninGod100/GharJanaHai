import { r2PhotoPrefix } from './ingested-photo-url.ts'
import { classifyListingPhoto, listingPhotoCandidateLimit, moderateImage, scoreRoomPhoto } from './photo-guard.ts'
import { r2ObjectRequest, sha256Hex, type R2Config } from './r2.ts'

const maxBytes = 380_000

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

export async function downloadPhoto(photoUrl: string, fetcher: typeof fetch, allowedHosts: readonly string[]) {
  const url = URL.canParse(photoUrl) ? new URL(photoUrl) : null
  if (!url || !/^https:\/\/[a-z0-9.-]+(?:[/?#]|$)/i.test(photoUrl) || url.protocol !== 'https:'
    || url.port || url.username || url.password || !allowedHosts.some(host => url.hostname === host || url.hostname.endsWith('.' + host))) return null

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

type Photo = NonNullable<Awaited<ReturnType<typeof downloadPhoto>>>

type PhotoCandidate = {
  url: string
  photo: Photo & { hash: string }
  score: number
}

const galleryLimit = 3

export async function selectIngestedPhotos(urls: readonly string[], options: {
  download: (url: string) => Promise<Photo | null>
  openAIKey: string
  fetcher: typeof fetch
  signal: AbortSignal
  onRejected?: (status: 'flagged_nsfw' | 'rejected_quality', url: string) => void
  onError?: () => void
  onScoringFallback?: () => void
}) {
  const hashes = new Set<string>()
  const rooms: PhotoCandidate[] = []
  const properties: PhotoCandidate[] = []
  const fallback: PhotoCandidate[] = []
  for (const url of urls.slice(0, listingPhotoCandidateLimit)) {
    if (options.signal.aborted) break
    try {
      const photo = await options.download(url)
      if (!photo) continue
      const hash = await sha256Hex(photo.bytes)
      if (hashes.has(hash)) continue
      hashes.add(hash)
      const moderation = await moderateImage(photo.bytes, photo.mime, options.openAIKey, options.fetcher)
      if (moderation.flaggedCategories.includes('moderation_unavailable')) throw new Error('Photo moderation unavailable')
      if (!moderation.safe) {
        options.onRejected?.('flagged_nsfw', url)
        continue
      }
      let score: Awaited<ReturnType<typeof scoreRoomPhoto>>
      try {
        score = await scoreRoomPhoto(photo.bytes, photo.mime, options.openAIKey, options.fetcher)
      } catch {
        fallback.push({ url, photo: { ...photo, hash }, score: 3 })
        options.onScoringFallback?.()
        continue
      }
      const kind = classifyListingPhoto(score)
      const candidate = { url, photo: { ...photo, hash }, score: score.quality_score }
      if (kind === 'room') {
        rooms.push(candidate)
        if (rooms.length === galleryLimit) break
      } else if (kind === 'property') {
        properties.push(candidate)
      } else {
        options.onRejected?.('rejected_quality', url)
      }
    } catch (error) {
      if (!options.onError) throw error
      options.onError()
    }
  }
  const highestFirst = (left: PhotoCandidate, right: PhotoCandidate) => right.score - left.score
  return [...rooms.sort(highestFirst), ...properties.sort(highestFirst), ...fallback].slice(0, galleryLimit)
}

export function createIngestedPhotoStorage(
  config: { url: string; serviceKey: string; r2?: R2Config },
  rpc: (name: string, args: Record<string, unknown>) => Promise<unknown>,
  fetcher: typeof fetch,
) {
  const headers = {
    apikey: config.serviceKey,
    ...(!config.serviceKey.startsWith('sb_secret_') && { Authorization: 'Bearer ' + config.serviceKey }),
  }
  const storageUrl = config.url + '/storage/v1/object/tenant-listing-photos'

  async function deleteSupabaseObjects(keys: string[]) {
    const response = await fetcher(storageUrl, {
      method: 'DELETE', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: keys }), signal: AbortSignal.timeout(8_000),
    })
    return response.ok
  }

  async function deleteR2Object(key: string) {
    if (!config.r2) return false
    const response = await r2ObjectRequest(config.r2, fetcher, key.slice(r2PhotoPrefix.length))
    return response.status === 204 || response.status === 404
  }

  async function removeObjects(keys: string[]) {
    const uniqueKeys = [...new Set(keys)]
    const r2Keys = uniqueKeys.filter(key => key.startsWith(r2PhotoPrefix))
    const supabaseKeys = uniqueKeys.filter(key => !key.startsWith(r2PhotoPrefix))
    const deletions = r2Keys.map(deleteR2Object)
    if (supabaseKeys.length) deletions.push(deleteSupabaseObjects(supabaseKeys))
    const results = await Promise.allSettled(deletions)
    return { ok: results.every(result => result.status === 'fulfilled' && result.value) }
  }

  async function attachPhoto(listingId: string, origin: string, url: string, photo: Photo & { hash?: string }, score: number, position?: number) {
    const { bytes, mime } = photo
    const hash = photo.hash ?? await sha256Hex(bytes)
    const path = listingId + '/' + crypto.randomUUID()
    const ext = mime === 'image/webp' ? '.webp' : '.jpg'
    const objectKey = path + '/' + hash + ext
    const r2Key = r2PhotoPrefix + objectKey
    const thumbKey = config.r2 ? r2Key : path + '/thumb-' + hash + ext
    const detailKey = config.r2 ? r2Key : path + '/detail-' + hash + ext
    const keys = [thumbKey, detailKey]

    try {
      if (config.r2) {
        const response = await r2ObjectRequest(config.r2, fetcher, objectKey, { bytes, mime, hash })
        if (!response.ok) throw new Error('Photo upload failed')
      } else {
        for (const key of keys) {
          const response = await fetcher(storageUrl + '/' + key, {
            method: 'POST',
            headers: { ...headers, 'Content-Type': mime, 'Cache-Control': 'public, max-age=2592000', 'x-upsert': 'true' },
            body: bytes, signal: AbortSignal.timeout(8_000),
          })
          if (!response.ok) throw new Error('Photo upload failed')
        }
      }
      const attached = await rpc('attach_ingested_photo', {
        p_listing: listingId, p_source_origin: origin, p_source_image_url: url,
        p_thumbnail_key: thumbKey, p_detail_key: detailKey,
        p_thumbnail_hash: hash, p_detail_hash: hash, p_quality_score: score,
        ...(position !== undefined && { p_position: position }),
      })
      if ((attached as { attached?: boolean } | null)?.attached !== true) throw new Error('Photo attachment failed')
    } catch (error) {
      await removeObjects(keys)
      throw error
    }
  }

  return { attachPhoto, removeObjects }
}
