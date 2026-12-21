import type { StructuredExtraction } from './connectors.ts'

const amenities = [
  /\b(?:wardrobe|almirah|cupboard)s?\b/i,
  /\b(?:fridge|refrigerator)s?\b/i,
  /\bwashing\s+machine\b/i,
  /\b(?:ac|air\s+condition(?:er|ing)?)\b/i,
  /\bgeyser\b/i,
  /\bsofa\b/i,
  /\b(?:bed|mattress)\b/i,
  /\bmodular\s+kitchen\b/i,
  /\b(?:gas\s+stove|piped\s+gas|igl|mngl)\b/i,
  /\b(?:water\s+filter|water\s+purifier|ro)\b/i,
  /\b(?:wifi|broadband)\b/i,
  /\bparking\b/i,
  /\bbalcony\b/i,
  /\b(?:lift|elevator)\b/i,
  /\bcooler\b/i,
  /\btable\b/i,
  /\bchair\b/i,
  /\b(?:tv|television)\b/i,
  /\b(?:power\s+backup|inverter)\b/i,
]

const landmark = /\b(?:near\s+[a-z0-9]|opposite\s+|opp\.?\s+|behind\s+|beside\s+)/i
const tenant = /\b(?:working|couple|family|bachelor|student|male|female|girls|boys)\b/i
const availability = /\b(?:immediate(?:ly)?|available\s+from|from\s+(?:\d{1,4}(?:st|nd|rd|th)?(?=[\s./-]|$)|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}\b))/i
const rentOnRequest = /\b(?:rent\s*[:\-]?\s*(?:contact|dm|call|inbox|on request|negotiable|ask|owner)|(?:dm|contact|call)\s+for\s+rent)\b/i
const noBrokerage = /\b(?:no broker(?:s|age)?|zero broker(?:s|age)?|directly from owner|direct owner)\b/i

const currency = /(?:₹|\brs\.?|\binr)\s*\d/i
const labelledRent = /\brent\s*(?:is\s+)?[:=\-–—]?\s*(?:\d{4,6}\b|\d{1,3}(?:,\d{2,3})+\b|\d{1,2}(?:\.\d+)?\s*k\b)/i
const monthlyRent = /\b\d{1,2}(?:\.\d+)?\s*k\s*(?:[/.\-–—:]\s*)?(?:(?:per\s+)?month(?:ly)?|pm|rent)\b/i
const monthlyRentPrefix = /\b(?:month(?:ly)?|pm)\s*[:=\-–—]?\s*\d{1,2}(?:\.\d+)?\s*k\b/i

export function scoreRentRichness(
  extraction: StructuredExtraction,
  rawText: string,
  redactedText: string,
  { precision, hasPhotos, hasPhone, isBroker }: {
    precision: string; hasPhotos: boolean; hasPhone: boolean; isBroker: boolean
  },
) {
  const text = rawText.normalize('NFKC')
  const amenityCount = amenities.filter(pattern => pattern.test(text)).length
  const hasLayout = extraction.bhk !== null || extraction.pg_sharing !== null
  const hasFurnishing = extraction.household.furnishing !== null
  const hasSociety = extraction.society !== null || precision === 'exact_society'
  const hasTenant = extraction.household.gender !== null || tenant.test(text)
  const hasAvailability = extraction.available_on !== null || availability.test(text)
  const missedRent = currency.test(text) || labelledRent.test(text) ||
    monthlyRent.test(text) || monthlyRentPrefix.test(text)

  if (extraction.category === 'pg') {
    const hasMapsLink = /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.[a-z.]+\/maps)/i.test(text)
    const hasAddressLandmark = hasSociety || landmark.test(text) ||
      /\b(?:address|floor|apartment|apt\.?|road|lane|chowk|peth|sector|building|bldg)\b/i.test(text)
    const hasPgGender = extraction.household.gender !== null ||
      /\b(?:girls?|boys?|ladies|gents|women|men|co-?ed|unisex)\b/i.test(text)
    const hasPgAvailability = hasAvailability || /\badmissions?\s+(?:now\s+)?open\b/i.test(text)
    const hasPgEnquiry = rentOnRequest.test(text) ||
      /\b(?:enquir(?:y|ies)|bookings?|book\s+your\s+spot|call\s+now|contact)\b/i.test(text)
    const hasSharing = extraction.pg_sharing !== null
    const score = Math.min(16,
      Number(hasMapsLink) * 2 + Number(hasAddressLandmark) * 2 + Number(hasPgGender) * 2 +
      Number(hasSharing) * 2 + Number(hasFurnishing) * 2 +
      (amenityCount >= 6 ? 3 : amenityCount >= 3 ? 2 : 0) + Number(hasPhotos) * 2 +
      Number(hasPgAvailability) + Number(redactedText.length >= 200) + Number(hasPhone) + Number(hasPgEnquiry))

    return {
      richness_score: score,
      amenity_count: amenityCount,
      missed_rent: missedRent,
      qualifies: score >= 7 && (hasMapsLink || hasAddressLandmark) &&
        (hasPgGender || hasSharing || hasFurnishing || amenityCount >= 2) && !missedRent,
    }
  }

  const score = Math.min(16,
    Number(hasLayout) * 2 + Number(hasFurnishing) * 2 +
    (amenityCount >= 6 ? 3 : amenityCount >= 3 ? 2 : 0) +
    (hasSociety ? 2 : Number(landmark.test(text))) +
    Number(hasTenant) + Number(hasAvailability) + Number(redactedText.length >= 200) +
    Number(hasPhotos) * 2 + Number(rentOnRequest.test(text)) +
    Number(!isBroker && noBrokerage.test(text)) + Number(hasPhone))

  return {
    richness_score: score,
    amenity_count: amenityCount,
    missed_rent: missedRent,
    qualifies: score >= 7 && hasLayout && (hasFurnishing || amenityCount >= 3) && !missedRent,
  }
}
