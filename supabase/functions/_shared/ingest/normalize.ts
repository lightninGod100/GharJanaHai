export type Locality = { id: string; name: string; aliases: string[]; lng: number; lat: number }

const encoder = new TextEncoder()
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')

export async function sha256Hex(text: string) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)))
}

export async function hmacHex(text: string, pepper: string) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(text)))
}

// Keep the same normalization for extraction and redaction, including common Unicode digits.
function phoneText(text: string) {
  return text.normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
    .replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x966))
}

const indianPhone = /(?<![\d+])(?:(?:\+91|0)[ \t().-]{0,3})?[6-9](?:[ \t().-]{0,3}\d){9}(?!\d)/g

export function extractIndianPhones(text: string) {
  return [...new Set(Array.from(phoneText(text).matchAll(indianPhone),
    ([phone]) => '+91' + phone.replace(/\D/g, '').slice(-10)))]
}

export function redactPhones(text: string) {
  return phoneText(text).replace(indianPhone, '[phone redacted]')
}

export function normText(text: string) {
  return phoneText(text).replace(indianPhone, ' ').toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
}

const propertySale = /\b(?:for\s+sale|sale\s+only|flats?\s+to\s+sell|(?:selling\s+(?:(?:my|our|this|the|a)\s+)?|resale[ \t]+)(?:(?:furnished|unfurnished)\s+)*(?:\d+(?:\.\d+)?\s*(?:bhk|rk)|flat|apartment|house|villa|plot|land|property|studio|office|shop|warehouse)|(?:asking|sale) price\s*[:\u20b9\s]*\d[^,;\n]{0,12}\b(?:lakhs?|crores?|cr))\b/i
const resale = /\bresale\b/i
const projectLaunch = /\b(?:(?:new|upcoming|builder|residential|real estate) project launch|(?:pre ?launch|new launch) (?:offer|project|pricing|price|booking)|(?:builder|developer) (?:is )?launch(?:es|ing)?|(?:plots?|land|villas?) (?:and villas? )?(?:sale|starting (?:at|from))|(?:sale|booking) of (?:residential )?(?:plots?|land|villas?))\b/i

export function saleEvidence(text: string) {
  const value = text.replace(/[-_]/g, ' ').replace(/\bnot\s+for\s+sale\b/gi, '')
  return propertySale.test(value) || (resale.test(value) && !hasResidentialRentalEvidence(text)) ||
    (projectLaunch.test(normText(value)) && !hasConcreteHousingOffer(text))
}
const commercial = /\b(?:office\s+space|commercial\s+(?:office|space|property)|it\s+park\s+sez|showroom|warehouse|godown|industrial\s+shed|shop\s+for\s+rent)\b/i
// normText turns the separators in "co-living", "2 & 3 sharing" and "2/3 sharing" into spaces.
const rental = /\b(?:rent(?:al|ing)?|flat\s*shares?|flat\s*mates?|room\s*mates?|paying\s+guest|pg|sublet|lease|vacan(?:t|cy)|occupancy|move[ -]in|co\s*living|(?:single|double|triple|twin|[1-9]\d?(?:\s+(?:and\s+)?[1-9]\d?)?)\s+sharing)\b/i
export const marathiRent = /(?<![\p{L}\p{M}])(?:भाडे|भाड्याने|भाड्यासाठी)(?![\p{L}\p{M}])/u

const commercialType = String.raw`(?:commercial (?:space|property|land)|(?:commercial )?(?:office(?: space)?|(?:retail )?shop|showroom|warehouse(?: godown)?|godown|industrial (?:shed|building)|co ?working space))`
const commercialTitle = new RegExp(String.raw`^(?:(?:fully |semi )?furnished |unfurnished |ready to move |\d+ sq ft )*` + commercialType +
  String.raw`(?: (?:for (?:rent|lease|sale)|on (?:rent|lease)|rent|lease|available|in|at|with)\b|$)`, 'i')
const commercialSlug = new RegExp(String.raw`^(?:\d+ sq ft )?` + commercialType + String.raw` for (?:rent|lease|sale)\b`, 'i')

const commercialOffer = new RegExp('\\b' + commercialType + ' (?:available )?(?:for (?:rent|lease|sale)|on (?:rent|lease)|to let)\\b', 'gi')
const landmarkPrefix = /\b(?:near|close to|opposite|behind|next to|beside|across from)(?: \S+){0,6} $/i

export function isCommercialPortalListing(text: string, url: string) {
  const title = normText(text.split('\n', 1)[0] ?? '').replace(/^property type /, '')
  const slug = url.match(/^https:\/\/(?:www\.)?magicbricks\.com\/propertyDetails\/([^/?#&]+)/i)?.[1]
  // The MagicBricks type slug can disambiguate its generic title.
  if (hasResidentialFlatOffer(text) && (!slug || title !== 'flat for rent')) return false
  return commercialTitle.test(title) || Boolean(slug && commercialSlug.test(normText(slug)))
}

const housing = /\b(?:flats?|rooms?|bedrooms?|apartments?|studio|[0-9]+\s*(?:bhk|rk))\b/i
const residentialOffer = /\b(?:flats?|apartments?|(?:\d+(?:\.\d+)?\s*(?:bhk|rk))(?:\s+(?:flats?|apartments?))?)\s+(?:(?:is\s+)?available|(?:for|on)\s+rent|to\s+let)\b/i
export function hasResidentialFlatOffer(text: string) {
  return residentialOffer.test(normText(text))
}

const available = /\b(?:available|availability|deposit|furnished|replacement|immediate|sharing)\b/i
const nonHousingAdTitle = /^(?:(?:buy|shop|book|rent|selling|offering|affordable|professional|best|new)\s+)*(?:hoodies|hoodie|t shirts?|apparel|clothing|packers (?:and )?movers|(?:house )?cleaning services?|rental agreement services?|property management services?|furniture (?:rental|for rent))\b/i

export function isRentalRelevant(text: string) {
  const value = normText(text)
  const title = normText(text.split('\n', 1)[0] ?? '')
  if (saleEvidence(text) || commercialTitle.test(title)) return false
  if (nonHousingAdTitle.test(title) && !hasConcreteHousingOffer(text)) return false
  for (const offer of value.matchAll(commercialOffer)) {
    if (!landmarkPrefix.test(value.slice(0, offer.index))) return false
  }
  if (hasResidentialRentalEvidence(text)) return true
  return !commercial.test(value) &&
    (rental.test(value) || seekerRequest.test(value) || marathiRent.test(value) || (housing.test(value) && available.test(value)))
}

// Preserve review for listings that explicitly offer a rental alongside a sale.
const rentalIntentMention = /\b(?:rent(?:s|al|als|ed|ing)?|leas(?:e|es|ed|ing)|pgs?|p g|paying guests?|flat\s*shares?|flat\s*mates?|room\s*mates?|sublet(?:ting)?|to let)\b/i

export function explicitlyOffersRentalAlongsideSale(text: string) {
  const value = normText(text)
  if (explicitRent.test(value)) return true
  return /\bfor sale (?:or|and)\b/.test(value) &&
    (rentalIntentMention.test(value) || marathiRent.test(value))
}

const scam = /\b(?:army|crpf|transferred|courier|token\s+amount|before\s+(?:the\s+)?visit|verification\s+fee|advance\s+fee)\b/i
const broker = /\b(?:brokers?|brokerage|real\s+estate\s+agents?|property\s+(?:agents?|dealers?|consultants?)|(?:call|contact)\s+(?:the\s+)?agent)\b/i
const noBroker = /\b(?:(?:no|without|zero|0)\s+(?:brokerage|brokers?)|(?:brokerage|brokers?)\s*(?:[:=-]\s*)?(?:not allowed|excuse|zero|nil|none|0\b))\b/gi
const identity = String.raw`(?:hindus?|muslims?|christians?|sikhs?|jains?|buddhists?|brahmins?|dalits?|marathas?|caste|religion|scheduled caste)`
const exclusion = String.raw`(?:no|only|not(?:\s+allowed)?|avoid|strictly|preferred|excluded|allowed|welcome)`
const discriminatory = new RegExp(String.raw`\b(?:`+ exclusion + String.raw`\s+(?:for\s+)?` + identity +
  '|' + identity + String.raw`\s+(?:tenants?\s+)?` + exclusion + String.raw`)\b`, 'i')

const currency = String.raw`(?:\u20b9|\brs\.?|\binr)\s*`
const price = String.raw`(\d{1,2}[ \t]\d(?=[ \t]*k\b)|\d+(?:[ \t]*,[ \t]*\d{2,3})*(?:\.\d+)*)(?:[ \t]*(k|thousand|lacs?|lakhs?|l)\b)?(?![ \t]*,\s*\d)(?![.\d]\d|\s*(?:bhk|rk)\b)(?:(?=(?:rs|inr|pm|only)\b)|(?!\w))`
const labelledRent = new RegExp(String.raw`\brent[ \t]*(?:is[ \t]+)?[:=-]?[ \t]*(?:` + currency + ')?' + price, 'gi')
const sourceAmount = new RegExp('(?:' + currency + String.raw`|(?<![\w.,])\b)` + price, 'gi')

function rentAmount(value: string, unit?: string) {
  const compact = value.replace(/[, \t]/g, '')
  const grouped = !unit && /^\d{1,3}(?:\.\d{3})+$/.test(compact)
  const amount = Number(grouped ? compact.replaceAll('.', '') : compact)
  if (unit?.toLowerCase().startsWith('l')) return Math.round(amount * 100_000)
  // Some scraped amounts append K to a full five-digit rupee value.
  if (!unit || (/^k$/i.test(unit) && Number.isInteger(amount) && amount >= 10_000)) return amount
  return amount * (/^\d{1,2}[ \t]\d$/.test(value) ? 100 : 1000)
}

export function noBrokerJunk(text: string, url: string, rent?: number | null) {
  if (/(?:\/|-)for-lease(?=[/?#-]|$)/i.test(url)) return true
  if (rent === 0 || /-for-rs-0(?=[/_?#-]|$)/i.test(url)) return true
  if (rent != null && rent > 0) return false
  if (parseSourceRent(text) === 0) return true
  if (!/\b(?:lease\s+(?:deposit|amount)|(?:lump[- ]sum|one[- ]time)\s+(?:deposit|lease)|deposit\s+for\s+(?:the\s+)?lease|for\s+lease|lease\s+for)\b/i.test(text)) return false
  return Array.from(phoneText(text).matchAll(sourceAmount)).some(([, amount, unit]) => {
    const value = rentAmount(amount!, unit)
    return value >= 1_100_000 && value <= 5_500_000
  })
}

export function isPublishableRent(rent: unknown): rent is number {
  return typeof rent === 'number' && Number.isInteger(rent) && rent >= 1000 && rent <= 500000
}

export function rentInSource(text: string, rent: number) {
  if (!isPublishableRent(rent)) return false
  for (const [, value, thousands] of rentText(text).matchAll(sourceAmount)) {
    if (rentAmount(value!, thousands) === rent) return true
  }
  return false
}

const flatmateOffer = /\b(?:looking for|seek(?:ing)?|need(?:ed)?|wanted|required)\s+(?:(?:a|an|one|male|female|new|vegetarian|veg|working|professional)\s+)*(?:flat|room)\s*mates?\b|\breplacement\b/i
const flatmateSeeker = /\b(?:budget|together)\b|\b(?:looking for|seek(?:ing)?|need|want)\s+(?:(?:a|an|one|any|private|shared|furnished|single|[1-9]\s*bhk)\s+)*(?:room|flat|apartment)\b(?!\s+mates?\b)|\bif\s+(?:any(?:\s+\w+){0,8}\s+available|(?:(?:a|the|my)\s+)?(?:room|flat|apartment)\s+(?:is\s+)?available)\b/i
const offeredSpace = /\bin\s+(?:(?:my|our)\s+(?:(?:furnished|shared|[1-9]\s*bhk)\s+)*(?:flat|apartment|room)\b|(?:a\s+)?[1-9]\s*bhk\b)|\bvacating\s+(?:my|our)\s+room\b|\b(?:my|our)\s+replacement\b/i
const monthlyRent = new RegExp('(?:' + currency + String.raw`|(?<![\w.,])\b)` + price +
  String.raw`\s*(?:/\s*(?:mo(?:nth)?|mth)|per\s+month|monthly)\b`, 'gi')

const rentRange = new RegExp('(?:' + currency + String.raw`|(?<![\w.,])\b)` + price +
  String.raw`[ \t]*(?:[-\u2013\u2014/]|\bor\b|\bto\b)[ \t]*(?:` + currency + ')?' + price, 'gi')

const rentLabelEnding = String.raw`[ \t]*(?:is\b[ \t]*)?[:=\-–—]?[ \t]*(?:(?:about|around|approx(?:imately)?|total)\b[ \t]*)?`
const rentLabel = new RegExp(String.raw`(?:\brent\b|${marathiRent.source})` + rentLabelEnding + '$', 'iu')
const rentSuffix = /^[ \t]+rent\b(?![ \t]+(?:deposit|advance|agreement|receipts?)\b)/i
const sharedRent = new RegExp(marathiRent.source + rentLabelEnding + price +
  String.raw`[ \t]*÷[ \t]*(\d+)[ \t]*(?:=[ \t]*${price}|\([ \t]*${price}[ \t]*\))`, 'giu')
const monthlySuffix = /^[ \t]*(?:\/\s*(?:mo(?:nth)?|mth)|per\s+month|monthly|pm)\b/i
const sharingSuffix = /^[ \t]*\(?[ \t]*(?:(?:for|per)\s+)?(?:single|double|triple|twin)(?:\s+(?:sharing|occupancy))?[ \t]*(?=$|[),;./\-–—]|\band\b)/i
const sharingLabel = /\b(?:single|double|triple|twin)(?:\s+(?:sharing|occupancy))?[ \t]*[:=-]?[ \t]*$/i
const chargeName = String.raw`(?:maintenance|maint|token|security[ \t]+deposit|security(?![ \t]+deposit\b)|deposit|electricity|brokerage|commission|advance|sale price|pin[ -]?code|house[ -]?help|cooks?|maids?|wi-?fi|water|light[ -]?bi[li]l|set[ -]?up|shifting|move[ -]?in)\b`
const charge = chargeName + String.raw`(?:[ \t]*\+[ \t]*` + chargeName + ')*'
const chargeQualifier = String.raw`(?:[ \t]+(?:amount|charges?|fees?|bill|is|of|about|around|approx(?:imately)?|costs?|monthly|asking|price)){0,3}`
const chargePricePrefix = String.raw`\.?` + chargeQualifier + String.raw`[ \t]*(?:[:=-][ \t]*)?@?[ \t]*`
const chargeLabel = new RegExp(String.raw`\b` + charge + chargePricePrefix + '$', 'i')
const chargeAmountStart = chargePricePrefix + '(?:' + currency + String.raw`)?\d`
// A charge label that introduces another amount starts a new clause.
const chargeSuffix = new RegExp(String.raw`^[ \t]*(?:[%:-]\s*)?(?:for\s+(?:the\s+)?)?` + charge +
  String.raw`(?![ \t]*\+[ \t]*` + chargeName + String.raw`)(?![ \t]+(?:applies|extra|included|separate)\b)(?!` +
  chargeAmountStart + ')', 'i')
const attachedCharge = new RegExp(String.raw`(?<=\d)(?=` + charge + chargeAmountStart + ')', 'gi')
const currencyMarker = new RegExp('^' + currency, 'i')
const currencySuffix = /^[ \t]*(?:rs|inr)\b/i

function rentText(text: string) {
  return phoneText(text).replace(indianPhone, ' ').replace(/https?:\/\/\S+/g, ' ')
    .replace(/[*_]+/g, ' ').replace(/(?<![\d,]),{2,}/g, ' ').replace(attachedCharge, ' ')
}

function contextualPrice(line: string, prefix: string, suffix: string) {
  const hasHousing = housing.test(line)
  return (/@[ \t]*$/.test(prefix) && (hasHousing || /^[ \t]*negotiable\b/i.test(suffix))) ||
    (hasHousing && /^[ \t]+asking\b/i.test(suffix))
}

export function sourceRentEvidence(text: string, knownRent: number | null = null) {
  const ambiguous = { amount: null, ambiguous: true }
  const explicit = new Set<number>()
  const quoted = new Set<number>()
  const contextual = new Set<number>()
  for (const sourceLine of rentText(text).split('\n')) {
    for (const range of sourceLine.matchAll(rentRange)) {
      const [quote, low, lowUnit, high, highUnit] = range
      const prefix = sourceLine.slice(0, range.index)
      const suffix = sourceLine.slice(range.index + quote.length)
      if (chargeLabel.test(prefix) || chargeSuffix.test(suffix)) continue
      if (!lowUnit && !highUnit && !/[\u20b9]|\b(?:rs|inr)/i.test(quote) &&
        !rentLabel.test(prefix) && !rentSuffix.test(suffix) && !monthlySuffix.test(suffix) && !currencySuffix.test(suffix) &&
        !sharingSuffix.test(suffix) && !contextualPrice(sourceLine, prefix, suffix)) continue
      const left = rentAmount(low!, lowUnit ?? (Number(low) < 100 ? highUnit : undefined))
      const right = rentAmount(high!, highUnit)
      if (left >= 1000 && right >= 1000 && left !== right) return ambiguous
    }
    // Corroborate the stated share and keep the total and divisor out of the price scan.
    let unconfirmedShare = false
    const line = sourceLine.replace(sharedRent, (_, total, totalUnit, people, equal, equalUnit, grouped, groupedUnit) => {
      const share = rentAmount(equal ?? grouped, equalUnit ?? groupedUnit)
      if (knownRent === share && isPublishableRent(share) && share === Math.round(rentAmount(total, totalUnit) / Number(people))) {
        explicit.add(share)
      } else {
        unconfirmedShare = true
      }
      return ' '
    })
    if (unconfirmedShare) return ambiguous
    for (const match of line.matchAll(sourceAmount)) {
      const [quote, amount, unit] = match
      const prefix = line.slice(0, match.index)
      const suffix = line.slice(match.index + quote.length)
      if (chargeLabel.test(prefix) || chargeSuffix.test(suffix)) continue
      const rent = rentAmount(amount!, unit)
      const barePinShape = /^\d{6}$/.test(quote)
      if (rentLabel.test(prefix) || (!barePinShape && rentSuffix.test(suffix)) || monthlySuffix.test(suffix) ||
        sharingSuffix.test(suffix) || sharingLabel.test(prefix)) {
        explicit.add(rent)
      } else if (unit || currencyMarker.test(quote) || currencySuffix.test(suffix)) {
        quoted.add(rent)
      } else if (!barePinShape && isPublishableRent(rent) && contextualPrice(line, prefix, suffix)) {
        contextual.add(rent)
      }
    }
  }
  const alternatives = new Set([...quoted, ...contextual])
  if (explicit.size > 1 || alternatives.size > 1) return ambiguous
  if (knownRent !== null && alternatives.has(knownRent) && explicit.size && !explicit.has(knownRent)) return ambiguous
  const amount = explicit.values().next().value ?? quoted.values().next().value ??
    (knownRent !== null && contextual.has(knownRent) ? knownRent : null)
  return { amount, ambiguous: false }
}

export function parseSourceRent(text: string, knownRent: number | null = null) {
  return sourceRentEvidence(text, knownRent).amount
}

const explicitRent = /\b(?:for rent|on rent|to let)\b/i

function hasResidentialRentalEvidence(text: string) {
  const value = normText(text)
  if (!housing.test(value)) return false
  if (explicitRent.test(value) || marathiRent.test(value)) return true
  return [labelledRent, monthlyRent].some(pattern => Array.from(phoneText(text).matchAll(pattern)).some(
    ([, amount, thousands]) => rentAmount(amount!, thousands) >= 1000,
  ))
}

const housingAvailable = /\b(?:(?:room|flat|apartment|studio|villa|house|pg|bhk|rk)s? (?:is )?(?:available|vacant|for rent|to let)|(?:available|vacant) (?:(?:a|one|private|shared|furnished) )*(?:room|flat|apartment|studio|villa|house|pg|[1-9] bhk)\b)\b/i
const rentFigure = /₹|\b(?:rs|inr)(?=[.\s\d]|$)|\b\d+(?:[. ]\d+)?\s*k\b|\b(?:\d{4,6}|\d{1,3}(?:,\s*\d{2,3})+)\b/i
const seekerRequest = /\b(?:look(?:ing)? for|search(?:ing)? for|seek(?:ing)?|need|want(?:ed)?) (?:(?:a|an|one|any|private|shared|single|furnished|unfurnished|female|male|good|affordable|budget|[1-9] (?:bhk|rk)) )*(?:rooms?|flats?|apartments?|studios?|pgs?|co ?living|place to rent|(?:flat|room) ?mates?|[1-9] (?:bhk|rk))\b/i
const adviceLead = /(?:^|[.!?\n])\s*(?:how does|is it (?:worth|normal|fair|safe)|any (?:advice|suggestions|recommendations|reviews)|anyone (?:know|used|tried)|(?:rental )?agreement doubt|(?:need )?legal advice)\b/i
const placeClue = /\b(?:sector|phase|block|layout) (?:[a-z]|\d+[a-z]?)\b|\b(?:near|around|opposite|beside|close to|next to|behind) (?:\S+ ){0,5}(?:society|(?:metro|railway) station|metro|tech park|it park|business park|junction|mall|hospital|university|road|layout)\b/i
const namedPlaceClue = /\b(?:[A-Z][\p{L}\p{N}.-]+ ){1,4}(?:Society|Residency|Enclave|Heights|Towers|Tech Park|IT Park|Metro|Mall|Hospital)\b/u
const conditionalSpace = /\b(?:if|whether) (?:\S+ ){0,5}(?:room|flat|apartment|pg|bhk) (?:is )?available\b/i

function hasConcreteHousingOffer(text: string, normalized = normText(text)) {
  if (offeredSpace.test(normalized)) return true
  if (seekerRequest.test(normalized) && !flatmateOffer.test(normalized)) return false
  return ((housingAvailable.test(normalized) || (housing.test(normalized) && /\bavailable\b/.test(normalized))) &&
    !conditionalSpace.test(normalized)) ||
    (flatmateOffer.test(normalized) && !/\b(?:budget|together)\b/.test(normalized) &&
      [labelledRent, monthlyRent].some(pattern => Array.from(phoneText(text).matchAll(pattern))
        .some(([, amount, unit]) => isPublishableRent(rentAmount(amount!, unit)))))
}

export function shouldSkipSocialRental(text: string, normalized: string, localities: readonly Locality[]) {
  const hasOffer = hasConcreteHousingOffer(text, normalized)
  const hasPlace = () => Boolean(matchLocality(text, localities)) || placeClue.test(normalized) || namedPlaceClue.test(text)
  if (!hasOffer && seekerRequest.test(normalized)) return !hasPlace()

  if (adviceLead.test(text) && !text.split(/[\n!?]|\.(?=\s|$)/)
    .some(clause => !adviceLead.test(clause) && hasConcreteHousingOffer(clause))) return true
  const title = text.split('\n', 1)[0]?.trim()
  if (!hasOffer && (title?.endsWith('?') || text.trimEnd().endsWith('?'))) return true
  return normalized.length < 100 && !rentFigure.test(phoneText(text)) && !extractIndianPhones(text).length &&
    !(hasOffer && hasPlace())
}

export function isFlatmateOffer(text: string, rent: number | null) {
  const normalized = normText(text)
  if (rent === null || flatmateSeeker.test(normalized) || !flatmateOffer.test(normalized) || !rentInSource(text, rent)) {
    return false
  }
  if (offeredSpace.test(normalized)) return true
  const source = phoneText(text)
  return [labelledRent, monthlyRent].some(pattern => Array.from(source.matchAll(pattern)).some(
    ([, amount, thousands]) => rentAmount(amount!, thousands) === rent,
  ))
}

const bhkLayout = String.raw`(?<!\d\.)\b(10|[1-9])(\.\d+)?\s*bhk\b`
const bhkRent = new RegExp(bhkLayout + String.raw`\s*(?:[-:–—]\s*)?(?:rent\s*[:=-]?\s*)?` + '(?:' + currency + ')?' + price, 'gi')

export function bhkFromText(text: string) {
  const match = text.match(new RegExp(bhkLayout, 'i'))
  if (match) return Number(match[1])
  if (/\b(?:1\s*-?\s*rk|studio|0\s*bhk)\b/i.test(text)) return 0
  return null
}

export function layoutLabel(bhk: number, text: string) {
  if (bhk === 0) return '1 RK'
  const match = Array.from(text.matchAll(new RegExp(bhkLayout, 'gi')))
    .find(([, base, fraction]) => Number(base) === bhk && fraction)
  return (match ? match[0].replace(/\s*bhk$/i, '') : bhk) + ' BHK'
}

export function normalizeLayoutTitle(title: string, bhk: number | null) {
  const normalized = title.replace(/(?<!\d\.)\b0\s*bhk\b/gi, '1 RK')
  return bhk === 0 && bhkFromText(normalized) === null ? '1 RK ' + normalized : normalized
}

function multipleRents(text: string) {
  const rents = new Set<number>()
  for (const [, amount, thousands] of text.matchAll(labelledRent)) {
    const rent = rentAmount(amount!, thousands)
    if (rent >= 1000) rents.add(rent)
  }
  const layouts = new Set<string>()
  for (const [, bhk, fraction, amount, thousands] of text.matchAll(bhkRent)) {
    const rent = rentAmount(amount!, thousands)
    if (rent >= 1000) layouts.add(Number(bhk + (fraction ?? '')) + ':' + rent)
  }
  return rents.size > 1 || layouts.size > 1
}

export function safetyFlags(text: string, phoneClusters = 0) {
  const value = phoneText(text)
  const flags: string[] = []
  if (phoneClusters >= 3 || broker.test(value.replace(noBroker, ''))) flags.push('broker')
  if (scam.test(normText(value))) flags.push('scam')
  if (discriminatory.test(normText(value))) flags.push('discriminatory')
  if (multipleRents(value)) flags.push('multi_listing')
  return flags
}

const puneAliases: Readonly<Record<string, string[]>> = {
  hinjewadi: ['Hinjawadi', 'Hinjwadi'],
  'wadgaon sheri': ['Vadgaon Sheri', 'Wadgaonsheri', 'Vadgaonsheri'],
  camp: ['Pune Camp'],
  nibm: ['NIBM Road'],
  'koregaon park': ['KP'],
  'viman nagar': ['VN', 'Vimannagar'],
  magarpatta: ['Magarpatta City'],
  balewadi: ['Balewadi Highstreet', 'Balewadi High Street'],
  kharadi: ['Kharadi-Manjari'],
  baner: ['Baner-Pashan'],
  'pimple saudagar': ['Pimple'],
  'karve nagar': ['Karvenagar', 'Karvenager'],
  shivajinagar: ['JM Road', 'Model Colony', 'SB Road', 'Senapati Bapat Road', 'Gokhalenagar', 'Pandav Nagar', 'University Road'],
  gultekadi: ['Salisbury Park', 'Maharshi Nagar'],
  parvati: ['Parvati Paytha', 'Dattavadi'],
  'pimpri-chinchwad': ['Pimpri', 'Chinchwad', 'PCMC', 'Pimpri Chinchwad'],
  pashan: ['Pashan Sus Road', 'Sus'],
  'charholi budruk': ['Charholi'],
  'kalyani nagar': ['Kalyaninagar'],
  'sinhagad road': ['Sinhgad Road'],
  'deccan gymkhana': ['Deccan'],
}

// Keep this pattern in sync with the retained-seeker backfill migration.
export function inferSeekerMode(text: string): 'team_up' | 'room_seeker' {
  return /(^|[^a-z0-9_])(team(?:ing)?[ -]+up|(?:(?:house|flat|apartment)[ -]+)?hunt(?:ing)?[ -]+together|(?:look(?:ing)?[ -]+for|search(?:ing)?[ -]+for|find(?:ing)?|rent(?:ing)?|shar(?:e|ing)|split(?:ting)?)[ -]+(?:an?[ -]+)?(?:[23][ -]*bhk|flat|house)[ -]+together)([^a-z0-9_]|$)/i.test(text)
    ? 'team_up'
    : 'room_seeker'
}

export function matchLocality(text: string, localities: readonly Locality[]) {
  const normalized = ' ' + normText(text) + ' '
  let best: { locality: Locality; score: number } | null = null
  for (const locality of localities) {
    const canonical = normText(locality.name)
    const preferred = puneAliases[canonical] ?? puneAliases[locality.name.toLowerCase()] ?? []
    for (const alias of [locality.name, ...locality.aliases, ...preferred]) {
      const name = normText(alias)
      if (!name || !normalized.includes(' ' + name + ' ')) continue
      // Prefer longer matches, then canonical names, then database aliases over built-in fallbacks.
      const score = 3 * name.length + (name === canonical ? 2 : Number(locality.aliases.includes(alias)))
      if (!best || score > best.score) best = { locality, score }
    }
  }
  return best?.locality ?? null
}

export function normSocietyName(name: string) {
  return normText(name).replace(/\bphase\s+(?:\d+|[ivx]+|[a-z])\b/g, '')
    .replace(/\b(?:societ(?:y|ies)|chs|co\s*op(?:erative)?|apartments?|residenc(?:y|ies))\b/g, '')
    .replace(/\s+/g, ' ').trim()
}
