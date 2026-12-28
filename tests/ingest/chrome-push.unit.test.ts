import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createChromePushHandler } from '../../supabase/functions/_shared/chrome-push.ts'

const secret = 's'.repeat(32)
const offers = [
  { url: 'https://old.reddit.com/r/PuneClassifieds/comments/ab12/flat/', text: '2 BHK flat for rent in Kharadi. Rent 22000' },
  { url: 'https://m.facebook.com/groups/pune/posts/123/', text: '2 BHK flat for rent in Kharadi. Rent 23000' },
  { url: 'https://whatsapp.com/channel/abc/12', text: '2 BHK flat for rent in Kharadi. Rent 24000' },
]
const redditOffer = offers[0]!
const facebookOffer = offers[1]!
const now = () => new Date(Date.now() - 60_000).toISOString()

const geoSeed = readFileSync(new URL(
  '../../supabase/migrations/20261224010000_seed_mumbai_chennai_delhi_ncr_geo.sql', import.meta.url,
), 'utf8')
const omrSeed = geoSeed.split('\n').find(line => line.includes("'Old Mahabalipuram Road'")) ?? ''
const [omrName, ...omrAliases] = Array.from(omrSeed.matchAll(/'([^']+)'/g), ([, label]) => label)
if (!omrName) throw new Error('Missing Chennai OMR locality seed')

const listingId = '00000000-0000-4000-8000-000000000001'
const photoUrl = 'https://scontent.fbcdn.net/room.jpg?oe=1234&oh=fixture'
const gateUrl = 'https://scontent.fbcdn.net/gate.jpg'
const flyerUrl = 'https://scontent.fbcdn.net/flyer.jpg'
const secondRoomUrl = 'https://scontent.fbcdn.net/second-room.jpg'
const thirdRoomUrl = 'https://scontent.fbcdn.net/third-room.jpg'
const duplicateUrl = 'https://scontent.fbcdn.net/duplicate.jpg'
const roomScores = new Map([[photoUrl, 4], [secondRoomUrl, 5], [thirdRoomUrl, 4]])
const jpeg = new Uint8Array(6000)
jpeg.set([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 1, 44, 1, 144, 1, 1, 0x11, 0])
jpeg.set([0xff, 0xd9], jpeg.length - 2)

function latch() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

function setup({ duplicates = 0, photoFailure, extractedRent, duplicateCheck, healed,
  checkItem, reserve, rateLimitPhoto, extractionResponse, wanted, malformedPrimary, withOpenAI = true }: {
  duplicates?: number; photoFailure?: 'download' | 'quality' | 'attach'; extractedRent?: number
  duplicateCheck?: object; healed?: object
  checkItem?: (externalId: string) => Promise<Response>; reserve?: () => Promise<Response>
  rateLimitPhoto?: 'moderation' | 'scoring'
  extractionResponse?: () => Response; wanted?: boolean
  malformedPrimary?: boolean; withOpenAI?: boolean
} = {}) {
  let inbox: Record<string, unknown>[] = []
  let photoRateLimited = false
  let candidateUrl = photoUrl
  const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
    if (String(input).includes('/storage/v1/object/tenant-listing-photos')) return Response.json({})
    const name = String(input).split('/').at(-1)
    const params = JSON.parse(String(init?.body))
    switch (name) {
      case 'enqueue_chrome_push_batch':
        inbox = params.p_items.slice(duplicates).map((item: object, index: number) => ({
          ...item, id: 'inbox-' + index, attempts: 1, claimed_at: '2026-12-22T12:00:00Z',
        }))
        return Response.json({ enqueued: inbox.length, duplicate: duplicates })
      case 'claim_chrome_push_batch': return Response.json(inbox.slice(0, params.p_limit))
      case 'finish_chrome_push_item': return Response.json(true)
      case 'ingest_chrome_source': return Response.json(params.p_handle)
      case 'ingest_localities': return Response.json(params.p_city === 'bengaluru' ? [
        { id: 'hsr-layout', name: 'HSR Layout', lng: 77.64, lat: 12.91, aliases: [] },
        { id: 'mg-road', name: 'MG Road', lng: 77.61, lat: 12.98, aliases: [] },
        { id: 'kalyan-nagar', name: 'Kalyan Nagar', lng: 77.64, lat: 13.02, aliases: [] },
        { id: 'indiranagar', name: 'Indiranagar', lng: 77.64, lat: 12.97, aliases: ['Indira Nagar'] },
      ] : params.p_city === 'hyderabad' ? [
        { id: 'gachibowli', name: 'Gachibowli', lng: 78.35, lat: 17.44, aliases: [] },
        { id: 'secunderabad', name: 'Secunderabad', lng: 78.51, lat: 17.44, aliases: [] },
        { id: 'financial-district', name: 'Financial District', lng: 78.34, lat: 17.42, aliases: [] },
        // Keep the original seed aliases here to exercise the guard against collisions.
        { id: 'chandanagar', name: 'Chandanagar', lng: 78.32, lat: 17.49, aliases: ['Chandan Nagar'] },
        { id: 'rajendranagar', name: 'Rajendranagar', lng: 78.40, lat: 17.32, aliases: ['Rajendra Nagar'] },
        { id: 'lingampally', name: 'Lingampally', lng: 78.32, lat: 17.49, aliases: ['BHEL'] },
      ] : params.p_city === 'mumbai' ? [
        { id: 'powai', name: 'Powai', lng: 72.91, lat: 19.12, aliases: [] },
      ] : params.p_city === 'chennai' ? [
        { id: 'adyar', name: 'Adyar', lng: 80.25, lat: 13.01, aliases: [] },
        { id: 'chennai-omr', name: omrName, lng: 80.24, lat: 12.95, aliases: omrAliases },
      ] : params.p_city === 'delhi_ncr' ? [
        { id: 'saket', name: 'Saket', lng: 77.21, lat: 28.52, aliases: [] },
        { id: 'noida', name: 'Noida', lng: 77.35, lat: 28.56, aliases: [] },
        { id: 'gurugram', name: 'Gurugram', lng: 77.04, lat: 28.47, aliases: ['Gurgaon'] },
      ] : [
        { id: 'kharadi', name: 'Kharadi', lng: 73.94, lat: 18.55, aliases: [] },
        { id: 'aundh', name: 'Aundh', lng: 73.81, lat: 18.56, aliases: [] },
        { id: 'viman-nagar', name: 'Viman Nagar', lng: 73.91, lat: 18.57, aliases: [] },
        { id: 'camp', name: 'Camp', lng: 73.88, lat: 18.52, aliases: [] },
      ])
      case 'ingest_check_item': return checkItem?.(params.p_external_id) ?? Response.json(duplicateCheck ??
        { duplicate: false, reason: 'external_id', phone_clusters_30d: 0 })
      case 'ingest_heal_chrome_link': return Response.json(healed)
      case 'ingest_reserve_budget': return reserve?.() ?? Response.json(true)
      case 'ingest_save_item': return Response.json({
        id: 'item', stage: params.p_item.stage,
        held: params.p_item.stage === 'queued' && params.p_item.flags.includes('source_link_missing') &&
          ['fb_chrome_pune', 'fb_chrome_bengaluru'].includes(params.p_item.source_id),
      })
      case 'ingest_auto_publish': return Response.json({ state: 'approved', listing_id: listingId })
      case 'upsert_ingested_buddy': return Response.json(null)
      case 'attach_ingested_photo': return Response.json({ attached: photoFailure !== 'attach' })
      default: throw new Error(String(name))
    }
  })
  const providerFetch = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    if (url.startsWith('https://opencode.ai/')) return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '{"phone":"9876543210"' } }],
      usage: { prompt_tokens: 32, completion_tokens: 8 },
    })
    if ((roomScores.has(url) || [gateUrl, flyerUrl, duplicateUrl].includes(url)) && photoFailure !== 'download') {
      candidateUrl = url
      const image = jpeg.slice()
      image[100] = [secondRoomUrl, thirdRoomUrl, gateUrl, flyerUrl].indexOf(url) + 1
      return new Response(image, { headers: { 'Content-Type': 'image/jpeg' } })
    }
    const imageModeration = url.endsWith('/moderations') && Array.isArray(JSON.parse(String(init?.body)).input)
    if (!photoRateLimited && ((rateLimitPhoto === 'moderation' && imageModeration) ||
      (rateLimitPhoto === 'scoring' && url.endsWith('/chat/completions')))) {
      photoRateLimited = true
      return new Response(null, { status: 429 })
    }
    if (url.endsWith('/chat/completions')) return Response.json({ choices: [{ message: {
      content: JSON.stringify({
        is_real_room: roomScores.has(candidateUrl), is_property_photo: candidateUrl !== flyerUrl,
        is_flyer_or_screenshot: candidateUrl === flyerUrl, quality_score: photoFailure === 'quality' ? 2 : roomScores.get(candidateUrl) ?? 4,
        subject: candidateUrl === gateUrl ? 'society main gate' : 'room',
      }),
    } }] })
    if (url.endsWith('/moderations')) return Response.json({ results: [{ flagged: false, categories: {} }] })
    if (url.endsWith('/responses')) {
      if (extractionResponse) return extractionResponse()
      const body = String(init?.body)
      const rent = extractedRent ?? Number(body.match(/Rent (\d+)/)?.[1])
      const isPg = /\bGirls PG\b/i.test(body)
      const extraction = {
        post_intent: wanted || body.includes('Looking for a 1 BHK') ? 'wanted_seeker' : 'rent_offer', category: isPg ? 'pg' : 'flat', locality: null,
        rent_basis: isPg ? 'bed' : 'flat',
        title: null, city: 'Pune', society: null, phone: null,
        supporting_snippets: [], uncertainty: [], charge_evidence: [],
        charges: rent ? [{
          type: 'rent', state: 'amount', amount_inr: rent, due: 'monthly',
          multiplier_months: null, multiplier_basis: null, first_payment_at_signing: null,
        }] : [],
        household: {
          gender: null, furnishing: String(init?.body).includes('Fully furnished') ? 'furnished' : null, diet: null, vibe: null,
          no_smoking: null, no_alcohol: null, attached_washroom: null,
        },
      }
      return Response.json({ status: 'completed', output: [{ type: 'message', content: [
        { type: 'output_text', text: JSON.stringify(extraction) },
      ] }], usage: { input_tokens: 40, output_tokens: 20 } })
    }
    return new Response('Forbidden', { status: 403 })
  })
  const handler = createChromePushHandler({
    url: 'https://backend.example', serviceKey: 'service', phonePepper: 'pepper',
    invocationSecret: secret, backendFetch, providerFetch, autoPublish: true,
    openAIKey: withOpenAI ? 'key' : undefined, openCodeKey: malformedPrimary ? 'opencode' : undefined,
  })
  const post = (posts: unknown[], headers: Record<string, string> = { 'x-ingest-secret': secret }, city?: string) =>
    handler(new Request('https://edge.example', { method: 'POST', headers, body: JSON.stringify({ posts, city }) }))
  const drain = (limit?: number, headers: Record<string, string> = { 'x-ingest-secret': secret }) =>
    handler(new Request('https://edge.example', { method: 'POST', headers, body: JSON.stringify({ action: 'drain', limit }) }))
  return { handler, post, drain, backendFetch, providerFetch }
}

describe('chrome push', () => {
  const primaryDiagnostic = {
    reason: 'json_parse', provider: 'opencode', model: 'deepseek-v4.1-flash', finish_reason: 'stop',
  }

  it('recovers a capture once with strict OpenAI and skips the retry for the same normalized text', async () => {
    const { post, drain, backendFetch, providerFetch } = setup({ malformedPrimary: true })
    const readSaves = () => backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_save_item'))
      .map(([, init]) => JSON.parse(String(init?.body)).p_item)
    await post([{ ...facebookOffer, postedAt: now() }])
    expect(await (await drain()).json()).toMatchObject({ published: 1, errors: 0 })
    expect(readSaves()[0]).toMatchObject({ stage: 'queued', rent_inr: 23000, usage: {
      total_tokens: 100, extraction_diagnostic: primaryDiagnostic,
      openai_retry_attempted: true, openai_retry_succeeded: true,
    } })
    await post([{ ...facebookOffer, url: facebookOffer.url.replace('123', '124'),
      text: facebookOffer.text.toUpperCase() + '!', postedAt: now() }])
    expect(await (await drain()).json()).toMatchObject({ errors: 1 })
    expect(readSaves()[1]).toMatchObject({ stage: 'failed', flags: ['extraction_unusable'], usage: {
      total_tokens: 40, extraction_diagnostic: primaryDiagnostic, openai_retry_attempted: false,
    } })
    expect(readSaves()[1].norm_text).toBe(readSaves()[0].norm_text)
    expect(readSaves()[1].usage).not.toHaveProperty('openai_retry_succeeded')
    const openAI = providerFetch.mock.calls.filter(([url]) => String(url).endsWith('/responses'))
    expect(openAI).toHaveLength(1)
    expect(JSON.parse(String(openAI[0]?.[1]?.body)).text.format).toMatchObject({ type: 'json_schema', strict: true })
    const reservations = backendFetch.mock.calls.filter(([url, init]) => String(url).endsWith('/ingest_reserve_budget') &&
      JSON.parse(String(init?.body)).p_scope === 'ingest_llm')
    expect(reservations).toHaveLength(3)
  })

  it.each([
    ['unconfigured', false, undefined, undefined],
    ['malformed', true, () => Response.json({ status: 'completed', output: [], private: 'private source' }),
      { reason: 'empty_content', provider: 'openai', model: 'gpt-6-luna', finish_reason: 'completed' }],
    ['HTTP failure', true, () => new Response('private source', { status: 503 }), { reason: 'http_error', status: 503 }],
    ['transport failure', true, () => { throw new DOMException('private source', 'TimeoutError') },
      { reason: 'transport_error', transport: 'TimeoutError' }],
  ] as const)('persists extraction diagnostics when OpenAI is %s', async (label, withOpenAI, extractionResponse, retryDiagnostic) => {
    const { post, drain, backendFetch, providerFetch } = setup({ malformedPrimary: true, withOpenAI, extractionResponse })
    await post([{ ...facebookOffer, text: `${facebookOffer.text} Fixture ${label}`, postedAt: now() }])
    expect(await (await drain()).json()).toMatchObject({ errors: 1, deferred: 0 })
    const save = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/ingest_save_item'))
    const item = JSON.parse(String(save?.[1]?.body)).p_item
    expect(item).toMatchObject({ stage: 'failed', flags: ['extraction_unusable'] })
    expect(item.usage).toEqual({ total_tokens: 40, extraction_diagnostic: primaryDiagnostic,
      openai_retry_attempted: withOpenAI,
      ...(retryDiagnostic && { openai_retry_succeeded: false, openai_retry_diagnostic: retryDiagnostic }),
    })
    expect(providerFetch).toHaveBeenCalledTimes(withOpenAI ? 2 : 1)
  })

  it.each([429, 503, null, 200])('defers a temporary OpenAI failure (%s) with diagnostic context', async status => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { post, drain, backendFetch } = setup({ extractionResponse: () => {
        if (status === null) throw new DOMException('Timed out', 'TimeoutError')
        if (status === 200) return new Response(new ReadableStream({
          start(controller) { controller.error(new DOMException('Timed out', 'TimeoutError')) },
        }))
        return Response.json({ error: { code: 'fixture_code', type: 'fixture_type' } }, { status })
      } })
      await post([{ ...facebookOffer, postedAt: now() }])
      expect(await (await drain()).json()).toMatchObject({ deferred: 1, errors: 0 })
      const finish = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/finish_chrome_push_item'))
      expect(JSON.parse(String(finish?.[1]?.body))).toMatchObject({
        p_state: 'provider_deferred', p_attempt: 1,
        p_error: expect.stringContaining(status === null ? 'TimeoutError' : `HTTP ${status}`),
      })
      expect(warn).toHaveBeenCalledWith('Ingest extraction request failed', expect.objectContaining(
        status === null || status === 200 ? { status: status ?? undefined, transport: 'TimeoutError' }
          : { status, code: 'fixture_code', type: 'fixture_type' },
      ))
    } finally {
      warn.mockRestore()
    }
  })

  it('identifies the failing RPC in the retry diagnostic', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { post, drain, backendFetch } = setup({ checkItem: async () => new Response(null, { status: 504 }) })
      await post([facebookOffer])
      expect(await (await drain()).json()).toMatchObject({ errors: 1 })
      const finish = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/finish_chrome_push_item'))
      expect(JSON.parse(String(finish?.[1]?.body))).toMatchObject({
        p_state: 'pending', p_error: 'Ingest item processing failed: ingest_check_item failed (HTTP 504)',
      })
      expect(warn).toHaveBeenCalledWith('Ingest item processing failed', expect.objectContaining({
        error: 'ingest_check_item failed (HTTP 504)',
      }))
    } finally {
      warn.mockRestore()
    }
  })

  it.each([429, 503])('pauses the drain on HTTP %i with daily reservations still available', async status => {
    const pendingChecks = latch()
    const outageDeferred = latch()
    const reserve = vi.fn(async () => Response.json(true))
    const { post, drain, backendFetch, providerFetch } = setup({
      reserve,
      checkItem: async id => {
        if (id !== '500') await pendingChecks.promise
        return Response.json({ duplicate: false, phone_clusters_30d: 0 })
      },
      extractionResponse: () => new Response(null, { status }),
    })
    const backend = backendFetch.getMockImplementation()!
    backendFetch.mockImplementation((input, init) => {
      if (String(input).endsWith('/finish_chrome_push_item') &&
        JSON.parse(String(init?.body)).p_state === 'provider_deferred') outageDeferred.resolve()
      return backend(input, init)
    })
    await post(Array.from({ length: 8 }, (_, i) => ({
      ...facebookOffer, url: 'https://www.facebook.com/groups/pune/posts/' + (500 + i), postedAt: now(),
    })))
    const response = drain()
    await outageDeferred.promise
    pendingChecks.resolve()
    expect(await (await response).json()).toMatchObject({ drained: 8, deferred: 8, errors: 0 })
    expect(reserve).toHaveBeenCalledTimes(1)
    expect(providerFetch).toHaveBeenCalledTimes(1)
    const finishes = backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/finish_chrome_push_item'))
      .map(([, init]) => JSON.parse(String(init?.body)))
    expect(finishes).toHaveLength(8)
    expect(finishes).toEqual(expect.arrayContaining([
      expect.objectContaining({ p_id: 'inbox-0', p_state: 'provider_deferred' }),
      ...Array.from({ length: 7 }, (_, i) => expect.objectContaining({
        p_id: 'inbox-' + (i + 1), p_state: 'released', p_error: null,
      })),
    ]))
    const checks = backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_check_item'))
    expect(checks).toHaveLength(6)
  })

  it('keeps an OpenAI client error on the normal attempt schedule', async () => {
    const { post, drain, backendFetch } = setup({ extractionResponse: () =>
      Response.json({ error: { code: 'invalid_api_key' } }, { status: 401 }),
    })
    await post([{ ...facebookOffer, postedAt: now() }])
    expect(await (await drain()).json()).toMatchObject({ deferred: 0, errors: 1 })
    const finish = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/finish_chrome_push_item'))
    expect(JSON.parse(String(finish?.[1]?.body))).toMatchObject({
      p_state: 'pending', p_error: expect.stringContaining('HTTP 401'),
    })
  })

  it.each([
    ['Looking for a flatmate. Furnished room available in my 2 BHK in Kharadi. Rent 23000', 'queued'],
    ['Replacement needed for an available room in Kharadi. Rent 23000', 'queued'],
    ['Looking for a flatmate to find a 2 BHK flat together in Kharadi. Budget 23000', 'rejected_intent'],
  ])('requires offer evidence and sends overrides to curator review for %s', async (text, stage) => {
    const { post, drain, backendFetch } = setup({ wanted: true, extractedRent: 23000 })
    await post([{ ...facebookOffer, text, postedAt: now() }])
    await drain()
    const save = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/ingest_save_item'))
    expect(JSON.parse(String(save?.[1]?.body)).p_item).toMatchObject({
      stage, flags: stage === 'queued' ? ['intent_overridden'] : [],
      ...(stage === 'queued' && { would_auto_publish: false, extraction: { post_intent: 'rent_offer' } }),
    })
    expect(backendFetch.mock.calls.some(([url]) => String(url).endsWith('/ingest_auto_publish'))).toBe(false)
  })

  it('reports a queued extraction with no Facebook permalink as held', async () => {
    const { post, drain, backendFetch } = setup()
    await post([{ ...offers[1], platform: 'facebook', url: '', postedAt: now() }])
    expect(await (await drain()).json()).toMatchObject({ held: 1, queued: 0, published: 0 })
    const save = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/ingest_save_item'))
    expect(JSON.parse(String(save?.[1]?.body)).p_item).toMatchObject({
      canonical_url: null, flags: ['source_link_missing'], would_auto_publish: false,
    })
    expect(backendFetch.mock.calls.some(([url]) => String(url).endsWith('/ingest_auto_publish'))).toBe(false)
  })

  it.each([
    { flags: [], stage: 'published', moderate: true },
    { flags: ['rent_unconfirmed'], stage: 'queued', moderate: false },
  ])('heals a Facebook duplicate and reports $stage after checking saved flags', async ({ flags, stage, moderate }) => {
    const { post, drain, backendFetch, providerFetch } = setup({
      duplicateCheck: { duplicate: true, reason: 'text_hash', phone_clusters_30d: 0,
        link_heal: { id: 'previous-item', stage: 'queued', flags, text: offers[1]!.text } },
      healed: { stage, listing_id: stage === 'published' ? listingId : null },
    })
    await post([{ ...offers[1], postedAt: now() }])

    expect(await (await drain()).json()).toMatchObject({ [stage]: 1, duplicate: 0, errors: 0 })
    const heal = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/ingest_heal_chrome_link'))
    expect(JSON.parse(String(heal?.[1]?.body)).p_item).toMatchObject({
      existing_id: 'previous-item', canonical_url: 'https://www.facebook.com/groups/pune/posts/123',
      external_id: '123', would_auto_publish: moderate,
    })
    expect(providerFetch.mock.calls.map(([url]) => String(url).split('/').at(-1)))
      .toEqual(moderate ? ['moderations'] : [])
    expect(backendFetch.mock.calls.some(([url]) => String(url).endsWith('/ingest_save_item'))).toBe(false)
  })

  it('leaves existing linked Facebook duplicates alone', async () => {
    const { post, drain, backendFetch, providerFetch } = setup({
      duplicateCheck: { duplicate: true, reason: 'external_id', phone_clusters_30d: 0 },
    })
    await post([{ ...offers[1], postedAt: now() }])

    expect(await (await drain()).json()).toMatchObject({ published: 0, duplicate: 1, errors: 0 })
    expect(backendFetch.mock.calls.some(([url]) => /ingest_(heal_chrome_link|save_item)$/.test(String(url)))).toBe(false)
    expect(providerFetch).not.toHaveBeenCalled()
  })

  it('publishes a detailed unpriced PG and separates sparse PGs from missed rent amounts', async () => {
    const { post, drain, backendFetch } = setup()
    const detailed = 'SWAMI GIRLS PG. Admissions Open. Address: Second Floor, 12 Lake Road, Viman Nagar, Pune. ' +
      'https://maps.app.goo.gl/SwamiGirlsPgFixture Contact 9876543210.'
    await post([
      { ...offers[0], postedAt: now(), text: detailed },
      { ...offers[1], postedAt: now(), text: 'Girls PG available in Viman Nagar' },
      { ...offers[2], postedAt: now(), text: detailed + ' Rent \u20b98,500.' },
    ])

    expect(await (await drain()).json()).toMatchObject({ published: 1, queued: 1, skipped: 1, errors: 0 })
    const saved = Object.fromEntries(backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_save_item'))
      .map(([, init]) => {
        const item = JSON.parse(String(init?.body)).p_item
        return [item.external_id, item]
      }))
    const { ab12: rich, '123': sparse, 'abc:12': missed } = saved
    expect(rich).toMatchObject({
      category: 'pg', flags: ['rent_on_request'], would_auto_publish: true, rent_inr: null,
      extraction: { pg_sharing: null, household: { furnishing: null } },
    })
    expect(rich.extraction.richness_score).toBeGreaterThanOrEqual(7)
    expect(sparse).toMatchObject({
      stage: 'extracted', category: 'pg', flags: ['low_detail_no_rent'], would_auto_publish: false, rent_inr: null,
    })
    expect(missed).toMatchObject({
      stage: 'queued', category: 'pg', flags: ['rent_unconfirmed'], would_auto_publish: false, rent_inr: null,
    })
    expect(sparse).not.toHaveProperty('preview')
    expect(missed.extraction.richness_score).toBeGreaterThanOrEqual(7)
  })

  it('publishes a detailed unpriced listing and separates sparse posts from missed rent amounts', async () => {
    const { post, drain, backendFetch, providerFetch } = setup()
    const detailed = 'Fully furnished 1BHK flat for rent in Aundh, near the fire station. Direct owner, no brokers. ' +
      'Available from 2027-01-01 for a working couple. Wardrobe, cupboard, fridge, washing machine, AC, geyser, sofa and bed. ' +
      'The bedroom faces the courtyard and the kitchen has a separate utility area. DM for rent or call 9876543210.'
    await post([
      { ...offers[0], postedAt: now(), text: detailed },
      { ...offers[1], postedAt: now(), text: '1 bhk for rent in viman nagar' },
      { ...offers[2], postedAt: now(), text: detailed + ' Rent: ₹18,000.' },
    ])

    expect(await (await drain()).json()).toMatchObject({ published: 1, queued: 1, skipped: 1, errors: 0 })
    const saved = Object.fromEntries(backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_save_item'))
      .map(([, init]) => {
        const item = JSON.parse(String(init?.body)).p_item
        return [item.external_id, item]
      }))
    const { ab12: rich, '123': sparse, 'abc:12': missed } = saved
    expect(rich).toMatchObject({
      flags: ['rent_on_request'], would_auto_publish: true, rent_inr: null, preview: { charges: [] },
      extraction: { amenity_count: 7 },
    })
    expect(rich.extraction.richness_score).toBeGreaterThanOrEqual(12)
    expect(sparse).toMatchObject({ stage: 'extracted', flags: ['low_detail_no_rent'], would_auto_publish: false })
    expect(sparse).not.toHaveProperty('preview')
    expect(sparse.extraction.richness_score).toBeLessThanOrEqual(3)
    expect(missed).toMatchObject({ stage: 'queued', flags: ['rent_unconfirmed'], would_auto_publish: false, rent_inr: null })
    expect(missed.extraction.richness_score).toBeGreaterThanOrEqual(12)
    expect(providerFetch.mock.calls.filter(([url]) => String(url).endsWith('/moderations'))).toHaveLength(1)
  })

  it('queues an extracted rent amount that the source does not confirm', async () => {
    const { post, drain, backendFetch } = setup({ extractedRent: 18000 })
    await post([{ ...offers[0], postedAt: now(), text: '1 bhk for rent in viman nagar' }])

    expect(await (await drain()).json()).toMatchObject({ published: 0, queued: 1, errors: 0 })
    const saved = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/ingest_save_item'))
    expect(JSON.parse(String(saved?.[1]?.body)).p_item).toMatchObject({
      stage: 'queued', flags: ['rent_unconfirmed'], would_auto_publish: false,
    })
  })

  it.each([
    { postCity: 'bengaluru', suffix: 'bengaluru' },
    { postCity: 'bangalore', suffix: 'bengaluru' },
    { postCity: ' Bangalore ', suffix: 'bengaluru' },
    { postCity: 'pune', suffix: 'pune' },
    { postCity: undefined, suffix: 'pune' },
    { batchCity: 'bangalore', suffix: 'bengaluru' },
    { postCity: 'pune', batchCity: 'bengaluru', suffix: 'pune' },
  ])('routes post city $postCity and batch city $batchCity to the $suffix sources', async ({ postCity, batchCity, suffix }) => {
    const { post, backendFetch } = setup()
    expect((await post(offers.map(offer => ({ ...offer, city: postCity })), undefined, batchCity)).status).toBe(202)
    const { p_items } = JSON.parse(String(backendFetch.mock.calls[0]?.[1]?.body))
    expect(p_items.map((item: { source_handle: string }) => item.source_handle))
      .toEqual([suffix === 'bengaluru' ? 'reddit_chrome_bengaluru' : 'PuneClassifieds', 'fb_chrome_' + suffix, 'wa_channel_' + suffix])
  })

  it.each([
    ['bengaluru', 'BangaloreRentals', 'reddit_chrome_bengaluru', 'HSR Layout', 'hsr-layout'],
    ['bengaluru', 'flatmatesinbangalore', 'reddit_chrome_bengaluru', 'HSR Layout', 'hsr-layout'],
    ['bengaluru', 'bengaluru', 'reddit_chrome_bengaluru', 'HSR Layout', 'hsr-layout'],
    ['bengaluru', 'bangalore', 'reddit_chrome_bengaluru', 'HSR Layout', 'hsr-layout'],
    ['pune', 'PuneFlat_Flatmates', 'PuneFlat_Flatmates', 'Kharadi', 'kharadi'],
    ['pune', 'PuneClassifieds', 'PuneClassifieds', 'Kharadi', 'kharadi'],
    ['pune', 'PuneHousing', 'reddit_chrome_pune', 'Kharadi', 'kharadi'],
  ])('enqueues and publishes a %s Reddit capture from r/%s', async (city, subreddit, handle, area, localityId) => {
    const { post, drain, backendFetch } = setup()
    const channelKey = subreddit.toLowerCase()
    const canonicalUrl = `https://www.reddit.com/r/${channelKey}/comments/ab12`
    const rpc = (name: string) => {
      const call = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/' + name))
      return JSON.parse(String(call?.[1]?.body))
    }
    const response = await post([{
      city, url: `https://old.reddit.com/r/${subreddit}/comments/AB12/flat/?ref=feed`,
      group: `r/${subreddit}`, groupLabel: subreddit, postedAt: now(),
      text: `2 BHK flat for rent in ${area}. Rent 22000`,
    }])
    expect(await response.json()).toMatchObject({ enqueued: 1, errors: 0 })
    expect(rpc('enqueue_chrome_push_batch').p_items).toMatchObject([{
      source_handle: handle, platform: 'reddit', channel_key: channelKey, channel_label: subreddit,
      canonical_url: canonicalUrl, external_id: 'ab12',
    }])
    expect(await (await drain()).json()).toMatchObject({ published: 1, errors: 0 })
    expect(rpc('ingest_chrome_source')).toEqual({ p_handle: handle })
    expect(rpc('ingest_save_item').p_item).toMatchObject({
      source_id: handle, locality_id: localityId, canonical_url: canonicalUrl, external_id: 'ab12',
    })
  })

  it('rejects malformed and missing subreddit names, including an overlong URL subreddit', async () => {
    const { post, backendFetch } = setup()
    const boundary = 'x'.repeat(64)
    const posts = [undefined, '', 'r/', 'two-words', 'r/escape/path', 'Kelvin', boundary + 'x', boundary]
      .map(group => ({ text: redditOffer.text, platform: 'reddit', postId: 't3_ab12', group }))
    const response = await post([...posts, { ...offers[0], url: `https://www.reddit.com/r/${boundary}x/comments/ab12` }])
    expect(await response.json()).toMatchObject({ received: 9, enqueued: 1, errors: 8 })
    expect(JSON.parse(String(backendFetch.mock.calls[0]?.[1]?.body)).p_items).toMatchObject([{
      source_handle: 'reddit_chrome_pune', channel_key: boundary, external_id: 'ab12',
    }])
  })

  it('drains a mixed batch against the localities, bounds and labels of each city', async () => {
    const { post, drain, backendFetch } = setup()
    const inHsr = '2 BHK flat for rent in HSR Layout. Rent 32000'
    await post([
      { ...offers[1], city: 'pune', postedAt: now() },
      { ...offers[1], city: 'bengaluru', url: 'https://www.facebook.com/groups/blr/posts/777', text: inHsr, postedAt: now() },
      { ...offers[2], city: 'bangalore', url: 'https://whatsapp.com/channel/blr/9', text: inHsr + ' onwards', postedAt: now() },
      { ...offers[1], city: 'pune', url: 'https://www.facebook.com/groups/pune/posts/778', text: inHsr + ' today', postedAt: now() },
      { ...offers[1], city: 'bengaluru', url: 'https://www.facebook.com/groups/blr/posts/779',
        text: 'Looking for a 1 BHK flat for rent in HSR Layout', postedAt: now() },
      { ...offers[1], city: 'pune', url: 'https://www.facebook.com/groups/pune/posts/780',
        text: 'Looking for a 1 BHK flat for rent in Kharadi', postedAt: now() },
    ])
    expect(await (await drain()).json()).toMatchObject({ drained: 6, published: 3, skipped: 3, errors: 0 })

    const bodies = (name: string) => backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/' + name))
      .map(([, init]) => JSON.parse(String(init?.body)))
    expect(bodies('ingest_localities').map(body => body.p_city).sort()).toEqual(['bengaluru', 'chennai', 'delhi_ncr', 'hyderabad', 'mumbai', 'pune'])
    const saved = Object.fromEntries(bodies('ingest_save_item').map(({ p_item }) => [p_item.external_id, p_item]))
    expect(saved['123']).toMatchObject({ source_id: 'fb_chrome_pune', locality_id: 'kharadi' })
    expect(saved['777']).toMatchObject({ source_id: 'fb_chrome_bengaluru', locality_id: 'hsr-layout' })
    expect(saved['blr:9']).toMatchObject({ source_id: 'wa_channel_bengaluru', locality_id: 'hsr-layout' })
    expect(saved['778']).toMatchObject({ source_id: 'fb_chrome_pune', stage: 'skipped_prefilter', flags: ['wrong_city'] })
    // A pin resolved without the source city would be clamped to the Pune bounds.
    for (const id of ['777', 'blr:9']) {
      expect(saved[id].point[0]).toBeCloseTo(77.64, 1)
      expect(saved[id].point[1]).toBeCloseTo(12.91, 1)
    }
    expect(bodies('upsert_ingested_buddy').map(({ p_input }) => p_input)
      .sort((a, b) => a.city_slug.localeCompare(b.city_slug)))
      .toMatchObject([
        { city_slug: 'bengaluru', seeker_mode: 'room_seeker', preferred_areas: ['HSR Layout'] },
        { city_slug: 'pune', seeker_mode: 'room_seeker', preferred_areas: ['Kharadi'] },
      ])
  })

  it.each([
    ['hyderabad', 'HYD', 'Hyderabad', 'Gachibowli', 'gachibowli'],
    ['mumbai', 'Bombay', 'Navi Mumbai', 'Powai', 'powai'],
    ['chennai', 'Madras', ' Chennai ', 'Adyar', 'adyar'],
    ['delhi_ncr', 'Delhi-NCR', 'Gurugram', 'Saket', 'saket'],
  ])('routes all three capture platforms through the %s locality catalog', async (city, alias, defaultCity, area, locality) => {
    const { post, drain, backendFetch } = setup()
    const text = '2 BHK flat for rent in ' + area + '. Rent 22000'
    const response = await post([
      { url: 'https://www.facebook.com/groups/hyd/posts/890', city: alias, postedAt: now(), text },
      { url: 'https://whatsapp.com/channel/hyd/9', postedAt: now(), text },
      { url: 'https://www.reddit.com/r/hyderabadrentals/comments/ab12', postedAt: now(), text },
    ], undefined, defaultCity)
    expect(await response.json()).toMatchObject({ enqueued: 3, errors: 0 })
    expect(await (await drain()).json()).toMatchObject({ published: 3, errors: 0 })
    const saved = backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_save_item'))
      .map(([, init]) => JSON.parse(String(init?.body)).p_item)
    expect(saved.map(item => item.source_id).sort()).toEqual(['fb_chrome_', 'reddit_chrome_', 'wa_channel_'].map(prefix => prefix + city))
    expect(saved.every(item => item.locality_id === locality)).toBe(true)
  })

  it.each([
    ['mumbai', facebookOffer.url, 'fb_chrome_mumbai', '2 BHK flat for rent in Adyar. Rent 22000'],
    ['chennai', redditOffer.url, 'reddit_chrome_chennai', 'Moving from Madras to Thane. 2 BHK for rent in Powai'],
    ['delhi_ncr', facebookOffer.url, 'fb_chrome_delhi_ncr', 'Moving from Gurgaon. 2 BHK for rent in Kharadi'],
    ['pune', facebookOffer.url, 'fb_chrome_pune', '2 BHK flat for rent in NCR. Rent 22000'],
    ['hyderabad', facebookOffer.url, 'fb_chrome_hyderabad', 'Moving from HYD. 2 BHK for rent in HSR Layout'],
    ['hyderabad', facebookOffer.url, 'fb_chrome_hyderabad', 'Moving from HYD to BLR, 1BHK in HSR Layout'],
    ['pune', facebookOffer.url, 'fb_chrome_pune', 'Moving from HYD to BLR, 1BHK in HSR Layout'],
    ['hyderabad', redditOffer.url, 'reddit_chrome_hyderabad', '2 BHK flat for rent in Kharadi. Rent 22000'],
    ['pune', facebookOffer.url, 'fb_chrome_pune', '2 BHK flat for rent in Secunderabad. Rent 22000'],
    ['bengaluru', facebookOffer.url, 'fb_chrome_bengaluru', '2 BHK flat for rent in Gachibowli. Rent 22000'],
    ['pune', facebookOffer.url, 'fb_chrome_pune', '2 BHK flat for rent in BLR. Rent 22000'],
    ['bengaluru', facebookOffer.url, 'fb_chrome_bengaluru', '2 BHK flat for rent in PCMC. Rent 22000'],
    ['bengaluru', facebookOffer.url, 'fb_chrome_bengaluru', '2 BHK flat for rent in Kharadi. Rent 22000'],
    ['bengaluru', facebookOffer.url, 'fb_chrome_bengaluru', '2 BHK flat for rent on OMR Road. Rent 22000'],
    ['pune', facebookOffer.url, 'fb_chrome_pune', 'Moving from Pune to Bangalore. 1 room for rent in HSR Layout. Rent 22000'],
    ['bengaluru', redditOffer.url, 'reddit_chrome_bengaluru', '2 BHK flat for rent in Kharadi. Rent 22000'],
    ['pune', 'https://www.reddit.com/r/bangalorerentals/comments/ab12', 'reddit_chrome_pune',
      '2 BHK flat for rent in HSR Layout. Rent 22000'],
  ])('rejects a wrong-city post captured as %s from %s (%s): %s', async (city, url, handle, text) => {
    const { post, drain, backendFetch, providerFetch } = setup({
      duplicateCheck: { duplicate: true, phone_clusters_30d: 0, link_heal: { id: 'earlier-item' } },
      healed: { stage: 'published', listing_id: listingId },
    })
    await post([{ url, text, city, postedAt: now() }])
    expect(await (await drain()).json()).toMatchObject({ skipped: 1, published: 0, queued: 0, errors: 0 })
    const saved = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/ingest_save_item'))
    expect(JSON.parse(String(saved?.[1]?.body)).p_item).toMatchObject({
      source_id: handle, stage: 'skipped_prefilter', flags: ['wrong_city'], would_auto_publish: false,
      canonical_url: null, text_hash: null, norm_text: null,
    })
    expect(backendFetch.mock.calls.some(([url]) => /\/(ingest_auto_publish|ingest_heal_chrome_link)$/.test(String(url)))).toBe(false)
    expect(providerFetch).not.toHaveBeenCalled()
  })

  it.each([
    ['mumbai', 'Owners live in Chennai. 2BHK for rent in Powai'],
    ['chennai', '2BHK for rent in Madras near Powai Road'],
    ['delhi_ncr', 'Moving from Bengaluru. 2BHK for rent in Gurgaon'],
    ['delhi_ncr', '2BHK for rent in Greater Noida near MG Road'],
    ['pune', '2BHK in Chandan Nagar Pune'],
    ['pune', 'flat Rajendra Nagar Pune'],
    ['pune', '2BHK near Financial District Pune'],
    ['bengaluru', 'flat near BHEL Mysore Road Bangalore'],
    ['hyderabad', '2BHK for rent in Secunderabad near MG Road'],
    ['hyderabad', 'room in Camp area secunderabad'],
    ['hyderabad', '2 BHK for rent in Kalyan Nagar, Hyderabad'],
    ['hyderabad', 'flat in Indira Nagar hyderabad'],
    ['hyderabad', 'Owners live in Pune. 2BHK for rent in Secunderabad near MG Road'],
    ['bengaluru', 'near Old Madras Road'],
    ['bengaluru', 'on OMR near Tin Factory'],
    ['bengaluru', 'near Delhi Public School'],
    ['hyderabad', 'near Old Mumbai Highway'],
    ['pune', 'near Mumbai highway'],
    ['pune', 'near Delhi Public School'],
  ])('passes the %s capture city guard: %s', async (city, text) => {
    const { post, drain, backendFetch } = setup()
    await post([{ ...facebookOffer, text, city, postedAt: now() }])
    expect(await (await drain()).json()).toMatchObject({ drained: 1, errors: 0 })
    const saved = backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_save_item'))
      .map(([, init]) => JSON.parse(String(init?.body)).p_item)
    expect(saved).not.toContainEqual(expect.objectContaining({ flags: expect.arrayContaining(['wrong_city']) }))
    // Posts without rental intent still pass the city guard and reach deduplication.
    expect(backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_check_item'))).toHaveLength(1)
  })

  it.each([
    ['bengaluru', 'Moving from Pune to Bangalore. 1 room for rent in HSR Layout. Rent 22000'],
    ['pune', 'Owners live in Bengaluru. 2 BHK flat for rent in Kharadi. Rent 22000'],
    ['bengaluru', '2 BHK flat for rent in HSR Layout, BLR. Rent 22000'],
    ['pune', '2 BHK flat for rent in Kharadi, Pune. Rent 22000'],
  ])('preserves capture and publication for a confirmed %s locality', async (city, text) => {
    const { post, drain, backendFetch } = setup()
    await post([{ ...offers[1], text, city, postedAt: now() }])
    expect(await (await drain()).json()).toMatchObject({ skipped: 0, published: 1, errors: 0 })
    expect(backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_auto_publish'))).toHaveLength(1)
  })

  it('holds a linkless Bengaluru Facebook capture', async () => {
    const { post, drain } = setup()
    await post([{ platform: 'facebook', city: 'bengaluru', text: '2 BHK flat for rent in HSR Layout. Rent 32000', postedAt: now() }])
    expect(await (await drain()).json()).toMatchObject({ held: 1, queued: 0, published: 0, errors: 0 })
  })

  it('requires all city locality lists and retries a failed lookup for later items', async () => {
    const { post, drain, backendFetch } = setup()
    const backend = backendFetch.getMockImplementation()!
    let failed = false
    backendFetch.mockImplementation(async (input, init) => {
      if (!failed && String(input).endsWith('/ingest_localities') && String(init?.body).includes('bengaluru')) {
        failed = true
        return new Response(null, { status: 503 })
      }
      return backend(input, init)
    })
    await post([
      { ...offers[1], postedAt: now() },
      ...Array.from({ length: 7 }, (_, i) => ({ ...offers[1], city: 'bengaluru', postedAt: now(),
        url: 'https://www.facebook.com/groups/blr/posts/' + (800 + i), text: '2 BHK flat for rent in HSR Layout. Rent 32000' })),
      { ...offers[1], url: 'https://www.facebook.com/groups/pune/posts/899', postedAt: now() },
    ])
    // The six concurrent slots share the failed lookup. The remaining items load it again.
    expect(await (await drain()).json()).toMatchObject({ drained: 9, published: 3, errors: 6 })
    const saved = backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_save_item'))
      .map(([, init]) => JSON.parse(String(init?.body)).p_item.external_id)
    expect(saved.sort()).toEqual(['805', '806', '899'])
  })

  it('allows preflight without credentials and rejects an invalid secret', async () => {
    const { handler, post, drain } = setup()
    const preflight = await handler(new Request('https://edge.example', { method: 'OPTIONS' }))
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*')
    expect(preflight.headers.get('access-control-allow-headers')).toContain('x-gjh-secret')
    expect((await post([], { 'x-ingest-secret': 'x'.repeat(32) })).status).toBe(401)
    expect((await drain(15, {})).status).toBe(401)
  })

  it('accepts up to 200 posts, counts invalid posts and duplicates, and only calls the enqueue RPC', async () => {
    const { post, backendFetch, providerFetch } = setup({ duplicates: 1 })
    const response = await post([...Array(198).fill(offers[0]), ...offers.slice(1, 2), null], { 'x-gjh-secret': secret })
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ accepted: true, received: 200, enqueued: 198, duplicate: 1, errors: 1 })
    expect(backendFetch).toHaveBeenCalledTimes(1)
    const [url, init] = backendFetch.mock.calls[0]!
    expect(url).toBe('https://backend.example/rest/v1/rpc/enqueue_chrome_push_batch')
    expect(JSON.parse(String(init?.body)).p_items[0]).toMatchObject({
      source_handle: 'PuneClassifieds', platform: 'reddit', external_id: 'ab12',
      canonical_url: 'https://www.reddit.com/r/puneclassifieds/comments/ab12', posted_at: null, photos: [],
    })
    expect(JSON.parse(String(init?.body)).p_meta).toEqual({
      received: 200, rejected: 1, platform: 'mixed', source_handle: 'mixed', sort: null,
    })
    expect(providerFetch).not.toHaveBeenCalled()
  })

  it('records a rejected-only capture with a known source and sort', async () => {
    const { post, backendFetch } = setup()
    const response = await post([{ platform: 'facebook', text: '', sort: 'CHRONOLOGICAL' }])
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ accepted: true, received: 1, enqueued: 0, duplicate: 0, errors: 1 })
    expect(JSON.parse(String(backendFetch.mock.calls[0]?.[1]?.body))).toEqual({
      p_items: [], p_meta: {
        received: 1, rejected: 1, platform: 'facebook', source_handle: 'fb_chrome_pune', sort: 'CHRONOLOGICAL',
      },
    })
  })

  it('drains dated rentals without probing source URLs and separates sparse Reddit posts from posts missing a date', async () => {
    const { post, drain, backendFetch, providerFetch } = setup()
    await post([
      ...offers.map(offer => ({ ...offer, postedAt: now() })),
      { ...offers[0], url: 'https://www.reddit.com/r/PuneClassifieds/comments/ab13/flat/', postedAt: now(),
        text: '2 BHK flat for rent in Kharadi' },
      { ...offers[0], url: 'https://www.reddit.com/r/PuneClassifieds/comments/ab14/flat/' },
    ])
    const response = await drain()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ drained: 5, published: 3, photos_attached: 0, queued: 1, held: 0, duplicate: 0, skipped: 1, errors: 0, deferred: 0 })
    expect(providerFetch.mock.calls.every(([url]) => new URL(String(url)).hostname === 'api.openai.com')).toBe(true)
    const bodies = backendFetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
    expect(bodies).toContainEqual({ p_limit: 15 })
    expect(bodies.filter(body => body.p_handle).map(body => body.p_handle))
      .toEqual(['PuneClassifieds', 'fb_chrome_pune', 'wa_channel_pune'])
    const saved = Object.fromEntries(bodies.filter(body => typeof body.p_item === 'object')
      .map(({ p_item }) => [p_item.external_id, p_item]))
    expect(saved.ab12).toMatchObject({
      canonical_url: 'https://www.reddit.com/r/puneclassifieds/comments/ab12',
      flags: [], would_auto_publish: true,
    })
    expect(saved.ab13).toMatchObject({ stage: 'extracted', flags: ['low_detail_no_rent'], would_auto_publish: false })
    expect(saved.ab14).toMatchObject({ posted_at: null, flags: ['date_unconfirmed'], preview: { posted_on: null } })
    expect(bodies.filter(body => body.p_id)).toEqual(expect.arrayContaining(
      Array.from({ length: 5 }, (_, index) => ({
        p_id: 'inbox-' + index, p_state: 'done', p_error: null, p_attempt: 1, p_claimed_at: '2026-12-22T12:00:00Z',
      })),
    ))
  })

  it('screens broker rentals and publishes only the one with confirmed rent', async () => {
    const { post, drain, backendFetch, providerFetch } = setup()
    const postedAt = now()
    await post([
      { ...offers[0], postedAt, text: offers[0]!.text + '. Brokerage applies.' },
      { ...offers[1], postedAt, text: '2 BHK flat for rent in Kharadi. Brokerage applies.' },
    ])

    expect(await (await drain()).json()).toMatchObject({ published: 1, queued: 0, skipped: 1, errors: 0 })
    const saved = backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_save_item'))
      .map(([, init]) => JSON.parse(String(init?.body)).p_item)
    expect(saved).toMatchObject([
      { flags: ['broker'], would_auto_publish: true, preview: { broker_hint: true } },
      { stage: 'extracted', flags: ['broker', 'low_detail_no_rent'], would_auto_publish: false },
    ])
    expect(providerFetch.mock.calls.filter(([url]) => String(url).endsWith('/moderations'))).toHaveLength(1)
    expect(backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_auto_publish'))).toHaveLength(1)
  })

  it('estimates only chronological Facebook dates and still screens broker posts', async () => {
    const { post, drain, backendFetch } = setup()
    const captured_at = new Date(Date.now() - 60_000).toISOString()
    await post(['CHRONOLOGICAL', 'CHRONOLOGICAL_LISTINGS', 'RECENT_ACTIVITY', ''].map((sort, i) => ({
      ...offers[1], url: 'https://www.facebook.com/groups/pune/posts/' + (900 + i),
      text: offers[1]!.text + ' Brokerage applies. Ref ' + i,
      captured_at, sort,
    })))

    expect(await (await drain()).json()).toMatchObject({ published: 2, queued: 2, errors: 0 })
    const saved = backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_save_item'))
      .map(([, init]) => JSON.parse(String(init?.body)).p_item)
      .sort((a, b) => a.external_id.localeCompare(b.external_id))
    expect(saved).toMatchObject([
      ...Array.from({ length: 2 }, () => ({
        posted_at: null, seen_at: captured_at, flags: ['broker', 'date_estimated'],
        would_auto_publish: true, preview: { posted_on: null },
      })),
      ...Array.from({ length: 2 }, () => ({
        posted_at: null, flags: ['broker', 'date_unconfirmed'], would_auto_publish: false,
      })),
    ])
  })

  it.each([
    ['https://m.facebook.com/groups/pune/permalink/pfbid0AbC/?ref=share', 'groups/pune', 'pfbid0AbC'],
    ['https://www.facebook.com/rentals/posts/pfbid0XyZ/?__tn__=fixture', 'rentals', 'pfbid0XyZ'],
    ['https://www.facebook.com/groups/pune/?multi_permalinks=456&ref=share', 'groups/pune', '456'],
  ])('normalizes and publishes a dated Facebook rental from %s', async (url, path, postId) => {
    const { post, drain, backendFetch } = setup()
    const postedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
    expect((await post([{ ...offers[1], url, postedAt }])).status).toBe(202)

    expect(await (await drain()).json()).toMatchObject({ published: 1, queued: 0, errors: 0 })
    const saved = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/ingest_save_item'))
    expect(JSON.parse(String(saved?.[1]?.body)).p_item).toMatchObject({
      external_id: postId,
      canonical_url: 'https://www.facebook.com/' + path + '/posts/' + postId,
      posted_at: postedAt,
      flags: [],
      would_auto_publish: true,
    })
  })

  it('publishes a clean 20-day-old post and flags a 35-day-old post', async () => {
    const { post, drain, backendFetch } = setup()
    const postedAt = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
    await post([
      { ...offers[0], postedAt: postedAt(20) },
      { ...offers[1], postedAt: postedAt(35) },
    ])

    const response = await drain()
    expect(await response.json()).toMatchObject({ published: 1, queued: 1 })
    const saved = backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_save_item'))
      .map(([, init]) => JSON.parse(String(init?.body)).p_item)
    expect(saved).toMatchObject([
      { flags: [], would_auto_publish: true },
      { flags: ['date_outside_publish_window'], would_auto_publish: false },
    ])
  })

  it('backfills R2 photos and returns a cursor that preserves timestamp precision', async () => {
    const seenAt = '2026-12-28T12:00:00.123456+00:00'
    const previousId = '00000000-0000-4000-8000-000000000002'
    const { providerFetch } = setup()
    const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input))
      if (url.hostname.endsWith('.r2.cloudflarestorage.com')) {
        expect(init?.method).toBe('PUT')
        return new Response(null, { status: 200 })
      }
      const args = JSON.parse(String(init?.body))
      if (url.pathname.endsWith('/ingest_chrome_photo_backfill_candidates')) {
        expect(args).toEqual({ p_limit: 1, p_after: seenAt, p_after_listing_id: previousId })
        return Response.json([{ listing_id: listingId, platform: 'facebook', photos: [photoUrl, secondRoomUrl], seen_at: seenAt }])
      }
      expect(url.pathname).toMatch(/\/attach_ingested_photo$/)
      expect(args).toMatchObject({ p_listing: listingId, p_source_origin: 'facebook' })
      expect(args.p_thumbnail_key).toMatch(/^r2\//)
      expect(args.p_detail_key).toBe(args.p_thumbnail_key)
      return Response.json({ attached: true })
    })
    const handler = createChromePushHandler({
      url: 'https://backend.example', serviceKey: 'service', phonePepper: '', openAIKey: 'key',
      invocationSecret: secret, backendFetch, providerFetch,
      r2: { accountId: 'test', bucket: 'photos', accessKeyId: 'id', secretAccessKey: 'secret' },
    })
    const request = (key: string) => new Request('https://edge.example', {
      method: 'POST', headers: { 'x-ingest-secret': key },
      body: JSON.stringify({ action: 'backfill_chrome_photos', limit: 1, after_seen_at: seenAt, after_listing_id: previousId }),
    })
    expect((await handler(request('bad-secret'))).status).toBe(401)
    expect(backendFetch).not.toHaveBeenCalled()

    const response = await handler(request(secret))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      scanned: 1, listings_enriched: 1, photos_attached: 2, failed_or_expired: 0,
      next_after_seen_at: seenAt, next_after_listing_id: listingId, done: false,
    })
    const attachments = backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/attach_ingested_photo'))
    expect(attachments.map(([, init]) => JSON.parse(String(init?.body)))).toMatchObject([
      { p_source_image_url: secondRoomUrl, p_quality_score: 5, p_position: 0 },
      { p_source_image_url: photoUrl, p_quality_score: 4, p_position: 1 },
    ])
  })

  it('counts listings whose photos expired and completes a short backfill page', async () => {
    const { providerFetch } = setup()
    const backendFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json([{
      listing_id: listingId, platform: 'facebook', photos: ['https://scontent.fbcdn.net/expired.jpg'],
      seen_at: '2026-12-28T12:00:00Z',
    }]))
    const handler = createChromePushHandler({
      url: 'https://backend.example', serviceKey: 'service', phonePepper: '', openAIKey: 'key',
      invocationSecret: secret, backendFetch, providerFetch,
    })
    const response = await handler(new Request('https://edge.example', {
      method: 'POST', headers: { 'x-ingest-secret': secret }, body: JSON.stringify({ action: 'backfill_chrome_photos' }),
    }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      scanned: 1, listings_enriched: 0, photos_attached: 0, failed_or_expired: 1,
      next_after_seen_at: null, next_after_listing_id: null, done: true,
    })
    expect(backendFetch).toHaveBeenCalledOnce()
  })

  it('downloads, moderates, scores and attaches a passing signed Facebook photo', async () => {
    const { post, drain, backendFetch, providerFetch } = setup()
    const missing = 'https://scontent.fbcdn.net/missing.jpg'
    const unused = 'https://scontent.fbcdn.net/unused.jpg'
    await post([{ ...offers[1], postedAt: now(), photos: [missing, photoUrl, unused] }])
    expect(await (await drain()).json()).toMatchObject({ published: 1, photos_attached: 1, errors: 0 })
    const photoCalls = providerFetch.mock.calls.filter(([url]) => new URL(String(url)).hostname !== 'api.openai.com')
    expect(photoCalls.map(([url]) => url)).toEqual([missing, photoUrl, unused])
    expect(photoCalls[1]?.[1]).toMatchObject({ redirect: 'error', signal: expect.any(AbortSignal) })
    const imageModeration = providerFetch.mock.calls.find(([url, init]) =>
      String(url).endsWith('/moderations') && Array.isArray(JSON.parse(String(init?.body)).input))
    expect(JSON.parse(String(imageModeration?.[1]?.body)).input[0].image_url.url).toMatch(/^data:image\/jpeg;base64,/)
    expect(providerFetch.mock.calls.some(([url]) => String(url).endsWith('/chat/completions'))).toBe(true)
    const uploads = backendFetch.mock.calls.filter(([url, init]) => String(url).includes('/storage/') && init?.method === 'POST')
    const keys = uploads.map(([url]) => String(url).split('/tenant-listing-photos/')[1])
    expect(keys).toEqual([expect.stringMatching(/\/thumb-[a-f0-9]{64}\.jpg$/), expect.stringMatching(/\/detail-[a-f0-9]{64}\.jpg$/)])
    for (const [, init] of uploads) {
      expect(new Headers(init?.headers).get('Content-Type')).toBe('image/jpeg')
      expect(init?.body).toEqual(jpeg)
    }
    const attach = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/attach_ingested_photo'))
    expect(JSON.parse(String(attach?.[1]?.body))).toMatchObject({
      p_listing: listingId, p_source_origin: 'facebook', p_source_image_url: photoUrl, p_quality_score: 4,
      p_thumbnail_key: keys[0], p_detail_key: keys[1], p_position: 0,
    })
  })

  it.each([
    ['ranks two bedrooms before the society gate', [gateUrl, photoUrl, secondRoomUrl], [secondRoomUrl, photoUrl, gateUrl]],
    ['uses a sole gate as the fallback', [gateUrl], [gateUrl]],
    ['rejects a sole flyer', [flyerUrl], []],
  ] as const)('%s', async (_description, photos, selected) => {
    const { post, drain, backendFetch } = setup()
    await post([{ ...offers[1], postedAt: now(), photos }])
    expect(await (await drain()).json()).toMatchObject({ published: 1, photos_attached: selected.length, errors: 0 })
    const attachments = backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/attach_ingested_photo'))
    expect(attachments.map(([, init]) => JSON.parse(String(init?.body)))).toEqual(selected.map((url, position) =>
      expect.objectContaining({ p_source_image_url: url, p_position: position })))
  })

  it('skips duplicate bytes and stops scanning after three indoor photos', async () => {
    const { post, drain, backendFetch, providerFetch } = setup()
    await post([{ ...offers[1], postedAt: now(), photos: [photoUrl, duplicateUrl, secondRoomUrl, thirdRoomUrl, gateUrl] }])
    expect(await (await drain()).json()).toMatchObject({ published: 1, photos_attached: 3, errors: 0 })
    expect(providerFetch.mock.calls.map(([url]) => url)).toContain(duplicateUrl)
    expect(providerFetch.mock.calls.map(([url]) => url)).not.toContain(gateUrl)
    expect(providerFetch.mock.calls.filter(([url]) => String(url).endsWith('/chat/completions'))).toHaveLength(3)
    const attachments = backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/attach_ingested_photo'))
    expect(attachments.map(([, init]) => JSON.parse(String(init?.body)))).toEqual(
      [secondRoomUrl, photoUrl, thirdRoomUrl].map((url, position) =>
        expect.objectContaining({ p_source_image_url: url, p_position: position, p_quality_score: roomScores.get(url) })))
  })

  it('ignores unapproved photo URLs without fetching them', async () => {
    const { post, drain, providerFetch } = setup()
    await post([{ ...offers[1], postedAt: now(), photos: [
      'https://evil.example/a.jpg', 'https://scontent.fbcdn.net.evil.example/a.jpg',
      'https://scontent.fbcdn.net:443/room.jpg', 'https://evil.example/b.jpg',
    ] }])
    expect(await (await drain()).json()).toMatchObject({ published: 1, photos_attached: 0, errors: 0 })
    expect(providerFetch.mock.calls.every(([url]) => new URL(String(url)).hostname === 'api.openai.com')).toBe(true)
  })

  it('considers six submitted candidates and stops before the seventh', async () => {
    const { post, drain, backendFetch, providerFetch } = setup()
    const missing = Array.from({ length: 5 }, (_, index) => 'https://scontent.fbcdn.net/missing-' + index + '.jpg')
    await post([{ ...offers[1], postedAt: now(), photos: [...missing, gateUrl, photoUrl] }])
    expect(await (await drain()).json()).toMatchObject({ published: 1, photos_attached: 1, errors: 0 })
    const attach = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/attach_ingested_photo'))
    expect(JSON.parse(String(attach?.[1]?.body)).p_source_image_url).toBe(gateUrl)
    expect(providerFetch.mock.calls.map(([url]) => url)).not.toContain(photoUrl)
  })

  it.each(['download', 'quality', 'attach'] as const)('finishes a published item after a photo %s failure', async photoFailure => {
    const { post, drain, backendFetch } = setup({ photoFailure })
    await post([{ ...offers[1], postedAt: now(), photos: [photoUrl] }])
    expect(await (await drain()).json()).toMatchObject({ published: 1, photos_attached: 0, errors: 0 })
    expect(JSON.parse(String(backendFetch.mock.calls.at(-1)?.[1]?.body))).toEqual({
      p_id: 'inbox-0', p_state: 'done', p_error: null, p_attempt: 1, p_claimed_at: '2026-12-22T12:00:00Z',
    })
    const storage = backendFetch.mock.calls.filter(([url]) => String(url).includes('/storage/'))
    if (photoFailure !== 'attach') {
      expect(storage).toHaveLength(0)
    } else {
      expect(storage.map(([, init]) => init?.method)).toEqual(['POST', 'POST', 'DELETE'])
      expect(JSON.parse(String(storage[2]?.[1]?.body))).toEqual({
        prefixes: storage.slice(0, 2).map(([url]) => String(url).split('/tenant-listing-photos/')[1]),
      })
    }
  })

  it('holds a channel-only capture and caps the drain at 25', async () => {
    const { post, drain, backendFetch, providerFetch } = setup()
    await post([{ ...offers[2], url: 'https://whatsapp.com/channel/abc', postedAt: now() }])
    expect(await (await drain(50)).json()).toMatchObject({ queued: 1, published: 0 })
    const calls = backendFetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
    expect(calls).toContainEqual({ p_limit: 25 })
    expect(calls.find(call => typeof call.p_item === 'object').p_item).toMatchObject({
      flags: ['source_link_missing'], canonical_url: 'https://whatsapp.com/channel/abc',
    })
    expect(providerFetch.mock.calls.every(([url]) => String(url).includes('api.openai.com'))).toBe(true)
  })

  it('drains fast duplicates around a slow item with three concurrent check RPCs', async () => {
    const slow = latch()
    const firstThree = latch()
    let active = 0
    let peak = 0
    let started = 0
    const { post, drain } = setup({ checkItem: async id => {
      active++
      peak = Math.max(peak, active)
      if (++started === 3) firstThree.resolve()
      await firstThree.promise
      if (id === '500') await slow.promise
      active--
      return Response.json({ duplicate: true, reason: 'external_id', phone_clusters_30d: 0 })
    } })
    await post(Array.from({ length: 8 }, (_, i) => ({
      ...offers[1], url: 'https://www.facebook.com/groups/pune/posts/' + (500 + i),
    })))
    const response = drain()
    try {
      await vi.waitFor(() => expect(started).toBe(8))
      expect(active).toBe(1)
      expect(peak).toBe(3)
    } finally {
      firstThree.resolve()
      slow.resolve()
      await response
    }
    expect(await (await response).json()).toMatchObject({ drained: 8, duplicate: 8, errors: 0 })
  })

  it('returns the denied item and the rest of the batch for a budget deferral', async () => {
    const pendingCheck = latch()
    const finishStarted = latch()
    const { post, drain, backendFetch, providerFetch } = setup({ reserve: async () => Response.json(false),
      checkItem: async id => {
        if (id !== '500') await pendingCheck.promise
        return Response.json({ duplicate: false, phone_clusters_30d: 0 })
      },
    })
    const backend = backendFetch.getMockImplementation()!
    backendFetch.mockImplementation((input, init) => {
      if (String(input).endsWith('/finish_chrome_push_item')) finishStarted.resolve()
      return backend(input, init)
    })
    await post(Array.from({ length: 8 }, (_, i) => ({
      ...offers[1], url: 'https://www.facebook.com/groups/pune/posts/' + (500 + i),
    })))
    const response = drain()
    await finishStarted.promise
    pendingCheck.resolve()
    expect(await (await response).json()).toMatchObject({ drained: 8, deferred: 8, errors: 0 })
    const finishes = backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/finish_chrome_push_item'))
      .map(([, init]) => JSON.parse(String(init?.body)))
    expect(finishes).toHaveLength(8)
    expect(finishes).toEqual(expect.arrayContaining(Array.from({ length: 8 }, (_, i) => ({
      p_id: 'inbox-' + i, p_state: 'deferred', p_error: null, p_attempt: 1, p_claimed_at: '2026-12-22T12:00:00Z',
    }))))
    expect(backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_reserve_budget'))).toHaveLength(1)
    expect(providerFetch).not.toHaveBeenCalled()
  })

  it('starts no text moderation after a sibling exhausts the budget during extraction', async () => {
    const extractionStarted = latch()
    const finishExtraction = latch()
    const budgetDeferred = latch()
    let reservations = 0
    const { post, drain, backendFetch, providerFetch } = setup({ reserve: async () => {
      if (++reservations === 1) return Response.json(true)
      await extractionStarted.promise
      return Response.json(false)
    } })
    const provider = providerFetch.getMockImplementation()!
    providerFetch.mockImplementation(async (input, init) => {
      if (String(input).endsWith('/responses')) {
        extractionStarted.resolve()
        await finishExtraction.promise
      }
      return provider(input, init)
    })
    const backend = backendFetch.getMockImplementation()!
    backendFetch.mockImplementation((input, init) => {
      if (String(input).endsWith('/finish_chrome_push_item') &&
        JSON.parse(String(init?.body)).p_state === 'deferred') budgetDeferred.resolve()
      return backend(input, init)
    })
    await post(offers.slice(0, 2).map(offer => ({ ...offer, postedAt: now() })))
    const response = drain()
    await budgetDeferred.promise
    finishExtraction.resolve()
    expect(await (await response).json()).toMatchObject({ deferred: 2, errors: 0 })
    expect(providerFetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/v1/responses'])
  })

  it.each(['moderation', 'scoring'] as const)('retries photo %s after HTTP 429', async rateLimitPhoto => {
    const { post, drain, providerFetch } = setup({ rateLimitPhoto })
    await post([{ ...offers[1], postedAt: now(), photos: [photoUrl] }])
    expect(await (await drain()).json()).toMatchObject({ published: 1, photos_attached: 1, errors: 0 })
    const photoCalls = providerFetch.mock.calls.filter(([url, init]) => rateLimitPhoto === 'scoring'
      ? String(url).endsWith('/chat/completions')
      : String(url).endsWith('/moderations') && Array.isArray(JSON.parse(String(init?.body)).input))
    expect(photoCalls).toHaveLength(2)
  })

  it('rejects oversized batches and bodies before database access', async () => {
    const { post, backendFetch } = setup()
    expect((await post(Array(201).fill(offers[0]))).status).toBe(413)
    expect((await post([{ ...offers[0], text: 'x'.repeat(2_000_000) }])).status).toBe(413)
    expect(backendFetch).not.toHaveBeenCalled()
  })
})

describe('capture channel metadata', () => {
  async function enqueued(posts: unknown[]) {
    const { post, backendFetch } = setup()
    expect((await post(posts)).ok).toBe(true)
    const call = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/enqueue_chrome_push_batch'))
    return JSON.parse(String(call?.[1]?.body)).p_items
  }

  it('prefers URL identity and keeps old extension payloads compatible', async () => {
    const posts = await enqueued([
      { ...offers[0], group: 'PuneFlat_Flatmates' },
      { ...offers[1], group: 'Another-Group', groupLabel: 'Wrong label' },
      { ...offers[2], url: 'https://whatsapp.com/channel/AbCd/12' },
      { ...offers[1], platform: 'facebook', url: '', postId: 'legacy' },
    ])
    expect(posts).toMatchObject([
      { channel_key: 'puneclassifieds', channel_label: null, external_id: 'ab12' },
      { channel_key: 'pune', channel_label: null, external_id: '123' },
      { channel_key: 'AbCd', channel_label: null, external_id: 'AbCd:12' },
      { channel_key: null, channel_label: null, canonical_url: null, external_id: 'legacy' },
    ])
  })

  it('attributes a recognizable channel URL even when it has no usable post permalink', async () => {
    expect(await enqueued([
      { ...offers[0], url: 'https://www.reddit.com/r/PuneClassifieds/', group: 'PuneFlat_Flatmates', postId: 'old' },
      { ...offers[2], url: 'https://www.whatsapp.com/channel/MiXeD/unrecognized', group: 'wrong', postId: 'old' },
    ])).toMatchObject([
      { channel_key: 'puneclassifieds', canonical_url: null },
      { channel_key: 'MiXeD', canonical_url: null },
    ])
  })

  it.each(['feed', 'discover', 'joins', 'search', 'notifications', 'create'])(
    'rejects the reserved Facebook key %s from the URL and group field', async key => {
      expect(await enqueued([{
        ...offers[1], url: 'https://www.facebook.com/groups/' + key + '/posts/123/',
        group: key.toUpperCase(), groupLabel: 'Reserved',
      }])).toMatchObject([{ channel_key: null, channel_label: null }])
    },
  )

  it('normalizes a linkless group, strips controls and caps labels without splitting Unicode', async () => {
    const label = '\u{1f642}'.repeat(121)
    expect(await enqueued([
      { ...offers[1], url: '', platform: 'facebook', group: 'Pune-Housing', groupLabel: ' \tPune\u0000 Housing\n ' },
      { ...offers[1], url: '', platform: 'facebook', group: 'Other_Group', postId: 'other', groupLabel: label },
      { ...offers[1], url: '', platform: 'facebook', group: '../bad', postId: 'bad', groupLabel: 'Ignore' },
    ])).toMatchObject([
      { canonical_url: null, channel_key: 'pune-housing', channel_label: 'Pune Housing' },
      { canonical_url: null, channel_key: 'other_group', channel_label: '\u{1f642}'.repeat(120) },
      { canonical_url: null, channel_key: null, channel_label: null },
    ])
  })
})
