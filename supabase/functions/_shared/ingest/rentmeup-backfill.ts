import {
  parseRentMeUpDetail, portalHeaders, readRentMeUpData, rentMeUpFields, rentMeUpListingLink,
  type RawCandidate, type RentMeUpLink,
} from './connectors.ts'

const origin = 'https://rentmeup.in'

function cityKey(value: string) {
  const key = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return /^(?:bangalore|bengaluru|bangalore-bengaluru|bengaluru-bangalore)$/.test(key) ? 'bengaluru' : key
}

export function inPublishWindow(posted: number, now: number) {
  return posted <= now && posted >= now - 29 * 86_400_000
}

export type RentMeUpArchive = {
  source: 'rentmeup'
  external_id: string
  city: 'bengaluru'
  canonical_url: string
  title: string
  raw_description: string
  rent_inr: number | null
  address: Record<string, unknown>
  latitude: number | null
  longitude: number | null
  posted_at: string | null
  photo_urls: string[]
  json_ld: Record<string, unknown>
}

type Detail =
  | { kind: 'missing' }
  | { kind: 'skip'; city: string }
  | { kind: 'pune'; city: 'pune'; candidate: RawCandidate }
  | { kind: 'archive'; city: 'bengaluru'; archive: RentMeUpArchive }

export async function fetchRentMeUpBackfillDetail(
  id: string, fetcher: typeof fetch, now: number, listing?: RentMeUpLink,
): Promise<Detail> {
  if (!/^[1-9]\d*$/.test(id)) throw new Error('Invalid RentMeUp ID')
  const parsed = listing && rentMeUpListingLink(listing.url)
  if (listing && parsed?.id !== id) throw new Error('Invalid RentMeUp listing URL')
  const url = parsed?.url ?? origin + '/property/details/' + id
  const request = (input: string) => fetcher(input, {
    headers: portalHeaders, redirect: 'manual', signal: AbortSignal.timeout(12_000),
  })
  let response = await request(url)
  let redirectLink = null
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    redirectLink = rentMeUpListingLink(response.headers.get('location') ?? '')
    await response.body?.cancel()
    if (redirectLink?.id !== id) throw new Error('RentMeUp invalid redirect')
    response = await request(redirectLink.url)
  }
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 404) return { kind: 'missing' }
    throw new Error('RentMeUp HTTP ' + response.status)
  }
  const html = await response.text()
  // RentMeUp serves this error template with HTTP 200 for some nonexistent IDs.
  if (/<title>\s*404 Error\s*<\/title>/i.test(html) && /<h1>\s*Oh oh! Page not found\.\s*<\/h1>/i.test(html)) {
    return { kind: 'missing' }
  }
  const data = readRentMeUpData(html, id)
  const link = rentMeUpListingLink(typeof data?.url === 'string' ? data.url : '')
  if (!data || !link || (redirectLink && redirectLink.url !== link.url)) {
    throw new Error('RentMeUp missing or inconsistent listing data')
  }
  const { address, title, description, rent, latitude, longitude, postedAt, photoUrls } = rentMeUpFields(data)
  const city = cityKey(typeof address.addressRegion === 'string' ? address.addressRegion : '')
  const slug = link.url.split('/').at(-1)!.toLowerCase()
  const slugCity = /(?:^|-)pune$/.test(slug) ? 'pune'
    : /(?:^|-)(?:bangalore|bengaluru|bangalore-bengaluru|bengaluru-bangalore)$/.test(slug) ? 'bengaluru' : null
  if (!city || ((slugCity || city === 'pune' || city === 'bengaluru') && city !== slugCity)) {
    throw new Error('RentMeUp city mismatch')
  }
  if (city === 'bengaluru') {
    return {
      kind: 'archive', city,
      archive: {
        source: 'rentmeup', external_id: id, city, canonical_url: link.url,
        title, raw_description: description, rent_inr: rent, address, latitude, longitude,
        posted_at: postedAt, photo_urls: photoUrls, json_ld: data,
      },
    }
  }
  if (city === 'pune' && inPublishWindow(Date.parse(postedAt ?? ''), now)) {
    const candidate = parseRentMeUpDetail(html, link, 'Public listing on RentMeUp', data)
    if (!candidate) throw new Error('RentMeUp Pune listing failed validation')
    return { kind: 'pune', city, candidate }
  }
  return { kind: 'skip', city }
}
