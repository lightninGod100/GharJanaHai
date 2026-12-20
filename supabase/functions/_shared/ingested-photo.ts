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

export function createIngestedPhotoStorage(
  config: { url: string; serviceKey: string },
  rpc: (name: string, args: Record<string, unknown>) => Promise<unknown>,
  fetcher: typeof fetch,
) {
  const headers = {
    apikey: config.serviceKey,
    ...(!config.serviceKey.startsWith('sb_secret_') && { Authorization: 'Bearer ' + config.serviceKey }),
  }
  const storageUrl = config.url + '/storage/v1/object/tenant-listing-photos'

  function removeObjects(keys: string[]) {
    return fetcher(storageUrl, {
      method: 'DELETE', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: keys }), signal: AbortSignal.timeout(8_000),
    })
  }

  async function attachPhoto(listingId: string, origin: string, url: string, { bytes, mime }: Photo, score: number) {
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    const path = listingId + '/' + crypto.randomUUID()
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
      const attached = await rpc('attach_ingested_photo', {
        p_listing: listingId, p_source_origin: origin, p_source_image_url: url,
        p_thumbnail_key: thumbKey, p_detail_key: detailKey,
        p_thumbnail_hash: hash, p_detail_hash: hash, p_quality_score: score,
      })
      if ((attached as { attached?: boolean } | null)?.attached !== true) throw new Error('Photo attachment failed')
    } catch (error) {
      await removeObjects(keys).catch(() => {})
      throw error
    }
  }

  return { attachPhoto, removeObjects }
}
