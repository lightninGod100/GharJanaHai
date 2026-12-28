import { describe, expect, it, vi } from 'vitest'
import { extractProvider } from '../../supabase/functions/_shared/extract-provider.ts'
import type { ExtractionSettings } from '../../supabase/functions/_shared/import-gateway.ts'
import { recheckPendingIngest } from '../../supabase/functions/_shared/ingest/listing-quality.ts'
import { sourceRentEvidence } from '../../supabase/functions/_shared/ingest/normalize.ts'
import { createIngestProcessor } from '../../supabase/functions/_shared/ingest/runner.ts'

const localities = [{ id: 'area', name: 'Kharadi', aliases: ['Kharadi Gaon'], lng: 73.94, lat: 18.55 }]

async function processPost(
  raw_text: string,
  credentials: ExtractionSettings = { openAIKey: 'test' },
  fixture?: { city: 'pune' | 'bengaluru' | 'mumbai' | 'hyderabad'; area: string; rent: number },
) {
  const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
    const name = String(input).split('/').at(-1)
    if (name === 'ingest_check_item') return Response.json({ duplicate: false, phone_clusters_30d: 0 })
    if (name === 'ingest_save_item') return Response.json({ stage: JSON.parse(String(init?.body)).p_item.stage })
    if (name === 'ingest_reserve_budget') return Response.json(true)
    if (name === 'upsert_ingested_buddy') return Response.json({ created: true })
    throw new Error('Unexpected RPC: ' + name)
  })
  const providerFetch = vi.fn<typeof fetch>(async () => Response.json({
    status: 'completed',
    output: fixture ? [{ type: 'message', content: [{
      type: 'output_text', text: JSON.stringify({
        post_intent: 'wanted_seeker', category: 'flat', rent_basis: 'flat', locality: fixture.area,
        title: null, city: null, society: null, phone: null,
        charges: [{
          type: 'rent', state: 'amount', amount_inr: fixture.rent, due: 'monthly',
          multiplier_months: null, multiplier_basis: null, first_payment_at_signing: null,
        }],
        household: {
          gender: null, furnishing: null, diet: null, vibe: null,
          no_smoking: null, no_alcohol: null, attached_washroom: null,
        },
      }),
    }] }] : [],
  }))
  const { processCandidate } = createIngestProcessor({
    url: 'https://example.test', serviceKey: 'test', invocationSecret: 'test', phonePepper: 'test', ...credentials, backendFetch,
  })
  const stats = { llm_calls: 0, llm_tokens: 0, geocode_calls: 0 }
  const result = await processCandidate({ source_id: 'source', run_id: null, city: fixture?.city ?? 'pune' }, {
    external_id: 'post', canonical_url: 'https://example.test/post', posted_at: null, raw_text, access: 'Reddit',
  }, fixture ? [{ ...localities[0]!, name: fixture.area, aliases: [] }] : localities, stats, providerFetch)
  return { result, stats, providerFetch, backendFetch }
}

describe('social ingestion prefilters', () => {
  it.each([
    ['How does rent work when the original tenant leaves?', 'skipped_prefilter'],
    ['Is it fair to ask for 25k in rent in Pune?', 'skipped_prefilter'],
    ['Renting in Pune\nAny recommendations for someone about to sign their first lease?\nThanks in advance.', 'skipped_prefilter'],
    ['Rental agreement doubt. My landlord wants a different start date', 'skipped_prefilter'],
    ['Renting in Pune these days?', 'skipped_prefilter'],
    ['Anyone know a room for rent in Kharadi?', 'skipped_prefilter'],
    ['Rent update soon', 'skipped_prefilter'],
    ['New project launch: premium residences, pre-book now. Great rental yields expected.', 'rejected_intent'],
    ['Plots and villas starting at ₹80 lakh. Great rental returns.', 'rejected_intent'],
    ['Flat for sale with bed in Kharadi', 'rejected_intent'],
    ['2 BHK flat for rent or sale in Kharadi. Rent: ₹23,000.', 'extracted'],
    ['3 BHK FLAT AVAILABLE FOR RENT / LEASE – OFFICE PURPOSES. Rent: ₹70,000.', 'skipped_prefilter'],
    ['Hoodies for rent. Check our store for sizes and colours. Shipping available across Pune.', 'skipped_prefilter'],
    ['Packers and movers service for rentals. Book now for doorstep pickup and a discounted packing quote.', 'skipped_prefilter'],
    ['Looking for a room to rent. Budget ₹18,000.', 'skipped_prefilter'],
    ['Looking for a flatmate. Budget 18k and hoping to move in next month.', 'skipped_prefilter'],
    ['Looking for a flat in Pune. Budget 18k.', 'skipped_prefilter'],
  ])('skips %s before reserving OpenAI budget', async (post, stage) => {
    const { result, stats, backendFetch, providerFetch } = await processPost(post)
    expect(result).toMatchObject({ stage })
    expect(stats.llm_calls).toBe(0)
    expect(providerFetch).not.toHaveBeenCalled()
    expect(backendFetch.mock.calls.some(([url]) => String(url).endsWith('/ingest_reserve_budget'))).toBe(false)
  })

  it.each([
    '2 BHK available in Kharadi',
    'Flat in Kharadi available immediately',
    '2 BHK for rent in Kharadi',
    'Room available in Kharadi. Interested?',
    'Private room available. 18k/month. DM?',
    'Room for rent. Call +91 9876543210',
    'Room for rent in Kharadi. 18000',
    'Villa for rent in Kharadi. Monthly rent 45000.',
    'Room available in Kharadi. Rent 18k. Packers and movers service available nearby.',
    'Looking for a room in Kharadi',
    'Looking for a room in Kharadi Gaon. Budget ₹18,000.',
    'Looking for a flat near EON IT Park',
    'Looking for co-living in Kharadi',
    'Looking for a flatmate in our 2 BHK. Rent 18k.',
    'Looking for a female flatmate. Rent 18k.',
  ])('keeps %s eligible for extraction', async post => {
    const { stats, providerFetch } = await processPost(post)
    expect(stats.llm_calls).toBe(1)
    expect(providerFetch).toHaveBeenCalledOnce()
  })
})

describe('flatmate intent routing', () => {
  it.each([
    {
      city: 'bengaluru', area: 'Sarjapur Road', rent: 27000,
      post: 'Looking for a female flatmate for a room with attached washroom in a fully furnished 3 BHK. Deposit : 83.3k Rent : 27k ( including maintenance ) Move in : 1st Feb No brokerage No set up cost Fully furnished Society : Bren Celestia, Sarjapur Road',
    },
    {
      city: 'pune', area: 'ABC chowk', rent: 2800,
      post: 'रुम पार्टनर हवा आहे 1 boy urgent फ्लॅट/रूम-1bhk भाडे-2800+light bill Deposit :5000 24/7 पाणी पार्किंग - available Opposite to Venus Traders Vinayak Tower ABC chowk Pune',
    },
    {
      city: 'pune', area: 'Baner', rent: 14000,
      post: 'Looking for a male flatmate / replacement for 1 room in our occupied 2BHK in Baner, Rent 14k, Deposit 30k, available from 1 Feb',
    },
  ] as const)('routes an existing room in $area to rental review', async ({ post, ...fixture }) => {
    const { result, backendFetch } = await processPost(post, undefined, fixture)
    expect(result).toMatchObject({ stage: 'queued' })
    const save = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/ingest_save_item'))
    expect(JSON.parse(String(save?.[1]?.body)).p_item).toMatchObject({
      extraction: { post_intent: 'rent_offer', category: 'room', rent_basis: 'room' },
      flags: ['intent_overridden'],
      rent_inr: fixture.rent,
    })
    expect(backendFetch.mock.calls.some(([url]) => String(url).endsWith('/upsert_ingested_buddy'))).toBe(false)
  })

  it.each([
    {
      city: 'mumbai', area: 'Ghatkopar', rent: 15000, mode: 'team_up',
      post: "Looking for a Female Flatmate in Ghatkopar, Mumbai! The flat isn't finalised yet, so we can go flat hunting together... Budget: Up to ₹15,000 per person, Move-in: 11th January 2027, Strictly vegetarian",
    },
    {
      city: 'bengaluru', area: 'HSR Layout', rent: 15000, mode: 'room_seeker',
      post: 'Looking for a Room in a Pre-Occupied (Female) Flat near HSR Layout, Bangalore... My wishlist: Master bedroom, attached washroom, no brokerage plz',
    },
    {
      city: 'hyderabad', area: 'hi-tech city', rent: 20000, mode: 'room_seeker',
      post: "Looking for flat/ replacement | Male | hi-tech city — I'm relocating to Hyderabad for work and am looking for either a private room in a shared flat or a flatmate to join me in looking for a place (2BHK/3BHK). Budget: ₹17K–₹20K",
    },
  ] as const)('routes a genuine seeker in $area to the buddy directory', async ({ post, mode, ...fixture }) => {
    const { result, backendFetch } = await processPost(post, undefined, fixture)
    expect(result).toMatchObject({ stage: 'rejected_intent' })
    const save = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/ingest_save_item'))
    expect(JSON.parse(String(save?.[1]?.body)).p_item).toMatchObject({
      extraction: { post_intent: 'wanted_seeker' },
    })
    const upsert = backendFetch.mock.calls.find(([url]) => String(url).endsWith('/upsert_ingested_buddy'))
    expect(JSON.parse(String(upsert?.[1]?.body)).p_input).toMatchObject({
      city_slug: fixture.city, seeker_mode: mode, preferred_areas: [fixture.area],
    })
  })
})

it('dispatches ingest extraction with an OpenCode key alone', async () => {
  const { stats, providerFetch } = await processPost('Room for rent in Kharadi. 18000', { openCodeKey: 'opencode' })
  expect(stats.llm_calls).toBe(1)
  expect(providerFetch).toHaveBeenCalledOnce()
  expect(providerFetch.mock.calls[0]?.[0]).toBe('https://opencode.ai/inference/go/openai/v1/chat/completions')
})

it.each([
  ['Monthly Rent: ₹27,000 Security Deposit: ₹70,000', 27000],
  ['Monthly Rent: ₹27,000 Maintenance: ₹3,000', 27000],
  ['Rent: ₹27,000 Security Deposit Amount: ₹70,000', 27000],
  ['₹23.5k + ₹2.5k maint.', 23500],
  ['Rent ₹23.5k + maint. ₹2.5k', 23500],
  ['₹70,000 security deposit', null],
  ['₹2.5k maint.', null],
])('classifies rent in %s', (post, amount) => {
  expect(sourceRentEvidence(post)).toEqual({ amount, ambiguous: false })
})

it.each([
  ['Monthly Rent: ₹27,000 Security Deposit: ₹70,000', 27000],
  ['₹23.5k + ₹2.5k maint.', 23500],
])('rechecks a pending listing with rent evidence %s', async (raw_text, rent) => {
  const rpc = vi.fn<(name: string, params?: object) => Promise<unknown>>(async name => {
    if (name === 'ingest_pending_recheck_batch') return [{
      id: 'pending', version: '1:1', canonical_url: 'https://t.me/pune_rentals/42', raw_text, rent: null,
      flags: ['rent_unconfirmed'], source_kind: 'tg_channel', source_handle: 'pune_rentals',
      seen_at: new Date().toISOString(), allow_date_estimate: true,
    }]
    return 'published'
  })
  const fetcher: typeof fetch = async input => String(input).endsWith('/moderations')
    ? Response.json({ results: [{ flagged: false, categories: {} }] })
    : new Response('<div class="tgme_widget_message_text js-message_text">Flat for rent</div>',
      { headers: { 'Content-Type': 'text/html' } })

  expect(await recheckPendingIngest(rpc, 'all', null, 'key', fetcher)).toMatchObject({ published: 1 })
  expect(rpc).toHaveBeenCalledWith('ingest_apply_pending_recheck', {
    p_item: 'pending', p_version: '1:1', p_posted_at: null, p_rent: rent,
  })
})

it.each([
  [undefined, 'gpt-6-luna', undefined],
  ['gpt-5-mini', 'gpt-5-mini', undefined],
  ['gpt-6.1-terra', 'gpt-6.1-terra', undefined],
  ['gpt-4.1-mini', 'gpt-4.1-mini', 0],
])('sends the supported Responses payload with model override %s', async (openAIModel, model, temperature) => {
  const providerFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }))
  await extractProvider({
    url: 'https://example.test', serviceKey: 'test', publishableKey: 'test', openAIKey: 'test', openAIModel, providerFetch,
  }, 'Room for rent')
  expect(providerFetch).toHaveBeenCalledOnce()
  const [url, init] = providerFetch.mock.calls[0]!
  expect(url).toBe('https://api.openai.com/v1/responses')
  const body = JSON.parse(String(init?.body))
  expect(body).toMatchObject({
    model, store: false, input: [{ role: 'user', content: [{ type: 'input_text', text: 'Room for rent' }] }],
    text: { format: { type: 'json_schema', strict: true } },
  })
  if (temperature === undefined) expect(body).not.toHaveProperty('temperature')
  else expect(body).toHaveProperty('temperature', temperature)
})
