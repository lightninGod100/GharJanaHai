import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { fetchPortalSearch } from '../../supabase/functions/_shared/ingest/connectors'
import { probeListing } from '../../supabase/functions/_shared/ingest/listing-quality'

const origin = 'https://rentmeup.in'
const listUrl = origin + '/flats-and-rooms-in-pune'
const detailUrl = origin + '/property/details/1201/3bhk-flat-rent-in-kharadi'
const list = readFileSync(new URL('./rentmeup-list.html', import.meta.url), 'utf8')
const detail = readFileSync(new URL('./rentmeup-detail.html', import.meta.url), 'utf8')

it('loads each unseen detail once and retains the canonical link, date, structured fields and Unicode', async () => {
  const pages = new Map([
    [listUrl, list], [detailUrl, detail],
    [origin + '/property/details/1202/no-detail', '<html>No apartment data</html>'],
    [origin + '/property/details/1203/broken-detail', '<script type="application/ld+json">{bad}</script>'],
  ])
  const fetcher = vi.fn<typeof fetch>(async input => {
    const page = pages.get(String(input))
    if (!page) throw new Error('Unexpected fetch')
    return new Response(page)
  })
  const alreadyIngested = vi.fn(async (ids: string[]) => new Set(ids.filter(id => id === '1204')))
  const result = await fetchPortalSearch('rentmeup_pune', {}, fetcher, undefined, alreadyIngested)
  expect(alreadyIngested).toHaveBeenCalledWith(['1201', '1202', '1203', '1204'])
  expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([...pages.keys()])
  expect(result).toMatchObject({
    status: 'ok', skippedItems: 2, duplicateItems: 1,
    items: [{
      external_id: '1201', canonical_url: detailUrl, posted_at: '2026-12-14T18:30:00.000Z', source_dated: true,
      raw_text: expect.stringContaining('\u{1f3e0} Family preferred. Available in January.\r\nRent \u20b928,000.'),
      photo_urls: [origin + '/assets/images/uploads/room.jpeg', origin + '/assets/images/uploads/kitchen.jpeg'],
      source_point: [73.94, 18.55],
      structured: {
        locality: 'Kharadi', category: 'flat', rent_basis: 'flat', bhk: 3,
        household: { furnishing: 'unfurnished' }, charges: [{ type: 'rent', amount_inr: 28000, due: 'monthly' }],
      },
    }],
  })
})

it('verifies matched RentMeUp rental detail and reuses the posting date', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response(detail, { headers: { 'content-type': 'text/html' } }))
  expect(await probeListing(detailUrl, fetcher)).toMatchObject({
    verifiedRental: true, retry: false, postedAt: '2026-12-14T18:30:00.000Z',
  })
  await probeListing(origin + '/property-listing', fetcher)
  expect(fetcher).toHaveBeenCalledTimes(1)
})
