import { createEnrichPhotos } from '../../supabase/functions/_shared/enrich-photos'
import { expect, it, vi } from 'vitest'
import { moderateImage, scoreRoomPhoto } from '../../supabase/functions/_shared/photo-guard'
import { fetchPortalSearch, fetchTelegramChannel } from '../../supabase/functions/_shared/ingest/connectors'

const bytes = new Uint8Array([1, 2, 3])
const mime = 'image/jpeg'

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

it('returns the structured room photo score', async () => {
  const score = { is_real_room: true, is_flyer_or_screenshot: false, quality_score: 4, subject: 'bedroom' }
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    choices: [{ message: { content: JSON.stringify(score) } }],
  }))
  expect(await scoreRoomPhoto(bytes, mime, 'key', fetcher)).toEqual(score)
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

it('extracts up to three non-logo MagicBricks photos', async () => {
  const photos = ['a', 'b', 'c', 'd'].map(name => 'https://cdn.example/' + name + '.jpg')
  const fixture = { '@type': 'ItemList', itemListElement: [
    { url: 'https://www.magicbricks.com/propertyDetails/room?id=123',
      image: ['https://cdn.example/logo.png', ...photos] },
    { url: 'https://www.magicbricks.com/propertyDetails/flat?id=124', image: { url: photos[0] } },
  ] }
  const result = await fetchPortalSearch('magicbricks_pune', {}, async () =>
    new Response(`<script type="application/ld+json">${JSON.stringify(fixture)}</script>`))
  expect(result.items.map(item => item.photo_urls)).toEqual([photos.slice(0, 3), [photos[0]]])
})

async function enrichFixture({ flagged = false, flyer = false } = {}) {
  const source = 'https://www.nobroker.in/property/pune/room/detail'
  const photo = 'https://cdn.nobroker.in/room.jpg'
  const listing = '00000000-0000-4000-8000-000000000001'
  const jpeg = new Uint8Array(6000)
  jpeg.set([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 1, 44, 1, 144, 1, 1, 0x11, 0])
  jpeg.set([0xff, 0xd9], jpeg.length - 2)
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    if (url.endsWith('/claim_expired_photo_cleanup')) return Response.json({ batch: [] })
    if (url.endsWith('/listings_needing_photos')) {
      return Response.json([{ id: listing, source_url: source, source_origin: 'nobroker' }])
    }
    if (url === source) return new Response(`<meta content="${photo}" property="og:image">`)
    if (url === photo) return new Response(jpeg, { headers: { 'Content-Type': 'image/jpg' } })
    if (url.endsWith('/moderations')) {
      return Response.json({ results: [{ flagged, categories: { sexual: flagged } }] })
    }
    if (url.endsWith('/chat/completions')) {
      const score = { is_real_room: !flyer, is_flyer_or_screenshot: flyer, quality_score: 4, subject: 'room' }
      return Response.json({ choices: [{ message: { content: JSON.stringify(score) } }] })
    }
    if (url.includes('/storage/v1/object/')) return Response.json({})
    if (url.endsWith('/attach_ingested_photo')) return Response.json({ attached: true })
    if (url.endsWith('/record_photo_rejection')) return Response.json(true)
    throw new Error(`Unexpected fetch ${url} ${init?.method}`)
  })
  const handler = createEnrichPhotos({
    url: 'https://supabase.example', serviceKey: 'service', ingestSecret: 'secret', openAIKey: 'key', fetcher,
  })
  const response = await handler(new Request('https://edge.example', {
    method: 'POST', headers: { 'x-ingest-secret': 'secret' },
  }))
  expect(response.status).toBe(200)
  const calls = fetcher.mock.calls
  return {
    summary: await response.json(),
    uploads: calls.filter(([url]) => String(url).includes('/storage/v1/object/')),
    moderation: calls.find(([url]) => String(url).endsWith('/moderations')),
    scoring: calls.find(([url]) => String(url).endsWith('/chat/completions')),
    attach: calls.find(([url]) => String(url).endsWith('/attach_ingested_photo')),
    rejection: calls.find(([url]) => String(url).endsWith('/record_photo_rejection')),
    photo, listing,
  }
}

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
