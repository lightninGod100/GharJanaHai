import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { cities, ingestCityFromHandle } from '../../supabase/functions/_shared/geo-cities.ts'
import { fetchPortalSearch, fetchTelegramChannel } from '../../supabase/functions/_shared/ingest/connectors.ts'
import { createIngestPollHandler } from '../../supabase/functions/_shared/ingest/runner.ts'
import { runLiveListingChecks, saleEvidence } from '../../supabase/functions/_shared/ingest/listing-quality.ts'
import { resolveIngestLocality, resolvePin, resolvePlaceFallback } from '../../supabase/functions/_shared/ingest/geocode.ts'
import {
  bhkFromText, extractIndianPhones, hmacHex, isFlatmateOffer, isRentalRelevant, matchLocality, redactPhones, safetyFlags,
} from '../../supabase/functions/_shared/ingest/normalize.ts'

describe('six-city rental screening', () => {
  it.each([
    'Flat for rent behind Audi showroom',
    'Room available. Rent 36k. Also selling my 1 year old Cooler',
    '2BHK available at ₹14,667/mo. Buy | Sell | Rent | Resale',
    '1RK STUDIO FLAT AVAILABLE FOR RENT Juhu, also suitable for commercial office use',
    '1RK STUDIO FLAT AVAILABLE FOR RENT Juhu… also suitable for commercial office use',
    '2BHK flat near Infosys office, for rent 25k',
    'Furnished room near my office available for rent. Rent 12000',
    '2bhk fully furnish flat at baner behind audi showroom… Rent 36k',
    '₹41,000/month - 2 BHK Apartment',
    'Furnished bedroom available in Kharadi',
  ])('keeps the residential rental %s', text => {
    expect(isRentalRelevant(text)).toBe(true)
    expect(saleEvidence(text)).toBe(false)
  })

  it.each([
    'Office space for rent at ₹41,000/month',
    'Shop for rent, near a residential apartment complex',
    'Warehouse for rent with a furnished staff room',
    '5000 sq ft warehouse with staff room, rent 80000',
    'Showroom with 2 rooms. Rent Rs 90000',
    'Commercial space with 2 rooms available on lease, rent 60000',
    '2 BHK flat for sale. Buy | Sell | Rent | Resale',
    'Plot for sale in Gurgaon',
    '2 BHK flat for sale, currently generating rent 36k',
  ])('rejects %s in the prefilter', text => {
    expect(isRentalRelevant(text)).toBe(false)
  })

  it.each([
    'Selling my 2BHK in Kharadi, furnished, 85 lakh',
    'Selling 2 BHK in Baner. Immediate possession. 90 lakh',
    'Resale 2BHK flat 85 lakh, rent 25000/month potential',
  ])('detects a property sale in %s', text => {
    expect(saleEvidence(text)).toBe(true)
    expect(isRentalRelevant(text)).toBe(false)
  })
})

describe('Delhi NCR ingest sector resolution', () => {
  const localities = [
    { id: '62', name: 'Sector 62 Noida', aliases: ['Noida Sector 62', 'sector62'], lng: 77.36, lat: 28.62 },
    { id: '137', name: 'Sector 137 Noida', aliases: [], lng: 77.39, lat: 28.51 },
    { id: '52', name: 'Sector 52 Gurgaon', aliases: ['Gurugram Sector 52'], lng: 77.07, lat: 28.43 },
    { id: '69', name: 'Sector 69 Gurgaon', aliases: [], lng: 77.03, lat: 28.40 },
    { id: 'gurgaon', name: 'Gurgaon', aliases: ['Gurugram'], lng: 77.02, lat: 28.46 },
    { id: 'noida', name: 'Noida', aliases: [], lng: 77.38, lat: 28.57 },
    { id: 'greater-noida', name: 'Greater Noida', aliases: [], lng: 77.51, lat: 28.47 },
    { id: 'golf-extension', name: 'Golf Course Extension Road', aliases: ['Golf Course Extension Gurgaon'], lng: 77.07, lat: 28.41 },
  ]

  it.each([
    ['sector62', 'Rental in sector62', null],
    ['sector 69, gurgaon', 'PG / Hostel in sector 69', '69'],
    ['Sector 62 Noida', 'Flat in Sector 62', '62'],
    ['Sector 62 Noida', 'Flat in Sector 62 near Golf Course Extension', '62'],
    ['Sector 62 Noida', '2BHK in Sector 62 Noida near Sector 63 metro', '62'],
    ['Sector 137 Noida', '2BHK Sector 137 Noida, on Noida Greater Noida Expressway', '137'],
    ['Sector 62 Noida', 'Flat in Sector 63 near Sector 64 metro, Noida', null],
    ['Sector 62', '2BHK in Sector 62 Noida near Sector 63 metro', null],
    ['Sector 62 Noida', 'Greater Noida Sector 62', null],
    ['Sector 62 Noida', 'Flat in Sector 62 Greater Noida, commute to Noida', null],
    ['sector62', 'Rental in sector62 noida', '62'],
    ['Gurgaon', 'Room for rent in Sector52, Gurgaon', '52'],
    ['Sector 91', 'Rental in Sector 91, Gurugram', null],
    [null, 'Rental in Noida Sector98', null],
    ['Sector 12', 'Room available in Sector 12, Greater Noida', null],
    [null, 'Flat for rent in Sector 99', null],
    ['Noida', 'Flat in Sector 99. Also considering Gurgaon or Noida', null],
    ['sector62', 'Flat for rent in Sector62 Gurgaon', null],
  ])('resolves %s in %s', (extracted, text, expected) => {
    expect(resolveIngestLocality(extracted, text, localities, 'delhi_ncr')?.id ?? null).toBe(expected)
  })
})

describe('flatmate offer intent', () => {
  it.each([
    'Looking for a flatmate with an available room in HSR Layout. My budget is 15k',
    'I’m looking for a room or replacement in Baner. Budget 15k. Please DM if any room available',
    'Need a room in Velachery, open to replacement. Budget 15000. Ping me if flat is available',
    'Looking for a flatmate to search for a 2BHK together, vacating my flat this month. Budget 15k each',
    'Looking for a flatmate with an available room. Rent 15000. DM if any room is available',
    'Open to replacement. Need a flat. Ping me if a flat is available. Rent 15000',
    'Looking for a flatmate to find a flat together. Rent 15000',
    'Looking for a flatmate. Available room. Deposit 15000',
    'Female flatmate wanted in Baner. Flat not yet finalized. Rent 15000. Deposit 30000.',
    'Open to replacement in a 2BHK in Baner. Rent 15000.',
    'रूम पार्टनर हवा आहे. 2BHK भाडे 15000.',
  ])('keeps the seeker classification for %s', text => {
    expect(isFlatmateOffer(text, 15000)).toBe(false)
  })

  it.each([
    ['Looking for a vegetarian female flatmate in Kharadi. Rent: ₹11500/month', 11500],
    ['Looking for a flatmate. A room in my flat is available for 15000', 15000],
    ['Looking for my replacement in a 2BHK. 15000', 15000],
    ['Looking for a roommate. 15k per month', 15000],
    ['Looking for a flatmate. 15000/mo', 15000],
    ['Female flatmate wanted for a room in our 2BHK. Rent 15000. Deposit 30000.', 15000],
    ['रूम पार्टनर हवा आहे. 1BHK भाडे-15000 Deposit: 30000.', null],
  ])('accepts a source-backed offer for %s', (text, rent) => {
    expect(isFlatmateOffer(text, rent)).toBe(true)
  })
})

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

const noBrokerBengaluruFlats = 'https://www.nobroker.in/flats-for-rent-in-bangalore_bangalore'
const noBrokerBengaluruPgs = 'https://www.nobroker.in/pg-in-bangalore_bangalore'
const noBrokerBengaluruPgLocality = 'https://www.nobroker.in/pg-in-hsr_layout_bangalore'
const noBrokerBengaluruFlatUrl = 'https://www.nobroker.in/property/2-bhk-apartment-for-rent-in-hsr-layout-bangalore-for-rs-22000/flat/detail'
const noBrokerBengaluruPgUrl = 'https://www.nobroker.in/property/pg/pg-hostel-for-boys-in-hsr-layout-bangalore-for-rs-7000/pg/detail'
const magicBricksBengaluruSearch = 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Bangalore'
const nextFlatBengaluruSearch = 'https://nextflat.in/flats/flats-in-bengaluru'
const magicBricksPhoto = 'https://img.staticmb.com/mbphoto/property/example/86446337_1_room.jpg'

function magicBricksListing(city: string, id = '4d423836343436333337', name = '2 BHK Flat for rent') {
  return {
    url: 'https://www.magicbricks.com/propertyDetails/2-BHK-1000-Sq-ft-Multistorey-Apartment-FOR-Rent-HSR-Layout-in-' + city + '&id=' + id,
    name,
  }
}

function magicBricksPage(...items: object[]) {
  return '<script type="application/ld+json">' + JSON.stringify({
    '@graph': [{ '@type': 'ItemList', itemListElement: items.map(item => ({ item })) }],
  }) + '</script>'
}

function nextFlatListing(uid: string, city = 'Bengaluru', created_at = '2026-12-22T10:00:00Z') {
  return { uid, category: 'whole_flat', configuration: '2bhk', rent: 25000, created_at,
    locality: { name: 'HSR Layout', city }, has_photos: true, featured_picture: { file_path: '/uploads/room.webp' } }
}

function nextFlatPage(...results: object[]) {
  return '<script>self.__next_f.push([1,' + JSON.stringify(JSON.stringify({ results })) + '])</script>'
}

describe('Mumbai, Chennai and Delhi NCR connectors', () => {
  it.each([
    ['mumbai', 'andheri-east-navi-mumbai', 'andheri east'],
    ['chennai', 'adyar-chennai', 'adyar'],
    ['delhi_ncr', 'sector-137-greater_noida', 'sector 137, greater noida'],
  ])('extracts %s flats and PG localities from detail slugs', async (city, location, locality) => {
    for (const [category, fixture] of [['flat', noBrokerBengaluruFlatUrl], ['pg', noBrokerBengaluruPgUrl]] as const) {
      const url = fixture.replace('hsr-layout-bangalore', location)
      const handle = category === 'flat' ? 'nobroker_' + city : 'nobroker_pg_' + city
      const result = await fetchPortalSearch(handle, {}, async () =>
        new Response('<a href="' + fixture + '">Wrong city</a><a href="' + url + '">Listing</a>'))
      expect(result.items).toHaveLength(1)
      expect(result.items[0]).toMatchObject({ canonical_url: url, structured: { category, locality } })
    }
  })

  it('interleaves Delhi, Gurgaon and Noida before expanded NoBroker polling applies its cap', async () => {
    const flats = 'https://www.nobroker.in/flats-for-rent-in-'
    const feeds = ['delhi-delhi', 'gurgaon-gurgaon', 'noida-noida'].map(path => flats + path)
    const fetcher = vi.fn<typeof fetch>(async request => {
      const url = new URL(String(request))
      const metro = url.pathname.split('-').at(-1)
      const page = url.searchParams.get('pageNo') ?? '1'
      const html = Array.from({ length: 20 }, (_, i) =>
        '/property/2-bhk-flat-for-rent-in-sector-62-' + metro + '-for-rs-22000/' + metro + '-' + page + '-' + i + '/detail')
      return new Response(html.join(' '))
    })
    const result = await fetchPortalSearch('nobroker_delhi_ncr', { urls: feeds.slice(1), max_pages: 2 }, fetcher)
    expect(result.status).toBe('ok')
    expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual(feeds.flatMap(url => [url, url + '?pageNo=2']).sort())
    expect(result.items).toHaveLength(120)
    expect(result.items.slice(0, 3).map(item => item.structured?.locality)).toEqual([
      'sector 62, delhi', 'sector 62, gurgaon', 'sector 62, noida',
    ])
    expect(result.items.slice(0, 40).some(item => item.external_id.startsWith('noida-'))).toBe(true)
    const rejected = await fetchPortalSearch('nobroker_delhi_ncr', { urls: [noBrokerBengaluruFlats] }, fetcher)
    expect(rejected.status).toBe('failed')
    expect(fetcher).toHaveBeenCalledTimes(6)
  })

  it.each([
    ['mumbai', 'Mumbai', 'Navi-Mumbai', 'Powai, Mumbai', 'Maharashtra', 'Powai'],
    ['chennai', 'Chennai', 'Chennai', 'Adyar, Chennai', 'Tamil Nadu', 'Adyar'],
    ['delhi_ncr', 'Noida', 'Greater-Noida', 'Sector 137, Greater Noida', 'Uttar Pradesh', 'Sector 137, greater noida'],
  ])('parses %s MagicBricks results within the expected city', async (city, market, detail, area, region, locality) => {
    const url = magicBricksBengaluruSearch.replace('Bangalore', market) + '&postedSince=1'
    const fetcher = vi.fn<typeof fetch>(async () => new Response(magicBricksPage(
      magicBricksListing('Bangalore'),
      { ...magicBricksListing(detail), image: magicBricksPhoto, address: { addressRegion: region, addressLocality: area } },
    )))
    const result = await fetchPortalSearch('magicbricks_' + city, { url }, fetcher)
    expect(fetcher.mock.calls.map(([request]) => request)).toEqual([url])
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({ structured: { locality }, photo_urls: [magicBricksPhoto] })
  })

  it('uses only verified NextFlat markets and keeps dates per feed in a Delhi NCR backfill', async () => {
    const cutoff = new Date(Date.now() - 86_400_000).toISOString()
    const fetcher = vi.fn<typeof fetch>(async request => new Response(String(request).includes('gurugram')
      ? nextFlatPage(nextFlatListing('gur-old', 'Gurugram', '2020-01-01T00:00:00Z'))
      : nextFlatPage(nextFlatListing('noida-fresh', 'Noida', date), nextFlatListing('pune-fresh', 'Pune', date))))
    const noida = nextFlatBengaluruSearch.replace('bengaluru', 'noida')
    const gurugram = nextFlatBengaluruSearch.replace('bengaluru', 'gurugram')
    const backfill = { page: 2, postedSince: cutoff }
    const result = await fetchPortalSearch('nextflat_delhi_ncr', { urls: [noida] }, fetcher, backfill)
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([gurugram + '/page/2', noida + '/page/2'])
    expect(result).toMatchObject({ status: 'ok', olderPage: false, items: [
      { external_id: 'noida-fresh', structured: { locality: 'HSR Layout, noida' }, source_dated: true },
    ] })

    const partial = await fetchPortalSearch('nextflat_delhi_ncr', { urls: [noida] }, async request =>
      String(request).includes('gurugram') ? new Response(null, { status: 503 })
        : new Response(nextFlatPage(nextFlatListing('noida-fresh', 'Noida', date))), backfill)
    expect(partial).toMatchObject({ status: 'partial', httpStatus: 503, olderPage: false, items: [
      { external_id: 'noida-fresh', source_dated: true },
    ] })

    const mumbai = await fetchPortalSearch('nextflat_mumbai', {}, async () =>
      new Response(nextFlatPage(nextFlatListing('mum-fresh', 'Mumbai', date), nextFlatListing('pune-fresh', 'Pune', date))))
    expect(mumbai.items.map(item => item.external_id)).toEqual(['mum-fresh'])
    expect(await fetchPortalSearch('nextflat_chennai', {}, fetcher)).toMatchObject({ status: 'failed', error: 'Unknown portal connector' })
  })
})

describe('Hyderabad connectors', () => {
  const flats = 'https://www.nobroker.in/flats-for-rent-in-hyderabad_hyderabad'
  const pgs = 'https://www.nobroker.in/pg-in-hyderabad_hyderabad'
  const pgLocality = 'https://www.nobroker.in/pg-in-hitech_city_hyderabad'
  const flat = noBrokerBengaluruFlatUrl.replace('hsr-layout-bangalore', 'gachibowli-hyderabad')
  const pg = noBrokerBengaluruPgUrl.replace('hsr-layout-bangalore', 'hitec-city-hyderabad')
  const magicBricks = magicBricksBengaluruSearch.replace('Bangalore', 'Hyderabad')
  const nextFlat = nextFlatBengaluruSearch.replace('bengaluru', 'hyderabad')

  it('extracts NoBroker Flats JSON-LD and rejects another city', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('<script type="application/ld+json">' + JSON.stringify({
      '@type': 'ItemList', itemListElement: [
        { url: noBrokerBengaluruFlatUrl }, { url: flat, name: '2 BHK Flat for Rent in Gachibowli, Hyderabad' },
      ],
    }) + '</script>'))
    const result = await fetchPortalSearch('nobroker_hyderabad', { max_pages: 2 }, fetcher)
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([flats, flats + '?pageNo=2'])
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({ canonical_url: flat, structured: { locality: 'Gachibowli', category: 'flat' } })
  })

  it('extracts NoBroker PG links from the city and locality searches', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      new Response('<a href="' + noBrokerBengaluruPgUrl + '">Other city</a><a href="' + pg + '">PG</a>'))
    const result = await fetchPortalSearch('nobroker_pg_hyderabad', { urls: [pgLocality] }, fetcher)
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([pgs, pgLocality])
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({ canonical_url: pg, structured: { locality: 'hitec city', category: 'pg' } })
  })

  it('extracts Hyderabad MagicBricks localities and photos on the fresh search', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(magicBricksPage(
      magicBricksListing('Bangalore'),
      { ...magicBricksListing('Hyderabad'), image: magicBricksPhoto,
        address: { addressRegion: 'Telangana', addressLocality: 'Kondapur, Hyderabad' } },
      { ...magicBricksListing('Hyderabad', '4d423836343436333338'), address: { addressRegion: 'Karnataka' } },
    )))
    const result = await fetchPortalSearch('magicbricks_hyderabad', { url: magicBricks + '&postedSince=1', max_pages: 2 }, fetcher)
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([magicBricks + '&postedSince=1', magicBricks + '&postedSince=1&page=2'])
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({ structured: { locality: 'Kondapur' }, photo_urls: [magicBricksPhoto] })
  })

  it('filters NextFlat Hyderabad backfill rows by city and date', async () => {
    const before = new Date(Date.now() - 86_400_000).toISOString()
    const fetcher = vi.fn<typeof fetch>(async () => new Response(nextFlatPage(
      nextFlatListing('pune-11', 'Pune', date),
      nextFlatListing('hyd-new1', 'Hyderabad', date),
      nextFlatListing('hyd-old1', 'Hyderabad', '2020-01-01T00:00:00Z'),
    )))
    const result = await fetchPortalSearch('nextflat_hyderabad', {}, fetcher, { page: 2, postedSince: before })
    expect(fetcher.mock.calls[0]?.[0]).toBe(nextFlat + '/page/2')
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({ external_id: 'hyd-new1', source_dated: true,
      photo_urls: ['https://v1apinffk.svc.nextflat.in/api/uploads/room.webp'] })
  })
})

describe('MagicBricks and NextFlat Bengaluru connectors', () => {
  it('extracts nested offers, property photos and both city suffixes while rejecting other cities', async () => {
    const result = await fetchPortalSearch('magicbricks_bengaluru', {}, async () => new Response(magicBricksPage(
      { ...magicBricksListing('Bangalore'), price: 25000, itemOffered: {
        name: '2 BHK Flat for Rent in Sample Residency, HSR Layout, Bangalore',
        address: { addressLocality: 'HSR Layout, Bangalore', addressRegion: 'Bangalore' }, image: magicBricksPhoto,
      }, name: undefined },
      magicBricksListing('Bengaluru', '4d423836343436333338'),
      magicBricksListing('Pune', '4d423836343436333339', '2 BHK Flat for Rent in HSR Layout, Bangalore'),
      { ...magicBricksListing('Bangalore', '4d423836343436333340'), address: { addressLocality: 'Kharadi', addressRegion: 'Pune' } },
    )))
    expect(result).toMatchObject({ status: 'ok', items: [
      { photo_urls: [magicBricksPhoto], structured: { locality: 'HSR Layout', bhk: 2, charges: [{ amount_inr: 25000 }] } },
      { structured: { locality: 'HSR Layout' } },
    ] })
  })

  it('keeps MagicBricks freshness on page two and parses the Bengaluru suffix in titles', async () => {
    const url = magicBricksBengaluruSearch + '&postedSince=1'
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(magicBricksPage(
        magicBricksListing('Bangalore', '4d423836343436333337', '2 BHK Flat for Rent in Bellandur in Bengaluru'),
      )))
      .mockResolvedValueOnce(new Response(magicBricksPage(
        magicBricksListing('Bengaluru', '4d423836343436333338', '2 BHK Flat for Rent in Whitefield, Bengaluru'),
      )))
    const result = await fetchPortalSearch('magicbricks_bengaluru', { url, max_pages: 2 }, fetcher)
    expect(fetcher.mock.calls.map(([request]) => request)).toEqual([url, url + '&page=2'])
    expect(result.items.map(item => item.structured?.locality)).toEqual(['Bellandur', 'Whitefield'])
  })

  it('uses NextFlat locality cities, preserves photos and source dates, and paginates the canonical URL', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(nextFlatPage(nextFlatListing('bengaluru-1'), nextFlatListing('pune-id', 'Pune'),
        { ...nextFlatListing('missing-city', ''), city: '' })))
      .mockResolvedValueOnce(new Response(nextFlatPage(nextFlatListing('bengaluru-2', 'Bangalore'))))
    const result = await fetchPortalSearch('nextflat_bengaluru', { max_pages: 2 }, fetcher)
    expect(fetcher.mock.calls.map(([request]) => request)).toEqual([nextFlatBengaluruSearch, nextFlatBengaluruSearch + '/page/2'])
    expect(result.items.map(item => item.external_id)).toEqual(['bengaluru-1', 'bengaluru-2'])
    expect(result.items[0]).toMatchObject({
      posted_at: '2026-12-22T10:00:00Z', source_dated: true, structured: { locality: 'HSR Layout' },
      photo_urls: ['https://v1apinffk.svc.nextflat.in/api/uploads/room.webp'],
    })
  })

  it('applies NextFlat city and date filters to a Bengaluru backfill page', async () => {
    const now = new Date()
    const postedSince = new Date(now.getTime() - 86400000).toISOString()
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(nextFlatPage(
      nextFlatListing('bengaluru-1', 'Bengaluru', now.toISOString()),
      nextFlatListing('bengaluru-old', 'Bengaluru', '2020-01-01T00:00:00Z'),
      nextFlatListing('pune-id', 'Pune', now.toISOString()),
    )))
    const result = await fetchPortalSearch('nextflat_bengaluru', {}, fetcher, { page: 2, postedSince })
    expect(fetcher.mock.calls[0]?.[0]).toBe(nextFlatBengaluruSearch + '/page/2')
    expect(result).toMatchObject({ status: 'ok', olderPage: false, items: [{ external_id: 'bengaluru-1' }] })
  })

  it.each([
    ['magicbricks_bengaluru', magicBricksBengaluruSearch.replace('Bangalore', 'Pune')],
    ['magicbricks_pune', magicBricksBengaluruSearch],
    ['nextflat_bengaluru', nextFlatBengaluruSearch.replace('bengaluru', 'pune')],
    ['nextflat_bengaluru', nextFlatBengaluruSearch.replace('bengaluru', 'bangalore')],
    ['nextflat_pune', nextFlatBengaluruSearch],
  ])('rejects an out-of-scope URL for %s', async (portalHandle, url) => {
    const fetcher = vi.fn<typeof fetch>()
    expect(await fetchPortalSearch(portalHandle, { url }, fetcher)).toMatchObject({ error: 'Invalid portal search URL' })
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('City-scoped portal routing', () => {
  it('parses flat JSON-LD in both the live Apartment format and ItemList format', async () => {
    const title = '2 BHK Flat In Example Residency for Rent In HSR Layout'
    for (const data of [
      [{ '@type': 'Residence' }, { '@type': 'Apartment', url: noBrokerBengaluruFlatUrl, name: '4th Cross', description: title }],
      { '@type': 'ItemList', itemListElement: [{ item: { url: noBrokerBengaluruFlatUrl, name: title + ', Bangalore' } }] },
    ]) {
      const result = await fetchPortalSearch('nobroker_bengaluru', { url: noBrokerBengaluruFlats }, async () =>
        new Response('<script type="application/ld+json">' + JSON.stringify(data) + '</script>'),
      )
      expect(result).toMatchObject({ status: 'ok', items: [{
        canonical_url: noBrokerBengaluruFlatUrl,
        structured: {
          category: 'flat', locality: 'HSR Layout', society: 'Example Residency', bhk: 2,
          charges: expect.arrayContaining([expect.objectContaining({ type: 'rent', amount_inr: 22000 })]),
        },
      }] })
    }
  })

  it('fetches Bengaluru PG locality URLs and strips both city suffixes from HTML detail slugs', async () => {
    const second = noBrokerBengaluruPgUrl.replace('-bangalore-', '--bengaluru-').replace('/pg/detail', '/second/detail')
    const wrongCity = noBrokerBengaluruPgUrl.replace('-bangalore-', '-pune-').replace('/pg/detail', '/wrong-city/detail')
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('<a href="' + noBrokerBengaluruPgUrl + '">PG</a>'))
      .mockResolvedValueOnce(new Response('<a href="' + second + '">PG</a><a href="' + wrongCity + '">PG</a>'))
    const result = await fetchPortalSearch('nobroker_pg_bengaluru', {
      url: noBrokerBengaluruPgs, urls: [noBrokerBengaluruPgLocality],
    }, fetcher)
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([noBrokerBengaluruPgs, noBrokerBengaluruPgLocality])
    expect(result.items.map(item => [item.canonical_url, item.structured?.locality, item.structured?.category]))
      .toEqual([[noBrokerBengaluruPgUrl, 'hsr layout', 'pg'], [second, 'hsr layout', 'pg']])
  })

  it.each([
    ['nobroker_bengaluru', { url: 'https://www.nobroker.in/flats-for-rent-in-pune_pune' }],
    ['nobroker_bengaluru', { url: 'https://example.invalid/flats-for-rent-in-bangalore_bangalore' }],
    ['nobroker_pg_bengaluru', { urls: ['https://www.nobroker.in/pg-in-kharadi_pune'] }],
    ['nobroker_pg_bengaluru', { urls: ['https://www.nobroker.in/property/pg-in-hsr_layout_bangalore'] }],
  ])('rejects a search URL outside %s scope before fetching', async (handle, config) => {
    const fetcher = vi.fn<typeof fetch>()
    expect(await fetchPortalSearch(handle, config, fetcher)).toMatchObject({ error: 'Invalid portal search URL' })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it.each([
    {
      portalHandle: 'nobroker_bengaluru', category: 'flat', detail: noBrokerBengaluruFlatUrl,
      urls: [noBrokerBengaluruFlats, noBrokerBengaluruFlats + '?pageNo=2', noBrokerBengaluruFlats + '?pageNo=3'],
      config: { max_pages: 3 },
    },
    {
      portalHandle: 'nobroker_pg_bengaluru', category: 'pg', detail: noBrokerBengaluruPgUrl,
      urls: [noBrokerBengaluruPgs, noBrokerBengaluruPgLocality, 'https://www.nobroker.in/pg-in-whitefield_bangalore'],
      config: { max_pages: 1, urls: [noBrokerBengaluruPgLocality, 'https://www.nobroker.in/pg-in-whitefield_bangalore'] },
    },
    {
      portalHandle: 'magicbricks_bengaluru', category: 'flat',
      urls: [magicBricksBengaluruSearch, magicBricksBengaluruSearch + '&page=2', magicBricksBengaluruSearch + '&page=3'],
      config: { max_pages: 3 },
      pageHtml: (ids: string[]) => magicBricksPage(...ids.map((id) => ({
        ...magicBricksListing('Bangalore', id), price: 25000,
      }))),
    },
    {
      portalHandle: 'nextflat_bengaluru', category: 'flat',
      urls: [nextFlatBengaluruSearch, nextFlatBengaluruSearch + '/page/2', nextFlatBengaluruSearch + '/page/3'],
      config: { max_pages: 3 },
      pageHtml: (ids: string[]) => nextFlatPage(...ids.map(id => nextFlatListing(id, 'Bengaluru', date))),
    },
    {
      portalHandle: 'nobroker_hyderabad', category: 'flat',
      detail: noBrokerBengaluruFlatUrl.replace('hsr-layout-bangalore', 'gachibowli-hyderabad'),
      urls: ['', '?pageNo=2', '?pageNo=3'].map(page => 'https://www.nobroker.in/flats-for-rent-in-hyderabad_hyderabad' + page),
      config: { max_pages: 3 },
    },
    {
      portalHandle: 'nobroker_pg_hyderabad', category: 'pg',
      detail: noBrokerBengaluruPgUrl.replace('hsr-layout-bangalore', 'gachibowli-hyderabad'),
      urls: ['hyderabad', 'gachibowli', 'kondapur'].map(area => 'https://www.nobroker.in/pg-in-' + area + '_hyderabad'),
      config: { max_pages: 1, urls: ['https://www.nobroker.in/pg-in-gachibowli_hyderabad', 'https://www.nobroker.in/pg-in-kondapur_hyderabad'] },
    },
    {
      portalHandle: 'magicbricks_hyderabad', category: 'flat',
      urls: ['', '&page=2', '&page=3'].map(page => magicBricksBengaluruSearch.replace('Bangalore', 'Hyderabad') + page),
      config: { max_pages: 3 },
      pageHtml: (ids: string[]) => magicBricksPage(...ids.map(id => ({
        ...magicBricksListing('Hyderabad', id), address: { addressLocality: 'Gachibowli' }, price: 25000,
      }))),
    },
    {
      portalHandle: 'nextflat_hyderabad', category: 'flat',
      urls: ['', '/page/2', '/page/3'].map(page => nextFlatBengaluruSearch.replace('bengaluru', 'hyderabad') + page),
      config: { max_pages: 3 },
      pageHtml: (ids: string[]) => nextFlatPage(...ids.map(id => ({
        ...nextFlatListing(id, 'Hyderabad', date), locality: { name: 'Gachibowli', city: 'Hyderabad' },
      }))),
    },
  ])('routes and caps $portalHandle at 40 new items per expanded run', async ({ portalHandle, category, detail, urls, config, pageHtml }) => {
    const city = portalHandle.endsWith('_hyderabad') ? 'hyderabad' : 'bengaluru'
    const area = city === 'hyderabad'
      ? { id: 'hyd-gachibowli', name: 'Gachibowli', aliases: [], lng: 78.35, lat: 17.44 }
      : { id: 'blr-hsr-layout', name: 'HSR Layout', aliases: [], lng: 77.64, lat: 12.91 }
    const save = vi.fn()
    const secret = 'test-secret-for-ingest-poll-only'
    const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
      const rpc = String(input).split('/').at(-1)
      const body = JSON.parse(String(init?.body))
      if (rpc === 'ingest_claim_sources') return Response.json([{
        source_id: portalHandle, run_id: 'run-id', kind: 'portal_search',
        handle: portalHandle, city, config, cursor: null,
      }])
      if (rpc === 'ingest_localities') return Response.json(body.p_city === city ? [area] : [locality])
      if (rpc === 'ingest_check_item') return Response.json({ duplicate: false, phone_clusters_30d: 0 })
      if (rpc === 'ingest_save_item') {
        save(body.p_item)
        return Response.json({ stage: body.p_item.stage })
      }
      if (rpc === 'ingest_finish_run') return Response.json(true)
      if (rpc === 'ingest_purge_expired') return Response.json(0)
      throw new Error('Unexpected RPC: ' + rpc)
    })
    const providerFetch = vi.fn<typeof fetch>(async input => {
      const page = urls.indexOf(String(input))
      if (pageHtml) return new Response(pageHtml(Array.from({ length: page < 2 ? 20 : 1 }, (_, index) =>
        '414243' + String(page * 20 + index).padStart(3, '0'),
      )))
      const links = Array.from({ length: page < 2 ? 20 : 1 }, (_, index) => {
        const url = detail?.replace(/[^/]+\/detail$/, `listing-${page}-${index}/detail`)
        return '<a href="' + url + '">Listing</a>'
      })
      return new Response(links.join(''))
    })
    const handle = createIngestPollHandler({
      url: 'https://abcdefghijklmnopqrst.supabase.co', serviceKey: 'test-key', invocationSecret: secret,
      phonePepper: 'unit-test-pepper', backendFetch, providerFetch,
    })
    const response = await handle(new Request('https://test.example/ingest-poll', {
      method: 'POST', headers: { 'x-ingest-secret': secret },
    }))

    expect(await response.json()).toMatchObject({ fetched: 41, new_items: 40, llm_calls: 0, runs: [{ status: 'partial', finalized: true }] })
    expect(providerFetch.mock.calls.map(([url]) => url)).toEqual(urls)
    expect(save).toHaveBeenCalledTimes(40)
    for (const [item] of save.mock.calls) {
      expect(item).toMatchObject({
        source_id: portalHandle, stage: 'queued', locality_id: area.id,
        preview: { category, locality_id: area.id, precision: 'approx_area' },
      })
      if (portalHandle.startsWith('nextflat_')) expect(item.posted_at).toBe(date)
      if (portalHandle.startsWith('magicbricks_')) expect(item.posted_at).toBeNull()
      const [lng, lat] = item.preview.point
      expect(Math.abs(lng - area.lng)).toBeLessThanOrEqual(0.002)
      expect(Math.abs(lat - area.lat)).toBeLessThanOrEqual(0.002)
    }
    const localityRequests = backendFetch.mock.calls.filter(([url]) => String(url).endsWith('/ingest_localities'))
    expect(localityRequests.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([{ p_city: city }])
  })

  it.each([
    ['nobroker_bengaluru', 'NoBroker', 'pune'],
    ['nobroker_pg_bengaluru', 'NoBroker', 'pune'],
    ['magicbricks_bengaluru', 'MagicBricks', 'pune'],
    ['nextflat_bengaluru', 'NextFlat', 'pune'],
    ['magicbricks_bengaluru', 'MagicBricks', undefined],
    ['nextflat_bengaluru', 'NextFlat', undefined],
    ['nobroker_hyderabad', 'NoBroker', 'pune'],
    ['nobroker_pg_hyderabad', 'NoBroker', 'bengaluru'],
    ['magicbricks_hyderabad', 'MagicBricks', undefined],
    ['nextflat_hyderabad', 'NextFlat', 'bengaluru'],
    ...(['mumbai', 'chennai', 'delhi_ncr'] as const).flatMap(city => [
      ['nobroker_' + city, 'NoBroker', 'pune'],
      ['nobroker_pg_' + city, 'NoBroker', 'bengaluru'],
      ['magicbricks_' + city, 'MagicBricks', undefined],
      ...(city === 'chennai' ? [] : [['nextflat_' + city, 'NextFlat', 'hyderabad']]),
    ] as [string, string, string | undefined][]),
  ])('fails a %s claim with an invalid city (%s, %s) before collecting', async (portalHandle, name, city) => {
    const secret = 'test-secret-for-ingest-poll-only'
    const backendFetch = vi.fn<typeof fetch>(async input => {
      const rpc = String(input).split('/').at(-1)
      if (rpc === 'ingest_claim_sources') return Response.json([{
        source_id: 'wrong-city-source', run_id: 'run-id', kind: 'portal_search',
        handle: portalHandle, city, config: {}, cursor: null,
      }])
      if (rpc === 'ingest_finish_run') return Response.json(true)
      if (rpc === 'ingest_purge_expired') return Response.json(0)
      throw new Error('Unexpected RPC: ' + rpc)
    })
    const providerFetch = vi.fn<typeof fetch>()
    const handle = createIngestPollHandler({
      url: 'https://abcdefghijklmnopqrst.supabase.co', serviceKey: 'test-key', invocationSecret: secret,
      phonePepper: 'unit-test-pepper', backendFetch, providerFetch,
    })
    const response = await handle(new Request('https://test.example/ingest-poll', {
      method: 'POST', headers: { 'x-ingest-secret': secret },
    }))
    expect(await response.json()).toMatchObject({ runs: [{
      status: 'failed', finalized: true, fetched: 0,
      error: name + ' ' + cities[ingestCityFromHandle(portalHandle)!].name + ' source has an invalid city',
    }] })
    expect(providerFetch).not.toHaveBeenCalled()
    expect(backendFetch.mock.calls.map(([url]) => String(url).split('/').at(-1)))
      .toEqual(['ingest_claim_sources', 'ingest_finish_run', 'ingest_purge_expired'])
  })

  it.each([
    { handles: undefined, claimed: ['nextflat_pune'] },
    { handles: ['nextflat_bengaluru'], claimed: ['nextflat_bengaluru'] },
    { handles: ['nextflat_hyderabad'], claimed: ['nextflat_hyderabad'] },
    { handles: ['nextflat_bengaluru', 'nextflat_pune'], claimed: null },
    { handles: ['magicbricks_bengaluru'], claimed: null },
  ])('claims only the selected NextFlat source for backfill ($handles)', async ({ handles, claimed }) => {
    const secret = 'test-secret-for-ingest-poll-only'
    const backendFetch = vi.fn<typeof fetch>().mockResolvedValue(Response.json([]))
    const handle = createIngestPollHandler({
      url: 'https://abcdefghijklmnopqrst.supabase.co', serviceKey: 'test-key', invocationSecret: secret,
      phonePepper: 'unit-test-pepper', backendFetch,
    })
    const response = await handle(new Request('https://test.example/ingest-poll', {
      method: 'POST', headers: { 'x-ingest-secret': secret },
      body: JSON.stringify({ handles, nextflat_backfill: { page: 2, postedSince: date } }),
    }))
    if (claimed) {
      expect(response.status).toBe(200)
      expect(JSON.parse(String(backendFetch.mock.calls[0]?.[1]?.body))).toEqual({ p_handles: claimed, p_force: true })
    } else {
      expect(response.status).toBe(400)
      expect(backendFetch).not.toHaveBeenCalled()
    }
  })
})

const magicBricksUrl = 'https://www.magicbricks.com/propertyDetails/3-BHK-1500-Sq-ft-Multistorey-Apartment-FOR-Rent-Viman-Nagar-in-Pune&id=4d423834393032333837'
const magicBricks = '<script type="application/ld+json">' + JSON.stringify({
  '@type': 'ItemList',
  itemListElement: [{ item: { url: magicBricksUrl, name: 'Flat for rent', offers: { price: 50000 } } }],
}) + '</script>'

describe('morning listing checks', () => {
  it('records an already-rented source page as a removal candidate', async () => {
    const rpc = vi.fn(async (name: string) => {
      if (name === 'claim_live_listing_checks') return [{ id: 'listing', lease: 'lease', source_url: noBrokerUrl }]
      if (name === 'finish_live_listing_check') return true
      throw new Error(name)
    })
    const fetcher = async () => new Response('<h1>This flat is already rented</h1>', {
      headers: { 'content-type': 'text/html' },
    })

    expect(await runLiveListingChecks(rpc, 'https://backend.example', '', fetcher))
      .toEqual({ checked: 1, flagged: 1, retry: 0, errors: 0 })
    expect(rpc.mock.calls).toEqual([
      ['claim_live_listing_checks', { p_limit: 12 }],
      ['finish_live_listing_check', {
        p_listing: 'listing', p_lease: 'lease', p_reason: 'removed_candidate',
        p_destination: null, p_retry: false,
      }],
    ])
  })
})

describe('pull connectors', () => {
  it('fetches a numbered NextFlat page and keeps only dated listings within the backfill window', async () => {
    const results = [
      { uid: 'recent-flat', created_at: '2026-12-04T12:00:00Z' },
      { uid: 'older-flat', created_at: '2026-11-15T12:00:00Z' },
      { uid: 'undated-flat' },
    ]
    const html = '<script>self.__next_f.push([1,' + JSON.stringify(JSON.stringify({ results })) + '])</script>'
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(html))
    const opts = { page: 3, postedSince: '2026-11-20T00:00:00Z' }
    const result = await fetchPortalSearch('nextflat_pune', {}, fetcher, opts)
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://nextflat.in/flats/flats-in-pune/page/3', expect.any(Object))
    expect(result).toMatchObject({ status: 'ok', items: [{ external_id: 'recent-flat' }], olderPage: false })
  })

  it('extracts BHK from a MagicBricks URL when the listing snippet omits it', async () => {
    const result = await fetchPortalSearch('magicbricks_pune', {}, async () => new Response(magicBricks))
    expect(result).toMatchObject({
      status: 'ok',
      items: [{
        canonical_url: magicBricksUrl,
        raw_text: 'Flat for rent\nViman Nagar\nRent: \u20b950000',
        structured: { bhk: 3 },
      }],
    })
  })

  it('decodes Telegram text, reads dates, drops old posts and stops at the cursor', async () => {
    const withinWindow = new Date(Date.now() - 20 * 86_400_000).toISOString()
    const outsideWindow = new Date(Date.now() - 35 * 86_400_000).toISOString()
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(
      '<div data-post="test/13"><time datetime="' + withinWindow + '"></time>' +
      '<div class="tgme_widget_message_text js-message_text">Rent &amp; deposit<br><b>&#8377;15,000</b> &#x1f3e0;</div></div>' +
      '<div data-post="test/12"><time datetime="' + outsideWindow + '"></time>' +
      '<div class="tgme_widget_message_text">Old room</div></div>' +
      '<div data-post="test/11"><time datetime="' + date + '"></time>' +
      '<div class="tgme_widget_message_text">Already seen</div></div>',
    ))
    const result = await fetchTelegramChannel('test', {}, { last_id: 11 }, fetcher)
    expect(result).toMatchObject({
      status: 'ok', nextCursor: { last_id: 13 },
      items: [{
        external_id: '13', canonical_url: 'https://t.me/test/13',
        posted_at: withinWindow, raw_text: 'Rent & deposit\n₹15,000 🏠',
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

  it.each([
    ['flatmate_pg_pune', 'https://www.flatmate.in/pg-in-pune', flatMate, 'pg', 'bed', 21000],
    ['nobroker_pg_pune', 'https://www.nobroker.in/pg-in-pune_pune', noBroker, 'pg', 'bed', 23000],
  ])('maps %s to its source category and rent basis', async (handle, url, html, category, rentBasis, rent) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(html))
    const result = await fetchPortalSearch(handle, { url }, fetcher)
    const charges: { type: string; amount_inr: number | null; state: string }[] = [
      { type: 'rent', amount_inr: rent, state: 'amount' },
    ]
    if (handle === 'nobroker_pg_pune') charges.push({ type: 'brokerage', amount_inr: null, state: 'zero' })
    expect(result).toMatchObject({
      status: 'ok',
      items: [{ structured: { category, rent_basis: rentBasis, charges } }],
    })
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(url, expect.any(Object))
    if (handle === 'flatmate_pg_pune') {
      expect(result.items[0]?.canonical_url).toBe('https://www.flatmate.in/pg/42')
    }
  })

  it('reads unique NoBroker PG detail links when JSON-LD has no ItemList', async () => {
    const prefix = 'https://www.nobroker.in'
    const links = [
      '/property/pg/pg-hostel-for-girls-in-patil-buwa-nagar-rd-pune-for-rs-10000/girls/detail',
      '/property/pg/pg-hostel-for-anyone-in--kharadi-pune-for-rs-null/anyone/detail',
      '/property/pg/pg-hostel-for-boys-in-hinjewadi-pune-for-rs-5500/boys/detail',
    ]
    const html = '<script type="application/ld+json">{"@type":"WebSite"}</script>' +
      [...links, links[0]].map((link) => '<a href="' + link + '">View PG</a>').join('')
    const result = await fetchPortalSearch('nobroker_pg_pune', {}, async () => new Response(html))
    expect(result).toMatchObject({
      status: 'ok',
      items: [
        { id: 'girls', locality: 'patil buwa nagar rd', gender: 'female', rent: 10000, state: 'amount' },
        { id: 'anyone', locality: 'kharadi', gender: 'any', rent: null, state: 'unknown' },
        { id: 'boys', locality: 'hinjewadi', gender: 'male', rent: 5500, state: 'amount' },
      ].map(({ id, locality, gender, rent, state }, index) => ({
        external_id: id, canonical_url: prefix + links[index],
        raw_text: expect.stringContaining('PG / Hostel in ' + locality),
        structured: {
          category: 'pg', rent_basis: 'bed', locality, household: { gender },
          charges: [{ type: 'rent', amount_inr: rent, state }, { type: 'brokerage', state: 'zero' }],
        },
      })),
    })
  })

  it('excludes FlatMate room seekers from both vacancy sources and portal connectors', async () => {
    const fetcher = vi.fn<typeof fetch>()
    expect(await fetchPortalSearch('flatmate_flatmates_pune', {}, fetcher)).toMatchObject({
      status: 'failed', error: 'Unknown portal connector', items: [],
    })
    expect(fetcher).not.toHaveBeenCalled()
    const migration = readFileSync(new URL(
      '../../supabase/migrations/20261216140000_ingest_automation_and_localities.sql', import.meta.url,
    ), 'utf8')
    expect([...migration.matchAll(/\('(?:tg_channel|portal_search)', '([^']+)'/g)].map((row) => row[1]))
      .toEqual(['pune_rooms_rental', 'pune_pg_flats', 'flatmate_pg_pune', 'nobroker_pg_pune', 'magicbricks_pune'])
  })

  it('maps MagicBricks ItemList, with locality, rent and ID fallbacks', async () => {
    const url = 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Pune'
    const prefix = 'https://www.magicbricks.com/propertyDetails/'
    const firstPath = '2-BHK-FOR-Rent-Aundh-in-Pune'
    const secondPath = '1-BHK-FOR-Rent-Kalyani-Nagar-in-Pune'
    const html = '<script type="application/ld+json">' + JSON.stringify({
      '@graph': [{
        '@type': 'ItemList',
        itemListElement: [
          { item: { url: 'https://example.com/propertyDetails/invalid', name: 'Invalid' } },
          { item: {
            url: prefix + firstPath + '?src=search&id=Ab123', name: '2 BHK flat for rent',
            offers: { price: '25,000' }, address: { addressLocality: 'Shivajinagar' },
          } },
          { item: { url: prefix + secondPath, name: '1 BHK flat for rent', price: 18000 } },
        ],
      }],
    }) + '</script>'
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(html))
    const result = await fetchPortalSearch('magicbricks_pune', { url }, fetcher)
    expect(result).toMatchObject({
      status: 'ok',
      items: [
        {
          external_id: 'Ab123', canonical_url: prefix + firstPath + '&id=Ab123',
          structured: {
            category: 'flat', rent_basis: 'flat', bhk: 2, locality: 'Shivajinagar',
            charges: [{ type: 'rent', amount_inr: 25000 }],
          },
        },
        {
          external_id: expect.stringMatching(/^[a-f0-9]{64}$/), canonical_url: prefix + secondPath,
          structured: { bhk: 1, locality: 'Kalyani Nagar', charges: [{ type: 'rent', amount_inr: 18000 }] },
        },
      ],
    })
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(url, expect.any(Object))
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

describe('expanded portal polls', () => {
  const noBrokerSearch = 'https://www.nobroker.in/flats-for-rent-in-pune_pune'
  const flatMateSearch = 'https://www.flatmate.in/flats-for-rent-in-pune'

  const noBrokerPage = (...ids: string[]) => new Response(
    ids.map(id => '<a href="' + noBrokerUrl.replace('/abc/', '/' + id + '/') + '">View flat</a>').join(''),
  )
  const flatMatePage = (...ids: string[]) => new Response('<script id="__NEXT_DATA__">' + JSON.stringify({
    props: { pageProps: { serverData: ids.map(id => ({ id, address: 'Kharadi, Pune' })) } },
  }) + '</script>')

  it.each([['duplicate', ['one', 'two']], ['empty', []]])(
    'collects partially overlapping NoBroker pages and stops on a %s page',
    async (_kind, lastPage) => {
      const fetcher = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(noBrokerPage('one', 'two'))
        .mockResolvedValueOnce(noBrokerPage('two', 'three'))
        .mockResolvedValueOnce(noBrokerPage(...lastPage))
      const result = await fetchPortalSearch('nobroker_pune', { max_pages: 10 }, fetcher)

      expect(result.status).toBe('ok')
      expect(result.items.map(item => item.external_id)).toEqual(['one', 'two', 'three'])
      expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
        noBrokerSearch, noBrokerSearch + '?pageNo=2', noBrokerSearch + '?pageNo=3',
      ])
    },
  )

  it('keeps the MagicBricks freshness filter on subsequent pages', async () => {
    const url = 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Pune&postedSince=1'
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(magicBricks))
      .mockResolvedValueOnce(new Response(magicBricks.replace('4d423834393032333837', '4d423834393032333838')))
    const result = await fetchPortalSearch('magicbricks_pune', { url, max_pages: 2 }, fetcher)

    expect(result.status).toBe('ok')
    expect(result.items).toHaveLength(2)
    expect(fetcher.mock.calls.map(([request]) => request)).toEqual([url, url + '&page=2'])
  })

  it('deduplicates locality results and continues after a locality repeats the city-wide IDs', async () => {
    const kharadi = 'https://www.flatmate.in/flats-for-rent-in-kharadi-pune'
    const baner = 'https://www.flatmate.in/flats-for-rent-in-baner-pune'
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(flatMatePage('a', 'b'))
      .mockResolvedValueOnce(flatMatePage('b', 'a'))
      .mockResolvedValueOnce(flatMatePage('a', 'c'))
    const result = await fetchPortalSearch('flatmate_pune', { urls: [kharadi, baner, kharadi] }, fetcher)

    expect(result.status).toBe('ok')
    expect(result.items.map(item => item.external_id)).toEqual(['a', 'b', 'c'])
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([flatMateSearch, kharadi, baner])
  })

  it.each([403, 429])('returns collected candidates and the HTTP %d pause reason', async (status) => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(noBrokerPage('one'))
      .mockResolvedValueOnce(new Response('', { status }))
    const result = await fetchPortalSearch('nobroker_pune', { max_pages: 10 }, fetcher)

    expect(result).toMatchObject({
      status: 'blocked', httpStatus: status, pauseReason: 'Portal returned HTTP ' + status,
      items: [{ external_id: 'one' }],
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('keeps candidates when the poll budget aborts an in-flight page', async () => {
    const budget = new AbortController()
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(noBrokerPage('one'))
      .mockImplementationOnce(async (_url, init) => {
        budget.abort()
        init?.signal?.throwIfAborted()
        throw new Error('Budget signal was not passed to the request')
      })
    const result = await fetchPortalSearch('nobroker_pune', { max_pages: 10 }, fetcher, undefined, undefined, budget.signal)

    expect(result).toMatchObject({ status: 'partial', httpStatus: 200, items: [{ external_id: 'one' }] })
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)
  })

  it('rejects a locality URL outside the source search routes before making requests', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const result = await fetchPortalSearch('flatmate_pune', {
      urls: ['https://www.flatmate.in/pg-in-kharadi-pune'],
    }, fetcher)

    expect(result).toMatchObject({ status: 'failed', items: [] })
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('ingest normalization', () => {
  it.each([
    ['2.5 BHK', 2], ['3.5 BHK', 3], ['1.5 BHK', 1],
    ['1 RK', 0], ['1RK', 0], ['1-RK', 0], ['Studio flat', 0],
    ['Studio or 2.5 BHK', 2],
  ])('parses %s as layout %i', (text, expected) => {
    expect(bhkFromText(text)).toBe(expected)
  })

  it('distinguishes half-BHK rent offers from both their base and fractional digits', () => {
    expect(safetyFlags('2.5 BHK - 30k / 5 BHK - 30k')).toContain('multi_listing')
    expect(safetyFlags('2.5 BHK - 30k / 2 BHK - 30k')).toContain('multi_listing')
    expect(safetyFlags('2.5 BHK - 30k / 2.5BHK - 30000')).not.toContain('multi_listing')
  })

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

  it.each([
    ['Karvenager', 'Karve Nagar'],
    ['JM Road, Shivajinagar', 'Shivajinagar'],
    ['Model Colony', 'Shivajinagar'],
    ['Pimpri Chinchwad', 'Pimpri-Chinchwad'],
    ['PCMC', 'Pimpri-Chinchwad'],
    ['Pashan Sus Road', 'Pashan'],
    ['Dattavadi', 'Parvati'],
  ])('matches %s to %s', (source, expected) => {
    const localities = ['Karve Nagar', 'Shivajinagar', 'Pimpri-Chinchwad', 'Pashan', 'Parvati']
      .map((name) => ({ ...locality, name, id: name }))
    expect(matchLocality('Available near ' + source, localities)?.name).toBe(expected)
  })

  it.each([
    ['Dattavadi', 'Dattawadi', 'Parvati'],
    ['Gokhalenagar', 'Gokhale Nagar', 'Shivajinagar'],
  ])('uses the database alias %s ahead of older fallback localities', (alias, name, fallback) => {
    const localities = [
      { ...locality, name: fallback, id: fallback, aliases: [] },
      { ...locality, name, id: name, aliases: [alias] },
    ]
    expect(matchLocality('Available near ' + alias, localities)?.name).toBe(name)
  })

  it('matches the new Pune localities and prefers their canonical names over broader aliases', () => {
    const localities = ['Shivajinagar', 'Pimpri-Chinchwad', 'Wadgaon Sheri', 'Dhayari', 'Bhosari',
      'Pimpri', 'Chinchwad', 'Akurdi', 'Model Colony', 'Camp', 'NIBM']
      .map(name => ({ ...locality, name, id: name, aliases: [] }))
    for (const [source, expected] of Object.entries({
      'Wadgaon Sheri': 'Wadgaon Sheri', 'Vadgaon Sheri': 'Wadgaon Sheri',
      Wadgaonsheri: 'Wadgaon Sheri', Vadgaonsheri: 'Wadgaon Sheri',
      Dhayari: 'Dhayari', Bhosari: 'Bhosari', Pimpri: 'Pimpri', Chinchwad: 'Chinchwad',
      Akurdi: 'Akurdi', 'Model Colony': 'Model Colony', Camp: 'Camp', 'Pune Camp': 'Camp',
      'NIBM Road': 'NIBM', 'Pimpri Chinchwad': 'Pimpri-Chinchwad',
    })) expect(matchLocality('Available near ' + source, localities)?.name).toBe(expected)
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
  it('biases Hyderabad society geocoding and keeps its cache city-scoped', async () => {
    const area = { id: 'hyd-gachibowli', name: 'Gachibowli', aliases: [], lng: 78.35196, lat: 17.44362 }
    const point = [78.352, 17.444]
    const rpc = vi.fn(async (name: string): Promise<unknown> => {
      if (name === 'ingest_lookup_society') return { hit: false }
      if (name === 'ingest_reserve_budget') return true
      return 'hyd-society'
    })
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      features: [{ geometry: { coordinates: point }, properties: { rank: { confidence: 0.9 } } }],
    }))
    const pin = await resolvePin(area, 'Fixture Society', rpc, 'test-key', fetcher, 'fixture', [73.94, 18.55], 'hyderabad')

    expect(pin).toEqual({ point, precision: 'exact_society', society_id: 'hyd-society' })
    const query = new URL(String(fetcher.mock.calls[0]?.[0])).searchParams
    expect(query.get('text')).toBe('Fixture Society, Gachibowli, Hyderabad, India')
    expect(query.get('filter')).toBe('rect:78.15,17.2,78.73,17.65|countrycode:in')
    expect(query.get('bias')).toBe('proximity:78.35196,17.44362')
    expect(rpc).toHaveBeenCalledWith('ingest_lookup_society', {
      p_locality_id: 'hyd-gachibowli', p_norm_name: 'fixture', p_city: 'hyderabad',
    })
    expect(rpc).toHaveBeenCalledWith('ingest_cache_society', expect.objectContaining({
      p_city: 'hyderabad', p_locality_id: 'hyd-gachibowli', p_miss: false,
    }))
  })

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

describe('place fallback', () => {
  const point = [73.943, 18.551]
  const hit = { status: 'hit', locality_id: locality.id, lng: point[0], lat: point[1] }
  const expected = { locality, pin: { point, precision: 'approx_area', society_id: null } }
  const gurgaon = { ...locality, id: 'gurgaon', name: 'Gurgaon', aliases: ['Gurugram'], lng: 77.02, lat: 28.46 }

  it.each(['miss', 'outage', 'budget spent'])('uses broad NCR evidence after a specific place %s', async scenario => {
    const rpc = vi.fn(async (name: string) => {
      if (name === 'ingest_resolve_place_fallback') return { status: scenario === 'miss' ? 'miss' : 'lookup' }
      if (name === 'ingest_reserve_budget') return scenario !== 'budget spent'
      throw new Error('Unexpected RPC: ' + name)
    })
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }))
    await expect(resolvePlaceFallback('Palam Vihar, Gurgaon', null, 'Room in Palam Vihar, Gurgaon', [gurgaon],
      'delhi_ncr', rpc, 'key', fetcher)).resolves.toEqual({ locality: gurgaon, pin: null })
    expect(rpc).toHaveBeenCalledWith('ingest_resolve_place_fallback', {
      p_city_slug: 'delhi_ncr', p_place: 'Palam Vihar, Gurgaon',
    })
    expect(fetcher).toHaveBeenCalledTimes(scenario === 'outage' ? 1 : 0)
  })

  it('keeps the landmark pin when broad NCR evidence also exists', async () => {
    const palam = { ...gurgaon, id: 'palam', name: 'Palam Vihar' }
    const rpc = vi.fn().mockResolvedValue({ status: 'hit', locality_id: palam.id, lng: 77.024, lat: 28.463 })
    const fetcher = vi.fn<typeof fetch>()
    await expect(resolvePlaceFallback('Fixture Landmark, Gurgaon', null, '', [gurgaon, palam],
      'delhi_ncr', rpc, 'key', fetcher)).resolves.toEqual({
      locality: palam, pin: { point: [77.024, 28.463], precision: 'approx_area', society_id: null },
    })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('keeps the curated Kandivali directional aliases exact', () => {
    const areas = [
      { id: 'west', name: 'Kandivali West', aliases: ['Kandiwali West'], lng: 72.83, lat: 19.20 },
      { id: 'east', name: 'Kandivali East', aliases: ['Kandiwali East'], lng: 72.86, lat: 19.20 },
    ]
    expect(resolveIngestLocality('Kandiwali East', 'PG in Kandiwali East', areas, 'mumbai')?.id).toBe('east')
  })

  it.each(['society', 'metro', 'hub', 'geoapify'])('uses the database %s hit before reserving provider budget', async source => {
    const fetcher = vi.fn<typeof fetch>()
    const rpc = vi.fn().mockResolvedValue({ ...hit, source })
    await expect(resolvePlaceFallback('Fixture Landmark', null, '', [locality], 'pune', rpc, 'key', fetcher)).resolves.toEqual(expected)
    expect(rpc).toHaveBeenCalledExactlyOnceWith('ingest_resolve_place_fallback', {
      p_city_slug: 'pune', p_place: 'Fixture Landmark',
    })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('queries the city bounds, retains the provider pin after snapping, and reuses confirmed misses', async () => {
    const cache = new Map<string, object>()
    const rpc = vi.fn(async (name: string, params?: object) => {
      const { p_place = '', p_lng } = (params ?? {}) as { p_place?: string; p_lng?: number | null }
      if (name === 'ingest_resolve_place_fallback') return cache.get(p_place) ?? { status: 'lookup' }
      if (name === 'ingest_reserve_budget') return true
      const result = p_lng === point[0] ? hit : { status: 'miss' }
      cache.set(p_place, result)
      return result
    })
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({
        features: [{ properties: { lon: point[0], lat: point[1], country_code: 'in', rank: { confidence: 0.91 } } }],
      }))
      .mockResolvedValueOnce(Response.json({ features: [] }))
    const resolve = (place: string) => resolvePlaceFallback(place, null, '', [locality], 'pune', rpc, 'key', fetcher)
    await expect(resolve('Fixture Landmark')).resolves.toEqual(expected)
    await expect(resolve('Fixture Landmark')).resolves.toEqual(expected)
    await expect(resolve('Missing Place')).resolves.toBeNull()
    await expect(resolve('Missing Place')).resolves.toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(2)
    const params = new URL(String(fetcher.mock.calls[0]?.[0])).searchParams
    expect(params.get('text')).toBe('Fixture Landmark, Pune, India')
    expect(params.get('filter')).toBe('rect:' + cities.pune.bounds.join(',') + '|countrycode:in')
    expect(rpc).toHaveBeenCalledWith('ingest_cache_locality_resolution', {
      p_city_slug: 'pune', p_place: 'Fixture Landmark', p_lng: point[0], p_lat: point[1],
    })
    expect(rpc).toHaveBeenCalledWith('ingest_cache_locality_resolution', {
      p_city_slug: 'pune', p_place: 'Missing Place', p_lng: null, p_lat: null,
    })
  })

  it('tries a specific unseeded sector and leaves transient provider failures uncached', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }))
    const rpc = vi.fn(async (name: string) => name === 'ingest_reserve_budget' ? true : { status: 'lookup' })
    await expect(resolvePlaceFallback('Gurugram', null, 'Room in Sector 91, Gurugram', [],
      'delhi_ncr', rpc, 'key', fetcher)).resolves.toBeNull()
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['ingest_resolve_place_fallback', 'ingest_reserve_budget'])
    expect(new URL(String(fetcher.mock.calls[0]?.[0])).searchParams.get('text')).toBe('sector 91 gurgaon, Delhi NCR, India')
  })
})

describe('unmatched locality rematch action', () => {
  const now = new Date(Date.now() - 60_000).toISOString()
  const secret = 'test-secret-for-ingest-poll-only'
  const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const request = (options: object = {}) => new Request('https://fixture.invalid', {
    method: 'POST', headers: { 'x-ingest-secret': secret },
    body: JSON.stringify({ action: 'rematch_unmatched_localities', ...options }),
  })
  const item = (n: number) => ({
    id: id(n), source_id: id(99), run_id: null, city_slug: 'pune',
    raw_text: 'Room for rent in Fixture Landmark. Monthly rent 12000', canonical_url: 'https://www.facebook.com/groups/42/posts/' + n,
    extraction: {
      locality: 'Fixture Landmark', post_intent: 'rent_offer', category: 'room', rent_basis: 'room',
      charges: [{ type: 'rent', state: 'amount', due: 'monthly', amount_inr: 12000 }],
    },
    posted_at: now, seen_at: now, external_id: String(n), flags: ['locality_unmatched'],
    source_kind: 'chrome_push', source_handle: 'fb_chrome_pune', access: 'Public post',
  })

  it('reuses the normal rent, date, source, dedup and moderation gates before allowing the ordinary publish RPC', async () => {
    const rows = [
      item(1), { ...item(2), raw_text: 'Room in Fixture Landmark, for rent. Call for price' },
      { ...item(3), posted_at: '2020-01-01T00:00:00Z' },
      { ...item(4), flags: ['locality_unmatched', 'intent_overridden'] },
      { ...item(5), canonical_url: null }, item(6),
      { ...item(7), raw_text: 'Room in Fixture Landmark, for rent 12000. Moderation fixture' },
      { ...item(8), extraction: { ...item(8).extraction, locality: 'Kharadi' } },
      { ...item(9), raw_text: null },
      { ...item(10), source_kind: 'portal_search', source_handle: 'nobroker_pune', run_id: id(98),
        canonical_url: 'https://www.nobroker.in/fixture', posted_at: now.slice(0, 10) + 'T00:00:00Z' },
      { ...item(11), source_kind: 'portal_search', source_handle: 'nextflat_pune', run_id: id(98),
        canonical_url: 'https://nextflat.in/fixture', posted_at: now },
    ]
    const saves = new Map<string, Record<string, unknown>>()
    const published: string[] = []
    const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
      const rpc = String(input).split('/').at(-1)
      const body = JSON.parse(String(init?.body))
      if (rpc === 'ingest_claim_unmatched_localities') return Response.json({
        remaining_unmatched: 1,
        items: rows.filter(row => !body.p_after || row.id > body.p_after).slice(0, body.p_limit),
      })
      if (rpc === 'ingest_localities') return Response.json([locality])
      if (rpc === 'ingest_resolve_place_fallback') {
        return Response.json({ status: 'hit', locality_id: locality.id, lng: 73.943, lat: 18.551, source: 'hub' })
      }
      if (rpc === 'ingest_check_unmatched_locality') {
        return Response.json({ duplicate: body.p_item === id(6), reason: 'canonical_url', phone_clusters_30d: 0 })
      }
      if (rpc === 'ingest_save_item') {
        saves.set(body.p_item.external_id, body.p_item)
        return Response.json({ id: body.p_item.rematch_id, stage: body.p_item.stage, rematch_applied: true })
      }
      if (rpc === 'ingest_auto_publish') {
        published.push(body.p_item)
        return Response.json({ state: 'approved' })
      }
      throw new Error('Unexpected RPC: ' + rpc)
    })
    const providerFetch = vi.fn<typeof fetch>(async (input, init) => {
      if (/nobroker\.in|nextflat\.in/.test(String(input))) return new Response('<h1>Room for rent</h1>', {
        headers: { 'content-type': 'text/html' },
      })
      expect(String(input)).toBe('https://api.openai.com/v1/moderations')
      const flagged = String(init?.body).includes('Moderation fixture')
      return Response.json({ results: [{ flagged, categories: flagged ? { sexual: true } : {} }] })
    })
    const handle = createIngestPollHandler({
      url: 'https://backend.invalid', serviceKey: 'service-fixture', phonePepper: 'pepper',
      invocationSecret: secret, openAIKey: 'key', autoPublish: true, backendFetch, providerFetch,
    })
    const result = await handle(request({ limit: rows.length }))
    expect(result.status).toBe(200)
    expect(await result.json()).toEqual({
      scanned: 11, matched: 10, queued: 5, published: 4, failed: 0,
      remaining_unmatched: 1, geocoded: 0, next_after: null, done: true,
    })
    expect(published).toEqual([id(1), id(8), id(10), id(11)])
    expect(saves.get('1')).toMatchObject({
      locality_id: locality.id, preview: { precision: 'approx_area', point: [73.943, 18.551] },
    })
    expect(saves.get('2')).toMatchObject({ flags: ['rent_unconfirmed'], would_auto_publish: false })
    expect(saves.get('3')).toMatchObject({ flags: ['date_outside_publish_window'], would_auto_publish: false })
    expect(saves.get('4')).toMatchObject({ flags: ['intent_overridden'], would_auto_publish: false })
    expect(saves.get('5')).toMatchObject({ flags: ['source_link_missing'], would_auto_publish: false })
    expect(saves.get('6')).toMatchObject({ stage: 'duplicate' })
    expect(saves.get('7')).toMatchObject({ flags: ['nsfw_candidate'], would_auto_publish: false })
    expect(saves.get('10')).toMatchObject({ posted_at: null, flags: ['date_estimated'], preview: { posted_on: null } })
    expect(saves.get('11')).toMatchObject({ posted_at: now, flags: [], preview: {
      posted_on: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' }).format(new Date(now)),
    } })
    expect(backendFetch.mock.calls.filter(([url]) => String(url).endsWith('ingest_resolve_place_fallback'))).toHaveLength(9)
  })

  it('advances past a failed row and reports whether more rows follow the cursor', async () => {
    const rows = [item(1), item(2), item(3)]
    const checked: string[] = []
    const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
      const rpc = String(input).split('/').at(-1)
      const body = JSON.parse(String(init?.body))
      if (rpc === 'ingest_claim_unmatched_localities') return Response.json({
        remaining_unmatched: 3,
        items: rows.filter(row => !body.p_after || row.id > body.p_after).slice(0, body.p_limit),
      })
      if (rpc === 'ingest_localities') return Response.json([locality])
      if (rpc === 'ingest_resolve_place_fallback') return Response.json({
        status: 'hit', locality_id: locality.id, lng: 73.943, lat: 18.551,
      })
      if (rpc === 'ingest_check_unmatched_locality') {
        checked.push(body.p_item)
        if (body.p_item === id(1)) return new Response(null, { status: 500 })
        return Response.json({ duplicate: true, reason: 'canonical_url', phone_clusters_30d: 0 })
      }
      if (rpc === 'ingest_save_item') return Response.json({ stage: 'duplicate', rematch_applied: true })
      throw new Error('Unexpected RPC: ' + rpc)
    })
    const handle = createIngestPollHandler({
      url: 'https://backend.invalid', serviceKey: 'service-fixture', phonePepper: 'pepper',
      invocationSecret: secret, backendFetch,
    })
    const first = await handle(request({ limit: 2 }))
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ scanned: 2, failed: 1, matched: 1, next_after: id(2), done: false })
    const last = await handle(request({ limit: 1, after: id(2) }))
    expect(await last.json()).toMatchObject({ scanned: 1, failed: 0, matched: 1, next_after: null, done: true })
    expect(checked).toEqual([id(1), id(2), id(3)])
  })

  it('leaves the timed-out row after the cursor for retry', async () => {
    const budget = new AbortController()
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout')
      .mockImplementation(ms => ms === 100_000 ? budget.signal : timeout(ms))
    const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
      const rpc = String(input).split('/').at(-1)
      const body = JSON.parse(String(init?.body))
      if (rpc === 'ingest_claim_unmatched_localities') return Response.json({
        remaining_unmatched: 2, items: body.p_limit ? [{ ...item(1), raw_text: null }, item(2)] : [],
      })
      if (rpc === 'ingest_localities') return Response.json([locality])
      if (rpc === 'ingest_resolve_place_fallback') {
        budget.abort(new DOMException('Rematch timed out', 'TimeoutError'))
        init?.signal?.throwIfAborted()
      }
      throw new Error('Unexpected RPC: ' + rpc)
    })
    try {
      const handle = createIngestPollHandler({
        url: 'https://backend.invalid', serviceKey: 'service-fixture', phonePepper: 'pepper',
        invocationSecret: secret, backendFetch,
      })
      const response = await handle(request())
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ scanned: 1, failed: 0, next_after: id(1), done: false })
    } finally {
      timeoutSpy.mockRestore()
    }
  })

  it('caps the batch at 50 and provider attempts at 30, with Geoapify opt-in', async () => {
    const rows = Array.from({ length: 50 }, (_, n) => item(n + 1))
    const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
      const rpc = String(input).split('/').at(-1)
      const body = JSON.parse(String(init?.body))
      if (rpc === 'ingest_claim_unmatched_localities') {
        expect([1, 50]).toContain(body.p_limit)
        return Response.json({
          remaining_unmatched: 51,
          items: body.p_after ? [item(51)] : rows,
        })
      }
      if (rpc === 'ingest_localities') return Response.json([locality])
      if (rpc === 'ingest_resolve_place_fallback') return Response.json({ status: 'lookup' })
      if (rpc === 'ingest_reserve_budget') return Response.json(true)
      throw new Error('Unexpected RPC: ' + rpc)
    })
    const providerFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }))
    const handle = createIngestPollHandler({
      url: 'https://backend.invalid', serviceKey: 'service-fixture', phonePepper: 'pepper',
      invocationSecret: secret, geoapifyKey: 'key', backendFetch, providerFetch,
    })
    const disabled = await handle(request({ limit: 100 }))
    expect(await disabled.json()).toMatchObject({ scanned: 50, matched: 0, geocoded: 0, next_after: id(50) })
    expect(providerFetch).not.toHaveBeenCalled()
    const enabled = await handle(request({ limit: 100, allowGeocode: true }))
    expect(await enabled.json()).toMatchObject({ scanned: 50, matched: 0, geocoded: 30, next_after: id(50) })
    expect(providerFetch).toHaveBeenCalledTimes(30)
  })
})


describe('ingest poll handler', () => {
  it.each([
    {
      portalHandle: 'flatmate_pune', html: flatMate, area: locality,
      url: 'https://www.flatmate.in/flats-for-rent-in-pune',
      title: 'Flat for rent in Kharadi', bhk: null, gender: 'female',
    },
    {
      portalHandle: 'magicbricks_pune', html: magicBricks,
      area: { ...locality, id: 'pune-viman-nagar', name: 'Viman Nagar' },
      url: 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Pune',
      title: '3 BHK flat for rent in Viman Nagar', bhk: 3, gender: null,
    },
  ])('authenticates and queues $portalHandle listings without spending LLM budget', async ({
    portalHandle, html, area, url, title, bhk, gender,
  }) => {
    const secret = 'test-secret-for-ingest-poll-only'
    const source = {
      source_id: 'source-id', run_id: 'run-id', handle: portalHandle,
      kind: 'portal_search', config: {}, cursor: null,
    }
    const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
      const rpc = String(input).split('/').at(-1)
      if (rpc === 'ingest_localities') return Response.json([area])
      if (rpc === 'ingest_claim_sources') return Response.json([source])
      if (rpc === 'ingest_check_item') return Response.json({ duplicate: false, phone_clusters_30d: 0 })
      if (rpc === 'ingest_save_item') {
        const body = JSON.parse(String(init?.body)) as { p_item: unknown }
        expect(body.p_item).toMatchObject({
          stage: 'queued', would_auto_publish: false, bhk,
          preview: {
            title, bhk, precision: 'approx_area', gender, furnishing: null,
            diet: null, no_smoking: null, no_alcohol: null, attached_washroom: null, vibe: null, available_on: null,
          },
        })
        return Response.json({ stage: 'queued' })
      }
      if (rpc === 'ingest_finish_run') return Response.json(true)
      if (rpc === 'ingest_purge_expired') return Response.json(0)
      throw new Error('Unexpected RPC: ' + rpc)
    })
    const providerFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(html))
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
    expect(providerFetch).toHaveBeenCalledExactlyOnceWith(url, expect.any(Object))
  })

  it('processes a collected portal page above the single-page cap and finalizes a later rate limit as blocked', async () => {
    const secret = 'test-secret-for-ingest-poll-only'
    const links = Array.from({ length: 20 }, (_, index) =>
      '<a href="' + noBrokerUrl.replace('/abc/', '/listing-' + index + '/') + '">View flat</a>').join('')
    const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
      const rpc = String(input).split('/').at(-1)
      if (rpc === 'ingest_localities') return Response.json([locality])
      if (rpc === 'ingest_claim_sources') return Response.json([{
        source_id: 'source-id', run_id: 'run-id', handle: 'nobroker_pune',
        kind: 'portal_search', config: { max_pages: 10 }, cursor: null,
      }])
      if (rpc === 'ingest_check_item') return Response.json({ duplicate: false, phone_clusters_30d: 0 })
      if (rpc === 'ingest_save_item') return Response.json({ stage: 'queued' })
      if (rpc === 'ingest_finish_run') {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          p_status: 'blocked', p_pause_reason: 'Portal returned HTTP 429',
          p_stats: { http_status: 429, fetched: 20, new_items: 20, llm_calls: 0 },
        })
        return Response.json(true)
      }
      if (rpc === 'ingest_purge_expired') return Response.json(0)
      throw new Error('Unexpected RPC: ' + rpc)
    })
    const providerFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(links))
      .mockResolvedValueOnce(new Response('', { status: 429 }))
    const handle = createIngestPollHandler({
      url: 'https://abcdefghijklmnopqrst.supabase.co', serviceKey: 'test-key', invocationSecret: secret,
      phonePepper: 'unit-test-pepper', backendFetch, providerFetch,
    })

    const response = await handle(new Request('https://test.example/ingest-poll', {
      method: 'POST', headers: { 'x-ingest-secret': secret },
    }))
    expect(await response.json()).toMatchObject({
      new_items: 20, llm_calls: 0, runs: [{ status: 'blocked', finalized: true }],
    })
    expect(providerFetch).toHaveBeenCalledTimes(2)
  })

  it.each([
    { city: undefined, area: locality },
    { city: 'pune', area: locality },
    { city: 'bengaluru', area: { id: 'hsr-layout', name: 'HSR Layout', aliases: [], lng: 77.64, lat: 12.91 } },
    { city: 'hyderabad', area: { id: 'gachibowli', name: 'Gachibowli', aliases: [], lng: 78.35, lat: 17.44 } },
    { city: 'mumbai', area: { id: 'powai', name: 'Powai', aliases: [], lng: 72.91, lat: 19.12 } },
    { city: 'chennai', area: { id: 'adyar', name: 'Adyar', aliases: [], lng: 80.25, lat: 13.01 } },
    { city: 'delhi_ncr', area: { id: 'saket', name: 'Saket', aliases: [], lng: 77.21, lat: 28.52 } },
  ])('routes clean wanted seeker posts to the buddy feed for city $city', async ({ city, area }) => {
    const secret = 'test-secret-for-ingest-poll-only'
    const posts = [
      `Looking for a 1 BHK flat for rent in ${area.name}${city === 'bengaluru' ? ' and hoping to team up' : ''}`,
      city === 'chennai' ? `Looking for co-living with 2 & 3 sharing options in ${area.name}`
        : `Looking for a 1 BHK flat for rent in ${area.name}, join on below`,
    ]
    const html = posts.map((post, index) =>
      `<div data-post="test/${index + 1}"><time datetime="${date}"></time><div class="tgme_widget_message_text">${post}</div></div>`,
    ).join('')
    const extraction = {
      post_intent: 'wanted_seeker', category: 'flat', rent_basis: 'flat',
      title: null, city: 'Pune', locality: area.name, society: null, phone: null, charges: [],
      household: {
        gender: 'female', furnishing: 'semi_furnished', diet: 'veg_only', vibe: 'peaceful',
        no_smoking: true, no_alcohol: null, attached_washroom: null,
      },
    }
    const upsert = vi.fn()
    const saveStage = vi.fn()
    const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
      const rpc = String(input).split('/').at(-1)
      const body = JSON.parse(String(init?.body))
      if (rpc === 'ingest_localities') {
        expect(body).toEqual({ p_city: city ?? 'pune' })
        return Response.json([area])
      }
      if (rpc === 'ingest_claim_sources') return Response.json([{
        source_id: 'source-id', run_id: 'run-id', handle: 'test', kind: 'tg_channel', city, config: {}, cursor: null,
      }])
      if (rpc === 'ingest_check_item') return Response.json({ duplicate: false, phone_clusters_30d: 0 })
      if (rpc === 'ingest_reserve_budget' || rpc === 'ingest_finish_run') return Response.json(true)
      if (rpc === 'upsert_ingested_buddy') {
        upsert(body.p_input)
        return Response.json({ id: 'buddy-id', created: true })
      }
      if (rpc === 'ingest_save_item') {
        saveStage(body.p_item.stage)
        return Response.json({ stage: body.p_item.stage })
      }
      if (rpc === 'ingest_purge_expired') return Response.json(0)
      throw new Error('Unexpected RPC: ' + rpc)
    })
    const handle = createIngestPollHandler({
      url: 'https://abcdefghijklmnopqrst.supabase.co', serviceKey: 'test-key', invocationSecret: secret,
      phonePepper: 'unit-test-pepper', openAIKey: 'unused', backendFetch,
      providerFetch: async (input) => String(input).includes('api.openai.com') ? Response.json({
        status: 'completed', output: [{ type: 'message', content: [
          { type: 'output_text', text: JSON.stringify(extraction) },
        ] }],
      }) : new Response(html),
    })
    const res = await handle(new Request('https://test.example/ingest-poll', {
      method: 'POST', headers: { 'x-ingest-secret': secret },
    }))
    expect(await res.json()).toMatchObject({ skipped_items: 2, llm_calls: 2, errors: [] })
    expect(saveStage.mock.calls).toEqual([['rejected_intent'], ['rejected_intent']])
    expect(upsert).toHaveBeenCalledTimes(city === 'chennai' ? 2 : 1)
    expect(upsert).toHaveBeenNthCalledWith(1, {
      city_slug: city ?? 'pune', seeker_mode: city === 'bengaluru' ? 'team_up' : 'room_seeker',
      display_name: 'Female seeker', role_blurb: 'Looking for 1 BHK in ' + area.name,
      preferred_areas: [area.name], budget_max_inr: null, move_in: 'Flexible', gender: 'female',
      tags: ['Semi-furnished', 'Veg only', 'Peaceful', 'Non-smoker'],
      source_url: 'https://t.me/test/1', source_label: 'Public Telegram channel post',
    })
    if (city === 'chennai') expect(upsert).toHaveBeenNthCalledWith(2, expect.objectContaining({
      city_slug: 'chennai', seeker_mode: 'room_seeker', source_url: 'https://t.me/test/2',
    }))
  })

  it.each([
    ['HousingBangalore_bengaluru', 'bengaluru', 'HousingBangalore'],
    ['pune_flats_pg_Room', 'pune', 'pune_flats_pg_Room'],
    ['pune_loksevak', 'pune', 'pune_loksevak'],
    ['HousingBangalore_bengaluru', 'pune', 'HousingBangalore'],
    ['HousingBangalore_bengaluru', undefined, 'HousingBangalore'],
  ])('routes Telegram source %s with claimed city %s', async (sourceHandle, city, channel) => {
    const secret = 'test-secret-for-ingest-poll-only'
    const channelUrl = 'https://t.me/s/' + channel
    const localityCity = vi.fn()
    const providerFetch = vi.fn<typeof fetch>(async () => new Response(
      `<div data-post="${channel}/1"><time datetime="${date}"></time><div class="tgme_widget_message_text">Good morning</div></div>`,
    ))
    const backendFetch: typeof fetch = async (input, init) => {
      const rpc = String(input).split('/').at(-1)
      const body = JSON.parse(String(init?.body))
      if (rpc === 'ingest_claim_sources') return Response.json([{
        source_id: 'source-id', run_id: 'run-id', kind: 'tg_channel', handle: sourceHandle,
        city, config: { url: channelUrl }, cursor: null,
      }])
      if (rpc === 'ingest_localities') {
        localityCity(body.p_city)
        return Response.json([])
      }
      if (rpc === 'ingest_check_item') {
        expect(body).toMatchObject({ p_source_id: 'source-id', p_canonical_url: 'https://t.me/' + channel.toLowerCase() + '/1' })
        return Response.json({ duplicate: false, phone_clusters_30d: 0 })
      }
      if (rpc === 'ingest_save_item') return Response.json({ stage: body.p_item.stage })
      if (rpc === 'ingest_finish_run') return Response.json(true)
      if (rpc === 'ingest_purge_expired') return Response.json(0)
      throw new Error('Unexpected RPC: ' + rpc)
    }
    const handle = createIngestPollHandler({
      url: 'https://abcdefghijklmnopqrst.supabase.co', serviceKey: 'test-key',
      invocationSecret: secret, phonePepper: 'unit-test-pepper', backendFetch, providerFetch,
    })
    const response = await handle(new Request('https://test.example/ingest-poll', {
      method: 'POST', headers: { 'x-ingest-secret': secret },
    }))
    const result = await response.json()
    const expectedCity = channel === 'HousingBangalore' ? 'bengaluru' : 'pune'
    if (city === expectedCity) {
      expect(localityCity).toHaveBeenCalledExactlyOnceWith(expectedCity)
      expect(providerFetch.mock.calls.map(([url]) => url)).toEqual([channelUrl, channelUrl + '?before=1'])
      expect(result).toMatchObject({ new_items: 1, skipped_items: 1, errors: [] })
    } else {
      expect(localityCity).not.toHaveBeenCalled()
      expect(providerFetch).not.toHaveBeenCalled()
      expect(result.errors).toEqual([{
        handle: sourceHandle, error: 'Telegram Bengaluru source has an invalid city',
      }])
    }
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

it.each(['Female Flat share', 'Female Flatshare'])('admits %s listings through the rental prefilter', heading => {
  expect(isRentalRelevant(heading + ', Taramani, \u20b916,000')).toBe(true)
})

it.each([
  'SHENG RESIDENCY PREMIUM CO-LIVING • PERUNGUDI',
  'SHENG RESIDENCY PREMIUM COLIVING • PERUNGUDI',
  'SHENG RESIDENCY PREMIUM CO-LIVING • PERUNGUDI • 2 & 3 Sharing Options',
  ...['Single', 'Double', 'Triple', 'Twin', '4', '2 & 3', '2/3']
    .map(option => 'SHENG RESIDENCY • PERUNGUDI • ' + option + ' Sharing Options'),
])('admits rental prefilter offer %s', text => {
  expect(isRentalRelevant(text)).toBe(true)
})

it.each([
  'Thanks for sharing the Perungudi event photos',
  'Perungudi workshop on file sharing',
  'Co-living unit for sale in Perungudi',
  'Warehouse in Perungudi with 2 & 3 sharing options',
])('filters unrelated rental prefilter post %s', text => {
  expect(isRentalRelevant(text)).toBe(false)
})
