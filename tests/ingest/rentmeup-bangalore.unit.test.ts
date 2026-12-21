import { expect, it, vi } from 'vitest'
import { parseRentMeUpListingLinks } from '../../supabase/functions/_shared/ingest/connectors'
import type { RentMeUpArchiveStore } from '../../supabase/functions/_shared/ingest/rentmeup-bangalore'
import { createIngestPollHandler } from '../../supabase/functions/_shared/ingest/runner'

const origin = 'https://rentmeup.in'
const listUrl = origin + '/flats-and-rooms-in-bangalore'
const listing = (id: string, city = 'bangalore-bengaluru') => origin + '/property/details/' + id + '/flat-' + city
const list = `
  <a href="/property/details/101/flat-bangalore-bengaluru">Known</a>
  <a href="${listing('101')}?a=1&amp;b=2">Duplicate</a>
  <a href="${listing('102')}">New Bangalore</a>
  <a href="/property/details/103/flat-pune">Pune</a>
  <a href="${listing('104')}">Conflicting city</a>
  <a href="${listing('105')}">Gone</a>
  <a href="https://other.example/property/details/106/flat-bangalore">Other site</a>
  <a href="/property-listing">Load more</a>`

function detail(url: string, addressRegion: string) {
  return new Response(`<script type="application/ld+json">${JSON.stringify({
    '@type': 'Apartment', url, address: { addressRegion }, name: 'Flat',
    offers: { validFrom: '2026-12-15', price: 25000 },
    image: ['/assets/images/uploads/photo.jpeg'],
  })}</script>`)
}

function setup() {
  const urls = [listing('101'), listing('102'), listing('103', 'pune'), listing('104'), listing('105')]
  const providerFetch = vi.fn<typeof fetch>(async input => {
    switch (input) {
      case listUrl: return new Response(list)
      case urls[1]: return detail(urls[1]!, 'Bangalore-Bengaluru')
      case urls[2]: return detail(urls[2]!, 'Pune')
      case urls[3]: return detail(urls[3]!, 'Pune')
      case urls[4]: return new Response(null, { status: 404 })
      default: throw new Error('Unexpected provider request')
    }
  })
  const archive = {
    knownIds: vi.fn<RentMeUpArchiveStore['knownIds']>(async () => ['101']),
    upsert: vi.fn<RentMeUpArchiveStore['upsert']>(async () => 1),
  }
  const backendFetch = vi.fn<typeof fetch>(() => { throw new Error('Unexpected public RPC') })
  const handle = createIngestPollHandler({
    url: 'https://example.supabase.co', invocationSecret: 'test-secret-for-ingest-poll-only',
    serviceKey: '', phonePepper: '', providerFetch, backendFetch, rentMeUpArchive: archive,
  })
  const request = (secret = 'test-secret-for-ingest-poll-only') => new Request('https://example.test/ingest-poll', {
    method: 'POST', headers: { 'x-ingest-secret': secret },
    body: JSON.stringify({ action: 'rentmeup_bangalore_archive' }),
  })
  return { archive, backendFetch, handle, providerFetch, request, urls }
}

it('extracts and deduplicates same-origin listing links from the public Bangalore page', () => {
  expect(parseRentMeUpListingLinks(list)).toEqual(['101', '102', '103', '104', '105'].map(id => ({
    id, url: listing(id, id === '103' ? 'pune' : undefined),
  })))
})

it('checks known IDs before fetching details and writes only validated Bangalore rows', async () => {
  const { archive, backendFetch, handle, providerFetch, request, urls } = setup()
  const response = await handle(request())
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ status: 'partial', found: 5, known: 1, archived: 1, skipped: 2, failed: 1 })
  expect(archive.knownIds).toHaveBeenCalledExactlyOnceWith(['101', '102', '103', '104', '105'])
  expect(archive.upsert).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({
    external_id: '102', city: 'bangalore', canonical_url: urls[1], rent_inr: 25000,
    photo_urls: [origin + '/assets/images/uploads/photo.jpeg'],
  })])
  expect(providerFetch.mock.calls.map(([url]) => url)).toEqual([listUrl, ...urls.slice(1)])
  expect(backendFetch).not.toHaveBeenCalled()
})

it('rejects an unauthorized archive action before any I/O', async () => {
  const { archive, backendFetch, handle, providerFetch, request } = setup()
  expect((await handle(request('wrong'))).status).toBe(401)
  expect(providerFetch).not.toHaveBeenCalled()
  expect(backendFetch).not.toHaveBeenCalled()
  expect(archive.knownIds).not.toHaveBeenCalled()
  expect(archive.upsert).not.toHaveBeenCalled()
})

it('only fetches the public listing page when every ID is already archived', async () => {
  const { archive, backendFetch, handle, providerFetch, request } = setup()
  archive.knownIds.mockImplementationOnce(async ids => ids)
  const response = await handle(request())
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ status: 'ok', found: 5, known: 5, archived: 0, skipped: 0, failed: 0 })
  expect(providerFetch.mock.calls.map(([url]) => url)).toEqual([listUrl])
  expect(archive.upsert).not.toHaveBeenCalled()
  expect(backendFetch).not.toHaveBeenCalled()
})

it('stops at ID lookup failure and reports archive write failure without using public ingest', async () => {
  const { archive, backendFetch, handle, providerFetch, request } = setup()
  archive.knownIds.mockRejectedValueOnce(new Error('Database unavailable'))
  expect((await handle(request())).status).toBe(503)
  expect(providerFetch.mock.calls.map(([url]) => url)).toEqual([listUrl])
  expect(archive.upsert).not.toHaveBeenCalled()
  archive.upsert.mockRejectedValueOnce(new Error('Database unavailable'))
  expect((await handle(request())).status).toBe(503)
  expect(backendFetch).not.toHaveBeenCalled()
})
