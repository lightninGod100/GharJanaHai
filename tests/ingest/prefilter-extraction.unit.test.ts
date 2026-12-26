import { describe, expect, it, vi } from 'vitest'
import { extractProvider } from '../../supabase/functions/_shared/extract-provider.ts'
import type { ExtractionSettings } from '../../supabase/functions/_shared/import-gateway.ts'
import { recheckPendingIngest } from '../../supabase/functions/_shared/ingest/listing-quality.ts'
import { sourceRentEvidence } from '../../supabase/functions/_shared/ingest/normalize.ts'
import { createIngestProcessor } from '../../supabase/functions/_shared/ingest/runner.ts'

const localities = [{ id: 'area', name: 'Kharadi', aliases: ['Kharadi Gaon'], lng: 73.94, lat: 18.55 }]

async function processPost(raw_text: string, credentials: ExtractionSettings = { openAIKey: 'test' }) {
  const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
    const name = String(input).split('/').at(-1)
    if (name === 'ingest_check_item') return Response.json({ duplicate: false, phone_clusters_30d: 0 })
    if (name === 'ingest_save_item') return Response.json({ stage: JSON.parse(String(init?.body)).p_item.stage })
    if (name === 'ingest_reserve_budget') return Response.json(true)
    throw new Error('Unexpected RPC: ' + name)
  })
  const providerFetch = vi.fn<typeof fetch>(async () => Response.json({ status: 'completed', output: [] }))
  const { processCandidate } = createIngestProcessor({
    url: 'https://example.test', serviceKey: 'test', invocationSecret: 'test', phonePepper: 'test', ...credentials, backendFetch,
  })
  const stats = { llm_calls: 0, llm_tokens: 0, geocode_calls: 0 }
  const result = await processCandidate({ source_id: 'source', run_id: null, city: 'pune' }, {
    external_id: 'post', canonical_url: 'https://example.test/post', posted_at: null, raw_text, access: 'Reddit',
  }, localities, stats, providerFetch)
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
