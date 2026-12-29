import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { fetchPortalSearch, type StructuredExtraction } from '../../supabase/functions/_shared/ingest/connectors.ts'
import { createIngestPollHandler, createIngestProcessor } from '../../supabase/functions/_shared/ingest/runner.ts'
import { probeListing, recheckPendingIngest } from '../../supabase/functions/_shared/ingest/listing-quality.ts'
import { isCommercialPortalListing, isRentalRelevant, noBrokerJunk, parseSourceRent, rentInSource, safetyFlags, sourceRentEvidence } from '../../supabase/functions/_shared/ingest/normalize.ts'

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
    expect(await probeListing(noBroker, response('<h1>This property is already rented out.</h1>' + report)))
      .toMatchObject({ verifiedRental: false, reason: 'removed_candidate' })
    expect(await probeListing(noBroker, response('<h1>PG in Kharadi</h1><span>Rented Out</span>')))
      .toMatchObject({ reason: 'removed_candidate', retry: true })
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

describe('extracted rent confirmation', () => {
  it.each([
    ['Rent --28,000', 28000],
    ['Rent + Maintenance- Rs 21,290', 21290],
    ['January 2027 * Rent: ₹17,600', 17600],
    ['Sector 7 - ₹18k', 18000],
    ['Phase 2 - ₹20k', 20000],
    ['Stage 1 - ₹15k', 15000],
    ['Rent 36', 36000],
    ['Rent: 30 Deposit: 60', 30000],
    ['Rent.90k', 90000],
    ['Rent...50 k', 50000],
    ['rent13k', 13000],
    ['Rent per head- 17,500', 17500],
    ['Rent: rupees 21,000', 21000],
    ['Rent: 21000 rupees', 21000],
    ['Flat for rent. 18,000/-', 18000],
    ['Rent 18k. Furniture rent ₹2k. Appliance rent ₹1k. Maintenance ₹3000', 18000],
  ])('confirms %s at exactly %i', (source, amount) => {
    expect(parseSourceRent(source, amount, 'room')).toBe(amount)
  })

  it.each(['room', 'pg'])('confirms the stated or calculated share for %s', category => {
    expect(parseSourceRent('Total rent ₹20,300. Rent per head ₹2,900', 2900, category)).toBe(2900)
    expect(parseSourceRent('Rent: ₹20,300 split among 7 people', 2900, category)).toBe(2900)
    expect(parseSourceRent('Rent: ₹20,310 ÷ 7', 2900, category)).toBe(2900)
  })

  it.each([
    ['Rent: 36. Flatmate needed for a private room', 36000, 'flat'],
    ['Rent: 36', 35000, 'room'],
    ['Rent: 36%', 36000, 'room'],
    ['Rent --28,000', 27800, 'room'],
    ['Rent --₹28,000', 27800, 'room'],
    ['Rent + Maintenance- Rs 21,290', 21300, 'room'],
    ['Rent.90k', 90500, 'room'],
    ['Rent --28,000 or Rent 30k', 28000, 'room'],
    ['Rent --28,000; 30,000/-', 28000, 'room'],
    ['Rent: 30; rent: 35', 30000, 'room'],
    ['Rent: ₹30k; rent: 35', 30000, 'room'],
    ['Rent --28,000 single sharing; 28,100 double sharing', 28000, 'pg'],
    ['1 BHK rent ₹28,000; 2 BHK rent ₹28,100', 28000, 'flat'],
    ['Unfurnished rent 28k; furnished rent ₹28,100', 28000, 'flat'],
    ['15k–20k', 15000, 'room'],
    ['Rent 15k–20', 15000, 'room'],
    ['Rent 15k/20', 15000, 'room'],
    ['Rent starting 15k+', 15000, 'room'],
    ['Rent up to 20k', 20000, 'room'],
    ['PG available, starting from ₹15k+', 15000, 'pg'],
    ['Rent: ₹20,300 split among 7 people', 20300, 'room'],
    ['Entire flat rent: ₹20,300', 20300, 'room'],
    ['Total rent ₹20,300. ₹2,900 per person', 2900, 'flat'],
    ['Rent + Maintenance- Rs 5,00,001', 500001, 'room'],
    ['Room for rent. Furniture rent ₹5,000; Deposit ₹30k', 5000, 'room'],
  ])('holds %s at extracted rent %i (%s)', (source, amount, category) => {
    expect(parseSourceRent(source, amount, category)).not.toBe(amount)
  })

  it('ignores household charges and duplicate or split rent figures in safety flags', () => {
    expect(safetyFlags('Rent ₹18,000. Furniture rent ₹2k. Appliance rent ₹1k. Rent ₹18,100')).not.toContain('multi_listing')
    expect(safetyFlags('Total rent ₹20,300. Rent per head ₹2,900')).not.toContain('multi_listing')
    expect(safetyFlags('Rent ₹20,300. Rent per head ₹2,900')).not.toContain('multi_listing')
    expect(safetyFlags('Rent ₹18,000. Rent ₹19,000')).toContain('multi_listing')
  })

  it('distinguishes a tenancy transfer from an advance-fee scam', () => {
    expect(safetyFlags('Deposit will be transferred to the next person')).not.toContain('scam')
    expect(safetyFlags('CRPF officer transferred here')).toContain('scam')
    expect(safetyFlags('Pay a token before the visit')).toContain('scam')
    expect(safetyFlags('Advance fee required')).toContain('scam')
  })
})

describe('rent and property type evidence', () => {
  it.each([
    ['Fridge rent: ₹1,500', 1500],
    ['Washing machine rental: ₹2,000/month', 2000],
    ['Bed resale: ₹6,000', 6000],
    ['Mattress for sale: ₹5,000', 5000],
    ['AC rental: ₹2,500/month', 2500],
    ['Wifi: ₹1,200/month', 1200],
    ['Broadband: ₹1,400/month', 1400],
    ['Cook: ₹3,000/month', 3000],
    ['Maid: ₹2,000/month', 2000],
    ['Househelp: ₹3,000/month', 3000],
    ['Domestic help: ₹4,000/month', 4000],
    ['Electricity: ₹1,500/month', 1500],
    ['Water: ₹1,100/month', 1100],
    ['Gas: ₹1,200/month', 1200],
    ['Setup: ₹10,000', 10000],
    ['Furniture resale: ₹15,000', 15000],
    ['Parking: ₹2,000', 2000],
    ['Deposit: 1, 20k', 20000],
    ['Deposit: 1,20,000', 120000],
    ['Deposit - 1.2L', 120000],
  ] as const)('excludes the non-rent field %s', (expense, price) => {
    expect(sourceRentEvidence(`Rent: ₹12,667 · ${expense}`, 12667, 'room')).toEqual({ amount: 12667, ambiguous: false })
    expect(sourceRentEvidence(expense, price, 'room').amount).toBeNull()
  })

  it.each([
    ['Rent: ₹12,667 · Electricity: ₹400-500 Total: about ₹14,650-14,750', 12667],
    ['Rent: ₹12,667 · Electricity: ₹1,400–1,500 · All inclusive total: ₹14,650–14,750', 12667],
    ['Rent: ₹12,667\nMonthly total: ₹14,650', 12667],
    ['Rent: ₹12,667\nApprox total: ₹14,650', 12667],
    ['Rent: ₹12,000/month · first month will be just ₹6,000', 12000],
    ['First-month rent: ₹6,000\nRegular monthly rent: ₹12,000', 12000],
    ['Rent: ₹12,000/month · Introductory rent: ₹6,000', 12000],
    ['1 BHK · 1200+ carpet area · Rent: ₹18,000', 18000],
    ['1 BHK · Built-up area: 1100 sq ft · Rent: ₹18,000', 18000],
    ['1 BHK · Super area 1200 sft · Rent: ₹18,000', 18000],
    ['1 BHK · Lift Parking Rent 16k', 16000],
    ['1 BHK · Covered Parking, Rent: 18k', 18000],
    ['Rent: ₹18,000 Parking: ₹2,000', 18000],
  ] as const)('isolates the advertised rent in %s', (source, amount) => {
    expect(sourceRentEvidence(source, amount, 'room')).toEqual({ amount, ambiguous: false })
    expect(safetyFlags(source)).not.toContain('multi_listing')
  })

  it.each(['Your share', 'Per person', 'My share', 'Your rent', 'Per head'])('requires an exact, category-compatible %s', label => {
    const source = `Rent: ₹48,400 ${label}: ~₹12,100/month`
    expect(sourceRentEvidence(source, 12100, 'room')).toEqual({ amount: 12100, ambiguous: false })
    expect(safetyFlags(source)).not.toContain('multi_listing')
    for (const amount of [null, 11999, 48400]) expect(sourceRentEvidence(source, amount, 'room').amount).toBeNull()
    expect(sourceRentEvidence(source, 12100, 'flat').amount).toBeNull()
    expect(sourceRentEvidence(`${source}\nPer head: ₹11,000`, 12100, 'room').amount).toBeNull()
    expect(sourceRentEvidence(`${source}\nPer head: ₹12,150`, 12100, 'room').amount).toBeNull()
  })

  it('accepts an explicit share of a whole-flat total without calculating a division', () => {
    const source = 'Flat total: ₹48,400 Per head - ₹13,000/month'
    expect(sourceRentEvidence(source, 13000, 'room')).toEqual({ amount: 13000, ambiguous: false })
  })

  it.each([
    ['Monthly Rent + Electricity Bill: ₹2,400/-', 2400],
    ['Rent + Maintenance: ₹18,000', 18000],
  ] as const)('corroborates a unique bundled rate in %s', (source, amount) => {
    expect(sourceRentEvidence(source, amount, 'room')).toEqual({ amount, ambiguous: false })
    expect(sourceRentEvidence(source, amount + 1000, 'room').amount).not.toBe(amount + 1000)
    expect(sourceRentEvidence(`${source} / ₹25,000`, amount, 'room').amount).toBeNull()
  })

  it.each([
    ['PG available · 11k / 10k', 11000, 'pg'],
    ['Single Bed rent: 11k, Double Sharing: 10k', 10000, 'pg'],
    ['Flat available for ₹45,000 · Rent: ₹47,000', 47000, 'flat'],
    ['DM me your budget (₹40k - ₹1L) for matching options', 40000, 'flat'],
    ['Villa rent: ₹5.5L', 550000, 'flat'],
    ['1 BHK · DM for rent', 15000, 'flat'],
    ['Private bedroom available 18000', 18000, 'room'],
    ['Flat rent: ₹48,400', 12100, 'room'],
    ['Parking rent: ₹16,000', 16000, 'flat'],
    ['Daily Rent + Electricity Bill: ₹2,400/-', 2400, 'room'],
    ['Rent + Electricity Bill: ₹2,400 per day', 2400, 'room'],
    ['Rent: ₹12,000/month · Rent: ₹6,000/month', 12000, 'room'],
    ['Rent: ₹12,000/month · Per person: ₹6,000 or ₹7,000', 6000, 'room'],
    ['First month rent: ₹6,000', 6000, 'room'],
    ['All inclusive total: ₹14,650', 14650, 'room'],
    ['Rent: ₹12,000\nElectricity: ₹1,200\nFlat total: ₹16,000', 12000, 'room'],
    ['Rent: ₹12,000\nAll inclusive total: ₹24,000', 12000, 'room'],
    ['Rent: ₹12,000\nMonthly total: ₹13,000 per person', 12000, 'room'],
  ] as const)('keeps the rent unconfirmed in %s', (source, amount, category) => {
    expect(sourceRentEvidence(source, amount, category).amount).toBeNull()
  })

  it.each([
    ['all-in costs', 'Costs (Your Share): Rent: ₹21,500 | Deposit: ₹27,250 (1.5 months) Cook + Maid: ₹3,250 Wi-Fi (~₹500) & Electricity: Split 50/50 Total: ~₹26.5k–₹28.5k/month all-in', 21500, 'room'],
    ['seasonal electricity', "Monthly Expenses: * Rent: ₹23,500/month * Security Deposit: 2 months' rent * Electricity: ₹10/unit, as per actual monthly consumption (approximately ₹2,000/month maximum during summers and around ₹500/month during winters).", 23500, 'room'],
    ['a distance in kilometers', '1RK full furnished for rent Premier floor sector 65 gurgaon Sector 61 Society poineer park Near by Zomato office Rent: 17000/month Nera by worldmark golf Estate Urbana premium office IFSC Zomato office 2 K.m', 17000, 'flat'],
    ['Marathi rent and deposit labels', '-💰 भाडे: ₹15,000 प्रति महिना\n- 🛡 डिपॉझिट: ₹30,000', 15000, 'room'],
    ['a stated Marathi rent share', '💵  भाडे - 16500÷4=4000+electricity', 4000, 'room'],
    ['a stated Hindi rent share with a slash', 'किराया: 16500/4=4000+electricity', 4000, 'room'],
    ['a Hindi rent label', 'किराया: 15000 प्रति माह', 15000, 'flat'],
  ] as const)('confirms the production rent with %s', (_case, source, amount, category) => {
    expect(sourceRentEvidence(source, amount, category)).toEqual({ amount, ambiguous: false })
  })

  it.each([
    ["2 BHK | Fully Furnished | Sector 42 Gurgaon ... DM me your budget is (₹40k -₹1L) and I'll share 10 matching options.", null, 'flat'],
    ['1BHK 18k, 2BHK 25k', 18000, 'flat'],
    ['Single 12k, Sharing 8k', 12000, 'pg'],
    ['Rent: ₹21,500 or ₹23,500/month. Total: ₹26,500/month all-in', 21500, 'room'],
    ['Rent: ₹23,500/month. Electricity: ₹10/unit (around ₹2,000/month in summer). Rent: ₹25,000/month', 23500, 'room'],
    ['Rent: 16500÷4=4000+electricity', 4125, 'room'],
  ] as const)('keeps ambiguous rent unconfirmed in %s', (source, knownRent, category) => {
    expect(sourceRentEvidence(source, knownRent, category)).toEqual({ amount: null, ambiguous: true })
  })

  it('flags a comma-separated menu of priced layouts as multiple listings', () => {
    expect(safetyFlags('1BHK 18k, 2BHK 25k')).toContain('multi_listing')
  })

  it.each([
    ['💰 *Rent:* ₹36,000/month 🔧 *Maintenance:* ₹2,000/month', 36000, null],
    ['**Rent:** 12,500', 12500, null],
    ['_Rent:_ 18k', 18000, null],
    ['₹10K Rent in Sector 57', 10000, null],
    ['23,000 rent 3 BHK Sector 134 Noida', 23000, null],
    ['💵 भाडे - 2500', 2500, null],
    ['◾️ भाडे - around 3000 with light bill', 3000, null],
    ['भाडे - 1920 rs +lightbiil (per person)', 1920, null],
    ['💵 भाडे - 16500÷5=3300+electricity', 3300, 3300, 'room'],
    ['◾️ भाडे - total 18400÷7(2629)', 2629, 2629, 'room'],
    ['Rent: 16,000Househelp+Cook: 5,000', 16000, null],
    ['LOCATED AT RAJOURI GARDEN,GATED COMMUNITY @30,000 NEGOTIABLE.', 30000, 30000],
    ['2bhk fullyfurnished flat available near saket metro ... ,,,,34k asking', 34000, 34000],
    ['1RK Saket 14k', 14000, 14000],
    ['- rent: 9k/month\nDeposit: ₹30k\nHousehelp 2k\nCook 1k\nMaid 3k\nElectricity 1k\nWifi 1k\nWi-fi 1k\nWater 1k\nLightbill 1k\nLight bill 1k\nSetup 2k\nShifting 3k\nMove-in 4k', 9000, 9000],
  ] as const)('confirms the source amount in %s', (source, amount, knownRent, category?) => {
    expect(sourceRentEvidence(source, knownRent, category)).toEqual({ amount, ambiguous: false })
  })

  it.each([
    ['Front side room 13k back side 12k', 13000],
    ['Single 14k / Double 9k', 14000],
    ['1 RK Starting ₹15K+, 1 BHK Starting ₹30K+', 15000],
    ['15k-20k', 15000],
    ['15k to 20k', 20000],
    ['₹18,000/₹20,000', 18000],
    ['15,000-20,000 rent', 20000],
    ['1RK in Saket @14,000 / 16,000 negotiable', 14000],
    ['भाडे - 16500÷5=3300 / 4k', 3300],
  ])('keeps competing source prices ambiguous in %s', (source, knownRent) => {
    expect(sourceRentEvidence(source, knownRent)).toEqual({ amount: null, ambiguous: true })
  })

  it.each([
    ['1RK available in Saket\nMaintenance ₹3k/month\nDeposit ₹30k\nCook ₹2k', 3000],
    ['1RK in Saket. Deposit @30,000 negotiable', 30000],
    ['1RK in Saket. Setup: @10,000 negotiable', 10000],
    ['1RK in Saket. PIN code: 110017', 110017],
    ['1RK in Saket 110017', 110017],
    ['1RK in Saket. Rent on request', 14000],
    ['Located at Rajouri Garden @30,000 negotiable', 31000],
    ['भाडे - 16500÷5=3300', 16500],
    ['भाडे - 16500÷5=3500', 3500],
  ])('does not confirm an unsupported extracted amount in %s', (source, knownRent) => {
    expect(parseSourceRent(source, knownRent)).toBeNull()
  })

  it.each([['𝟏𝟓𝟎𝟎𝟎', 15000], ['𝟭𝟱,𝟬𝟬𝟬', 15000], ['Rs30k', 30000], ['Rs.30k', 30000], ['₹30k', 30000], ['₹36.000', 36000], ['₹30.5k', 30500]])('confirms %s as %i', (text, rent) => {
    expect(rentInSource(text, rent)).toBe(true)
  })
  it.each([
    ['\u20b942 ,000', 42000], ['Rent: 23, 000', 23000], ['1.5lac', 150000], ['1.2 lakh', 120000],
    ['27 5k', 27500], ['30000K', 30000],
  ])('parses and verifies %s', (text, amount) => {
    expect(parseSourceRent(text)).toBe(amount)
    expect(rentInSource(text, amount)).toBe(true)
  })

  it.each([
    ['25000rs', 25000], ['25000pm', 25000], ['30000inr', 30000], ['Rs.18000only', 18000],
  ])('recognizes the suffix in %s', (text, rent) => {
    expect(rentInSource(text, rent)).toBe(true)
  })

  it.each([
    ['2BHK flat in Baner ₹25,000. Maintenance ₹3,000 per month', 25000, 25000],
    ['Rent on request. Maintenance ₹3000 per month', null, null],
    ['flat for rent\nToken ₹2000\nDM for rent', null, null],
    ['flat for rent\nSecurity ₹50000', null, null],
    ['Flat for rent\n411014', null, null],
    ['25000-30000 per month', null, null],
    ['Rent 12000 single, 8000 double', null, null],
    ['Rent 12000 single, 8000 double', 12000, null],
    ['Rent 12000 (single), 8000 (double)', null, null],
    ['Maintenance around ₹3000 per month', 3000, null],
    ['Flat for rent\n411014', 411014, null],
    ['Rent 25000, deposit ₹50000, electricity ₹2000 pm', 2000, 25000],
    ['Pay ₹0 commission', null, null],
    ['0 brokerage', null, null],
  ])('finds only a supported monthly rent in %s with stored rent %s', (text, stored, expected) => {
    expect(parseSourceRent(text, stored)).toBe(expected)
  })

  it.each([
    ['2 BHK flat for rent 0 brokerage', 25000],
    ['Pay ₹0 commission', 25000],
    ['3 BHK available for lease\nDeposit 12 lakh', 120000],
    ['Pay ₹0 commission', null],
    ['2 BHK flat for rent 0 brokerage', null],
  ])('keeps a NoBroker listing with %s and stored rent %s', (text, rent) => {
    expect(noBrokerJunk(text, noBroker, rent)).toBe(false)
  })

  it.each([
    'Commercial property for rent and 2BHK flat available',
    'Office in Baner? 2BHK flat for rent nearby',
  ])('keeps a residential offer in a mixed title: %s', text => {
    expect(isCommercialPortalListing(text, noBroker)).toBe(false)
  })

  it('keeps distinct quoted rents and deposit-only amounts ambiguous', () => {
    expect(parseSourceRent('Rent 20k or rent 25k')).toBeNull()
    expect(parseSourceRent('Rent 20-25k')).toBeNull()
    expect(parseSourceRent('Rent 1000k')).toBe(1_000_000)
    expect(parseSourceRent('Deposit: \u20b950,000')).toBeNull()
  })

  it.each(['Commercial Land', 'Industrial Building', 'Warehouse/ Godown'])('filters %s as a property type', type => {
    expect(isCommercialPortalListing(type, '')).toBe(true)
    expect(isRentalRelevant(type + ' for rent')).toBe(false)
  })

  it('keeps a residential flat in an industrial estate', () => {
    const text = '2BHK flat for rent in Ambattur Industrial Estate, \u20b918,000'
    expect(isCommercialPortalListing(text, '')).toBe(false)
    expect(isRentalRelevant(text)).toBe(true)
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

it('skips NoBroker lease deposits and zero PG results in JSON-LD and link fallback', async () => {
  const base = 'https://www.nobroker.in/property/'
  const entries = [
    { url: base + 'pg-for-girls-in-kharadi-pune-for-rs-5500000/for-lease/a/detail', name: 'PG in Kharadi' },
    { url: base + 'pg-for-girls-in-kharadi-pune-for-rs-1100000/b/detail', name: 'PG in Kharadi', description: 'Lease deposit \u20b911L' },
    { url: base + 'pg-for-girls-in-kharadi-pune-for-rs-0/c/detail', name: 'PG in Kharadi' },
  ]
  const json = '<script type="application/ld+json">' + JSON.stringify({
    '@type': 'ItemList', itemListElement: entries.map(item => ({ item })),
  }) + '</script>'
  const links = entries.map(item => '<a href="' + item.url + '"></a>').join('')
  const good = '<a href="' + base + 'pg-for-girls-in-kharadi-pune-for-rs-8000/valid/detail"></a>'
  const result = await fetchPortalSearch('nobroker_pg_pune', { max_pages: 1 }, response(json + links + good))
  expect(result.items.map(item => item.external_id)).toEqual(['valid'])
})

it.each([
  [{}, 'all', 25],
  [{ handle: 'all', limit: 80 }, 'all', 25],
  [{ handle: 'nobroker_pune', limit: 2, after: '00000000-0000-4000-8000-000000000001' }, 'nobroker_pune', 2],
] as const)('bounds the pending recheck request %j', async (options, source, limit) => {
  const secret = 'test-secret-for-ingest-poll-only'
  const backendFetch = vi.fn<typeof fetch>(async () => Response.json([]))
  const handler = createIngestPollHandler({
    url: 'https://backend.invalid', serviceKey: 'fixture', invocationSecret: secret, phonePepper: 'fixture',
    autoPublish: true, openAIKey: 'fixture', backendFetch,
  })
  const response = await handler(new Request('https://fixture.invalid', {
    method: 'POST', headers: { 'x-ingest-secret': secret },
    body: JSON.stringify({ action: 'recheck_pending_ingest', ...options }),
  }))
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ done: true, scanned: 0, next_after: null })
  const [url, init] = backendFetch.mock.calls[0]!
  expect(url).toBe('https://backend.invalid/rest/v1/rpc/ingest_pending_recheck_batch')
  expect(JSON.parse(String(init?.body))).toEqual({
    p_handle: source, p_limit: limit, p_after: 'after' in options ? options.after : null,
  })
})

it('uses the stored category before republishing a pending split rent', async () => {
  const row = {
    version: '1:1', raw_text: 'Total rent ₹20,300. Rent per head ₹2,900',
    posted_at: new Date().toISOString(), rent: 2900, flags: ['rent_unconfirmed'], source_kind: 'chrome_push',
    canonical_url: 'https://www.facebook.com/groups/a/posts/b',
  }
  const rpc = vi.fn<(name: string, params?: object) => Promise<unknown>>(async name => name === 'ingest_pending_recheck_batch'
    ? ['room', 'pg', 'flat', null].map((category, id) => ({ ...row, category, id: String(id) }))
    : 'published')
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ results: [{ flagged: false }] }))

  await expect(recheckPendingIngest(rpc, 'all', null, 'key', fetcher))
    .resolves.toMatchObject({ published: 2, kept_pending: 2, failed: 0 })
  expect(rpc.mock.calls.slice(1).map(([, params]) => params)).toEqual([
    { p_item: '0', p_version: '1:1', p_posted_at: row.posted_at, p_rent: 2900 },
    { p_item: '1', p_version: '1:1', p_posted_at: row.posted_at, p_rent: 2900 },
  ])
})

it('keeps a legacy low-rent whole flat pending while allowing the same rent for a room', async () => {
  const row = {
    version: '1:1', raw_text: '2 BHK in Kharadi. Rent: ₹1,200',
    posted_at: new Date().toISOString(), rent: 1200, flags: ['rent_unconfirmed'], source_kind: 'chrome_push',
    canonical_url: 'https://www.facebook.com/groups/a/posts/b',
  }
  const rpc = vi.fn<(name: string, params?: object) => Promise<unknown>>(async name => name === 'ingest_pending_recheck_batch'
    ? [{ ...row, category: 'flat', id: 'flat' }, { ...row, category: 'room', id: 'room' }]
    : 'published')
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ results: [{ flagged: false }] }))

  await expect(recheckPendingIngest(rpc, 'all', null, 'key', fetcher))
    .resolves.toMatchObject({ published: 1, kept_pending: 1, failed: 0 })
  expect(rpc.mock.calls.slice(1).map(([, params]) => params)).toEqual([
    { p_item: 'room', p_version: '1:1', p_posted_at: row.posted_at, p_rent: 1200 },
  ])
})

it('screens, dismisses, preserves human review and isolates errors across a pending page', async () => {
  const defaults = {
    version: '1:1', raw_text: 'Flat for rent, \u20b942 ,000', posted_at: null, seen_at: new Date().toISOString(),
    rent: null, source_kind: 'portal_search', source_handle: 'nobroker_pune', allow_date_estimate: true,
  }
  const row = (id: string, flags: string[] = [], fields: object = {}) => ({
    ...defaults, id, flags, canonical_url: noBroker + '/' + id, ...fields,
  })
  const rows = [
    row('estimate', ['date_unconfirmed', 'rent_unconfirmed']),
    row('restored', ['removed_candidate', 'date_estimated']),
    row('stuck'),
    row('telegram', ['source_unverified'], {
      source_kind: 'tg_channel', source_handle: 'pune_rentals', allow_date_estimate: false,
      canonical_url: telegram, date_from_connector: true, posted_at: defaults.seen_at,
    }),
    row('dated', ['date_unconfirmed'], {
      source_handle: 'nextflat_pune', canonical_url: 'https://nextflat.in/dated',
      date_from_connector: true, posted_at: defaults.seen_at,
    }),
    row('commercial', [], { raw_text: 'Industrial Building' }),
    row('zero', [], { rent: 0 }),
    row('gone'),
    row('redirect', ['different_destination'], {
      canonical_url: 'https://www.facebook.com/groups/a/posts/redirect',
      date_from_connector: true, posted_at: defaults.seen_at,
    }),
    row('occupied-body'),
    row('multi', ['multi_listing']),
    row('scam', [], { raw_text: 'Flat for rent 20000. Advance fee before visit.' }),
    row('no-link', ['source_link_missing'], { canonical_url: null }),
    row('facebook', ['date_unconfirmed'], {
      source_kind: 'chrome_push', source_handle: 'fb_chrome_pune', canonical_url: 'https://www.facebook.com/groups/a/posts/b',
      allow_date_estimate: false,
    }),
    row('missing', [], { raw_text: 'Flat for rent. Deposit \u20b942,000' }),
    row('luxury', [], { raw_text: 'Rent 6 lakh' }),
    row('unsafe', [], { raw_text: 'Flat for rent \u20b942,000. Unsafe fixture.' }),
    row('provider-down', [], { raw_text: 'Flat for rent \u20b942,000. Provider down fixture.' }),
    row('rpc-error'),
    row('after-error'),
    row('next-page'),
  ]
  let moderated = false
  const rpc = vi.fn(async (name: string, params?: object) => {
    if (name === 'ingest_pending_recheck_batch') return rows
    expect(name).toBe('ingest_apply_pending_recheck')
    if (params && 'p_dismiss_reason' in params) return 'dismissed'
    expect(moderated).toBe(true)
    moderated = false
    if (params && 'p_item' in params && params.p_item === 'rpc-error') throw new Error('Fixture failure')
    return 'published'
  })
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input)
    const body = String(init?.body)
    if (url.endsWith('/moderations')) {
      if (body.includes('Provider down fixture')) return new Response(null, { status: 503 })
      const flagged = body.includes('Unsafe fixture')
      moderated = !flagged
      return Response.json({ results: [{ flagged, categories: flagged ? { sexual: true } : {} }] })
    }
    if (url.endsWith('/gone')) return new Response(null, { status: 404 })
    if (url.endsWith('/redirect')) return new Response(null, { status: 302, headers: { location: '/unsupportedbrowser' } })
    if (url.endsWith('/occupied-body')) return response(
      '<h1>Flat for rent</h1><p>Flatmate needed… One room is occupied by me, other room is available</p>',
    )(input)
    if (url.includes('t.me')) return response('<div class="tgme_widget_message_text js-message_text">Flat for rent</div>')(input)
    return response('<h1>Flat for rent</h1>')(input)
  }
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const result = await recheckPendingIngest(rpc, 'all', null, 'key', fetcher, { limit: 20, probeDelay: 0 })
    const decisions = rpc.mock.calls.filter(([name]) => name === 'ingest_apply_pending_recheck').map(([, params]) => params && 'p_item' in params ? params.p_item : undefined)
    expect(decisions).toEqual(['estimate', 'restored', 'stuck', 'telegram', 'dated', 'commercial', 'zero', 'gone', 'rpc-error', 'after-error'])
    expect(result).toEqual({ scanned: 20, published: 6, dismissed: 3, kept_pending: 10, failed: 1, next_after: 'after-error', done: false })
    expect(rpc).toHaveBeenCalledWith('ingest_pending_recheck_batch', { p_handle: 'all', p_after: null, p_limit: 20 })
    expect(rpc).toHaveBeenCalledWith('ingest_apply_pending_recheck', { p_item: 'estimate', p_version: '1:1', p_posted_at: null, p_rent: 42000 })
    expect(rpc).toHaveBeenCalledWith('ingest_apply_pending_recheck', { p_item: 'dated', p_version: '1:1', p_posted_at: defaults.seen_at, p_rent: 42000 })
    expect(log).toHaveBeenCalledWith('Pending ingest recheck item failed', { itemId: 'rpc-error' })
  } finally {
    log.mockRestore()
  }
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

  it.each([
    ['💰 *Rent:* ₹36,000/month 🔧 *Maintenance:* ₹2,000/month', 36000],
    ['💵 भाडे - 16500÷5=3300+electricity', 3300, 'room'],
    ['Rent: 16,000Househelp+Cook: 5,000', 16000],
  ] as const)('clears rent confirmation in fresh structured ingest for %s', async (suffix, rent, category: 'flat' | 'room' = 'flat') => {
    const item = await capture('2 BHK flat for rent in Kharadi\n' + suffix, true, {
      ...portalRental, category, charges: [{ type: 'rent', state: 'amount', amount_inr: rent }],
    })
    expect(item).toMatchObject({ stage: 'queued', rent_inr: rent })
    expect(item.flags).not.toContain('rent_unconfirmed')
  })

  it.each([
    ['25000-30000 per month', 30000],
    ['Rent 12000 single, 8000 double', 12000],
    ['Front side room 13k back side 12k', 13000],
    ['1 RK Starting ₹15K+, 1 BHK Starting ₹30K+', 15000],
    ['15k to 20k', 20000],
    ['₹18,000/₹20,000', 18000],
    ['Deposit ₹30k\nMaintenance ₹2k/month\nCook ₹1k', 1000],
    ['Pin code: 411014', 411014],
    ['Rent on request', 14000],
    ['Maintenance ₹3000 per month', 3000],
    ['411014', 411014],
    ['Rent ₹999', 999],
  ])('holds fresh structured ingest when %s was extracted as rent', async (suffix, rent) => {
    const item = await capture('2 BHK flat for rent in Kharadi\n' + suffix, true, {
      ...portalRental, charges: [{ type: 'rent', state: 'amount', amount_inr: rent }],
    })
    expect(item).toMatchObject({ stage: 'queued', would_auto_publish: false })
    expect(item.flags).toContain('rent_unconfirmed')
  })

  it('holds a full 2 BHK with a source-confirmed rent of 1.20k without increasing it', async () => {
    const item = await capture('2 BHK flat for rent in Kharadi. Rent: 1.20k', true, {
      ...portalRental, charges: [{ type: 'rent', state: 'amount', amount_inr: 1200 }],
    })
    expect(item).toMatchObject({ stage: 'queued', rent_inr: 1200, would_auto_publish: false })
    expect(item.flags).toContain('rent_below_layout_minimum')
    expect(item.flags).not.toContain('rent_unconfirmed')
  })

  it('keeps a detailed ambiguous offer pending when extraction omitted the rent', async () => {
    const item = await capture(
      '2 BHK flat for rent in Kharadi. Furnished, AC, WiFi, parking, lift, gym, balcony and available immediately.\n25000-30000 per month',
      true, { ...portalRental, charges: [], household: { ...portalRental.household, furnishing: 'furnished' } },
    )
    expect(item).toMatchObject({ stage: 'queued', rent_inr: null, would_auto_publish: false })
    expect(item.flags).toContain('rent_unconfirmed')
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

describe('field ownership in rent evidence', () => {
  it.each([
    ['the Waterwoods furniture sale', 'Waterwoods Apartments\nRent: INR 21,750/month\nAlso selling the king sized bed, mattress,4 pillows, chair, work table-30K', 21750, 'room'],
    ['a furniture sale in flattened text', 'Waterwoods Apartments | Rent: INR 21,750/month Also selling the king sized bed, mattress,4 pillows, chair, work table-30K', 21750, 'room'],
    ['a second-hand appliance range', 'Rent: INR 21,750/month; Selling fridge, bed, table - 14k-16k', 21750, 'room'],
    ['a furniture sale before the rent field', 'Furniture for sale: 20k | Rent: INR 21,750/month', 21750, 'room'],
    ['a buyback estimate', 'Rent: INR 21,750/month\nBuyback for the appliances is around ₹20k', 21750, 'room'],
    ['an unrelated background amount', 'We paid ₹30k last year for moving everything in\nRent: INR 21,750/month', 21750, 'room'],
    ['a section header before the label', 'RENT & DEPOSIT * Rent: ₹6,000 per person/month', 6000, 'room'],
    ['the next field after the amount', 'Rent : 14k Shifting: Immediately', 14000, 'room'],
    ['a dotted next field', 'Rent...30k Maintenance..2 k Advance...6 months', 30000, 'flat'],
    ['a combined label with a qualifier', 'Rent+Maintainance (per head, per month): 17,677\nWe also have a maid that charges 3000 per month', 17677, 'room'],
    ['a per-bedroom label', 'rent for per bedroom 30000', 30000, 'room'],
    ['decimal shorthand', 'Rent - 21.75 + maint', 21750, 'room'],
    ['a glued currency', 'Room Rent - 14.7kRs /month (including maintenance)', 14700, 'room'],
    ['a glued next field', 'Rent: ₹ 16,800Location: Whitefield', 16800, 'room'],
    ['a list comma', 'Sector 31, 19k\nRent 19k', 19000, 'room'],
    ['litres', 'Rent: ₹20,000\n1,100L water storage', 20000, 'flat'],
    ['area', '3BHK 1874 sft, rent 90k + maintenance', 90000, 'flat'],
    ['an appliance list', 'Rent: ₹11,666/month\nFurniture(refrigerator + washing machine): ₹1,429', 11666, 'room'],
    ['utility ranges', 'Rent: ₹16,600\nUtilities: ₹1,200 – ₹1,300/month\nSummers: ~₹3,500–4,000/person', 16600, 'room'],
    ['a deposit counted in months', 'Rent: ₹23,000/month Advance: 6 Months (₹1,38,000)', 23000, 'flat'],
    ['split notation', 'Rent: 46k/3 i.e. 15333.33 only Maintenance: 5k/3 Maid: 3K/3', 15333, 'room'],
    ['a restated flat total', 'Rent: ₹16,000/month (50% of ₹32k)', 16000, 'room'],
    ['an itemised all-in total', 'Room rent: ₹14,710/month\nMaintenance: ₹1,776\nTotal = {18,314/month', 14710, 'room'],
    ['markdown escapes', '\\- Rent: ₹20,000/month\n\\- Security deposit: \\ ₹50,000', 20000, 'room'],
    ['a monthly rent-and-deposit label', 'Rent & Deposit: ₹44K / month', 44000, 'flat'],
    ['a glued deposit field', 'Rent: ₹20,000/monthDeposit: ₹50,000', 20000, 'room'],
    ['asking rent with a glued suffix', 'Rent ask: 45kask', 45000, 'room'],
    ['an opening parenthesis', 'rent(10,500', 10500, 'room'],
    ['a trailing rupee symbol', '19,000 ₹ /month', 19000, 'room'],
    ['a bare split', 'Rent: 46k/3', 15333, 'room'],
    ['a half-rent restatement', 'Rent: ₹12,500/month (half of ₹25,000)', 12500, 'room'],
  ] as const)('confirms the rent despite %s', (_case, source, amount, category) => {
    expect(sourceRentEvidence(source, amount, category)).toEqual({ amount, ambiguous: false })
    expect(safetyFlags(source)).not.toContain('multi_listing')
  })

  it.each([
    ['Rent: 14k\nTwin sharing: 14k\nTriple sharing: 12k', 14000, 'pg'],
    ['Rent: 14k\nPer bed: 12k', 14000, 'pg'],
    ['Rent: 14k\nMaster room: 16k\nSecond room: 12k', 14000, 'room'],
    ['Rent: 14k\nMaster room: 16000\nSecond room: 12000', 14000, 'room'],
    ['Rent: 14k; Also selling furniture for 20k, master room: 16k', 14000, 'room'],
    ['Rent: 14k; Also selling furniture for 20k, twin sharing 16k', 14000, 'pg'],
    ['Base rent: ₹22,334\nTotal rent of the house is 70k including maintenance', 22334, 'room'],
    ['₹45,000 for the flat\nRent: ₹47,000', 47000, 'flat'],
    ['Rent: 14k\n14k-16k', 14000, 'flat'],
    ['Rent: 5.5L\nSelling fridge, bed, table - 15k', 550000, 'flat'],
    ['DM me your budget 40k-1L\nRent: 45k', 45000, 'flat'],
    ['Security deposit: ₹30k\nSelling fridge, bed, table - 15k', 15000, 'room'],
  ] as const)('preserves the rent hold in %s', (source, amount, category) => {
    expect(sourceRentEvidence(source, amount, category).amount).toBeNull()
  })

  it.each([
    ['Rent: 19k\nZero brokerage - ₹36,000 master', 19000, 'room'],
    ['Rent: 19k\nNo deposit: ₹36,000', 19000, 'room'],
    ['Rent: 19k\nBrokerage: none. Master ₹36,000', 19000, 'room'],
    ['Rent: 19k\nImmediate move in: yes, master ₹36,000', 19000, 'room'],
    ['Rent 19k\n2 wheeler parking ₹36,000 (2 members)', 19000, 'room'],
    ['Rent 19k\nBalcony with washing machine @ 36k', 19000, 'room'],
    ['Rent 19k\nfridge, washing machine - ₹36,000', 19000, 'room'],
    ['Deposit 50,000, rent (36,000\nRent: 19000', 19000, 'room'],
    ['Rent: ₹19,000\nTotal: ₹27,000', 19000, 'room'],
    ['Rent: ₹19,000\nMaintenance: ₹2,000\nTotal: ₹36,000', 19000, 'room'],
    ['Cook: available. Single room ₹36,000\nRent: 19k', 19000, 'room'],
    ['Two rooms available: ₹32k + ₹28k', 32000, 'room'],
    ['Rent: ₹26/000/month', 26000, 'flat'],
    ['Rent: ₹35,000 (₹32,000 per room)', 35000, 'room'],
    ['Rent ₹30,000 (2 members) / ₹32,000 (4 members)', 30000, 'flat'],
    ['Rent: ₹950000', 950000, 'flat'],
    ['Rent: ₹19,000\nRent: ₹ 1,100L', 19000, 'room'],
    ['Rent: ₹19,000\nMaintenance: ₹2,000\nTotal: ₹27,000\nMaster room: ₹27,000', 19000, 'room'],
    ['Rent: ₹19,000\nPin code: 411001\nTotal: ₹27,000', 19000, 'room'],
  ] as const)('still holds %s', (source, knownRent, category) => {
    expect(sourceRentEvidence(source, knownRent, category).amount).not.toBe(knownRent)
  })
})
