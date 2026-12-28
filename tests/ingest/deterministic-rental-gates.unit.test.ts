import { describe, expect, test } from 'vitest'
import { resolveIngestLocality } from '../../supabase/functions/_shared/ingest/geocode.ts'
import {
  hasImplausiblyLowFlatRent, isCommercialPortalListing, isRentalRelevant, normText,
  saleEvidence, safetyFlags, sourceRentEvidence,
} from '../../supabase/functions/_shared/ingest/normalize.ts'

describe('deterministic rental gates', () => {
  test.each(['Land', 'Plot', 'Open Land', 'Agricultural Land', 'Industrial Land'])('rejects a %s rental', (kind) => {
    const text = kind + ' for Rent in Pune\nRent: ₹25,000'
    expect(isCommercialPortalListing(text, 'https://example.com/listing')).toBe(true)
    expect(isRentalRelevant(text)).toBe(false)
    expect(isRentalRelevant('Flat for rent in Pune near the open land. Rent: ₹25,000')).toBe(true)
  })

  test('accepts local rental cues without changing fingerprint normalization', () => {
    const text = 'भाड्याने\uFE0F पुणे'
    expect(isRentalRelevant(text)).toBe(true)
    expect(normText(text)).toBe('भाड्याने\uFE0F पुणे')
    expect(isRentalRelevant('रेंट पुणे')).toBe(true)
    expect(isRentalRelevant('फर्निचर\uFE0F पुणे')).toBe(false)
  })

  test.each(['2 bhk, HSR Sector 3, near HSR Club @35K', '1BHK Kharadi (19k)'])('accepts %s', (text) => {
    expect(isRentalRelevant(text)).toBe(true)
  })

  test.each(['2 BHK @35K', '2 BHK (19k)', '2 BHK 19th floor (19k)', '2 BHK Kharadi (19 km)'])(
    'requires a locality and an explicit shorthand price in %s', (text) => {
      expect(isRentalRelevant(text)).toBe(false)
    },
  )

  test.each(['Furniture for Sale', 'Mattress for sale ₹12,000', 'Fridge and washing machine for sale',
    'Bed, wardrobe and dressing table for sale', 'Bed and mattress available for resale'])(
    'allows incidental %s alongside a confirmed rental offer', (clause) => {
      const rental = 'Private room available in Indiranagar. Monthly rent: ₹15,000.'
      expect(saleEvidence(rental + ' ' + clause)).toBe(false)
      expect(saleEvidence(clause)).toBe(true)
    },
  )

  test.each([
    'Flat for sale. Private room available. Rent: ₹15,000.',
    'Private room available. Monthly Rent: ₹15,000. Flat and furniture for sale.',
    'Private room available. Monthly Rent: ₹15,000. Furniture for sale. Investment opportunity with guaranteed returns.',
    'Looking for a room. Rent: ₹15,000. Mattress for sale.',
    'Looking for a room in a 2 BHK. Rent: ₹15,000. Mattress for sale.',
    'Private room available. Mattress for sale for ₹12,000.',
    'Furniture for sale. Private room available. Daily rent: ₹2,000.',
    'Flat for rent. Furniture for sale, rent ₹15,000.',
    'Private room available. Parking ₹1,500/month. Furniture for sale.',
    'Private room available. Furniture rent: ₹15,000. Mattress for sale.',
    'Private room available. Monthly rent: ₹15,000. Flat, wardrobe and dressing table for sale.',
    'Flat for sale',
    'Villa for sale',
    'Plots for sale',
    'Resale 2BHK',
    'House for sale',
    'Open plots in Hyderabad',
    'New Residential Plots Site Available. Gated society.',
    'Urgent sale1BHK Flat available. Current rent: ₹15,000.',
    'Flat for sale with bed',
    'Flat available. Rent: ₹15,000. 2 BHK resale. Furniture for sale.',
    'Resale deal: spacious 2 BHK available. Current rent: ₹15,000. Buy | Sell | Rent | Resale',
    'Flat for rent or sale. Rent: ₹15,000. Furniture for sale.',
    'Flat for rent / sale. Rent: ₹15,000.',
    'Private room available. Rent: ₹15,000. Flat and a queen bed for sale.',
    'Private room available. Rent: ₹15,000. Selling our 2 BHK flat and bed.',
    'Private room available. Rent: ₹15,000. Bed for sale, and a furnished villa.',
    'Private room available. Rent: ₹15,000. Open plots available.',
    'Private room available. Rent: ₹15,000. New launch project with plots.',
    'Office for rent with a furnished staff room. Rent: ₹15,000. Furniture for sale.',
  ])('retains sale evidence in %s', (text) => {
    expect(saleEvidence(text)).toBe(true)
    expect(isRentalRelevant(text)).toBe(false)
  })

  test.each([
    '3 BHK FLAT AVAILABLE FOR RENT / LEASE – OFFICE PURPOSES',
    '3 BHK flat for rent for office use',
    '3 BHK flat available for commercial purpose',
  ])('rejects a commercial-use offer in %s', (text) => {
    expect(isRentalRelevant(text + '\nMonthly rent: ₹70,000')).toBe(false)
    expect(isCommercialPortalListing(text, 'https://example.com/listing')).toBe(true)
  })

  test('keeps residential rentals near open plots or an office', () => {
    expect(isRentalRelevant('Flat for rent near open plots and an office. Rent: ₹15,000.')).toBe(true)
  })

  test('keeps furniture resale incidental when the next room starts on the same line', () => {
    const text = 'Two rooms available in a 3 BHK. Room 1 Rent: ₹15,000. Bed and mattress available for resale Room 2 Rent: ₹14,000.'
    expect(saleEvidence(text)).toBe(false)
    expect(sourceRentEvidence(text).ambiguous).toBe(true)
  })

  test.each([
    [1200, 'flat', 2, true], [4999, 'flat', 3, true], [5000, 'flat', 2, false],
    [1200, 'room', 3, false], [1200, 'pg', 3, false], [1200, 'flat', 1, false],
    [null, 'flat', 3, false],
  ])('checks low rent %s for a %s with layout %s', (rent, category, bhk, expected) => {
    expect(hasImplausiblyLowFlatRent(rent, category, bhk)).toBe(expected)
  })
})

describe('expense-aware rent evidence', () => {
  test.each([
    ['Rent : 15833.33 only including maintenance', 15833],
    ['Rent: ₹15,833.67/month', 15834],
    ['2BHK flat available No brokerage Rent is 22k', 22000],
    ['Zero brokerage Rent 25k', 25000],
    ['Rent: ₹23,250 Setup Cost – Room (Bed + Mattress): ₹22,411 Setup Cost – Shared (Kitchen Utensils, Mixer/Grinder Share): ₹4,500', 23250],
    ['Maid - for utensils and cleaning - comes daily, once - 1300 rs pm Water purifier - 216.33 rs pm Rent: Rs 17334 + maintenance Brand new Queen Size Bed and Sleepy Cat 8inch mattress (hardly used) available for 18k', 17334],
    ['Rent is 18382 INR plus 2333 INR maintenance', 18382],
    ['Rent is ₹18,000 plus 2500 Rs. maintenance', 18000],
    ['Rent is ₹18,000 plus 2500 Rs maintenance', 18000],
    ['Rent is ₹18,000 plus 2500 ₹ maintenance', 18000],
    ['Rent: ₹18,000 plus ₹2,500 for utilities', 18000],
    ['Rent: ₹18,000. Estimated utilities: ₹2,500', 18000],
    ['Rent: ₹18,000. Cooking and cleaning – ₹4,000 per person', 18000],
    ['Rent: ₹18,000. Cook and cleaning – ₹4,000 per person', 18000],
    ['Rent: ₹18,000. Total expenditure: ₹25,000/month', 18000],
    ['Rent: ₹18,000. One-time setup cost for home is: ₹15,000', 18000],
    ['Rent: ₹18,000, ₹15,000 one-time setup fee', 18000],
    ['2 BHK flat available, ₹28,000 Brokerage Applicable', 28000],
    ['2 BHK flat available, ₹28,000 Brokerage Applicable: ₹10,000', 28000],
    ['Rent: ₹18,000 plus 2500 INR maintenance applicable', 18000],
    ['Rent: ₹18,000 डीपॉजिट: ₹50,000', 18000],
    ['Rent: ₹18,000 डिपॉझिट: ₹50,000', 18000],
    ['Rent: ₹18,000, deposit 1.2lc', 18000],
    ['Rent: 1lc, deposit 2lc', 100000],
    ['Rent: 1.2lc', 120000],
    ['Rent: 1.20k', 1200],
  ])('confirms %s as %s', (text, rent) => {
    expect(sourceRentEvidence(text)).toEqual({ amount: rent, ambiguous: false })
    expect(sourceRentEvidence(text, rent).amount).toBe(rent)
    expect(safetyFlags(text)).not.toContain('multi_listing')
  })

  test.each([
    'Rent: ₹18k Maid - for utensils and cleaning - comes daily - Rent: ₹22k',
    'Rent: ₹18k. Second flat with bed available for 22k',
    'Rent: ₹18k or ₹22k',
    'Rent: ₹18k–22k',
    'Single room: ₹18k, double room: ₹22k',
    'Rent: ₹18k. Rent: ₹22k',
    'Rent: ₹18k, ₹22k',
    'Rent: ₹18k, ₹22k brokerage applicable',
  ])('preserves ambiguity for %s', (text) => {
    expect(sourceRentEvidence(text, 18000)).toEqual({ amount: null, ambiguous: true })
  })

  test('still excludes a positive brokerage charge quoted as rent', () => {
    expect(sourceRentEvidence('Brokerage rent is 22k')).toEqual({ amount: null, ambiguous: false })
  })

  test('requires rent or currency evidence for standalone lc shorthand', () => {
    expect(sourceRentEvidence('1lc')).toEqual({ amount: null, ambiguous: false })
    expect(sourceRentEvidence('Rent ₹18k, 1lc')).toEqual({ amount: null, ambiguous: true })
  })

  test('rejects standalone furniture with only a price', () => {
    expect(isRentalRelevant('Mattress ₹12,000')).toBe(false)
  })

  test('keeps competing labelled rents flagged even with expense labels', () => {
    expect(safetyFlags('Rent: ₹18k. Rent: ₹22k. Estimated utilities: ₹2500')).toContain('multi_listing')
  })
})

describe('NCR sector disambiguation', () => {
  const noida = { id: 'noida-134', name: 'Sector 134 Noida', aliases: [], lng: 77.37, lat: 28.5 }
  const gurgaon = { id: 'gurgaon-54', name: 'Sector 54 Gurgaon', aliases: [], lng: 77.1, lat: 28.4 }
  const catalog = [noida, gurgaon]

  test('prefers the adjacent city over an expressway reference', () => {
    const raw = '2 BHK in Sector 134, Noida. Easy access to Noida-Greater Noida Expressway.'
    expect(resolveIngestLocality('Sector 134', raw, catalog, 'delhi_ncr')).toBe(noida)
    expect(resolveIngestLocality('Sector 134 Greater Noida', raw, catalog, 'delhi_ncr')).toBe(noida)
  })

  test.each([
    'Cyber City', 'Cyber Hub', 'Golf Course Road', 'Golf Course Extension', 'Sohna Road', 'Huda City Centre',
    'Millennium City Centre', 'DLF Phase 3', 'Udyog Vihar', 'Palam Vihar', 'IFFCO Chowk', 'Sikanderpur', 'Subhash Chowk',
  ])('qualifies a bare sector using %s', (landmark) => {
    expect(resolveIngestLocality('Sector 54', 'Sector 54 near ' + landmark, catalog, 'delhi_ncr')).toBe(gurgaon)
  })

  test.each([
    'Sector 54 near the metro', 'Sector 54, Delhi NCR', 'Sector 54, Noida near Cyber Hub',
    'Sector 54, Noida / Sector 54, Gurgaon', 'Sector 54 near Cyber Hub or Sector 91',
    'Sector 54, Noida with a route to Gurgaon near Cyber Hub',
  ])('keeps %s from matching Gurgaon', (raw) => {
    expect(resolveIngestLocality('Sector 54', raw, catalog, 'delhi_ncr')).toBeNull()
  })
})
