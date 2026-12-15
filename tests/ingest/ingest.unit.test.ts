import { describe, expect, it, vi } from 'vitest'
import { fetchPortalSearch, fetchTelegramChannel } from '../../supabase/functions/_shared/ingest/connectors.ts'
import { createIngestPollHandler } from '../../supabase/functions/_shared/ingest/runner.ts'
import { resolvePin } from '../../supabase/functions/_shared/ingest/geocode.ts'
import {
  extractIndianPhones, hmacHex, isRentalRelevant, matchLocality, redactPhones, safetyFlags,
} from '../../supabase/functions/_shared/ingest/normalize.ts'

const locality = { id: 'pune-kharadi', name: 'Kharadi', aliases: [], lng: 73.94, lat: 18.55 }
const date = new Date().toISOString()
const flatMate = '<script id="__NEXT_DATA__" type="application/json">' + JSON.stringify({
  props: { pageProps: { serverData: [
    { id: 42, pType: '2', rent: '21,000', address: 'Kharadi-Manjari, Pune', partnerGender: 'Female' },
  ] } },
}) + '</script>'
const noBrokerUrl = 'https://www.nobroker.in/property/flat-for-rent-in-kharadi-pune-for-rs-23000/abc/detail'
const noBroker = '<script type="application/ld+json">' + JSON.stringify({
  '@type': 'ItemList',
  itemListElement: [{
    '@type': 'ListItem',
    item: { url: noBrokerUrl, name: '2 BHK Flat In Eon Homes for Rent In Kharadi' },
  }],
}) + '</script>'

describe('pull connectors', () => {
  it('decodes Telegram text, reads dates, drops old posts and stops at the cursor', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(
      '<div data-post="test/13"><time datetime="' + date + '"></time>' +
      '<div class="tgme_widget_message_text js-message_text">Rent &amp; deposit<br><b>&#8377;15,000</b> &#x1f3e0;</div></div>' +
      '<div data-post="test/12"><time datetime="2020-01-01T00:00:00Z"></time>' +
      '<div class="tgme_widget_message_text">Old room</div></div>' +
      '<div data-post="test/11"><time datetime="' + date + '"></time>' +
      '<div class="tgme_widget_message_text">Already seen</div></div>',
    ))
    const result = await fetchTelegramChannel('test', {}, { last_id: 11 }, fetcher)
    expect(result).toMatchObject({
      status: 'ok', nextCursor: { last_id: 13 },
      items: [{
        external_id: '13', canonical_url: 'https://t.me/test/13',
        posted_at: date, raw_text: 'Rent & deposit\n₹15,000 🏠',
      }],
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('blocks Telegram when the markup canary is absent', async () => {
    const result = await fetchTelegramChannel('test', {}, null, async () => new Response('<html>Unexpected</html>'))
    expect(result).toMatchObject({ status: 'blocked', pauseReason: 'Telegram markup changed or empty', items: [] })
  })

  it('maps FlatMate NEXT_DATA straight to structured extraction', async () => {
    const result = await fetchPortalSearch('flatmate_pune', {}, async () => new Response(flatMate))
    expect(result).toMatchObject({
      status: 'ok',
      items: [{
        external_id: '42', canonical_url: 'https://www.flatmate.in/flat/42',
        structured: {
          post_intent: 'rent_offer', category: 'flat', rent_basis: 'flat', locality: 'Kharadi-Manjari, Pune',
          household: { gender: 'female' }, charges: [{ type: 'rent', amount_inr: 21000 }],
        },
      }],
    })
  })

  it('maps NoBroker ItemList and extracts BHK, society, locality and rent', async () => {
    const result = await fetchPortalSearch('nobroker_pune', {}, async () => new Response(noBroker))
    expect(result).toMatchObject({
      status: 'ok',
      items: [{
        canonical_url: noBrokerUrl,
        structured: {
          bhk: 2, society: 'Eon Homes', locality: 'Kharadi', category: 'flat',
          charges: [{ type: 'rent', amount_inr: 23000 }, { type: 'brokerage', state: 'zero' }],
        },
      }],
    })
  })

  it.each([403, 406, 410, 429, 200])('blocks portal denials and challenge pages after one GET (%d)', async (status) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(
      status === 200 ? '<title>Just a moment</title><div class="turnstile">CAPTCHA</div>' : '', { status },
    ))
    expect(await fetchPortalSearch('nobroker_pune', {}, fetcher)).toMatchObject({
      status: 'blocked', httpStatus: status, items: [], pauseReason: expect.any(String),
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})

describe('ingest normalization', () => {
  it('normalizes Indian phones, removes them from text and produces a keyed SHA-256 digest', async () => {
    const text = 'Call +91 98765-43210, 09876543210 or ८१२३४ ५६७८९. Ignore 5123456789.'
    expect(extractIndianPhones(text)).toEqual(['+919876543210', '+918123456789'])
    expect(redactPhones(text)).not.toMatch(/98765|८१२३४|81234/)
    expect(await hmacHex('The quick brown fox jumps over the lazy dog', 'key'))
      .toBe('f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8')
  })

  it('matches aliases, preferring longer names and whole words', () => {
    const localities = [locality, ...['Hinjewadi', 'Koregaon Park', 'Viman Nagar', 'Baner', 'Pashan',
      'Magarpatta', 'Balewadi', 'Pimple Saudagar', 'Karve Nagar'].map((name) => ({ ...locality, name, id: name }))]
    for (const [source, expected] of Object.entries({
      Hinjawadi: 'Hinjewadi', KP: 'Koregaon Park', VN: 'Viman Nagar', 'Magarpatta City': 'Magarpatta',
      'Balewadi Highstreet': 'Balewadi', 'Kharadi-Manjari': 'Kharadi', 'Baner-Pashan': 'Baner',
      Pimple: 'Pimple Saudagar', Karvenagar: 'Karve Nagar',
    })) expect(matchLocality('Available near ' + source, localities)?.name).toBe(expected)
    expect(matchLocality('Booking here', localities)).toBeNull()
  })

  it('pre-filters chatter and sale posts and flags scams, exclusions, brokers and multiple rents', () => {
    expect(isRentalRelevant('Good morning everyone')).toBe(false)
    expect(isRentalRelevant('2 BHK flat for sale in Pune')).toBe(false)
    expect(isRentalRelevant('Looking for a roommate in our 2 BHK')).toBe(true)
    expect(isRentalRelevant('2 BHK available, rent ₹21,000, no brokerage')).toBe(true)
    expect(safetyFlags('Army officer transferred. Send token amount before visit. Hindus only. Contact agent.')).toEqual(
      expect.arrayContaining(['scam', 'discriminatory', 'broker']),
    )
    expect(safetyFlags('No brokerage. Rent 15k; deposit 30k.')).toEqual([])
    expect(safetyFlags('Rent: ₹15,000 / Rent: ₹21,000', 3)).toEqual(['broker', 'multi_listing'])
  })
})

describe('Geoapify locality bounds', () => {
  it('caches a miss for an otherwise confident result more than 5 km away', async () => {
    const rpc = vi.fn(async (name: string): Promise<unknown> => {
      if (name === 'ingest_lookup_society') return { hit: false }
      if (name === 'ingest_reserve_budget') return true
      return 'cache-id'
    })
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      features: [{ properties: { lon: 73.94, lat: 18.607, rank: { confidence: 0.98 } } }],
    }))
    const pin = await resolvePin(locality, 'Eon Homes Society', rpc, 'test-key', fetcher)
    expect(pin).toMatchObject({ precision: 'approx_area', society_id: null })
    expect(Math.abs(pin.point[0] - locality.lng)).toBeLessThanOrEqual(0.002)
    expect(Math.abs(pin.point[1] - locality.lat)).toBeLessThanOrEqual(0.002)
    expect(rpc).toHaveBeenCalledWith('ingest_cache_society', expect.objectContaining({
      p_miss: true, p_lng: null, p_lat: null, p_norm_name: 'eon homes',
    }))
  })
})


describe('ingest poll handler', () => {
  it('enforces the invocation secret and queues structured posts without spending LLM budget', async () => {
    const secret = 'test-secret-for-ingest-poll-only'
    const source = {
      source_id: 'source-id', run_id: 'run-id', handle: 'flatmate_pune',
      kind: 'portal_search', config: {}, cursor: null,
    }
    const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
      const rpc = String(input).split('/').at(-1)
      if (rpc === 'ingest_localities') return Response.json([locality])
      if (rpc === 'ingest_claim_sources') return Response.json([source])
      if (rpc === 'ingest_check_item') return Response.json({ duplicate: false, phone_clusters_30d: 0 })
      if (rpc === 'ingest_save_item') {
        const body = JSON.parse(String(init?.body)) as { p_item: unknown }
        expect(body.p_item).toMatchObject({
          stage: 'queued', would_auto_publish: false,
          preview: {
            title: 'Flat for rent in Kharadi', precision: 'approx_area', gender: 'female', furnishing: null,
            diet: null, no_smoking: null, no_alcohol: null, attached_washroom: null, vibe: null, available_on: null,
          },
        })
        return Response.json({ stage: 'queued' })
      }
      if (rpc === 'ingest_finish_run') return Response.json(true)
      if (rpc === 'ingest_purge_expired') return Response.json(0)
      throw new Error('Unexpected RPC: ' + rpc)
    })
    const providerFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(flatMate))
    const handle = createIngestPollHandler({
      url: 'https://abcdefghijklmnopqrst.supabase.co', serviceKey: 'test-key', invocationSecret: secret,
      phonePepper: 'unit-test-pepper', openAIKey: 'unused', backendFetch, providerFetch,
    })
    const request = (key: string) => new Request('https://test.example/ingest-poll', {
      method: 'POST', headers: { 'x-ingest-secret': key },
    })
    expect((await handle(request(secret + '!'))).status).toBe(401)
    expect(backendFetch).not.toHaveBeenCalled()
    expect(await (await handle(request(secret))).json()).toMatchObject({ new_items: 1, llm_calls: 0, errors: [] })
    expect(providerFetch).toHaveBeenCalledExactlyOnceWith('https://www.flatmate.in/flats-for-rent-in-pune', expect.any(Object))
  })

  it('persists only the last processed Telegram cursor when the new-item cap is reached', async () => {
    const secret = 'test-secret-for-ingest-poll-only'
    const html = Array.from({ length: 18 }, (_, index) => {
      const id = index + 1
      return '<div data-post="test/' + id + '"><time datetime="' + date + '"></time>' +
        '<div class="tgme_widget_message_text">Hello ' + id + '</div></div>'
    }).join('')
    const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
      const rpc = String(input).split('/').at(-1)
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      if (rpc === 'ingest_localities') return Response.json([locality])
      if (rpc === 'ingest_claim_sources') return Response.json([{
        source_id: 'source-id', run_id: 'run-id', handle: 'test', kind: 'tg_channel', config: {}, cursor: { last_id: 1 },
      }])
      if (rpc === 'ingest_check_item') {
        return Response.json(body.p_external_id === '2'
          ? { duplicate: true, reason: 'external_id', phone_clusters_30d: 0 }
          : { duplicate: false, phone_clusters_30d: 0 })
      }
      if (rpc === 'ingest_save_item') return Response.json({ stage: 'skipped_prefilter' })
      if (rpc === 'ingest_finish_run') {
        expect(body).toMatchObject({ p_status: 'partial', p_cursor: { last_id: 17 }, p_stats: { new_items: 15 } })
        return Response.json(true)
      }
      if (rpc === 'ingest_purge_expired') return Response.json(0)
      throw new Error('Unexpected RPC: ' + rpc)
    })
    const handle = createIngestPollHandler({
      url: 'https://abcdefghijklmnopqrst.supabase.co', serviceKey: 'test-key', invocationSecret: secret,
      phonePepper: 'unit-test-pepper', backendFetch, providerFetch: async () => new Response(html),
    })
    const res = await handle(new Request('https://test.example/ingest-poll', {
      method: 'POST', headers: { 'x-ingest-secret': secret },
    }))
    expect(await res.json()).toMatchObject({ new_items: 15, dup_items: 1, errors: [] })
  })
})
