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
const resaleFooter = /\bbuy sell rent resale$/i
const projectLaunch = /\b(?:(?:new|upcoming|builder|residential|real estate) project launch|(?:pre ?launch|new launch) (?:offer|project|pricing|price|booking)|(?:builder|developer) (?:is )?launch(?:es|ing)?|(?:plots?|land|villas?) (?:and villas? )?(?:sale|starting (?:at|from))|(?:sale|booking) of (?:residential )?(?:plots?|land|villas?))\b/i

const movableItem = String.raw`(?:furniture|appliances?|beds?|mattress(?:es)?|(?:dressing[ \t]+)?tables?|chairs?|sofas?|desks?|wardrobes?|cupboards?|fridges?|refrigerators?|washing[ \t]+machines?|microwaves?|televisions?|tvs?)`
const movableSale = new RegExp(String.raw`\b${movableItem}(?:[ \t]*(?:,|&|\band\b)[ \t]*${movableItem})*[ \t]+(?:available[ \t]+)?for[ \t]+(?:re)?sale\b`, 'gi')
const saleSubject = String.raw`(?:flats?|apartments?|houses?|homes?|villas?|plots?|land|propert(?:y|ies)|studios?|bungalows?|penthouses?|duplex(?:es)?|offices?|shops?|warehouses?|rooms?)`
const saleConjunction = String.raw`[ \t]*(?:,[ \t]*(?:and\b)?|&|\band\b)[ \t]*`
const propertyLayout = String.raw`\d+(?:\.\d+)?\s*(?:bhk|rk)`
const propertySubject = String.raw`(?:${saleSubject}|${propertyLayout})`
const saleModifier = String.raw`(?:(?:a|an|the|new|old|furnished|unfurnished|semi furnished|fully furnished|luxury|residential|independent)\s+)*`
const mixedSaleBefore = new RegExp(String.raw`\b${propertySubject}(?:${saleConjunction}|[ \t]+(?:with|including)[ \t]+)(?:(?!\b(?:rent|lease|sale|available)\b)[\p{L}\p{N}-]+[ \t]+){0,5}$`, 'iu')
const mixedSaleAfter = new RegExp(String.raw`^${saleConjunction}${saleModifier}${propertySubject}\b`, 'i')
const propertyDisposal = new RegExp(String.raw`\b(?:${propertySubject}\s+(?:(?:available|is)\s+)?(?:resale|on sale|to sell|for (?:(?:rent|lease) (?:(?:or|and) )?sale|(?:(?:immediate|urgent) )?(?:purchase|(?:re)?sale)))|(?:(?<!for )(?:resale|sale(?: of)?)|selling|sell)\s+(?:(?:my|our|this)\s+)?${saleModifier}${propertySubject})\b`, 'i')
const openPlotOffer = /\bopen plots?\b/gi
const plotDevelopment = /\b(?:(?:new|residential|approved|gated) plots? (?:site )?available|plots? (?:site )?(?:booking|for booking))\b/i
const investmentOffer = /\b(?:investment (?:offers?|opportunit(?:y|ies)|propert(?:y|ies))|(?:assured|guaranteed) (?:rental )?(?:returns?|roi))\b/i
const saleClauseEnd = /[;\n!?|•]|\.(?=\s|$)/

function hasIndependentRentalOffer(text: string) {
  const normalized = normText(text)
  if (!housing.test(normalized) || (seekerRequest.test(normalized) && !flatmateOffer.test(normalized)) ||
    !hasConcreteHousingOffer(text, normalized) || isCommercialPortalListing(text, '')) return false
  return text.split(saleClauseEnd).some(clause =>
    !/\b(?:daily|weekly|nightly|per[ \t]+(?:day|week|night))\b|\/[ \t]*(?:day|week|night)\b/i.test(clause) &&
    readRentOffer(clause).quotes.some(quote => isPublishableRent(quote.amount) &&
      (quote.labelled || (quote.strict === 'explicit' && hasConcreteHousingOffer(clause) && Array.from(clause.matchAll(monthlyRent)).length > 0))),
  )
}

function removeIncidentalSale(text: string) {
  const normalized = normText(text)
  if (investmentOffer.test(normalized)) return text
  const removable = new Set<number>()
  const rentalParts: string[] = []
  let start = 0
  for (const sale of text.matchAll(movableSale)) {
    if (sale.index < start) continue
    const before = text.slice(start, sale.index)
    const after = text.slice(sale.index + sale[0].length)
    if (mixedSaleBefore.test(before) || mixedSaleAfter.test(after)) continue
    removable.add(sale.index)
    rentalParts.push(before)
    const end = after.search(saleClauseEnd)
    start = sale.index + sale[0].length + (end < 0 ? after.length : end + 1)
  }
  rentalParts.push(text.slice(start))
  if (!removable.size || !rentalParts.some(hasIndependentRentalOffer)) return text
  // Keep other sale signals in the text.
  return text.replace(movableSale, (match, index: number) => removable.has(index) ? '' : match)
}

export function saleEvidence(text: string) {
  text = phoneText(text).replace(/\bnot\s+for\s+sale\b/gi, '')
  const normalized = normText(text.replace(/\bsale(?=\d+(?:\.\d+)?[ \t]*(?:bhk|rk)\b)/gi, 'sale '))
  if (propertyDisposal.test(normalized) || projectLaunch.test(normalized) || plotDevelopment.test(normalized)) return true
  for (const offer of normalized.matchAll(openPlotOffer)) {
    if (!landmarkPrefix.test(normalized.slice(0, offer.index))) return true
  }
  const value = removeIncidentalSale(text).replace(/[-_]/g, ' ')
  return propertySale.test(value) || (resale.test(value) &&
    (resale.test(normText(value).replace(resaleFooter, '')) || !hasResidentialRentalEvidence(text)))
}
const commercial = /\b(?:office\s+space|commercial\s+(?:office|space|property)|it\s+park\s+sez|showroom|warehouse|godown|industrial\s+shed|shop\s+for\s+rent)\b/i
// normText turns the separators in "co-living", "2 & 3 sharing" and "2/3 sharing" into spaces.
const rental = /\b(?:rent(?:al|ing)?|flat\s*shares?|flat\s*mates?|room\s*mates?|paying\s+guest|pg|sublet|lease|vacan(?:t|cy)|occupancy|move[ -]in|co\s*living|(?:single|double|triple|twin|[1-9]\d?(?:\s+(?:and\s+)?[1-9]\d?)?)\s+sharing)\b/i
export const marathiRent = /(?<![\p{L}\p{M}])(?:भाडे|भाड्याने|भाड्यासाठी|रेंट)(?![\p{L}\p{M}])/u

const commercialType = String.raw`(?:commercial (?:space|property|land)|(?:commercial )?(?:office(?: space)?|(?:retail )?shop|showroom|warehouse(?: godown)?|godown|industrial (?:shed|building)|co ?working space))`
const commercialTitle = new RegExp(String.raw`^(?:(?:fully |semi )?furnished |unfurnished |ready to move |\d+ sq ft )*` + commercialType +
  String.raw`(?: (?:for (?:rent|lease|sale)|on (?:rent|lease)|rent|lease|available|in|at|with)\b|$)`, 'i')
const landType = '(?:(?:open|agricultural|industrial|residential|vacant) land|land|plots?)'
const landTerms = ' (?:available )?(?:for (?:rent|lease)|on (?:rent|lease)|to let)\\b'
const landRental = new RegExp('\\b' + landType + landTerms, 'gi')
const landTitle = new RegExp(String.raw`^(?:\d+ sq ft )?` + landType + landTerms, 'i')
const commercialSlug = new RegExp(String.raw`^(?:\d+ sq ft )?` + commercialType + String.raw` for (?:rent|lease|sale)\b`, 'i')

const commercialOffer = new RegExp('\\b' + commercialType + ' (?:available )?(?:for (?:rent|lease|sale)|on (?:rent|lease)|to let)\\b', 'gi')
const landmarkPrefix = /\b(?:near|close to|opposite|behind|next to|beside|across from)(?: \S+){0,6} $/i
const commercialUse = /\b(?:office (?:and commercial )?|commercial (?:office )?)(?:purposes?|use)\b/gi
const optionalCommercialUse = /\b(?:also suitable for|also suitable as|can also be used for|not for|without)\s+$/i

function offersCommercialUse(text: string) {
  return Array.from(text.matchAll(commercialUse)).some(offer => {
    const prefix = text.slice(0, offer.index)
    return !optionalCommercialUse.test(prefix) &&
      (/\b(?:for|suited for|suitable for|ideal for) $/.test(prefix) ||
        /\b(?:rent|lease)(?: (?:or |and )?(?:rent|lease))? $/.test(prefix))
  })
}

export function isCommercialPortalListing(text: string, url: string) {
  const title = normText(text.split('\n', 1)[0] ?? '').replace(/^property type /, '')
  const slug = url.match(/^https:\/\/(?:www\.)?magicbricks\.com\/propertyDetails\/([^/?#&]+)/i)?.[1]
  if (offersCommercialUse(normText(text)) || landTitle.test(title) || (slug && landTitle.test(normText(slug)))) return true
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
  text = text.replace(/\uFE0F/g, '')
  const value = normText(text)
  const title = normText(text.split('\n', 1)[0] ?? '')
  if (saleEvidence(text) || offersCommercialUse(value) || commercialTitle.test(title) || landTitle.test(title)) return false
  for (const offer of value.matchAll(landRental)) {
    if (!landmarkPrefix.test(value.slice(0, offer.index))) return false
  }
  if (nonHousingAdTitle.test(title) && !hasConcreteHousingOffer(text)) return false
  for (const offer of value.matchAll(commercialOffer)) {
    if (!landmarkPrefix.test(value.slice(0, offer.index))) return false
  }
  if (hasResidentialRentalEvidence(text) || hasLocatedShorthandPrice(text)) return true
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

const scam = /\b(?:army|crpf|courier|token\s+amount|before\s+(?:the\s+)?visit|verification\s+fee|advance\s+fee)\b/i
const broker = /\b(?:brokers?|brokerage|real\s+estate\s+agents?|property\s+(?:agents?|dealers?|consultants?)|(?:call|contact)\s+(?:the\s+)?agent)\b/i
const noBroker = /\b(?:(?:no|without|zero|0)\s+(?:brokerage|brokers?)|(?:brokerage|brokers?)\s*(?:[:=-]\s*)?(?:not allowed|excuse|zero|nil|none|0\b))\b/gi
const identity = String.raw`(?:hindus?|muslims?|christians?|sikhs?|jains?|buddhists?|brahmins?|dalits?|marathas?|caste|religion|scheduled caste)`
const exclusion = String.raw`(?:no|only|not(?:\s+allowed)?|avoid|strictly|preferred|excluded|allowed|welcome)`
const discriminatory = new RegExp(String.raw`\b(?:`+ exclusion + String.raw`\s+(?:for\s+)?` + identity +
  '|' + identity + String.raw`\s+(?:tenants?\s+)?` + exclusion + String.raw`)\b`, 'i')

const currency = String.raw`(?:\u20b9|\brs\.?|\binr\b|\brupees?\b)[ \t]*`
const price = String.raw`(\d{1,2}[ \t]\d(?=[ \t]*k\b)|\d+(?:(?:[ \t]*,[ \t]*\d{3})+|(?:[ \t]*,[ \t]*\d{2})+[ \t]*,[ \t]*\d{3})?(?:\.\d+)*)(?![ \t]*,\s*\d)(?:[ \t]*(k|thousand|lacs?|lakhs?|lc|l)\b)?(?![.\d]\d|\s*(?:bhk|rk)\b)(?:(?=(?:rs|inr|rupees?|pm|only)\b)|(?!\w))`
const rentTerm = String.raw`(?:\brent(?=\b|\d)|${marathiRent.source}|(?<![\p{L}\p{M}])किराया(?![\p{L}\p{M}]))`
const labelledRent = new RegExp(rentTerm + String.raw`[ \t]*(?:is[ \t]+)?[:=-]?[ \t]*(?:` + currency + ')?' + price, 'giu')
const sourceAmount = new RegExp('(?:' + currency + String.raw`|(?<![\w.,])\b)` + price, 'gi')

function rentAmount(value: string, unit?: string) {
  const compact = value.replace(/[, \t]/g, '')
  const grouped = !unit && /^\d{1,3}(?:\.\d{3})+$/.test(compact)
  const amount = Number(grouped ? compact.replaceAll('.', '') : compact)
  if (unit?.toLowerCase().startsWith('l')) return Math.round(amount * 100_000)
  // Some scraped amounts append K to a full five-digit rupee value.
  if (!unit) return amount >= 1000 ? Math.round(amount) : amount
  if (/^k$/i.test(unit) && Number.isInteger(amount) && amount >= 10_000) return amount
  return Math.round(amount * (/^\d{1,2}[ \t]\d$/.test(value) ? 100 : 1000))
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

const flatmateOffer = /\b(?:looking for|seek(?:ing)?|need(?:ed)?|wanted|required)\s+(?:(?:a|an|one|male|female|new|vegetarian|veg|working|professional)\s+)*(?:flat|room)\s*mates?\b|\b(?:flat|room)\s*mates? (?:needed|wanted|required)\b|\b(?:my|our) replacement\b|\breplacement (?:needed |wanted |required )?for\b/i
const marathiFlatmate = /(?<![\p{L}\p{M}])(?:रुम|रूम) पार्टनर (?:हवा|हवी) आहे(?![\p{L}\p{M}])/u
const flatmateSeeker = /\b(?:budget|together|wish ?list|willing to pay)\b|\b(?:looking for|searching for|seek(?:ing)?|need|want)\s+(?:(?:a|an|one|any|either|private|shared|furnished|single|master|[1-9]\s*bhk)\s+)*(?:room|flat|apartment)\b(?!\s+mates?\b)|\bif\s+(?:any(?:\s+\w+){0,8}\s+available|(?:(?:a|the|my)\s+)?(?:room|flat|apartment)\s+(?:is\s+)?available)\b/i
const flatNotFinalised = /\b(?:flat|apartment) (?:isn t|is not|not|hasn t been|has not been|yet to be) (?:yet )?finali[sz]ed\b/i
const offeredSpace = /\bin\s+(?:(?:my|our)\s+(?:(?:furnished|shared|[1-9]\s*bhk)\s+)*(?:flat|apartment|room)\b|(?:a\s+)?[1-9]\s*bhk\b)|\bvacating\s+(?:my|our)\s+room\b|\b(?:my|our)\s+replacement\b/i
const monthlyRent = new RegExp('(?:' + currency + String.raw`|(?<![\w.,])\b)` + price +
  String.raw`\s*(?:/\s*(?:mo(?:nth)?|mth)|per\s+month|monthly)\b`, 'gi')

const rentRange = new RegExp('(?:' + currency + String.raw`|(?<![\w.,])\b)` + price +
  String.raw`[ \t]*(?:[-\u2013\u2014/]|\bor\b|\bto\b)[ \t]*(?:` + currency + ')?' + price, 'gi')

const rentLabelEnding = String.raw`[ \t]*(?:is\b[ \t]*)?[:=\-–—]?[ \t]*(?:(?:about|around|approx(?:imately)?|total)\b[ \t]*)?`
const rentLabel = new RegExp(rentTerm + rentLabelEnding + '$', 'iu')
const directRentLabel = new RegExp(rentTerm + String.raw`[ \t]*[:=][ \t]*$`, 'iu')
const rentSuffix = /^[ \t]+rent\b(?![ \t]+(?:deposit|advance|agreement|receipts?)\b)/i
const monthlySuffix = /^[ \t]*(?:\/\s*(?:mo(?:nth)?|mth)|per\s+month|monthly|pm)\b/i
const sharingSuffix = /^[ \t]*\(?[ \t]*(?:(?:for|per)\s+)?(?:single|double|triple|twin)(?:\s+(?:sharing|occupancy))?[ \t]*(?=$|[),;./\-–—]|\band\b)/i
const sharingLabel = /\b(?:single|double|triple|twin)(?:\s+(?:sharing|occupancy))?[ \t]*[:=-]?[ \t]*$/i
const expenseItem = String.raw`(?:(?!beds?\b)${movableItem}|furnishings?|ac)`
const accessoryRent = String.raw`(?:${expenseItem}|purifier|parking)(?:[ \t]*(?:&|and)[ \t]*appliances?)?(?:[ \t]+on)?[ \t]+rent(?:als?)?`
const recurringCharge = String.raw`(?:maintenance|maint|electricity|house[ -]?help|domestic[ \t]+help|cook(?:ing)?[ \t]+and[ \t]+cleaning|cooks?|maids?|wi-?fi|broadband|water|light[ -]?bi[li]l)`
const chargeName = String.raw`(?:(?:${accessoryRent}|${recurringCharge}|token|security[ \t]+deposit|security(?![ \t]+deposit\b)|deposit|brokerage|commission|advance|sale price|pin[ -]?code|set[ -]?up|shifting|move[ -]?in|(?:estimated[ \t]+)?utilit(?:y|ies)|total[ \t]+expenditure)\b|(?:डिपॉझिट|डिपॉजिट|डीपॉजिट)(?![\p{L}\p{M}]))`
const charge = chargeName + String.raw`(?:[ \t]*\+[ \t]*` + chargeName + ')*'
const chargeQualifier = String.raw`(?:[ \t]+(?:amount|charges?|fees?|bill|is|of|about|around|approx(?:imately)?|costs?|monthly|asking|price)){0,3}`
const chargePricePrefix = String.raw`\.?` + chargeQualifier + String.raw`[ \t]*[:=–—-]*[ \t]*\(?[ \t]*[@~]?[ \t]*`
const chargeLabel = new RegExp(String.raw`(?<![\p{L}\p{M}\d_])` + charge + chargePricePrefix + '$', 'iu')
const chargeAmountStart = chargePricePrefix + '(?:' + currency + String.raw`)?\d`
// A charge label that introduces another amount starts a new clause.
const chargeSuffix = new RegExp(String.raw`^[ \t]*(?:[%:-]\s*)?(?:(?:for|as)\s+(?:the\s+)?)?` + charge +
  String.raw`(?![ \t]*\+[ \t]*` + chargeName + String.raw`)(?![ \t]+(?:applies|extra|included|separate)\b)(?!` +
  chargeAmountStart + ')', 'iu')
const attachedCharge = new RegExp(String.raw`(?<=\d)(?=` + charge + chargeAmountStart + ')', 'giu')
// Strong nouns are costs by nature. Weak nouns are also amenities, so they need a field separator.
const strongHead = String.raw`(?:maint(?:enance|ainance|ainence|anance)?|deposit|security[ \t]+deposit(?:ed)?|advance|brokerage|token|electricity|light[ -]?bill|(?:estimated[ \t]+)?utilit(?:y|ies)|total[ \t]+expenditure|maids?|cook(?:ing)?[ \t]+and[ \t]+cleaning|cooks?|house[ -]?help|booking|one[ -]?time|set[ -]?up|rentomojo|furlenco|groceries|tiffin|agreement|additional[ \t]+cost|(?:initial|other)[ \t]+charges|(?:purchase|buy)[ \t]+(?:for|at))`
const weakHead = String.raw`(?:(?:rented[ \t]+)?${expenseItem}|parking|wash[ \t]+machine|(?:drinking[ \t]+)?water(?:[ \t]+purifier)?|wi[-‑ ]?fi|broadband|domestic[ \t]+help|security(?![ \t]+deposit)|gas|food|cleaning|caretaker|house[ -]?keeping|utensils|summers?|winters?)`
const anyHead = '(?:' + strongHead + '|' + weakHead + ')'
const labelTail = String.raw`(?:[ \t]*(?:\([^()\n]{0,80}\)|(?:&|\+|and\b|/)[ \t]*` + anyHead + String.raw`|(?:['’]s|amount|charges?|fees?|bills?|salary|costs?|costing|contribution|rentals?|subscription|share[d]?|items?|option|expected|deposited|monthly|average|payment|of|is|at|that)(?![\p{L}]))){0,5}`
// Free text after "Label:" belongs to that label unless it starts talking about rent or a room.
const owned = String.raw`(?:(?!\brent|\broom\b|bhk|\bflat\b|\bbedroom|\b(?:master|single|double|twin|triple|sharing|occupancy|second|none|nil|zero|no)\b)[^₹\d\n:=|•]){0,60}`
const hardSeparator = String.raw`(?:\.?[ \t]*[:=|→]+${owned}|[ \t]+(?:shared[ \t]+at|costing|cost[ \t]+of)\b[ \t]*)`
const looseSeparator = String.raw`\.?(?:[ \t]*(?:[–—~≈<>{(\[@-]|optional\b|about\b|around\b|approx(?:imately)?\b\.?|up[ \t]+to\b|only\b|just\b|available[ \t]+at\b|\d{1,2}[ \t]*months?\b|one[ -]?time\b))*`
// "Maintenance: ₹1,000 (Total: ₹3,000", "Cook: 8000/3 = 2667" and "Maid: 2-2.5k" stay in the same field.
const restated = String.raw`(?:(?:₹|rs\.?)?[ \t]*\d[\d,.]*[ \t]*k?(?:[ \t]*(?:[-–—]|to\b)|(?:(?!rent|room)[^₹\n()=]){0,40}?[(=])[ \t]*(?:(?:total|comes[ \t]+around)[ \t]*[:=]?[ \t]*)?){0,2}`
const costStart = String.raw`(?<![\p{L}\p{M}\d_])(?<!\b(?:with|without|non|incl|including|includes|plus|no|zero|nil|free)\.?[ \t-]{1,3})`
const costField = new RegExp(costStart + '(?:' + anyHead + labelTail + hardSeparator + '|' + strongHead + labelTail + looseSeparator + ')[ \\t]*[~≈]?[ \\t]*' + restated + '$', 'iu')
const setupHeading = String.raw`\b(?:one[ -]+time(?:[ \t]+set[ -]?up)?|set[ -]?up)[ \t]+(?:costs?|charges?|fees?)\b(?:[ \t]+for[ \t]+(?:the[ \t]+)?(?:home|house|flat|apartment|room))?(?:[ \t]*[–—-][ \t]*(?:room|shared|common|kitchen|bedroom|furniture|appliances?)(?:[ \t]*\([^()\n]{0,80}\))?(?=[ \t]*[:=]))?[ \t]*(?:is\b[ \t]*)?`
const setupField = new RegExp(setupHeading + String.raw`[:=–—-]*[ \t]*$`, 'i')
const chargeProse = String.raw`(?:(?!\b(?:rent|room|flat|bedroom|bhk)\b)[^₹\d\n:=|•]){1,90}`
const proseChargeField = new RegExp(costStart + String.raw`(?:${recurringCharge}|utilit(?:y|ies))\b[ \t]+[–—-]${chargeProse}[ \t]+[–—-][ \t]*$`, 'iu')
const purifierChargeField = /\bwater[ \t]+purifier[ \t]*[–—-][ \t]+$/i
const movablePrice = new RegExp(String.raw`\b${movableItem}(?:[ \t]*\([^()\n]{0,100}\))?[ \t]+available[ \t]+for[ \t]*$`, 'i')
const movableResalePrice = new RegExp(String.raw`\b${movableItem}[ \t]+(?:(?:available[ \t]+)?for[ \t]+)?(?:re)?sale` + chargePricePrefix + '$', 'i')
const resaleClauseBoundary = /([;!?|•·]|(?<!\brs)\.(?=\s|$)|[ \t]+(?=also[ \t]+selling\b))/i
const itemSaleClause = new RegExp(String.raw`^[^\p{L}\p{N}]*(?:(?:also[ \t]+)?(?:(?:i(?:['’]m|[ \t]+am)|we(?:['’]re|[ \t]+are))[ \t]+)?selling\b[^\n]*?\b${movableItem}\b|(?:also[ \t]+)?${movableSale.source}|(?:optional[ \t]+)?buy[ -]?back\b)`, 'iu')
const roomPriceLabel = /\b(?:(?:master|common|private|shared|second)(?:[ \t]+(?:bed)?room)?|(?:bed)?rooms?(?:[ \t]+\d)?|per[ \t]+bed|(?:twin|single|double|triple)[ \t]+(?:sharing|occupancy|(?:bed)?rooms?|beds?))[ \t:=(–—-]*$/i
const rentFieldInSale = /\b(?:(?:rent|(?:bed)?rooms?)[ \t]*[:=]|(?:per[ \t]+(?:bed|(?:bed)?room)|(?:master|common|private|second)[ \t]+(?:bed)?room|sharing|occupancy)\b)/i
const costSuffix = /^[ \t]*(?:\/-[ \t]*)?(?:one[ -]?time\b|furnishing and\b|\(optional\b)/i
const parkingAmenity = /\b(?:lift[ \t,&/]+(?:(?:and|covered|car|bike)[ \t]+)?|(?:covered|open|reserved|ample|dedicated|free)[ \t]+)parking\b(?=[ \t]+rent\b)/gi
const malformedDeposit = /\b((?:security[ \t]+)?deposit[ \t]*[:=–—-]?[ \t]*)(?:₹|rs\.?|inr)?[ \t]*\d{1,2}[ \t]*,[ \t]*\d{2}[ \t]*k\b/gi
const areaSize = String.raw`(?:\d+(?:[ \t]*,[ \t]*\d{2,3})*(?:\.\d+)?[ \t]*\+?)`
const areaLabel = String.raw`\b(?:carpet|(?:super[ \t]+)?built[ -]?up|super)[ \t]+area\b`
const areaFigures = new RegExp(String.raw`(?<![\w.,])${areaSize}[ \t]*(?:(?:lakh|lac)[ \t]+)?(?:sq\.?[ \t]*f(?:ee|oo)?t\b\.?|sqft\b|sft\b|lit(?:re|er)s?\b|${areaLabel})|${areaLabel}[ \t]*[:=–—-]?[ \t]*${areaSize}(?![\w.,])`, 'gi')

const currencyMarker = new RegExp('^' + currency, 'i')
const currencySuffix = /^[ \t]*(?:rs\b(?:\.|(?!\.))|inr\b|rupees?\b|₹)(?![ \t]*\d)/i

function rentText(text: string) {
  return phoneText(text).replace(indianPhone, ' ').replace(/https?:\/\/\S+/g, ' ')
    .replace(/\\(?=[^\p{L}\p{N}]|$)/gmu, ' ')
    .replace(/(?<=[\p{Ll}\d)])(?=(?:Rent|Deposit|Maintenance|Security|Location|Maid|Cook|Electricity|Total)\b)/gu, ' ')
    .replace(/(\d[ \t]*k)(?=(?:rs|inr|ask)\b)/gi, '$1 ')
    .replace(/(?<![\w.,])(?<!₹[ \t]*)(?:\d{1,3}(?:,\d{3})+|\d{3,})[ \t]*L\b/g, ' ')
    .replace(areaFigures, ' ').replace(malformedDeposit, '$1').replace(parkingAmenity, '$&;')
    .replace(/[*_]+/g, ' ').replace(/(?<![\d,]),{2,}/g, ' ').replace(attachedCharge, ' ')
}

function contextualPrice(line: string, prefix: string, suffix: string) {
  const hasHousing = housing.test(line)
  return (/@[ \t]*$/.test(prefix) && (hasHousing || /^[ \t]*negotiable\b/i.test(suffix))) ||
    (hasHousing && /^[ \t]+asking\b/i.test(suffix))
}

const placeNumber = /\b(?:sector|phase|stage|block|tower|floor|plot|house|road|street|cross)\s*[-:#]?\s*$/i
const offerBounds = /\b(?:starting(?:[ \t]+(?:at|from))?|up[ \t]+to|rent[ \t]+from|rent[ \t]+between|minimum[ \t]+rent|maximum[ \t]+rent)[ \t:=-]*$/i
const shareWords = String.raw`(?:per[ \t]*(?:person|head|bed)|/[ \t]*(?:person|head|bed)|each\b|pp\b)`
const explicitShare = new RegExp(String.raw`\b(?:(?:your|my)[ \t]+(?:rent[ \t]+)?share|your[ \t]+rent|per[ \t]+(?:person|head))\b` +
  String.raw`[ \t]*\)?[ \t]*(?:is\b[ \t]*)?[:=–—-]?[ \t]*(?:(?:about|around|approx(?:imately)?)\b[ \t]*)?[~≈]?[ \t]*$`, 'i')
const sharePrefix = new RegExp(shareWords + String.raw`\b[ \t):–—=-]*$`, 'i')
const shareSuffix = new RegExp(String.raw`^[ \t]*(?:(?:/[ \t]*month|pm)[ \t]*)?\(?[ \t]*` + shareWords +
  String.raw`\b(?![ \t]*(?:[:=]|is\b|[–—-][ \t]*(?:[~≈][ \t]*)?(?:` + currency + String.raw`)?\d))`, 'i')
const totalPrefix = /\b(?:(?:(?:flat|apartment|house)[ \t]+)?total(?:[ \t]+rent)?|(?:flat|apartment|house)[ \t]+rent|rent[ \t]+(?:total|for[ \t]+(?:the[ \t]+)?(?:whole[ \t]+)?(?:flat|house|apartment)))[ \t:=–—-]*$/i
const flatTotal = /\b(?:flat|apartment|house)[ \t]+(?:total|rent)\b|\b(?:entire|whole|full)[ \t]+(?:flat|apartment|house)\b/i
const totalSuffix = /^[ \t]*(?:(?:\/[ \t]*month[ \t]*)?\(?[ \t]*(?:(?:in[ \t]+)?total|for[ \t]+(?:the[ \t]+)?(?:entire[ \t]+|whole[ \t]+)?(?:flat|house|apartment)))\b/i
const roomOffer = /\b(?:flat\s*mates?|room\s*mates?|(?:private|single|one|master|common|individual)[ \t]+(?:bed)?room|(?:bed)?room[ \t]+(?:available|vacant|for rent)|replacement)\b/i
const maintWord = String.raw`maint(?:enance|ainance|ainence|anance)?`
const bundledRent = String.raw`(?:\+|&|and\b)[ \t]*(?:${maintWord}|electricity(?:[ \t]+bills?)?|utilit(?:y|ies)|water[ \t]+bills?)\b\.?`
const labelDetails = String.raw`(?:[ \t]*(?:${bundledRent}|\([^()\d₹\n]{0,40}\)|for[ \t]+(?:(?:the|each|per)[ \t]+)?(?:room|bedroom|flat|house|apartment)\b|per[ \t]+(?:bed)?room\b|ask(?:ing)?\b|share\b|${shareWords}))*` +
  String.raw`[ \t]*(?:is\b[ \t]*)?[:=–—.\-|@(]*[ \t]*(?:(?:about|around|approx(?:imately)?|total)\b[ \t]*)?$`
const relaxedLabel = new RegExp(rentTerm + labelDetails, 'iu')
const bundledRentLabel = new RegExp(String.raw`\brent[ \t]*(?:${bundledRent}|\([ \t]*(?:incl\w*|with)[ \t]*${maintWord}\b[^()\d₹\n]{0,40}\))` + labelDetails, 'i')
const shortRentLead = /\b(?:daily|nightly|weekly|hourly|per[ \t]+(?:day|night|week|hour))[ \t]+$/i
const shortRentPeriod = /^[ \t]*(?:\/[ \t]*-[ \t]*)?(?:\/[ \t]*|per[ \t]+)(?:day|night|week|hour)\b/i
const rentAsCharge = /\b(?:\d+[ \t]+months?['’]?[ \t]+|(?:deposit|brokerage|advance) (?:of )?)rent\b[^\d\n]{0,15}$/i
const combinedRentDeposit = /\brent[ \t]*(?:&|and\b)[ \t]*deposit[ \t:=-]*$/i
const splitAmount = new RegExp('(?:' + currency + String.raw`|(?<![\w.,])\b)` + price +
  String.raw`[ \t]*(?:÷|/[ \t]*(?=\d{1,2}[ \t]*(?:$|=|\(|\)|i\.?e\b|people\b|persons?\b))|(?:split|shared|divided)[ \t]+(?:(?:among|between|by|into)[ \t]+)?)[ \t]*(\d{1,2})(?![\d.])(?:[ \t]*(?:ways?|people|persons?|tenants?|flatmates?))?(?:[ \t]*(?:=|\()[ \t]*(?:` + currency + ')?' + price + ')?', 'gi')
const sharingTier = String.raw`(?:single|double|triple|twin|[1-6][ \t]+(?=sharing|occupancy))`
const tierName = String.raw`(?:${sharingTier}(?:[ \t-]+(?:sharing|occupancy|rooms?|beds?))?|fully[ -]furnished|semi[ -]furnished|unfurnished|furnished)`
const tierBefore = new RegExp(String.raw`\b(${tierName})[ \t]*(?:rent\b)?[ \t:=(–—-]*$`, 'i')
const tierAfter = new RegExp(String.raw`^[ \t]*(?:/-[ \t]*)?\(?[ \t]*(?:for[ \t]+)?(${tierName})\b`, 'i')
const bareYear = /^20(?:2[4-9]|30)$/

const monthlyPeriod = String.raw`(?:/[ \t]*(?:mo(?:nth)?|mth)|per[ \t]+month|monthly)\b`
const estimatedAmount = String.raw`(?:~[ \t]*|(?:about|around|approx(?:imately)?)[ \t]+)?(?:` + currency + ')?' + price
const allInTotal = new RegExp(String.raw`(?<!\brent[ \t]+)\btotal[ \t]*[:=][ \t]*` + estimatedAmount +
  String.raw`(?:[ \t]*[-–—][ \t]*` + estimatedAmount + String.raw`)?[ \t]*(?:` + monthlyPeriod +
  String.raw`[ \t]*)?all[- ]in\b`, 'gi')
const seasonalEstimate = estimatedAmount + String.raw`[ \t]*` + monthlyPeriod +
  String.raw`(?:[ \t]+(?:max(?:imum)?|min(?:imum)?|during|in|the|summers?|winters?|months?)\b)*`
const utilityEstimate = new RegExp(String.raw`\b` + recurringCharge + String.raw`\b` + chargePricePrefix +
  '(?:' + currency + ')?' + price +
  String.raw`[ \t]*/[ \t]*unit\b(?:,[ \t]*as per actual(?: monthly)? (?:consumption|usage))?[ \t]*\([ \t]*` +
  seasonalEstimate + String.raw`(?:[ \t]*(?:,|\band\b)[ \t]*` + seasonalEstimate + String.raw`)*[ \t]*\)`, 'gi')
const distance = /(?<![\w.,])\d+(?:\.\d+)?[ \t]*k\.?m\b\.?/gi
const introductoryRate = new RegExp(String.raw`\b(?:first[ -]+month(?:['’]s)?|introductory)(?:[ \t]+(?:rent|rate|price|offer|discount))?[ \t]*(?:will[ \t]+be[ \t]+|is[ \t]+)?[:=–—-]?[ \t]*(?:just[ \t]+|only[ \t]+)?` +
  estimatedAmount + String.raw`(?:[ \t]*[-–—][ \t]*` + estimatedAmount + ')?', 'gi')
const expenseTotal = new RegExp(String.raw`(?<!\b(?:rent|flat|apartment|house)[ \t]+)\b(?:(all[- ]inclusive|monthly|approx(?:imate(?:ly)?)?\.?)[ \t]+)?total[ \t]*[:=][ \t]*` +
  estimatedAmount + String.raw`(?:[ \t]*[-–—][ \t]*` + estimatedAmount + ')?', 'gi')

const bareTotal = /(?<!\brent[ \t]{1,3})\btotal(?![ \t]+rent\b)(?:[ \t]+(?:monthly|cost|expenses?|payable|per[ \t]+(?:person|head)))*(?:[ \t]*[:=\-–—~≈|{])*[ \t]*(?:approx(?:imately)?\.?[ \t]*)?$/i

const housingPriceLabel = /\b(?:rent|master|common|private|shared|second|(?:bed)?rooms?|beds?|sharing|occupancy|flats?|apartments?|houses?|studios?|villas?|\d[ \t]*(?:bhk|rk))\b/i
const priceLead = /\b(?:available[ \t]+(?:for|at)|asking|budget)\b[^\d₹]{0,20}$/i
const priceOnly = new RegExp(String.raw`^[\s\p{P}\p{S}]*(?:` + currency + String.raw`)?` + price + String.raw`[\s\p{P}\p{S}]*$`, 'iu')

type RentQuote = {
  summary: boolean
  amount: number
  strict: 'explicit' | 'quoted' | 'contextual' | null
  labelled: boolean
  directRent: boolean
  offerPrice: boolean
  marked: boolean
  shorthand: boolean
  explicitShare: boolean
  split: 'flat_total' | 'total' | 'share' | null
  tier?: string
}

function closeRent(left: number, right: number) {
  return Math.abs(left - right) <= Math.max(left, right) * 0.01
}

function competingRents(amounts: number[]) {
  return amounts.length > 1 && !closeRent(Math.min(...amounts), Math.max(...amounts))
}

// A charge word followed by its own separator opens the next field; it does not claim this amount.
const nextField = new RegExp(String.raw`^[ \t]*(?:[-–—|•][ \t]*)?(?:${charge}[ \t]*|${setupHeading})(?:[:=]|\.{2,}|[–—-][ \t]+)`, 'iu')

const brokerageNotice = /^[ \t]*brokerage[ \t]+applicable\b/i
const brokerageAmountLabel = /\bbrokerage[ \t]+applicable[ \t]*(?:[:=–—-]+[ \t]*|for[ \t]+)?$/i
const negatedCharge = /\b(?:no|zero|nil)[ \t-]{1,3}(?:brokerage|deposit|advance|token|commission)\b[^\d\n]{0,20}$/i

function ignoredRent(prefix: string, suffix: string) {
  if (setupField.test(prefix) || brokerageAmountLabel.test(prefix) || movableResalePrice.test(prefix)) return true
  const resalePrice = prefix.match(movablePrice)
  if (resalePrice && !mixedSaleBefore.test(prefix.slice(0, resalePrice.index))) return true
  if (!relaxedLabel.test(prefix) && (costField.test(prefix) || proseChargeField.test(prefix) || costSuffix.test(suffix) ||
    (purifierChargeField.test(prefix) && monthlySuffix.test(suffix)))) return true
  return ((chargeLabel.test(prefix) || rentAsCharge.test(prefix)) && !negatedCharge.test(prefix)) ||
    (chargeSuffix.test(suffix) && !nextField.test(suffix) && !brokerageNotice.test(suffix))
}

function readRentQuotes(line: string) {
  const quotes: RentQuote[] = []
  let bounded = false
  let itemised = false
  for (const match of line.matchAll(sourceAmount)) {
    const [quote, amount, unit] = match
    const prefix = line.slice(0, match.index)
    const rawSuffix = line.slice(match.index + quote.length)
    const suffix = rawSuffix.replace(currencySuffix, '')
    const combinedDeposit = combinedRentDeposit.test(prefix) && monthlySuffix.test(suffix)
    const directRent = directRentLabel.test(prefix)
    const strictLabel = rentLabel.test(prefix) || combinedDeposit
    const secondaryLabel = !strictLabel && relaxedLabel.test(prefix)
    const labelled = strictLabel || secondaryLabel ||
      (rentSuffix.test(suffix) && !/^[ \t]+rent[ \t]*[:=–—-]+[ \t]*(?:₹|rs\.?)?[ \t]*\d/i.test(suffix))
    const bundle = labelled ? prefix.match(bundledRentLabel) : null
    if (bundle && (shortRentLead.test(prefix.slice(0, bundle.index)) || shortRentPeriod.test(suffix))) continue
    const combined = combinedDeposit || bundle !== null
    const hasCurrency = currencyMarker.test(quote) || rawSuffix !== suffix
    const marked = hasCurrency || /^[ \t]*\/-/.test(suffix)
    const value = rentAmount(amount!, unit)
    if (!combined && ignoredRent(prefix, suffix)) {
      itemised ||= value > 0 && (marked || !!unit || value >= 100) && costField.test(prefix)
      continue
    }
    if (/\b(?:your share of(?: the)?|half of|50 ?% of)[ \t]*(?:₹[ \t]*)?$/i.test(prefix)) continue
    bounded ||= offerBounds.test(prefix) || /^[ \t]*\+(?:[ \t]*$|[ \t]*[.,;]|[ \t]+(?:onwards?|and[ \t]+up)\b)/i.test(suffix)
    if (!marked && !unit && (bareYear.test(quote) && !labelled || placeNumber.test(prefix))) continue
    const barePinShape = /^\d{6}$/.test(quote)
    const tier = (prefix.match(tierBefore)?.[1] ?? suffix.match(tierAfter)?.[1])?.toLowerCase()
    const isTotal = totalPrefix.test(prefix) || totalSuffix.test(suffix)
    const describesWholeFlat = flatTotal.test(prefix.match(totalPrefix)?.[0] ?? suffix.match(totalSuffix)?.[0] ?? '')
    const hasExplicitShare = explicitShare.test(prefix)
    const split = hasExplicitShare || sharePrefix.test(prefix) || shareSuffix.test(suffix) || /\b(?:monthly|rent)[ \t]+share[ \t:–—=-]*$/i.test(prefix) ? 'share' :
      isTotal ? describesWholeFlat ? 'flat_total' : 'total' : null
    const strict = strictLabel || (!barePinShape && labelled && rentSuffix.test(suffix)) || monthlySuffix.test(suffix) ||
      sharingSuffix.test(suffix) || sharingLabel.test(prefix) ? 'explicit' :
      (hasCurrency || (unit && unit.toLowerCase() !== 'lc')) && !secondaryLabel ? 'quoted' :
      !barePinShape && isPublishableRent(value) && contextualPrice(line, prefix, suffix) ? 'contextual' : null
    const offerPrice = housingPriceLabel.test(line) || priceLead.test(prefix) || priceOnly.test(line) || negatedCharge.test(prefix)
    if (strict || labelled || marked || split || tier || unit?.toLowerCase() === 'lc' || offerBounds.test(prefix) || /^\+/.test(suffix) ||
      (roomPriceLabel.test(prefix) && value >= 1000)) {
      const shorthand = labelled && !unit && !marked && !/^[ \t]*(?:%|days?\b|years?\b)/i.test(suffix)
      const summary = bareTotal.test(prefix)
      quotes.push({ amount: value, strict, labelled, directRent, offerPrice, marked, shorthand, explicitShare: hasExplicitShare, split, tier, summary })
    }
  }
  return { quotes, bounded, itemised }
}

function hasRentRange(line: string) {
  for (const range of line.matchAll(rentRange)) {
    const [quote, low, lowUnit, high, highUnit] = range
    const prefix = line.slice(0, range.index)
    const rawSuffix = line.slice(range.index + quote.length)
    const suffix = rawSuffix.replace(currencySuffix, '')
    if (ignoredRent(prefix, suffix) || placeNumber.test(prefix) ||
      (bareYear.test(low!) && !lowUnit && !currencyMarker.test(quote) && !rentLabel.test(prefix))) continue
    if (!lowUnit && !highUnit && !/[₹]|\b(?:rs|inr|rupees?)\b/i.test(quote) &&
      !relaxedLabel.test(prefix) && !rentSuffix.test(suffix) && !monthlySuffix.test(suffix) && rawSuffix === suffix &&
      !sharingSuffix.test(suffix) && !contextualPrice(line, prefix, suffix)) continue
    if (/\d[ \t]*k?[ \t]*\/[ \t]*[1-9]$/i.test(quote) && !highUnit) continue
    const left = rentAmount(low!, lowUnit ?? (Number(low) < 100 ? highUnit : undefined))
    const right = rentAmount(high!, highUnit ?? (Number(high) < 100 ? lowUnit : undefined))
    if (left >= 1000 && right >= 1000 && left !== right) return true
  }
  return false
}

function withoutItemResale(line: string) {
  // Keep the separators and any clause that also contains a housing offer.
  return line.split(resaleClauseBoundary).map(clause =>
    itemSaleClause.test(clause) && !propertyDisposal.test(clause) && !rentFieldInSale.test(clause) &&
    clause.search(labelledRent) < 0 ? ' ' : clause).join('')
}

function readRentOffer(text: string) {
  const quotes: RentQuote[] = []
  const divisions: { total: number; share: number; stated: number | null; labelled: boolean }[] = []
  let range = false
  let itemised = false
  const lines = rentText(text).split('\n').map(sourceLine =>
    // Exclude complete expense summaries and distances before scanning amounts and ranges.
    withoutItemResale(sourceLine)
      .replace(/\brent(?:\.+[ \t]*)?(?=\d)/gi, 'rent. ')
      .replace(allInTotal, ' ').replace(utilityEstimate, ' ').replace(distance, ' ')
      .replace(introductoryRate, ' '))
  // Determine whether a total summarizes a separately stated rent before considering its endpoints.
  const components = lines.some(line => /\btotal\b/i.test(line))
    ? lines.map(line => readRentQuotes(line.replace(expenseTotal, ' '))) : []
  const baseQuotes = components.flatMap(({ quotes }) => quotes).filter(quote =>
    quote.labelled && !quote.summary && quote.split !== 'total' && quote.split !== 'flat_total' && isPublishableRent(quote.amount))
  const baseAmounts = baseQuotes.map(quote => quote.amount)
  const summaryBase = competingRents(baseAmounts) ? 0 : Math.max(0, ...baseAmounts)
  const hasExpenses = components.some(parsed => parsed.itemised)
  const rentLines = new Set<RentQuote>()
  for (const sourceLine of lines) {
    const normalized = sourceLine.replace(expenseTotal, (quote, qualifier, low, lowUnit, high, highUnit, index) => {
      const suffix = sourceLine.slice(index + quote.length)
      if (shareSuffix.test(suffix) || rentSuffix.test(suffix)) return quote
      if (!summaryBase && /^all[- ]inclusive$/i.test(qualifier ?? '') &&
        components.every(({ quotes }) => quotes.every(({ amount }) => amount < 1000))) return ' '
      if (!summaryBase || (!qualifier && !hasExpenses)) return quote
      const endpoints = [rentAmount(low, lowUnit), ...(high ? [rentAmount(high, highUnit ?? lowUnit)] : [])]
      return endpoints.every(amount => amount >= summaryBase && amount <= summaryBase * 1.5) ? ' ' : quote
    })
    const line = normalized.replace(splitAmount, (quote, total, unit, people, share, shareUnit, index) => {
      const prefix = normalized.slice(0, index)
      const suffix = normalized.slice(index + quote.length)
      const labelled = relaxedLabel.test(prefix)
      if (Number(people) < 2 || ignoredRent(prefix, suffix) ||
        (!labelled && !totalPrefix.test(prefix) && !currencyMarker.test(quote))) return quote
      const amount = rentAmount(total, unit)
      if (amount < 1000) return quote
      divisions.push({ total: amount, share: amount / Number(people),
        stated: share ? rentAmount(share, shareUnit) : null, labelled })
      return ' '
    })
    const parsed = readRentQuotes(line)
    if (parsed.quotes.some(quote => quote.directRent)) {
      for (const quote of parsed.quotes) rentLines.add(quote)
    }
    itemised ||= parsed.itemised
    range ||= parsed.bounded || hasRentRange(line)
    quotes.push(...parsed.quotes)
  }
  if (itemised && summaryBase) {
    for (let index = quotes.length - 1; index >= 0; index--) {
      const quote = quotes[index]!
      if (quote.summary && !quote.labelled && quote.split !== 'flat_total' &&
        quote.amount >= summaryBase && quote.amount <= summaryBase * 1.5) quotes.splice(index, 1)
    }
  }
  const tiers = new Set(quotes.filter(quote => quote.amount >= 1000 && quote.tier)
    .map(quote => quote.tier!.replace(/[ -](?:sharing|occupancy|rooms?|beds?)$/, '').replace(/^fully[ -]/, '')))
  return { quotes, divisions, range, rentLines, tiers: tiers.size > 1 || pricedLayouts(text).size > 1 }
}

const ambiguousRent = { amount: null, ambiguous: true }
const absentRent = { amount: null, ambiguous: false }

function matchesRentDivision(division: ReturnType<typeof readRentOffer>['divisions'][number], rent: number) {
  const { share, stated, labelled } = division
  if (stated === null) return closeRent(share, rent)
  if (stated !== rent) return false
  // A labelled split can state a rounded share. Only confirm the amount actually written.
  return closeRent(share, stated) || (labelled && Math.round(share / 1000) * 1000 === stated &&
    Math.abs(share - stated) <= share * 0.05)
}

function splitRentEvidence(offer: ReturnType<typeof readRentOffer>, knownRent: number | null, category?: string | null) {
  const { divisions, quotes } = offer
  const shares = quotes.filter(quote => quote.split === 'share' && quote.amount >= 1000)
  const totals = quotes.filter(quote => (quote.split === 'total' || quote.split === 'flat_total') && quote.amount >= 1000)
  if (!divisions.length && !shares.length && !totals.length) return null

  const totalAmounts = [...totals.map(quote => quote.amount), ...divisions.map(division => division.total)]
  // An otherwise unqualified flat price can be a total when a separately labelled share divides it.
  const otherQuotes = quotes.filter(quote => !quote.split && quote.amount >= 1000)
  if (shares.length && !totalAmounts.length) {
    for (const { amount } of otherQuotes) {
      if (shares.some(share => {
        const people = Math.round(amount / share.amount)
        return people >= 2 && people <= 20 && closeRent(amount / people, share.amount)
      })) totalAmounts.push(amount)
    }
  }

  if (!totalAmounts.length) return null
  if (!divisions.length && !shares.length) {
    return (category === 'room' || category === 'pg') && totals.some(quote => quote.split === 'flat_total') ? ambiguousRent : null
  }
  if (!(category === 'room' || category === 'pg') || !isPublishableRent(knownRent) ||
    totalAmounts.some(amount => !isPublishableRent(amount) || closeRent(amount, knownRent)) ||
    competingRents(totalAmounts) ||
    divisions.some(division => !matchesRentDivision(division, knownRent)) ||
    shares.some(({ amount, explicitShare }) => explicitShare ? amount !== knownRent : !closeRent(amount, knownRent)) ||
    (!divisions.length && !shares.some(({ amount }) => amount === knownRent)) ||
    otherQuotes.some(({ amount }) => !closeRent(amount, knownRent) && !totalAmounts.some(total => closeRent(amount, total)))) {
    return ambiguousRent
  }
  return { amount: knownRent, ambiguous: false }
}

function strictRentEvidence(quotes: RentQuote[], knownRent: number | null) {
  const explicit = quotes.filter(quote => quote.strict === 'explicit').map(quote => quote.amount)
  const quoted = quotes.filter(quote => quote.strict === 'quoted').map(quote => quote.amount)
  const contextual = quotes.filter(quote => quote.strict === 'contextual').map(quote => quote.amount)
  const priced = [...explicit, ...quoted, ...contextual].filter(amount => amount >= 1000)
  if (competingRents(priced)) return ambiguousRent
  const amount = knownRent !== null && priced.includes(knownRent) ? knownRent :
    explicit[0] ?? quoted[0] ?? null
  return { amount, ambiguous: false }
}

function shorthandRent(quote: RentQuote) {
  return quote.shorthand && Number.isInteger(quote.amount * 1000) &&
    quote.amount >= 5 && quote.amount <= 200 ? quote.amount * 1000 : null
}

function corroboratesRent(quotes: RentQuote[], amounts: number[], text: string, rent: number, category?: string | null) {
  if (amounts.some(amount => !isPublishableRent(amount) || !closeRent(amount, rent))) return false
  const allowShorthand = category !== 'flat' || !roomOffer.test(text)
  return quotes.some(quote => (quote.labelled || quote.split === 'share') && quote.amount === rent ||
    allowShorthand && shorthandRent(quote) === rent) ||
    (amounts.length > 0 && amounts.every(amount => amount === rent) &&
      quotes.some(quote => quote.marked && quote.amount === rent) && explicitRent.test(normText(text)))
}

export function sourceRentEvidence(text: string, knownRent: number | null = null, category?: string | null) {
  const offer = readRentOffer(text)
  if (offer.range || offer.tiers) return ambiguousRent
  const split = splitRentEvidence(offer, knownRent, category)
  if (split) return split

  const strict = strictRentEvidence(offer.quotes, knownRent)
  const amounts = offer.quotes.map(quote => {
    // A labelled shorthand can compete with an explicit amount, even when it
    // cannot independently establish a rent for the extracted category.
    return isPublishableRent(knownRent) ? shorthandRent(quote) ?? quote.amount : quote.amount
  }).filter(amount => amount >= 1000)
  if (knownRent !== null && (knownRent > 500000 || amounts.some(amount => amount > 500000))) return ambiguousRent
  if (isPublishableRent(knownRent)) {
    const direct = offer.quotes.filter(quote => quote.directRent && quote.amount >= 1000)
    // Only background quotes on other lines can yield to an exact Rent field.
    if (direct.length === 1 && direct[0]!.amount === knownRent && offer.quotes.every(quote =>
      quote === direct[0] || !(offer.rentLines.has(quote) || quote.labelled || quote.offerPrice || quote.split ||
        quote.tier || quote.summary || quote.strict === 'explicit' || quote.strict === 'contextual') ||
      (shorthandRent(quote) ?? quote.amount) < 1000)) return { amount: knownRent, ambiguous: false }
  }
  if (competingRents(amounts)) return ambiguousRent
  if (isPublishableRent(strict.amount) || strict.ambiguous || !isPublishableRent(knownRent)) return strict
  if (corroboratesRent(offer.quotes, amounts, text, knownRent, category)) return { amount: knownRent, ambiguous: false }
  return strict.amount !== null && strict.amount < 1000 && knownRent !== strict.amount ? absentRent : strict
}

export function parseSourceRent(text: string, knownRent: number | null = null, category?: string | null) {
  return sourceRentEvidence(text, knownRent, category).amount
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
  if (flatmateSeeker.test(normalized) || flatNotFinalised.test(normalized)) return false

  if (marathiFlatmate.test(normalized) && marathiRent.test(normalized) &&
    bhkFromText(text) !== null && /\bdeposit\s*[:=–—-]?\s*(?:₹\s*)?\d/i.test(phoneText(text))) {
    const evidence = sourceRentEvidence(text, rent, 'room')
    return isPublishableRent(evidence.amount) && (rent === null || evidence.amount === rent)
  }

  if (rent === null || !flatmateOffer.test(normalized) || !rentInSource(text, rent)) return false
  if (offeredSpace.test(normalized)) return true
  const source = phoneText(text)
  return [labelledRent, monthlyRent].some(pattern => Array.from(source.matchAll(pattern)).some(
    ([, amount, thousands]) => rentAmount(amount!, thousands) === rent,
  ))
}

const bhkLayout = String.raw`(?<!\d\.)\b(10|[1-9])(\.\d+)?\s*bhk\b`
const bhkRent = new RegExp(bhkLayout + String.raw`\s*(?:[-:–—]\s*)?(?:rent\s*[:=-]?\s*)?` + '(?:' + currency + ')?' + price, 'gi')

const locatedShorthandPrice = new RegExp(bhkLayout +
  String.raw`[ \t,–—:-]+([^\n@()]{2,100}?)[ \t]*(?:@[ \t]*\d{1,3}(?:\.\d+)?[ \t]*k\b|\([ \t]*\d{1,3}(?:\.\d+)?[ \t]*k[ \t]*\))`, 'gi')

function hasLocatedShorthandPrice(text: string) {
  return Array.from(text.matchAll(locatedShorthandPrice)).some(([, , , location]) => {
    const place = normText(location!).replace(/\b(?:(?:\d+(?:st|nd|rd|th)?|ground|first|second|third|top) (?:floor|level)|(?:fully |semi )?furnished|unfurnished|flat|apartment|house|at|in|near)\b/g, '')
    return /\p{L}{2}/u.test(place)
  })
}

export function hasImplausiblyLowFlatRent(rent: number | null, category: unknown, bhk: number | null) {
  return category === 'flat' && bhk !== null && bhk >= 2 && rent !== null && rent < 5000
}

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

function pricedLayouts(text: string) {
  const layouts = new Set<number>()
  for (const [, bhk, fraction, amount, unit] of text.matchAll(bhkRent)) {
    if (rentAmount(amount!, unit) >= 1000) layouts.add(Number(bhk + (fraction ?? '')))
  }
  return layouts
}

function multipleRents(text: string) {
  const offer = readRentOffer(text)
  if (offer.tiers) return true
  const labelled = offer.quotes.filter(quote => (quote.labelled || quote.split) && quote.amount >= 1000)
  if (!competingRents(labelled.map(quote => quote.amount))) return false
  if (labelled.some(quote => quote.split === 'share')) {
    const share = labelled.find(quote => quote.split === 'share')!.amount
    if (splitRentEvidence(offer, share, 'room')?.amount === share) return false
  }
  return true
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
