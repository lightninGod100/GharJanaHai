import { createTenantMedia } from '../../supabase/functions/_shared/tenant-media'
import { createEnrichPhotos } from '../../supabase/functions/_shared/enrich-photos'
import { expect, it, vi } from 'vitest'
import { moderateImage, scoreRoomPhoto } from '../../supabase/functions/_shared/photo-guard'
import { fetchPortalSearch, fetchTelegramChannel } from '../../supabase/functions/_shared/ingest/connectors'
import { magicBricksListingCity, magicBricksPropertyId } from '../../supabase/functions/_shared/ingest/magicbricks'
import { createIngestedPhotoStorage, selectIngestedPhotos } from '../../supabase/functions/_shared/ingested-photo'
import { createCleanupHandler } from '../../supabase/functions/_shared/cleanup-imports'
import { runLiveListingChecks } from '../../supabase/functions/_shared/ingest/listing-quality'
import { readR2Config } from '../../supabase/functions/_shared/r2'

const bytes = new Uint8Array([1, 2, 3])
const mime = 'image/jpeg'

const storageConfig = { url: 'https://backend.example', serviceKey: 'fixture-service-key' }
const r2 = { accountId: 'fixture-account', bucket: 'gharjanahai-photos', accessKeyId: 'fixture-id', secretAccessKey: 'fixture-secret' }
const r2Endpoint = 'https://fixture-account.r2.cloudflarestorage.com/gharjanahai-photos/'
const legacyEndpoint = storageConfig.url + '/storage/v1/object/tenant-listing-photos'
const roomUrl = 'https://photos.example/room.jpg'

it('caps the scoring fallback at three moderated photos and rejects unsafe or unchecked photos', async () => {
  const statuses = ['flagged', 'unavailable', 'quota', 'invalid', 'timeout', 'server']
  const onScoringFallback = vi.fn()
  const onRejected = vi.fn()
  const onError = vi.fn()
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const request = JSON.parse(String(init?.body))
    if (String(input).endsWith('/moderations')) {
      const index = atob(request.input[0].image_url.url.split(',')[1]).charCodeAt(0)
      if (index === 1) return new Response(null, { status: 503 })
      return Response.json({ results: [{ flagged: index === 0 }] })
    }
    const index = atob(request.messages[0].content[1].image_url.url.split(',')[1]).charCodeAt(0)
    if (index === 3) return new Response('invalid JSON')
    if (index === 4) throw new DOMException('Timed out', 'TimeoutError')
    return new Response(null, { status: index === 2 ? 429 : 500 })
  })

  const selected = await selectIngestedPhotos(statuses, {
    download: async url => ({ bytes: new Uint8Array([statuses.indexOf(url)]), mime }),
    openAIKey: 'key', fetcher, signal: new AbortController().signal, onScoringFallback, onRejected, onError,
  })

  expect(selected.map(({ url, score }) => ({ url, score }))).toEqual(
    ['quota', 'invalid', 'timeout'].map(url => ({ url, score: 3 })),
  )
  expect(onScoringFallback).toHaveBeenCalledTimes(4)
  expect(onRejected).toHaveBeenCalledExactlyOnceWith('flagged_nsfw', 'flagged')
  expect(onError).toHaveBeenCalledOnce()
  expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/chat/completions'))).toHaveLength(4)
})

it('ranks scored rooms and property photos ahead of scoring fallbacks', async () => {
  const photos = ['fallback', 'property', 'room']
  const scoring = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: JSON.stringify({
      is_real_room: false, is_property_photo: true, is_flyer_or_screenshot: false, quality_score: 5, subject: 'gate',
    }) } }] }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: JSON.stringify({
      is_real_room: true, is_flyer_or_screenshot: false, quality_score: 3, subject: 'bedroom',
    }) } }] }))

  const selected = await selectIngestedPhotos(photos, {
    download: async url => ({ bytes: new Uint8Array([photos.indexOf(url)]), mime }),
    openAIKey: 'key', signal: new AbortController().signal,
    fetcher: async input => String(input).endsWith('/moderations')
      ? Response.json({ results: [{ flagged: false }] }) : scoring(),
  })

  expect(selected.map(({ url }) => url)).toEqual(['room', 'property', 'fallback'])
})

it('uses the default R2 bucket and requires all credentials before enabling uploads', () => {
  const env: Record<string, string> = {
    R2_ACCOUNT_ID: r2.accountId, R2_ACCESS_KEY_ID: r2.accessKeyId, R2_SECRET_ACCESS_KEY: r2.secretAccessKey,
  }
  expect(readR2Config(name => env[name])).toEqual(r2)
  delete env.R2_SECRET_ACCESS_KEY
  expect(readR2Config(name => env[name])).toBeUndefined()
})

it('uploads one signed R2 object and attaches the same key for both sizes', async () => {
  const uuid = '12345678-1234-4123-8123-123456789012'
  const hash = '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81'
  const objectKey = 'listing/' + uuid + '/' + hash + '.jpg'
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null))
  const rpc = vi.fn().mockResolvedValue({ attached: true })
  const uuidSpy = vi.spyOn(crypto, 'randomUUID').mockReturnValue(uuid)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-23T01:02:03Z'))
  try {
    await createIngestedPhotoStorage({ ...storageConfig, r2 }, rpc, fetcher)
      .attachPhoto('listing', 'nextflat', roomUrl, { bytes, mime }, 4)
  } finally {
    uuidSpy.mockRestore()
    vi.useRealTimers()
  }
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(r2Endpoint + objectKey, expect.objectContaining({ method: 'PUT', body: bytes }))
  const headers = new Headers(fetcher.mock.calls[0]?.[1]?.headers)
  expect(headers.get('Content-Type')).toBe(mime)
  expect(headers.get('Cache-Control')).toBe('public, max-age=2592000, immutable')
  expect(headers.get('x-amz-content-sha256')).toBe(hash)
  expect(headers.get('x-amz-date')).toBe('20261223T010203Z')
  expect(headers.get('Authorization')).toBe('AWS4-HMAC-SHA256 Credential=fixture-id/20261223/auto/s3/aws4_request,' +
    'SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date,' +
    'Signature=334fc618b920f7a808bb787b126c76fae3d0ce9bee75d068d55909c8c23f6fd7')
  expect(rpc).toHaveBeenCalledExactlyOnceWith('attach_ingested_photo', expect.objectContaining({
    p_thumbnail_key: 'r2/' + objectKey, p_detail_key: 'r2/' + objectKey,
    p_thumbnail_hash: hash, p_detail_hash: hash,
  }))
})

it('deletes the uploaded R2 object when attachment fails', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  const rpc = vi.fn().mockRejectedValue(new Error('RPC failed'))
  const storage = createIngestedPhotoStorage({ ...storageConfig, r2 }, rpc, fetcher)
  await expect(storage.attachPhoto('listing', 'nextflat', roomUrl, { bytes, mime }, 4)).rejects.toThrow('RPC failed')
  expect(fetcher).toHaveBeenCalledTimes(2)
  const uploadedUrl = fetcher.mock.calls[0]?.[0]
  expect(String(uploadedUrl)).toMatch(/^https:\/\/fixture-account\.r2\.cloudflarestorage\.com\//)
  expect(fetcher).toHaveBeenNthCalledWith(2, uploadedUrl, expect.objectContaining({ method: 'DELETE' }))
  expect(new Headers(fetcher.mock.calls[1]?.[1]?.headers).get('Authorization')).toMatch(/^AWS4-HMAC-SHA256 /)
})

it.each([204, 404, 403])('deduplicates mixed cleanup keys and handles R2 status %i', async status => {
  const r2Key = 'r2/listing/uuid/hash.jpg'
  const legacyKey = 'listing/uuid/thumb-hash.jpg'
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async input =>
    String(input).startsWith(r2Endpoint) ? new Response(null, { status }) : Response.json([]))
  const storage = createIngestedPhotoStorage({ ...storageConfig, r2 }, vi.fn(), fetcher)
  expect(await storage.removeObjects([r2Key, legacyKey, r2Key, legacyKey])).toEqual({ ok: status !== 403 })
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(fetcher).toHaveBeenCalledWith(r2Endpoint + 'listing/uuid/hash.jpg', expect.objectContaining({ method: 'DELETE' }))
  expect(fetcher).toHaveBeenCalledWith(legacyEndpoint, expect.objectContaining({
    method: 'DELETE', body: JSON.stringify({ prefixes: [legacyKey] }),
  }))
})

it('fails an R2 deletion without credentials', async () => {
  const fetcher = vi.fn<typeof fetch>()
  const storage = createIngestedPhotoStorage(storageConfig, vi.fn(), fetcher)
  expect(await storage.removeObjects(['r2/listing/uuid/hash.jpg'])).toEqual({ ok: false })
  expect(fetcher).not.toHaveBeenCalled()
})

it('uploads separate Supabase objects when R2 credentials are omitted', async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => new Response(null))
  const rpc = vi.fn().mockResolvedValue({ attached: true })
  const storage = createIngestedPhotoStorage(storageConfig, rpc, fetcher)
  await storage.attachPhoto('listing', 'nextflat', roomUrl, { bytes, mime }, 4)
  expect(fetcher).toHaveBeenCalledTimes(2)
  const [thumb, detail] = fetcher.mock.calls.map(([url, init]) => {
    expect(String(url)).toMatch(legacyEndpoint + '/listing/')
    expect(init?.method).toBe('POST')
    return String(url).slice(legacyEndpoint.length + 1)
  })
  expect(thumb).toMatch(/\/thumb-[a-f0-9]{64}\.jpg$/)
  expect(detail).toMatch(/\/detail-[a-f0-9]{64}\.jpg$/)
  expect(rpc).toHaveBeenCalledExactlyOnceWith('attach_ingested_photo', expect.objectContaining({
    p_thumbnail_key: thumb, p_detail_key: detail,
  }))
})

it.each([204, 503])('acknowledges expiry cleanup only after a successful R2 deletion (%i)', async status => {
  const key = 'r2/listing/uuid/hash.jpg'
  const finish = '/rest/v1/rpc/finish_expired_listing_asset_cleanup'
  const secret = 'x'.repeat(32)
  const backendFetch = vi.fn<typeof fetch>(async input => {
    const url = String(input)
    if (url.endsWith('/claim_attachment_cleanup')) return Response.json([])
    if (url.endsWith('/record_attachment_cleanup_run')) return Response.json({})
    if (url.endsWith('/cleanup_expired_listing_assets')) {
      return Response.json({ storage_paths: [key], photos_purged: 1, curator_cleared: 0 })
    }
    if (url.startsWith(r2Endpoint)) return new Response(null, { status })
    if (url.endsWith(finish)) return Response.json(true)
    throw new Error('Unexpected fetch ' + url)
  })
  const url = 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co'
  const cleanup = createCleanupHandler({ ...storageConfig, url, r2, invocationSecret: secret, backendFetch })
  const response = await cleanup(new Request('https://edge.example', {
    method: 'POST', headers: { 'x-cleanup-secret': secret },
  }))

  expect(response.status).toBe(status === 204 ? 200 : 503)
  expect(backendFetch).toHaveBeenCalledWith(r2Endpoint + key.slice(3), expect.objectContaining({ method: 'DELETE' }))
  const calls = backendFetch.mock.calls.filter(([input]) => input === url + finish)
  expect(calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual(status === 204 ? [{ p_paths: [key] }] : [])
})

it('moderates R2 and legacy photos during daily listing checks', async () => {
  const rpc = vi.fn().mockResolvedValueOnce([{
    id: 'listing', lease: 'lease', photos: ['r2/listing/uuid/hash.jpg', 'listing/uuid/thumb-hash.jpg'],
  }]).mockResolvedValueOnce(true)
  const fetcher = vi.fn<typeof fetch>(async input => {
    if (String(input) === 'https://api.openai.com/v1/moderations') {
      return Response.json({ results: [{ flagged: false }] })
    }
    return new Response(bytes, { headers: { 'Content-Type': mime } })
  })
  expect(await runLiveListingChecks(rpc, storageConfig.url, 'fixture-key', fetcher))
    .toEqual({ checked: 1, flagged: 0, retry: 0, errors: 0 })
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    'https://pub-996ff7810abf4a57a6893e89ca856681.r2.dev/listing/uuid/hash.jpg',
    'https://api.openai.com/v1/moderations',
    storageConfig.url + '/storage/v1/object/public/tenant-listing-photos/listing/uuid/thumb-hash.jpg',
    'https://api.openai.com/v1/moderations',
  ])
})

it('allows a photo cleared by moderation', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ results: [{ flagged: false, categories: {} }] }))
  expect(await moderateImage(bytes, mime, 'key', fetcher)).toEqual({ safe: true, flaggedCategories: [] })
  expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body)).input[0].image_url.url).toBe('data:image/jpeg;base64,AQID')
})

it('returns flagged moderation categories', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    results: [{ flagged: true, categories: { sexual: true, violence: false } }],
  }))
  expect(await moderateImage(bytes, mime, 'key', fetcher)).toEqual({ safe: false, flaggedCategories: ['sexual'] })
})

it('fails closed when the moderation API fails', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockRejectedValueOnce(new Error('network failure'))
  for (let i = 0; i < 2; i++) {
    expect(await moderateImage(bytes, mime, 'key', fetcher)).toEqual({
      safe: false, flaggedCategories: ['moderation_unavailable'],
    })
  }
})

const bedroomScore = { is_real_room: true, is_property_photo: true, is_flyer_or_screenshot: false, quality_score: 4, subject: 'bedroom' }
const gateScore = { ...bedroomScore, is_real_room: false, subject: 'society main gate' }

it('returns the structured room photo score', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    choices: [{ message: { content: JSON.stringify(gateScore) } }],
  }))
  expect(await scoreRoomPhoto(bytes, mime, 'key', fetcher)).toEqual(gateScore)
})

it('extracts HTTPS photo URLs from the Telegram message', async () => {
  const html = `<div data-post="rooms/2">
    <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn.example/room.jpg?a=1&amp;b=2')"></a>
    <a class="tgme_widget_message_photo_wrap" style="background-image:url('http://cdn.example/room.jpg')"></a>
    <div class="tgme_widget_message_text">Room for rent</div><time datetime="${new Date().toISOString()}"></time>
  </div>`
  const result = await fetchTelegramChannel('rooms', {}, { last_id: 1 }, async () => new Response(html))
  expect(result.items[0]?.photo_urls).toEqual(['https://cdn.example/room.jpg?a=1&b=2'])
})

it('only extracts MagicBricks photos with the exact property ID', async () => {
  const photos = [1, 2, 3, 4, 5, 6, 7].map(index => `https://img.staticmb.com/mbphoto/property/86446337_${index}_room.jpg`)
  const unrelated = 'https://img.staticmb.com/mbphoto/property/50224535_1_project.jpg'
  const fixture = { '@type': 'ItemList', itemListElement: [
    { url: 'https://www.magicbricks.com/propertyDetails/room?id=4d423836343436333337',
      image: [unrelated, ...photos] },
    { url: 'https://www.magicbricks.com/propertyDetails/flat?id=4d423836373736323831', image: { url: photos[0] } },
  ] }
  const result = await fetchPortalSearch('magicbricks_pune', {}, async () =>
    new Response(`<script type="application/ld+json">${JSON.stringify(fixture)}</script>`))
  expect(result.items.map(item => item.photo_urls)).toEqual([photos.slice(0, 6), undefined])
})

it('recognizes rental detail URL formats and rejects project and ambiguous IDs', () => {
  const base = 'https://www.magicbricks.com/propertyDetails/Wanowrie'
  const id = '4d423836343436333337'
  for (const suffix of ['&id=', '?id=', '%26id%3D']) {
    expect(magicBricksPropertyId(base + suffix + id)).toBe('86446337')
  }
  for (const suffix of ['/', '&from=search', '%26from%3Dsearch']) {
    expect(magicBricksPropertyId(base + '&id=' + id + suffix)).toBe('86446337')
  }
  expect(magicBricksPropertyId(base + '&id=invalid&id=' + id)).toBeNull()
  expect(magicBricksPropertyId(base + '&id=' + id + '?id=4d423836373736323831')).toBeNull()
  expect(magicBricksPropertyId('https://www.magicbricks.com/aura-solis-pdpid-' + id)).toBeNull()
})

it('fails closed when the moderation key is missing', async () => {
  const fetcher = vi.fn<typeof fetch>()
  await expect(moderateImage(new Uint8Array(), 'image/jpeg', '', fetcher)).resolves.toEqual({
    safe: false, flaggedCategories: ['moderation_unavailable'],
  })
  expect(fetcher).not.toHaveBeenCalled()
})

const ingestSecret = 'x'.repeat(32)

const nextFlatId = 'Hj5SpKuB4_bYJiVq'
const nextFlatSource = 'https://nextflat.in/listing/' + nextFlatId
const nextFlatUploads = 'https://v1apinffk.svc.nextflat.in/api/uploads/'

const noBrokerId = '8aa9b1409c4ba768019c4c8a93b06194'
const noBrokerPhotos = `https://images.nobroker.in/images/${noBrokerId}/${noBrokerId}_`

async function enrichFixture({
  flagged = false, flyer = false, unavailable = false, invalidCover = false, photo = noBrokerPhotos + '1_large.jpg', gallery = [],
  retry = false, nextFlatHtml, magicBricksCity, magicBricksPage = 1, magicBricksFresh = false, magicBricksBaseFails = false, failedDownload, contentType = 'image/jpg', photoBody, photoScores = [], duplicateUrl,
}: {
  flagged?: boolean; flyer?: boolean; unavailable?: boolean; invalidCover?: boolean
  photo?: string | null; gallery?: string[]; retry?: boolean
  nextFlatHtml?: string; magicBricksCity?: string; failedDownload?: string
  magicBricksPage?: number; magicBricksFresh?: boolean; magicBricksBaseFails?: boolean
  contentType?: string | null; photoBody?: BodyInit
  photoScores?: (typeof bedroomScore)[]; duplicateUrl?: string
} = {}) {
  const source = magicBricksCity
    ? 'https://www.magicbricks.com/propertyDetails/2-BHK-Flat-FOR-Rent-Example-in-' + magicBricksCity + '&id=4d423836343436333337'
    : nextFlatHtml === undefined ? `https://www.nobroker.in/property/pune/room/${noBrokerId}/detail` : nextFlatSource
  const listing = '00000000-0000-4000-8000-000000000001'
  const jpeg = new Uint8Array(6000)
  jpeg.set([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 1, 44, 1, 144, 1, 1, 0x11, 0])
  jpeg.set([0xff, 0xd9], jpeg.length - 2)
  let scored = 0
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    if (url.endsWith('/listing_detail')) {
      expect(JSON.parse(String(init?.body))).toEqual({ p_ref: { kind: 'vacancy', id: listing } })
      expect(new Headers(init?.headers).get('apikey')).toBe('anon')
      return Response.json({ source_url: source, is_demo: false, thumbnail_key: null })
    }
    if (url.endsWith('/claim_expired_photo_cleanup')) return Response.json({ batch: [] })
    if (url.endsWith('/listings_needing_photos')) {
      const origin = magicBricksCity ? 'magicbricks' : nextFlatHtml === undefined ? 'nobroker' : 'nextflat'
      return Response.json([{ id: listing, source_url: source, source_origin: origin }])
    }
    if (magicBricksCity && url.startsWith('https://www.magicbricks.com/property-for-rent/')) {
      const search = new URL(url)
      const page = Number(search.searchParams.get('page') ?? 1)
      const fresh = search.searchParams.has('postedSince')
      if (magicBricksBaseFails && !fresh) return new Response(null, { status: 503 })
      const match = page === magicBricksPage && fresh === magicBricksFresh
      const otherPropertyId = Buffer.from('MB' + (86446337 + page)).toString('hex')
      const filler = source.replace('4d423836343436333337', otherPropertyId)
      return new Response('<script type="application/ld+json">' + JSON.stringify({
        '@type': 'ItemList', itemListElement: [{ item: { url: match ? source : filler, image: match ? [photo, ...gallery] : null } }],
      }) + '</script>')
    }
    if (url === nextFlatSource) return new Response(nextFlatHtml)
    if (url === failedDownload) return new Response(null, { status: 503 })
    if (url === source) return new Response((photo ? `<meta content="${photo}" property="og:image">` : '') + gallery.map(url => `<img src="${url}">`).join(''))
    if (url === photo || gallery.includes(url)) {
      const image = jpeg.slice()
      if (url !== duplicateUrl) image[100] = gallery.indexOf(url) + 1
      const body = url === photo && invalidCover ? bytes : photoBody ?? image
      return new Response(body, { headers: contentType === null ? {} : { 'Content-Type': contentType } })
    }
    if (url.endsWith('/moderations')) {
      if (unavailable) return new Response(null, { status: 503 })
      return Response.json({ results: [{ flagged, categories: { sexual: flagged } }] })
    }
    if (url.endsWith('/chat/completions')) {
      scored++
      const rejected = flyer && scored === 1
      const score = photoScores[scored - 1] ?? { ...bedroomScore, is_flyer_or_screenshot: rejected }
      return Response.json({ choices: [{ message: { content: JSON.stringify(score) } }] })
    }
    if (url.includes('/storage/v1/object/')) return Response.json({})
    if (url.endsWith('/attach_ingested_photo')) return Response.json({ attached: true })
    if (url.endsWith('/record_photo_rejection')) return Response.json(true)
    throw new Error(`Unexpected fetch ${url} ${init?.method}`)
  })
  const handler = createEnrichPhotos({
    url: 'https://supabase.example', serviceKey: 'service', anonKey: 'anon', ingestSecret, openAIKey: 'key', fetcher,
  })
  const response = await handler(new Request('https://edge.example', {
    method: 'POST', headers: { 'x-ingest-secret': ingestSecret },
    ...(retry && { body: JSON.stringify({ action: 'retry_nobroker_photos', listing_ids: [listing, listing] }) }),
  }))
  expect(response.status).toBe(200)
  const calls = fetcher.mock.calls
  return {
    summary: await response.json(),
    requestedUrls: calls.map(([url]) => String(url)),
    uploads: calls.filter(([url]) => String(url).includes('/storage/v1/object/')),
    download: calls.find(([url]) => String(url) === photo),
    moderation: calls.find(([url]) => String(url).endsWith('/moderations')),
    scoring: calls.find(([url]) => String(url).endsWith('/chat/completions')),
    attach: calls.find(([url]) => String(url).endsWith('/attach_ingested_photo')),
    attachments: calls.filter(([url]) => String(url).endsWith('/attach_ingested_photo'))
      .map(([, init]) => JSON.parse(String(init?.body))),
    scored,
    rejection: calls.find(([url]) => String(url).endsWith('/record_photo_rejection')),
    queueRequest: calls.find(([url]) => String(url).endsWith('/listings_needing_photos')),
    listingCalls: calls.map(([url]) => String(url)).filter(url => /\/(listing_detail|listings_needing_photos|claim_expired_photo_cleanup)$/.test(url)),
    photo, listing,
  }
}

it('requests a batch of 15 listings when no enrichment limit is supplied', async () => {
  const { queueRequest } = await enrichFixture()
  expect(JSON.parse(String(queueRequest?.[1]?.body))).toEqual({ p_limit: 15 })
})

it.each([
  { city: 'Pune', page: 2, fresh: false },
  { city: 'Bangalore', page: 4, fresh: true },
  { city: 'Hyderabad', page: 5, fresh: true },
  { city: 'Mumbai', page: 2, fresh: true },
  { city: 'Chennai', page: 2, fresh: true },
  { city: 'New-Delhi', page: 2, fresh: true },
  { city: 'Gurugram', searchCity: 'Gurgaon', page: 2, fresh: true },
  { city: 'Greater-Noida', searchCity: 'Noida', page: 2, fresh: true },
  { city: 'Faridabad', page: 2, fresh: true },
  { city: 'Ghaziabad', page: 2, fresh: true },
])('finds the MagicBricks photo on page $page of the $city search', async ({ city, searchCity = city, page, fresh }) => {
  const photo = 'https://img.staticmb.com/mbphoto/property/example/86446337_1_room.jpg'
  const { summary, requestedUrls, attach } = await enrichFixture({
    photo, magicBricksCity: city, magicBricksPage: page, magicBricksFresh: fresh,
  })
  const base = 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=' + searchCity
  if (['New-Delhi', 'Gurgaon', 'Noida', 'Faridabad', 'Ghaziabad'].includes(searchCity)) {
    const detail = 'https://www.magicbricks.com/propertyDetails/Example-in-' + city + '&id=4d423836343436333337'
    expect(magicBricksListingCity(detail)).toBe('delhi_ncr')
    expect(requestedUrls.filter(url => url.includes('cityName=') && !url.startsWith(base))).toEqual([])
  }
  for (const search of [base, base + '&postedSince=1']) {
    expect(requestedUrls.filter(url => url === search || url.startsWith(search + '&page='))).toEqual([
      search, ...[2, 3, 4, 5].map(page => search + '&page=' + page),
    ])
  }
  expect(summary).toMatchObject({ attached: 1, errors: 0 })
  expect(JSON.parse(String(attach?.[1]?.body))).toMatchObject({ p_source_image_url: photo })
})

it('attaches a matched MagicBricks photo when the other search fails', async () => {
  const photo = 'https://img.staticmb.com/mbphoto/property/example/86446337_1_room.jpg'
  const { summary, attach } = await enrichFixture({
    photo, magicBricksCity: 'Hyderabad', magicBricksPage: 2, magicBricksFresh: true, magicBricksBaseFails: true,
  })
  expect(summary).toMatchObject({ attached: 1, errors: 1 })
  expect(JSON.parse(String(attach?.[1]?.body))).toMatchObject({ p_source_image_url: photo })
})

it('enriches a MagicBricks listing with multiple matched photos', async () => {
  const gallery = [2, 3].map(index => `https://img.staticmb.com/mbphoto/property/example/86446337_${index}_room.jpg`)
  const { summary, attachments, photo } = await enrichFixture({
    photo: 'https://img.staticmb.com/mbphoto/property/example/86446337_1_room.jpg',
    magicBricksCity: 'Hyderabad', gallery, photoScores: [gateScore, bedroomScore, { ...bedroomScore, quality_score: 5 }],
  })
  expect(summary).toMatchObject({ attached: 3, errors: 0 })
  expect(attachments).toEqual([gallery[1], gallery[0], photo].map((url, position) =>
    expect.objectContaining({ p_source_image_url: url, p_position: position })))
})

it('records a MagicBricks listing with no photo after both searches succeed', async () => {
  const { summary, rejection, listing } = await enrichFixture({
    photo: null, magicBricksCity: 'Hyderabad',
  })
  expect(summary).toMatchObject({ processed: 1, skipped: 1, attached: 0, errors: 0 })
  expect(JSON.parse(String(rejection?.[1]?.body))).toEqual({
    p_listing: listing, p_status: 'no_photo_found', p_source_origin: 'magicbricks', p_source_image_url: '',
  })
})

it('leaves a MagicBricks listing eligible for retry when one search fails and no photo matches', async () => {
  const { summary, rejection } = await enrichFixture({
    photo: null, magicBricksCity: 'Hyderabad', magicBricksBaseFails: true,
  })
  expect(summary).toMatchObject({ processed: 0, skipped: 0, attached: 0, errors: 1 })
  expect(rejection).toBeUndefined()
})

function nextFlatDetail(hero: string, listing?: object, relatedListings: object[] = []) {
  const image = '/_next/image?url=' + encodeURIComponent(hero) + '&amp;w=640&amp;q=75'
  const flight = '21:' + JSON.stringify([['$', '$L28', null, { listing, relatedListings }]]) + '\n'
  return '<head><link rel="preload" as="image" imageSrcSet="' + image + ' 640w"></head>' +
    '<script>self.__next_f.push(' + JSON.stringify([1, flight]) + ')</script>'
}

it('downloads, moderates, scores and attaches the decoded NextFlat detail hero', async () => {
  const photo = nextFlatUploads + 'room_sm.webp'
  const { summary, download, moderation, scoring, attach, requestedUrls } = await enrichFixture({
    photo, nextFlatHtml: nextFlatDetail(photo),
  })
  expect(requestedUrls).toContain(nextFlatSource)
  expect(requestedUrls.filter(url => url.startsWith('https://nextflat.in/'))).toEqual([nextFlatSource])
  expect(summary).toMatchObject({ attached: 1, errors: 0 })
  expect(download?.[0]).toBe(photo)
  expect(moderation).toBeDefined()
  expect(scoring).toBeDefined()
  expect(JSON.parse(String(attach?.[1]?.body))).toMatchObject({ p_source_image_url: photo })
})

it.each([false, true])('records no photo for a NextFlat placeholder when related photos are present: %s', async related => {
  const unrelated = nextFlatUploads + 'other-room.webp'
  const relatedListings = related ? [{ uid: 'AnotherListing', has_photos: true, photos: [unrelated] }] : []
  const { summary, requestedUrls, rejection } = await enrichFixture({
    photo: null,
    nextFlatHtml: nextFlatDetail('/images/default-flats.png', { uid: nextFlatId, pictures: [] }, relatedListings) +
      (related ? '<img src="' + unrelated + '">' : ''),
  })
  expect(requestedUrls).not.toContain(unrelated)
  expect(summary).toMatchObject({ skipped: 1, attached: 0, errors: 0 })
  expect(JSON.parse(String(rejection?.[1]?.body))).toMatchObject({
    p_status: 'no_photo_found', p_source_origin: 'nextflat', p_source_image_url: '',
  })
})

it('tries the next photo from the same NextFlat gallery after a temporary hero failure', async () => {
  const hero = nextFlatUploads + 'hero_sm.webp'
  const duplicate = nextFlatUploads + 'hero_lg.webp'
  const room = nextFlatUploads + 'second-room.webp'
  const { summary, requestedUrls, attach } = await enrichFixture({
    photo: room, failedDownload: hero,
    nextFlatHtml: nextFlatDetail(hero, {
      uid: nextFlatId, has_photos: true,
      pictures: [{ file_path: '/uploads/hero_lg.webp' }, { url: encodeURIComponent(room) }],
    }),
  })
  expect(requestedUrls).toContain(hero)
  expect(requestedUrls).not.toContain(duplicate)
  expect(summary).toMatchObject({ attached: 1, errors: 0 })
  expect(JSON.parse(String(attach?.[1]?.body))).toMatchObject({ p_source_image_url: room })
})

it.each([{ flyer: true }, { invalidCover: true }])('tries the same NoBroker gallery after a cover failure (%j)', async failure => {
  const otherListing = 'https://images.nobroker.in/images/ff8081815faaa8e4015fb488856f5903/ff8081815faaa8e4015fb488856f5903_2_medium.jpg'
  const room = noBrokerPhotos + '3_medium.jpg'
  const { summary, attach, rejection } = await enrichFixture({
    ...failure, gallery: [otherListing, noBrokerPhotos + '1_medium.jpg', room],
  })
  expect(summary).toMatchObject({ attached: 1, rejected_quality: 0, errors: 0 })
  expect(JSON.parse(String(attach?.[1]?.body)).p_source_image_url).toBe(room)
  expect(rejection).toBeUndefined()
})

it('ranks two NoBroker bedrooms ahead of the society gate cover', async () => {
  const gallery = [2, 3].map(index => noBrokerPhotos + index + '_large.jpg')
  const { summary, attachments, photo } = await enrichFixture({
    gallery, photoScores: [{ ...gateScore, quality_score: 5 }, bedroomScore, { ...bedroomScore, quality_score: 5 }],
  })
  expect(summary).toMatchObject({ attached: 3, errors: 0 })
  expect(attachments).toEqual([gallery[1], gallery[0], photo].map((url, position) =>
    expect.objectContaining({ p_source_image_url: url, p_position: position })))
})

it('scores three unique indoor photos and keeps their original order on a tie', async () => {
  const gallery = [2, 3, 4, 5].map(index => noBrokerPhotos + index + '_large.jpg')
  const { summary, attachments, requestedUrls, photo, scored } = await enrichFixture({
    gallery, duplicateUrl: gallery[0], photoScores: [bedroomScore, { ...bedroomScore, quality_score: 5 }, bedroomScore],
  })
  expect(summary).toMatchObject({ attached: 3, errors: 0 })
  expect(scored).toBe(3)
  expect(requestedUrls).toContain(gallery[0])
  expect(requestedUrls).not.toContain(gallery[3])
  expect(attachments).toEqual([gallery[1], photo, gallery[2]].map((url, position) =>
    expect.objectContaining({ p_source_image_url: url, p_position: position })))
})

it('uses a safe gate when it is the only photo', async () => {
  const { summary, attach, photo } = await enrichFixture({ photoScores: [gateScore] })
  expect(summary).toMatchObject({ attached: 1, errors: 0 })
  expect(JSON.parse(String(attach?.[1]?.body))).toMatchObject({ p_source_image_url: photo, p_quality_score: 4, p_position: 0 })
})

it('keeps the three highest-quality exteriors within the first six URLs', async () => {
  const gallery = [2, 3, 4, 5, 6, 7].map(index => noBrokerPhotos + index + '_large.jpg')
  const { summary, attachments, requestedUrls, photo } = await enrichFixture({
    gallery, photoScores: [...Array(5).fill(gateScore), { ...gateScore, quality_score: 5 }, bedroomScore],
  })
  expect(summary).toMatchObject({ attached: 3, errors: 0 })
  expect(attachments).toEqual([gallery[4], photo, gallery[0]].map((url, position) =>
    expect.objectContaining({ p_source_image_url: url, p_position: position })))
  expect(requestedUrls).not.toContain(gallery[5])
})

it('can retry one existing NoBroker listing without processing the normal batch', async () => {
  const { summary, listingCalls } = await enrichFixture({ retry: true })
  expect(summary).toMatchObject({ processed: 1, attached: 1, errors: 0 })
  expect(listingCalls).toEqual(['https://supabase.example/rest/v1/rpc/listing_detail'])
})

it('attaches a room photo and uploads both variants as image/jpeg', async () => {
  const { summary, uploads, moderation, attach, rejection, photo } = await enrichFixture()
  expect(summary).toMatchObject({ processed: 1, attached: 1, errors: 0 })
  expect(uploads).toHaveLength(2)
  expect(JSON.parse(String(moderation?.[1]?.body)).input[0].image_url.url).toMatch(/^data:image\/jpeg;base64,/)
  for (const [, init] of uploads) {
    expect(init?.method).toBe('POST')
    expect(new Headers(init?.headers).get('Content-Type')).toBe('image/jpeg')
  }
  expect(JSON.parse(String(attach?.[1]?.body))).toMatchObject({ p_quality_score: 4, p_source_image_url: photo })
  expect(rejection).toBeUndefined()
})

it.each(['text/plain; charset=utf-8', 'application/octet-stream', null])(
  'uploads a JPEG as image/jpeg when served with Content-Type %s', async contentType => {
    const { summary, uploads } = await enrichFixture({ contentType })
    expect(summary).toMatchObject({ attached: 1, errors: 0 })
    expect(uploads).toHaveLength(2)
    for (const [, init] of uploads) {
      expect(new Headers(init?.headers).get('Content-Type')).toBe('image/jpeg')
    }
  },
)

it('uploads a WebP as image/webp when served as application/octet-stream', async () => {
  const webp = new Uint8Array(6000)
  const view = new DataView(webp.buffer)
  webp.set(new TextEncoder().encode('RIFF'))
  view.setUint32(4, webp.length - 8, true)
  webp.set(new TextEncoder().encode('WEBPVP8L'), 8)
  view.setUint32(16, webp.length - 20, true)
  webp[20] = 0x2f
  view.setUint32(21, 399 | (299 << 14), true)
  const { summary, uploads } = await enrichFixture({ contentType: 'application/octet-stream', photoBody: webp })
  expect(summary).toMatchObject({ attached: 1, errors: 0 })
  expect(uploads).toHaveLength(2)
  for (const [, init] of uploads) {
    expect(new Headers(init?.headers).get('Content-Type')).toBe('image/webp')
  }
})

it.each([
  ['text/plain', 'Image unavailable. '.repeat(400)] as const,
  ['text/html', '<html>' + 'Image unavailable. '.repeat(400) + '</html>'] as const,
  ...['text/html', 'application/xml', 'application/json', 'image/svg+xml', 'image/gif', 'image/png']
    .map(contentType => [contentType, undefined] as const),
])('rejects a photo response with Content-Type %s', async (contentType, photoBody) => {
  const { summary, moderation, uploads, rejection } = await enrichFixture({ contentType, photoBody })
  expect(summary).toMatchObject({ skipped: 1, attached: 0, errors: 0 })
  expect(moderation).toBeUndefined()
  expect(uploads).toHaveLength(0)
  expect(JSON.parse(String(rejection?.[1]?.body))).toMatchObject({ p_status: 'no_photo_found' })
})

it('records an NSFW rejection without uploading the photo', async () => {
  const { summary, uploads, scoring, rejection, photo, listing } = await enrichFixture({ flagged: true })
  expect(summary).toMatchObject({ flagged_nsfw: 1, attached: 0, errors: 0 })
  expect(uploads).toHaveLength(0)
  expect(scoring).toBeUndefined()
  expect(JSON.parse(String(rejection?.[1]?.body))).toEqual({
    p_listing: listing, p_status: 'flagged_nsfw', p_source_origin: 'nobroker', p_source_image_url: photo,
  })
})

it('records a flyer rejection without uploading the photo', async () => {
  const { summary, uploads, rejection, photo, listing } = await enrichFixture({ flyer: true })
  expect(summary).toMatchObject({ rejected_quality: 1, attached: 0, errors: 0 })
  expect(uploads).toHaveLength(0)
  expect(JSON.parse(String(rejection?.[1]?.body))).toEqual({
    p_listing: listing, p_status: 'rejected_quality', p_source_origin: 'nobroker', p_source_image_url: photo,
  })
})

it('retries when moderation is unavailable without persisting a rejection', async () => {
  const { summary, uploads, rejection } = await enrichFixture({ unavailable: true })
  expect(summary).toMatchObject({ errors: 1, flagged_nsfw: 0, attached: 0 })
  expect(uploads).toHaveLength(0)
  expect(rejection).toBeUndefined()
})

it.each([null, 'https://cdn.nobroker.in.example/room.jpg'])(
  'records a missing photo without downloading from %s', async photo => {
    const { summary, rejection, download, listing } = await enrichFixture({ photo })
    expect(summary).toMatchObject({ skipped: 1, errors: 0, attached: 0 })
    expect(download).toBeUndefined()
    expect(JSON.parse(String(rejection?.[1]?.body))).toEqual({
      p_listing: listing, p_status: 'no_photo_found', p_source_origin: 'nobroker', p_source_image_url: '',
    })
  },
)

it.each([
  { city: undefined, expected: 'pune', complete: true },
  { city: 'bengaluru', expected: 'bengaluru', complete: true },
  { city: 'bengaluru', expected: 'bengaluru', complete: false },
  { city: 'mumbai', expected: 'mumbai', complete: true },
  { city: 'chennai', expected: 'chennai', complete: true },
  { city: 'delhi-ncr', expected: 'delhi_ncr', complete: true },
  { city: 'delhi', expected: 'delhi_ncr', complete: true },
  { city: 'gurgaon', expected: 'delhi_ncr', complete: true },
  { city: 'gurugram', expected: 'delhi_ncr', complete: true },
  { city: 'noida', expected: 'delhi_ncr', complete: true },
])('publishes only a complete commute matrix for $city (complete: $complete)', async ({ city, expected, complete }) => {
  const locality = { id: '00000000-0000-4000-8000-000000000001', point: [73.85, 18.52] }
  const hub = { id: '00000000-0000-4000-8000-000000000002', point: [73.93, 18.55] }
  const cell = { source_index: 0, target_index: 0, time: 1200, distance: 6000 }
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/commute_refresh_manifest')) {
      expect(JSON.parse(String(init?.body))).toEqual({ p_city: expected })
      return Response.json({ localities: [locality], hubs: [hub] })
    }
    if (url.hostname === 'api.geoapify.com') {
      const body = JSON.parse(String(init?.body))
      const valid = complete || body.mode === 'drive'
      return Response.json({ sources_to_targets: valid ? [[cell]] : [[]] })
    }
    if (url.pathname.endsWith('/apply_commutes')) return Response.json(2)
    throw new Error('Unexpected fetch ' + url.pathname)
  })
  const handler = createEnrichPhotos({
    url: 'https://supabase.example', serviceKey: 'service', ingestSecret, openAIKey: '', geoapifyKey: 'test', fetcher,
  })
  const response = await handler(new Request('https://edge.example', {
    method: 'POST', headers: { 'x-ingest-secret': ingestSecret },
    body: JSON.stringify({ action: 'refresh_commutes', city }),
  }))
  const matrices = fetcher.mock.calls.filter(([url]) => new URL(String(url)).hostname === 'api.geoapify.com')
  expect(matrices.map(([, init]) => JSON.parse(String(init?.body)))).toEqual(
    ['drive', 'motorcycle'].map(mode => ({
      sources: [{ location: locality.point }], targets: [{ location: hub.point }],
      mode, traffic: 'free_flow', units: 'metric',
    })),
  )
  const publish = fetcher.mock.calls.find(([url]) => String(url).endsWith('/apply_commutes'))
  if (!complete) {
    expect(response.status).toBe(502)
    expect(publish).toBeUndefined()
    return
  }
  expect(response.status).toBe(200)
  const result = await response.json()
  expect(result).toMatchObject({ refreshed: true, version: expect.any(String), cells: 2 })
  expect(JSON.parse(String(publish?.[1]?.body))).toEqual({
    p_version: result.version, p_source: 'geoapify', p_city: expected,
    p_routes: ['car', 'motorbike'].map(mode => ({
      locality_id: locality.id, hub_id: hub.id, direction: 'home_to_office', mode,
      seconds: cell.time, distance_m: cell.distance,
    })),
  })
})

it('rejects an unsupported commute city before issuing any requests', async () => {
  const fetcher = vi.fn<typeof fetch>()
  const handler = createEnrichPhotos({
    url: 'https://supabase.example', serviceKey: 'service', ingestSecret, openAIKey: '', geoapifyKey: 'test', fetcher,
  })
  const response = await handler(new Request('https://edge.example', {
    method: 'POST', headers: { 'x-ingest-secret': ingestSecret },
    body: JSON.stringify({ action: 'refresh_commutes', city: 'kolkata' }),
  }))
  expect(response.status).toBe(400)
  expect(fetcher).not.toHaveBeenCalled()
})

function tenantFixture(openAIKey: string) {
  const actor = '00000000-0000-4000-8000-000000000001'
  const headers = { Authorization: 'Bearer ' + 'x'.repeat(24) }
  const moderation = vi.fn()
    .mockResolvedValueOnce(Response.json({ results: [{ flagged: false }] }))
    .mockResolvedValueOnce(Response.json({ results: [{ flagged: true, categories: { sexual: true } }] }))
  const backendFetch = vi.fn<typeof fetch>(async input => {
    const url = String(input)
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: actor })
    if (url.endsWith('/moderations')) return moderation()
    throw new Error('Unexpected photo upload request')
  })
  const handler = createTenantMedia({
    url: 'https://supabase.example', publishableKey: 'public', serviceKey: 'service', openAIKey, backendFetch,
  })
  const jpeg = new Uint8Array([
    0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 1, 44, 1, 144, 1, 1, 0x11, 0, 0xff, 0xd9,
  ])
  const form = new FormData()
  form.append('listing_id', actor)
  form.append('consent', 'true')
  form.append('thumbnail', new Blob([jpeg], { type: 'image/jpeg' }), 'thumb.jpg')
  form.append('detail', new Blob([jpeg], { type: 'image/jpeg' }), 'detail.jpg')
  return { handler, headers, form, moderation, backendFetch }
}

it.each([
  { key: '', status: 503, checks: 0 },
  { key: 'test', status: 422, checks: 2 },
])('rejects tenant uploads when moderation is missing or flags the detail variant', async ({ key, status, checks }) => {
  const { handler, headers, form, moderation, backendFetch } = tenantFixture(key)
  const response = await handler(new Request('https://edge.example', { method: 'POST', headers, body: form }))
  expect(response.status).toBe(status)
  expect(moderation).toHaveBeenCalledTimes(checks)
  expect(backendFetch).toHaveBeenCalledTimes(1 + checks)
})

it('caps tenant uploads without a Content-Length header', async () => {
  const { handler, headers, backendFetch } = tenantFixture('test')
  const cancel = vi.fn()
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(420_000))
      controller.enqueue(new Uint8Array(420_000))
    },
    cancel,
  })
  const request = new Request('https://edge.example', Object.assign({
    method: 'POST', headers: { ...headers, 'Content-Type': 'multipart/form-data; boundary=fixture' }, body,
  }, { duplex: 'half' }))
  expect(request.headers.get('Content-Length')).toBeNull()
  const response = await handler(request)
  expect(response.status).toBe(413)
  expect(cancel).toHaveBeenCalledOnce()
  expect(backendFetch).toHaveBeenCalledTimes(1)
})
