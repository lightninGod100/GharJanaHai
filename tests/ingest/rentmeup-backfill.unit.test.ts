import { expect, it } from 'vitest'
import { createIngestPollHandler } from '../../supabase/functions/_shared/ingest/runner'
import { fetchRentMeUpBackfillDetail } from '../../supabase/functions/_shared/ingest/rentmeup-backfill'

const origin = 'https://rentmeup.in'
const now = Date.parse('2026-12-22T00:00:00Z')

function fixture(region: string, slug: string, day = '2026-12-15') {
  const url = origin + '/property/details/42/flat-' + slug
  const data = {
    '@type': 'Apartment', url, name: 'Flat 🏠', description: '₹25,000 · पुणे &#x1F680;',
    address: { addressRegion: region, addressLocality: 'Brookfield', streetAddress: 'Main Road' },
    geo: { latitude: 12.95, longitude: 77.67 },
    offers: { validFrom: day, price: 25000, priceCurrency: 'INR' },
    image: ['/assets/images/uploads/one.jpeg', '/assets/images/uploads/two.webp'],
  }
  const requests: string[] = []
  const fetcher: typeof fetch = async (input) => {
    requests.push(String(input))
    return String(input) === url
      ? new Response('<script type="application/ld+json">' + JSON.stringify(data) + '</script>')
      : new Response(null, { status: 301, headers: { Location: url } })
  }
  return { read: () => fetchRentMeUpBackfillDetail('42', fetcher, now), url, data, requests, fetcher }
}

it('routes a dated Pune listing through the usual parser', async () => {
  const page = fixture('Pune', 'pune')
  expect(await page.read()).toMatchObject({
    kind: 'pune', city: 'pune',
    candidate: { external_id: '42', canonical_url: page.url, posted_at: '2026-12-14T18:30:00.000Z', raw_text: expect.stringContaining('₹25,000 · पुणे 🚀') },
  })
  expect(page.requests).toEqual([origin + '/property/details/42', page.url])
})

it('skips Pune outside the exact 29-day window', async () => {
  expect(await fixture('Pune', 'pune', '2026-11-23').read()).toEqual({ kind: 'skip', city: 'pune' })
  expect(await fixture('Pune', 'pune', '2026-11-24').read()).toMatchObject({ kind: 'pune' })
  expect(await fixture('Pune', 'pune', '2026-12-23').read()).toEqual({ kind: 'skip', city: 'pune' })
})

it('archives an old Bangalore listing with source metadata and Unicode', async () => {
  const page = fixture('bangalore-bengaluru', 'bangalore-bengaluru', '2026-04-18')
  expect(await page.read()).toEqual({
    kind: 'archive', city: 'bengaluru',
    archive: {
      source: 'rentmeup', external_id: '42', city: 'bengaluru', canonical_url: page.url,
      title: 'Flat 🏠', raw_description: '₹25,000 · पुणे 🚀', rent_inr: 25000,
      address: page.data.address, latitude: 12.95, longitude: 77.67, posted_at: '2026-04-17T18:30:00.000Z',
      photo_urls: page.data.image.map(path => origin + path), json_ld: page.data,
    },
  })
})

it('skips other cities and fails closed on conflicting target cities', async () => {
  expect(await fixture('Lucknow', 'lucknow').read()).toEqual({ kind: 'skip', city: 'lucknow' })
  await expect(fixture('Bangalore', 'pune').read()).rejects.toThrow('city mismatch')
})

it('skips missing IDs and refuses redirects outside the listing detail path', async () => {
  expect(await fetchRentMeUpBackfillDetail('42', async () => new Response(null, { status: 404 }), now))
    .toEqual({ kind: 'missing' })
  let requests = 0
  await expect(fetchRentMeUpBackfillDetail('42', async () => {
    requests++
    return new Response(null, { status: 301, headers: { Location: '/property-listing' } })
  }, now)).rejects.toThrow('invalid redirect')
  expect(requests).toBe(1)
})

it('recognizes the portal soft 404 by its title and error heading', async () => {
  const fetcher = async () => new Response('<title>404 Error</title><h1>Oh oh! Page not found.</h1>')
  expect(await fetchRentMeUpBackfillDetail('42', fetcher, now)).toEqual({ kind: 'missing' })
})

it('rejects unauthorized calls and skips ineligible IDs before contacting Supabase', async () => {
  const secret = 'test-secret-for-ingest-poll-only'
  const calls: string[] = []
  const page = fixture('Bangalore', 'bangalore-bengaluru')
  const handle = createIngestPollHandler({
    url: 'https://abcdefghijklmnopqrst.supabase.co', serviceKey: 'test-key', invocationSecret: secret,
    phonePepper: 'test-pepper',
    providerFetch: page.fetcher,
    backendFetch: async input => {
      calls.push(String(input))
      throw new Error('Unexpected database call')
    },
  })
  const request = (key: string, id = '42') => new Request('https://test.example/ingest-poll', {
    method: 'POST', headers: { 'x-ingest-secret': key },
    body: JSON.stringify({ action: 'rentmeup_backfill', id }),
  })
  expect((await handle(request('wrong'))).status).toBe(401)
  expect(page.requests).toEqual([])
  expect((await handle(request(secret, '../property-listing'))).status).toBe(400)
  expect(await (await handle(request(secret))).json()).toEqual({ status: 'skipped' })
  expect(calls).toEqual([])
})
