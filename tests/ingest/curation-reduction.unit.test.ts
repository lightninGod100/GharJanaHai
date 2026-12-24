import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { fetchPortalSearch, type StructuredExtraction } from '../../supabase/functions/_shared/ingest/connectors.ts'
import { createIngestProcessor } from '../../supabase/functions/_shared/ingest/runner.ts'
import { probeListing, recheckPendingIngest } from '../../supabase/functions/_shared/ingest/listing-quality.ts'
import { isCommercialPortalListing, isRentalRelevant, rentInSource, safetyFlags } from '../../supabase/functions/_shared/ingest/normalize.ts'

const noBroker = 'https://www.nobroker.in/property/pg/detail'
const telegram = 'https://t.me/pune_rentals/42'
const response = (html: string, status = 200): typeof fetch => async () =>
  new Response(html, { status, headers: { 'content-type': 'text/html' } })

describe('curation verification signals', () => {
  it.each(['PG for women in Pune', 'PG in Kharadi', 'Flat for rent in Kharadi'])('ignores NoBroker report controls for %s', async heading => {
    const report = '<button>Report</button><button>Listed by Broker</button><button id="rentedOut">Rented Out</button>'
    expect(await probeListing(noBroker, response('<h1>' + heading + '</h1>' + report)))
      .toMatchObject({ verifiedRental: true, reason: null })
  })

  it('retains actual NoBroker removal evidence', async () => {
    const report = '<button>Report: Rented Out</button>'
    expect(await probeListing(noBroker, response('<h1>PG in Kharadi</h1>' + report + '<p>This property is already rented out.</p>')))
      .toMatchObject({ verifiedRental: false, reason: 'removed_candidate' })
    expect(await probeListing(noBroker, response('<h1>PG in Kharadi</h1><span>Rented Out</span>')))
      .toMatchObject({ reason: 'removed_candidate' })
    expect(await probeListing(noBroker, response('', 410))).toMatchObject({ reason: 'removed_candidate' })
  })

  it.each(['भाडे', 'भाड्याने', 'भाड्यासाठी'])('finds Marathi rent in a long Telegram widget with %s', async word => {
    const post = 'खराडी ' + word + ' ₹15,000'
    const widget = '<div class="tgme_widget_message_text js-message_text">' + '<b>जाहिरात</b><br>'.repeat(300) + post + '</div>'
    expect(await probeListing(telegram, response(widget))).toMatchObject({ verifiedRental: true, reason: null })
    expect(isRentalRelevant(post)).toBe(true)
  })

  it('uses stored Telegram text for a live post and respects a 404', async () => {
    const widget = '<div class="tgme_widget_message_text js-message_text">Kharadi •••</div>'
    expect(await probeListing(telegram, response(widget), 'खराडी भाडे ₹15,000')).toMatchObject({ verifiedRental: true })
    expect(await probeListing(telegram, response('', 404), 'खराडी भाडे ₹15,000')).toMatchObject({ reason: 'removed_candidate' })
  })
})

describe('rent and property type evidence', () => {
  it.each([['𝟏𝟓𝟎𝟎𝟎', 15000], ['𝟭𝟱,𝟬𝟬𝟬', 15000], ['Rs30k', 30000], ['Rs.30k', 30000], ['₹30k', 30000], ['₹36.000', 36000], ['₹30.5k', 30500]])('confirms %s as %i', (text, rent) => {
    expect(rentInSource(text, rent)).toBe(true)
  })
  it('distinguishes layout counts and actual multi-rent offers', () => {
    expect(safetyFlags('FOR RENT 1BHK in Kharadi. Rent: ₹15,000')).not.toContain('multi_listing')
    expect(safetyFlags('FOR RENT 1 RK. Rent: ₹15,000')).not.toContain('multi_listing')
    expect(safetyFlags('Rent 1000 BHK. Rent: ₹15,000')).not.toContain('multi_listing')
    expect(safetyFlags('Rent ₹950. Rent: ₹15,000')).not.toContain('multi_listing')
    expect(safetyFlags('1 BHK ₹15,000; 2 BHK ₹20,000')).toContain('multi_listing')
  })
  it.each(['Furnished Office for rent', 'Commercial Shop for lease', 'Showroom available', 'Warehouse for rent', 'Godown for rent', 'Co-working space for rent'])('rejects a portal property titled %s', title => {
    expect(isCommercialPortalListing(title, '')).toBe(true)
  })
  it('uses the MagicBricks type slug while ignoring nearby offices and shops', () => {
    const base = 'https://www.magicbricks.com/propertyDetails/'
    expect(isCommercialPortalListing('Flat for rent', base + '1232-Sq-ft-Commercial-Office-Space-FOR-Rent-Baner-in-Pune&id=123')).toBe(true)
    expect(isCommercialPortalListing('Flat for rent near IT park, office space and shops\nWarehouse next door', base + '2-BHK-Multistorey-Apartment-FOR-Rent-Near-Commercial-Shop&id=123')).toBe(false)
  })
})

describe('Facebook metadata text keys', () => {
  const source = readFileSync(new URL('../../tools/fb-capture-extension/fb-text-match.js', import.meta.url), 'utf8')
  const { keys } = runInNewContext(source + '\nglobalThis.__gjhFbTextMatch') as {
    keys: (text: string) => { textHash: string; prefixHash: string }
  }

  it('matches expanded DOM text against a GraphQL post with pictorial emojis', () => {
    expect(keys('Room in Kharadi See less')).toEqual(keys('\u{1f3e0} Room in \u{1f469}\u{1f3fd}\u200d\u{1f4bb} Kharadi \u2705\ufe0f'))
    expect(keys('2 BHK for rent')).not.toEqual(keys('3 BHK for rent'))
    expect(keys('\u{1f1ee}\u{1f1f3} 1\ufe0f\u20e3')).toEqual({ textHash: '', prefixHash: '' })
  })

  it('normalizes before taking the first 140 characters for an excerpt', () => {
    const text = 'Available immediately in furnished flat near the main road in Kharadi. '.repeat(3).trim()
    const graph = keys('\u{1f3e0} ' + text + ' Rent is Rs30k')
    const dom = keys(text + '... See more')
    expect(dom.prefixHash).toBe(graph.prefixHash)
    expect(dom.textHash).not.toBe(graph.textHash)
  })
})

it('clears NoBroker removal flags after a positive probe without auto-publishing the undated request', async () => {
  const rpc = vi.fn(async (name: string) => {
    if (name === 'ingest_pending_rechecks') {
      return [{ id: 'request-item', raw_text: 'PG in Kharadi', canonical_url: noBroker, posted_at: null, review_removal: true }]
    }
    if (name === 'ingest_clear_nobroker_removal') return true
    throw new Error(name)
  })
  expect(await recheckPendingIngest(rpc, 'nobroker_pg_pune', null, '', response('<h1>PG in Kharadi</h1>')))
    .toMatchObject({ checked: 1, cleared: 1, published: 0 })
  expect(rpc.mock.calls).toEqual([
    ['ingest_pending_rechecks', { p_handle: 'nobroker_pg_pune', p_after: null }],
    ['ingest_clear_nobroker_removal', { p_item: 'request-item', p_source_url: noBroker }],
  ])
})

it('rejects a structured commercial result before geocoding or creating a curator request', async () => {
  const url = 'https://www.magicbricks.com/propertyDetails/1232-Sq-ft-Commercial-Office-Space-FOR-Rent-Baner-in-Pune&id=123'
  const html = '<script type="application/ld+json">' + JSON.stringify({
    '@type': 'ItemList', itemListElement: [{ item: { url, name: 'Flat for rent', offers: { price: 40000 } } }],
  }) + '</script>'
  const result = await fetchPortalSearch('magicbricks_pune', { max_pages: 1 }, response(html))
  const candidate = result.items[0]!
  const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
    if (String(input).endsWith('/ingest_check_item')) return Response.json({ duplicate: false, phone_clusters_30d: 0 })
    if (String(input).endsWith('/ingest_save_item')) return Response.json({ stage: JSON.parse(String(init?.body)).p_item.stage })
    throw new Error('Unexpected ingest RPC ' + String(input))
  })
  const { processCandidate } = createIngestProcessor({
    url: 'https://backend.example', serviceKey: 'test', invocationSecret: '', phonePepper: '', backendFetch, autoPublish: true,
  })
  await expect(processCandidate({ source_id: 'portal', run_id: 'run' }, candidate, [],
    { llm_calls: 0, llm_tokens: 0, geocode_calls: 0 }, response(''))).resolves.toEqual({ stage: 'skipped_prefilter' })
  expect(JSON.parse(String(backendFetch.mock.calls[1]?.[1]?.body)).p_item).not.toHaveProperty('preview')
})

describe('sale-only ingest', () => {
  const portalRental: StructuredExtraction = {
    post_intent: 'rent_offer', category: 'flat', rent_basis: 'flat', locality: 'Kharadi', society: null,
    charges: [{ type: 'rent', state: 'amount', amount_inr: 20000 }], bhk: 2, pg_sharing: null, available_on: null,
    household: {
      gender: null, furnishing: null, diet: null, no_smoking: null, no_alcohol: null,
      attached_washroom: null, vibe: null,
    },
  }

  async function capture(text: string, autoPublish: boolean, structured?: StructuredExtraction) {
    const backendFetch = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input).endsWith('/ingest_check_item')) return Response.json({ duplicate: false, phone_clusters_30d: 0 })
      if (String(input).endsWith('/ingest_save_item')) return Response.json({ stage: JSON.parse(String(init?.body)).p_item.stage })
      throw new Error('Unexpected ingest RPC ' + String(input))
    })
    const { processCandidate } = createIngestProcessor({
      url: 'https://backend.example', serviceKey: 'test', invocationSecret: '', phonePepper: '', backendFetch, autoPublish,
    })
    await processCandidate({ source_id: 'social', run_id: null }, {
      external_id: 'sale-fixture', canonical_url: '', raw_text: text, posted_at: null, access: 'Public', structured,
    }, [{ id: 'kharadi', name: 'Kharadi', aliases: [], lng: 73.95, lat: 18.55 }],
    { llm_calls: 0, llm_tokens: 0, geocode_calls: 0 }, response(''))
    expect(backendFetch).toHaveBeenCalledTimes(2)
    return JSON.parse(String(backendFetch.mock.calls[1]?.[1]?.body)).p_item
  }

  it.each([true, false])('rejects sale-only posts before extraction with autoPublish=%s', async autoPublish => {
    for (const text of ['2 BHK flat for sale, maintenance paid monthly', 'Selling this apartment, available immediately']) {
      const item = await capture(text, autoPublish)
      expect(item).toMatchObject({ stage: 'rejected_intent', flags: ['sale_candidate'] })
      expect(item).not.toHaveProperty('preview')
    }
  })

  it.each([
    'Flat for rent in Kharadi behind Audi showroom',
    'Room in Kharadi available. Rent 20k. Also selling my 1 year old Cooler',
    '2BHK in Kharadi at \u20b920,000/mo. Buy | Sell | Rent | Resale',
    '1RK studio flat available for rent in Kharadi, also suitable for commercial office use',
  ])('queues a structured rental with incidental sale or commercial terms in %s', async text => {
    const item = await capture(text, false, portalRental)
    expect(item.stage).toBe('queued')
    expect(item.flags).not.toContain('sale_candidate')
  })

  it.each([
    '2 BHK flat for sale. Buy | Sell | Rent | Resale',
    '2 BHK flat for sale, currently generating rent 36k',
    'Plot for sale in Kharadi',
  ])('rejects %s as a sale-only listing', async text => {
    const item = await capture(text, false)
    expect(item).toMatchObject({ stage: 'rejected_intent', flags: ['sale_candidate'] })
  })

  it('rejects a sale-only post even if the portal structured it as a rental', async () => {
    const item = await capture('2 BHK flat for sale in Kharadi', true, portalRental)
    expect(item).toMatchObject({ stage: 'rejected_intent', flags: ['sale_candidate'] })
    expect(item).not.toHaveProperty('preview')
  })

  it('flags a structured sale-or-rent post for manual review', async () => {
    const item = await capture('2 BHK flat in Kharadi for sale or rent Rs 20k', true, portalRental)
    expect(item).toMatchObject({ stage: 'queued', would_auto_publish: false, rent_inr: 20000 })
    expect(item.flags).toContain('sale_candidate')
  })

  it.each(['rent Rs 20k', 'lease available', 'PG', 'flat-mate', 'roommate', 'paying guest', 'भाड्याने'])(
    'keeps sale posts mentioning %s for review', async signal => {
      const item = await capture('2 BHK flat for sale or ' + signal, true)
      expect(item).toMatchObject({ stage: 'extracted', flags: ['sale_candidate'] })
      expect(item).not.toHaveProperty('preview')
    },
  )
})
