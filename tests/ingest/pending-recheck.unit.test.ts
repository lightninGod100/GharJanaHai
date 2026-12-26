import { expect, it, vi } from 'vitest'
import { recheckPendingIngest } from '../../supabase/functions/_shared/ingest/listing-quality.ts'

const facebook = 'https://www.facebook.com/groups/example/posts/123'
const reddit = 'https://www.reddit.com/r/example/comments/abc123/flat_for_rent/'
const moderationUrl = 'https://api.openai.com/v1/moderations'
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

function fixture(overrides: Record<string, unknown> = {}, flagged = false, sourceHtml?: string) {
  const row = {
    id: 'pending', version: '1:1', canonical_url: facebook, source_kind: 'chrome_push',
    raw_text: 'Flat for rent. Monthly rent: Rs 24000', rent: null, flags: ['rent_unconfirmed'],
    posted_at: daysAgo(3), seen_at: daysAgo(1), date_from_connector: false, allow_date_estimate: false,
    ...overrides,
  }
  const rpc = vi.fn<(name: string, params?: object) => Promise<unknown>>(async name =>
    name === 'ingest_pending_recheck_batch' ? [row] : 'published')
  const fetcher = vi.fn<typeof fetch>(async input => {
    if (input === moderationUrl) return Response.json({ results: [{ flagged, categories: { sexual: flagged } }] })
    if (sourceHtml) return new Response(sourceHtml, { headers: { 'Content-Type': 'text/html' } })
    return new Response(null, { status: 403 })
  })
  const recheck = () => recheckPendingIngest(rpc, 'all', null, 'key', fetcher)
  return { rpc, fetcher, recheck }
}

it.each([
  ['Facebook with a captured timestamp', facebook, daysAgo(3), ['rent_unconfirmed']],
  ['Reddit with a captured timestamp', reddit, daysAgo(3), ['rent_unconfirmed']],
  ['Facebook with an estimated date', facebook, null, ['rent_unconfirmed', 'date_estimated']],
] as const)('publishes %s after moderation without fetching the source', async (_name, canonical_url, posted_at, flags) => {
  const { rpc, fetcher, recheck } = fixture({ canonical_url, posted_at, flags })
  expect(await recheck()).toMatchObject({ published: 1, failed: 0 })
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([moderationUrl])
  expect(rpc).toHaveBeenCalledWith('ingest_apply_pending_recheck', {
    p_item: 'pending', p_version: '1:1', p_posted_at: posted_at, p_rent: 24000,
  })
  expect(fetcher.mock.invocationCallOrder[0]!).toBeLessThan(rpc.mock.invocationCallOrder[1]!)
})

it.each([
  ['a missing source link flag', { flags: ['source_link_missing'] }],
  ['an unverified source flag', { flags: ['source_unverified'] }],
  ['an invalid source URL', { canonical_url: 'http://www.facebook.com/groups/example/posts/123' }],
  ['unconfirmed rent', { raw_text: 'Flat for rent. Security deposit: Rs 24000' }],
  ['a parsed rent that differs from the stored rent', { raw_text: 'Flat for rent ₹42,000', rent: 40000 }],
  ['sale evidence', { raw_text: 'Flat for sale or rent. Monthly rent: Rs 24000' }],
  ['an old captured date', { posted_at: daysAgo(30) }],
  ['a future captured date', { posted_at: daysAgo(-1) }],
  ['an unconfirmed date', { posted_at: null, flags: ['rent_unconfirmed', 'date_unconfirmed'] }],
  ['an old estimated date', { posted_at: null, seen_at: daysAgo(8), flags: ['date_estimated'] }],
] as const)('keeps Chrome push pending with %s', async (_name, overrides) => {
  const { rpc, fetcher, recheck } = fixture(overrides)
  expect(await recheck()).toMatchObject({ kept_pending: 1, failed: 0 })
  expect(fetcher).not.toHaveBeenCalled()
  expect(rpc).toHaveBeenCalledTimes(1)
})

it('keeps Chrome push pending when OpenAI moderation flags the text', async () => {
  const { rpc, fetcher, recheck } = fixture({}, true)
  expect(await recheck()).toMatchObject({ kept_pending: 1, failed: 0 })
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([moderationUrl])
  expect(rpc).toHaveBeenCalledTimes(1)
})

it.each([
  ['portal_search', 'https://nextflat.in/listing/123', '<h1>Flat for rent</h1>'],
  ['tg_channel', 'https://t.me/pune_rentals/123?embed=1', '<div class="tgme_widget_message_text js-message_text">Flat for rent</div>'],
] as const)('still probes %s before moderation', async (source_kind, probeUrl, sourceHtml) => {
  const { fetcher, recheck } = fixture({
    source_kind, canonical_url: probeUrl.split('?')[0], date_from_connector: true, flags: ['source_unverified'],
  }, false, sourceHtml)
  expect(await recheck()).toMatchObject({ published: 1, failed: 0 })
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([probeUrl, moderationUrl])
})
