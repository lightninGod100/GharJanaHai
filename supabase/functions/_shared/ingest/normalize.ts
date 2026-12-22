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

const forSale = /\b(?:for\s+sale|sale\s+only|resale|selling\s+(?:my|our|a|the|[1-9]\s*bhk)\b|flats?\s+to\s+sell)\b/i
const commercial = /\b(?:office\s+space|commercial\s+(?:office|space|property)|it\s+park\s+sez|showroom|warehouse|godown|industrial\s+shed|shop\s+for\s+rent)\b/i
const rental = /\b(?:rent(?:al|ing)?|flat\s*mates?|room\s*mates?|paying\s+guest|pg|sublet|lease|vacan(?:t|cy)|occupancy|move[ -]in)\b/i
const housing = /\b(?:flat|room|apartment|studio|[0-9]\s*b(?:h)?k)\b/i
const available = /\b(?:available|availability|deposit|furnished|replacement|immediate|sharing)\b/i

export function isRentalRelevant(text: string) {
  const value = normText(text)
  return !forSale.test(value) && !commercial.test(value) && (rental.test(value) || (housing.test(value) && available.test(value)))
}

const scam = /\b(?:army|crpf|transferred|courier|token\s+amount|before\s+(?:the\s+)?visit|verification\s+fee|advance\s+fee)\b/i
const broker = /\b(?:brokers?|brokerage|real\s+estate\s+agents?|property\s+(?:agents?|dealers?|consultants?)|(?:call|contact)\s+(?:the\s+)?agent)\b/i
const noBroker = /\b(?:(?:no|without|zero|0)\s+(?:brokerage|brokers?)|(?:brokerage|brokers?)\s*(?:[:=-]\s*)?(?:not allowed|excuse|zero|nil|none|0\b))\b/gi
const identity = String.raw`(?:hindus?|muslims?|christians?|sikhs?|jains?|buddhists?|brahmins?|dalits?|marathas?|caste|religion|scheduled caste)`
const exclusion = String.raw`(?:no|only|not(?:\s+allowed)?|avoid|strictly|preferred|excluded|allowed|welcome)`
const discriminatory = new RegExp(String.raw`\b(?:`+ exclusion + String.raw`\s+(?:for\s+)?` + identity +
  '|' + identity + String.raw`\s+(?:tenants?\s+)?` + exclusion + String.raw`)\b`, 'i')

const price = String.raw`(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)(\s*k\b)?`
const labelledRent = new RegExp(String.raw`\brent\s*(?:is\s+)?[:=-]?\s*` + price, 'gi')
const bhkLayout = String.raw`(?<!\d\.)\b(10|[1-9])(\.\d+)?\s*bhk\b`
const bhkRent = new RegExp(bhkLayout + String.raw`\s*(?:[-:–—]\s*)?(?:rent\s*[:=-]?\s*)?` + price, 'gi')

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
  const rents = new Set(Array.from(text.matchAll(labelledRent), ([, amount, thousands]) =>
    Number(amount?.replaceAll(',', '')) * (thousands ? 1000 : 1)))
  const layouts = new Set(Array.from(text.matchAll(bhkRent), ([, bhk, fraction, amount, thousands]) =>
    Number(bhk + (fraction ?? '')) + ':' + (Number(amount?.replaceAll(',', '')) * (thousands ? 1000 : 1))))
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

export function matchLocality(text: string, localities: readonly Locality[]) {
  const normalized = ' ' + normText(text) + ' '
  let best: { locality: Locality; score: number } | null = null
  for (const locality of localities) {
    const canonical = normText(locality.name)
    const preferred = puneAliases[canonical] ?? puneAliases[locality.name.toLowerCase()] ?? []
    for (const alias of [locality.name, ...locality.aliases, ...preferred]) {
      const name = normText(alias)
      if (!name || !normalized.includes(' ' + name + ' ')) continue
      // Prefer longer matches, then canonical names, then curated aliases.
      const score = 3 * name.length + (name === canonical ? 2 : Number(preferred.includes(alias)))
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
