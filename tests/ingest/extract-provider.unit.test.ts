import { expect, it, vi } from 'vitest'
import { extractProvider } from '../../supabase/functions/_shared/extract-provider.ts'

const config = { url: 'https://example.test', publishableKey: 'anon', serviceKey: 'service' }
const source = 'Room for rent at 23.5K. Vegetarian only.'
const extraction = {
  title: 'Room for rent', post_intent: 'rent_offer', category: 'room', city: null, locality: null,
  society: null, phone: null, rent_basis: 'room',
  charges: [{ type: 'rent', state: 'amount', amount_inr: 23500, due: null, multiplier_months: null,
    multiplier_basis: null, first_payment_at_signing: null }],
  household: { diet: 'veg_only', gender: null, furnishing: null, vibe: null, no_smoking: null,
    no_alcohol: null, attached_washroom: null },
  supporting_snippets: ['Room for rent'], uncertainty: [], charge_evidence: [{ charge_index: 0, excerpt: '23.5K' }],
}
const reviewed = { ...extraction, charges: [{ ...extraction.charges[0], due: 'monthly' }] }
const completion = (content: string | null, finish_reason = 'stop') => Response.json({
  choices: [{ message: { content }, finish_reason }], usage: { total_tokens: 100 },
})

it('sends the OpenCode Go request with only OpenCode credentials', async () => {
  const providerFetch = vi.fn<typeof fetch>(async () => completion(JSON.stringify(extraction)))
  await expect(extractProvider({ ...config, openCodeKey: 'opencode', providerFetch }, source))
    .resolves.toEqual({ state: 'completed', result: reviewed, usage: { total_tokens: 100 } })
  expect(providerFetch).toHaveBeenCalledOnce()
  const [url, request] = providerFetch.mock.calls[0]!
  expect(url).toBe('https://opencode.ai/inference/go/openai/v1/chat/completions')
  expect(request?.method).toBe('POST')
  const headers = new Headers(request?.headers)
  expect(headers.get('Authorization')).toBe('Bearer opencode')
  expect(headers.get('User-Agent')).toBe('gharjanahai-ingest/1.0.0')
  expect(headers.get('x-opencode-session')).toBe('gharjanahai-ingest')
  expect(headers.get('Content-Type')).toBe('application/json')
  expect(JSON.parse(String(request?.body))).toEqual({
    model: 'deepseek-v4.1-flash', temperature: 0, max_tokens: 1800, reasoning_effort: 'none',
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: expect.stringContaining('charge_evidence') },
      { role: 'user', content: source },
    ],
  })
})

it('accepts fenced JSON with a configured base URL and model', async () => {
  const providerFetch = vi.fn<typeof fetch>(async () => completion('```json\n' + JSON.stringify(extraction) + '\n```'))
  const result = await extractProvider({
    ...config, openCodeKey: 'opencode', openCodeBaseUrl: 'https://gateway.example/v1/',
    openCodeModel: 'configured-deepseek', providerFetch,
  }, source)
  expect(result).toMatchObject({ state: 'completed', result: reviewed })
  const [url, request] = providerFetch.mock.calls[0]!
  expect(url).toBe('https://gateway.example/v1/chat/completions')
  expect(JSON.parse(String(request?.body)).model).toBe('configured-deepseek')
})

const privateMarker = '9876543210 https://private.example/listing'

it('trims and truncates a long title without discarding the extraction', async () => {
  const title = 'Room for rent. '.repeat(20)
  const providerFetch = vi.fn<typeof fetch>(async () => completion(JSON.stringify({ ...extraction, title: '  ' + title })))
  await expect(extractProvider({ ...config, openCodeKey: 'opencode', providerFetch }, source))
    .resolves.toMatchObject({ state: 'completed', result: { ...reviewed, title: title.slice(0, 180) } })
})

it.each([
  ['json_parse', '{"title":"' + privateMarker + '"', 'stop', 'stop'],
  ['missing_key:post_intent', JSON.stringify({ ...extraction, post_intent: undefined }), 'stop', 'stop'],
  ['extra_key', JSON.stringify({ ...extraction, [privateMarker]: true }), 'stop', 'stop'],
  ['invalid_enum:household.furnishing', JSON.stringify({
    ...extraction, household: { ...extraction.household, furnishing: 'fully_furnished' },
  }), 'stop', 'stop'],
  ['invalid_field:phone', JSON.stringify({ ...extraction, phone: 9876543210 }), 'stop', 'stop'],
  ['invalid_field:title', JSON.stringify({ ...extraction, title: 9876543210 }), 'stop', 'stop'],
  ['empty_content', null, 'stop', 'stop'],
  ['finish_reason', JSON.stringify(extraction), 'length', 'length'],
  ['finish_reason', null, privateMarker, 'unknown'],
] as const)('reports %s diagnostics without copying provider data', async (reason, content, finishReason, safeFinish) => {
  const providerFetch = vi.fn<typeof fetch>(async () => completion(content, finishReason))
  await expect(extractProvider({ ...config, openCodeKey: 'opencode', providerFetch }, source + privateMarker))
    .resolves.toEqual({
      state: 'unusable', usage: { total_tokens: 100 },
      diagnostic: { reason, provider: 'opencode', model: 'deepseek-v4.1-flash', finish_reason: safeFinish },
    })
})

it('reports an invalid response envelope as a separate JSON failure', async () => {
  const providerFetch = vi.fn<typeof fetch>(async () => new Response(privateMarker))
  await expect(extractProvider({ ...config, openAIKey: 'key', providerFetch }, source))
    .resolves.toEqual({ state: 'unusable', usage: null, diagnostic: {
      reason: 'response_json_parse', provider: 'openai', model: 'gpt-6-luna', finish_reason: null,
    } })
})

it.each([408, 409, 425, 429, 500, 502, 503, 504, 520, 522, 524, 529, 401, 501])(
  'classifies OpenCode HTTP %i and reads Retry-After', async status => {
    const providerFetch = vi.fn<typeof fetch>(async () => new Response(null, { status, headers: { 'Retry-After': '120' } }))
    await expect(extractProvider({ ...config, openCodeKey: 'opencode', providerFetch }, source))
      .resolves.toMatchObject({ state: 'confirmed_failure', status, retryable: status !== 401 && status !== 501,
        retryAfterSeconds: 120 })
    expect(providerFetch).toHaveBeenCalledOnce()
  },
)

it.each(['seconds', 'date'])('waits for Retry-After specified in %s before retrying OpenCode', async format => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-12-26T12:00:00Z'))
    const retryAfter = format === 'seconds' ? '1' : new Date(Date.now() + 1000).toUTCString()
    const providerFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': retryAfter } }))
      .mockImplementationOnce(async () => completion(JSON.stringify(extraction)))
    const result = extractProvider({ ...config, openCodeKey: 'opencode', providerFetch }, source)
    await vi.advanceTimersByTimeAsync(999)
    expect(providerFetch).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    expect(providerFetch).toHaveBeenCalledTimes(2)
    await expect(result).resolves.toMatchObject({ state: 'completed', result: reviewed })
  } finally {
    vi.useRealTimers()
  }
})

it.each([true, false])('uses OpenAI Responses when image is present (%s) or OpenCode is unset', async hasImage => {
  const providerFetch = vi.fn<typeof fetch>(async () => Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(extraction) }] }],
  }))
  const image = hasImage ? { bytes: new Uint8Array([1, 2, 3]), mime: 'image/jpeg' as const } : undefined
  await expect(extractProvider({
    ...config, providerFetch, openAIKey: 'openai', openCodeKey: hasImage ? 'opencode' : undefined,
  }, source, image)).resolves.toMatchObject({ state: 'completed', result: reviewed })
  const [url, request] = providerFetch.mock.calls[0]!
  expect(url).toBe('https://api.openai.com/v1/responses')
  const headers = new Headers(request?.headers)
  expect(headers.get('Authorization')).toBe('Bearer openai')
  expect(headers.has('x-opencode-session')).toBe(false)
  expect(JSON.parse(String(request?.body)).input[0].content).toEqual([
    { type: 'input_text', text: source },
    ...(hasImage ? [{ type: 'input_image', detail: 'high', image_url: 'data:image/jpeg;base64,AQID' }] : []),
  ])
})
