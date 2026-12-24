import { isRecord } from '../import-gateway.ts'
import { listingPhotoCandidateLimit } from '../photo-guard.ts'
import { bhkFromText, noBrokerJunk, normalizeLayoutTitle, sha256Hex } from './normalize.ts'
import { magicBricksListingCity, magicBricksListingMarketSlug, magicBricksSlugLocality, isMagicBricksPropertyPhoto, magicBricksPropertyId } from './magicbricks.ts'

export type Category = 'room' | 'pg' | 'flat'
export type RentBasis = 'room' | 'bed' | 'flat'
export type Gender = 'male' | 'female' | 'any'
export type Household = {
  gender: Gender | null
  furnishing: 'unfurnished' | 'semi_furnished' | 'furnished' | null
  diet: 'veg_only' | 'veg_preferred' | 'no_restriction' | null
  no_smoking: boolean | null
  no_alcohol: boolean | null
  attached_washroom: boolean | null
  vibe: 'peaceful' | 'balanced' | 'social' | null
}

export type StructuredExtraction = {
  post_intent: 'rent_offer' | 'wanted_seeker' | 'for_sale' | 'other'
  category: Category | null
  rent_basis: RentBasis | null
  locality: string | null
  society: string | null
  charges: readonly unknown[]
  household: Household
  bhk: number | null
  pg_sharing: number | null
  available_on: string | null
}

export type RawCandidate = {
  external_id: string
  canonical_url: string
  posted_at: string
  source_dated?: boolean
  raw_text: string
  access: string
  photo_urls?: string[]
  source_point?: [number, number]
  structured?: StructuredExtraction
}

type SourceConfig = Record<string, unknown>
export type Cursor = { last_id: number | string }
export type ConnectorResult = {
  status: 'ok' | 'partial' | 'blocked' | 'failed' | 'skipped'
  httpStatus: number | null
  pauseReason?: string
  error?: string
  items: RawCandidate[]
  nextCursor?: Cursor
  olderPage?: boolean
  skippedItems?: number
  duplicateItems?: number
  failedItems?: number
}

export type NextFlatBackfill = { page: number; postedSince: string }

const nextFlatSources = ['nextflat_pune', 'nextflat_bengaluru', 'nextflat_hyderabad', 'nextflat_mumbai', 'nextflat_delhi_ncr'] as const

export function isNextFlatSource(handle: string): handle is (typeof nextFlatSources)[number] {
  return nextFlatSources.some(source => source === handle)
}

export function isNextFlatBackfill(value: unknown): value is NextFlatBackfill {
  return isRecord(value) && typeof value.page === 'number' && Number.isInteger(value.page) && value.page >= 1 && value.page <= 25 &&
    typeof value.postedSince === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value.postedSince) && Number.isFinite(Date.parse(value.postedSince))
}

const recentMs = 29 * 24 * 60 * 60 * 1000
const handlePattern = /^[a-z0-9_]+$/i
export const portalHeaders = {
  Accept: 'text/html',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
}
const boundary = /captcha|turnstile|cf-challenge|just a moment|access denied|security alert/i
const denied = new Set([403, 406, 410, 429])
const attributePattern = /([^\s"'<>=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g

function attr(html: string, name: string) {
  for (const [, key, double, single, unquoted] of html.matchAll(attributePattern)) {
    if (key?.toLowerCase() === name) return double ?? single ?? unquoted ?? ''
  }
  return ''
}

const entities: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ',
  thinsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
  hellip: '…', bull: '•', middot: '·', copy: '©', reg: '®', times: '×', euro: '€',
}

function decodeEntities(text: string) {
  return text.replace(/&(#(?:x[0-9a-f]+|\d+)|[a-z]+);/gi, (entity: string, token: string) => {
    const name = token.toLowerCase()
    if (!name.startsWith('#')) return Object.hasOwn(entities, name) ? entities[name] ?? entity : entity
    const code = name.startsWith('#x') ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '�'
  })
}

const htmlText = (html: string) => decodeEntities(html.replace(/<br\s*\/?>|<\/(?:div|p|li)>/gi, '\n')
  .replace(/<[^>]+>/g, '')).trim()

export function telegramMessage(html: string) {
  for (const tag of html.matchAll(/<div\b[^>]*>/gi)) {
    if (!attr(tag[0], 'class').split(/\s+/).includes('tgme_widget_message_text')) continue
    const content = html.slice(tag.index + tag[0].length)
    let depth = 1
    for (const child of content.matchAll(/<\/?div\b[^>]*>/gi)) {
      depth += child[0].startsWith('</') ? -1 : 1
      if (!depth) return htmlText(content.slice(0, child.index))
    }
    break
  }
  return ''
}

function telegramPhotos(html: string) {
  const urls = new Set<string>()
  for (const [tag] of html.matchAll(/<[\w-]+\b[^>]*>/gi)) {
    if (!attr(tag, 'class').split(/\s+/).includes('tgme_widget_message_photo_wrap')) continue
    const style = decodeEntities(attr(tag, 'style'))
    const url = style.match(/background-image\s*:\s*url\(\s*(['"]?)(https:\/\/[^\s'"<>]+?)\1\s*\)/i)?.[2]
    if (url) urls.add(url)
    if (urls.size === 3) break
  }
  return [...urls]
}

function failed(error: string, httpStatus: number | null = null): ConnectorResult {
  return { status: 'failed', error, httpStatus, items: [] }
}

function blocked(pauseReason: string, httpStatus: number): ConnectorResult {
  return { status: 'blocked', httpStatus, pauseReason, items: [] }
}

const textValue = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const isHttpsPhoto = (url: string) => /^https:\/\/[^/\s?#]+[^\s]*$/i.test(url)
const accessFrom = (config: SourceConfig, fallback: string) => textValue(config.access) || fallback

export async function fetchTelegramChannel(
  handle: string, config: SourceConfig, cursor: Cursor | null, fetcher: typeof fetch = fetch,
): Promise<ConnectorResult> {
  const previewHandle = config.url === undefined ? handle
    : typeof config.url === 'string' ? config.url.match(/^https:\/\/t\.me\/s\/([a-z0-9_]+)\/?$/i)?.[1] : undefined
  if (!previewHandle || !handlePattern.test(previewHandle)) return failed('Invalid Telegram channel preview')
  const lastId = Number(cursor?.last_id ?? 0)
  const items = new Map<number, RawCandidate>()
  const cutoff = Date.now() - recentMs
  let maxId = lastId
  let before: number | null = null
  const channel = previewHandle.toLowerCase()
  const access = accessFrom(config, 'Public Telegram channel post')
  try {
    for (let page = 0; page < 2; page++) {
      const url = 'https://t.me/s/' + previewHandle + (before === null ? '' : '?before=' + before)
      const response = await fetcher(url, {
        headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(12_000), redirect: 'error',
      })
      if (denied.has(response.status)) return blocked('Telegram returned HTTP ' + response.status, response.status)
      if (!response.ok) return failed('Telegram returned HTTP ' + response.status, response.status)
      const html = await response.text()
      const posts = [...html.matchAll(/<[\w-]+\b[^>]*\bdata-post\s*=[^>]*>/gi)]
      if (!posts.length) return blocked('Telegram markup changed or empty', response.status)
      let minId = Infinity
      let oldest = Infinity
      for (const [index, tag] of posts.entries()) {
        const post = attr(tag[0], 'data-post').match(/^([a-z0-9_]+)\/(\d+)$/i)
        const id = Number(post?.[2])
        if (post?.[1]?.toLowerCase() !== channel || !Number.isSafeInteger(id)) continue
        minId = Math.min(minId, id)
        maxId = Math.max(maxId, id)
        if (id <= lastId || items.has(id)) continue
        const card = html.slice(tag.index + tag[0].length, posts[index + 1]?.index)
        const time = attr(card.match(/<time\b[^>]*>/i)?.[0] ?? '', 'datetime')
        const instant = Date.parse(time)
        if (!Number.isFinite(instant)) continue
        oldest = Math.min(oldest, instant)
        if (instant < cutoff) continue
        const rawText = telegramMessage(card)
        if (!rawText) continue
        const photos = telegramPhotos(card)
        items.set(id, {
          ...(photos.length && { photo_urls: photos }),
          external_id: String(id), canonical_url: 'https://t.me/' + channel + '/' + id,
          posted_at: new Date(instant).toISOString(), source_dated: true, raw_text: rawText, access,
        })
      }
      if (!Number.isFinite(minId) || minId <= lastId || oldest < cutoff || before === minId) break
      before = minId
    }
  } catch {
    return failed('Telegram request failed')
  }
  return {
    status: 'ok', httpStatus: 200, nextCursor: { last_id: maxId },
    items: [...items.entries()].sort(([a], [b]) => a - b).map(([, item]) => item),
  }
}

function jsonScripts(html: string, accept: (tag: string) => boolean) {
  const values: unknown[] = []
  for (const [, tag, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!tag || !body || !accept(tag)) continue
    try {
      values.push(JSON.parse(body) as unknown)
    } catch {
      // Other JSON-LD scripts can still contain a valid listing feed.
    }
  }
  return values
}

function rentAmount(value: unknown) {
  const formatted = textValue(value).replace(/^(?:₹|rs\.?|inr)\s*/i, '').replace(/,/g, '')
  const amount = typeof value === 'number' ? value : /^\d+$/.test(formatted) ? Number(formatted) : NaN
  return Number.isSafeInteger(amount) && amount >= 0 && amount <= 999999999 ? amount : null
}

function rentCharge(amount: number | null) {
  return {
    type: 'rent', state: amount === null ? 'unknown' : 'amount', amount_inr: amount, due: 'monthly',
    multiplier_months: null, multiplier_basis: null, first_payment_at_signing: null,
  }
}

function genderFrom(value: unknown): Gender | null {
  switch (textValue(value).toLowerCase()) {
    case 'male': case 'm': case 'men': return 'male'
    case 'female': case 'f': case 'women': return 'female'
    case 'any': case 'both': case 'unisex': return 'any'
    default: return null
  }
}

function household(gender: Gender | null): Household {
  return { gender, furnishing: null, diet: null, no_smoking: null, no_alcohol: null, attached_washroom: null, vibe: null }
}

function serverRows(value: unknown, depth = 0): unknown[] {
  if (Array.isArray(value)) return value
  if (!isRecord(value) || depth === 3) return []
  for (const key of ['data', 'items', 'listings', 'flats', 'results', 'records']) {
    if (!(key in value)) continue
    const rows = serverRows(value[key], depth + 1)
    if (rows.length) return rows
  }
  return []
}

function parseFlatMate(html: string, access: string, today: string, defaultCategory?: Category): RawCandidate[] {
  const [data] = jsonScripts(html, (tag) => attr(tag, 'id') === '__NEXT_DATA__')
  if (!isRecord(data) || !isRecord(data.props) || !isRecord(data.props.pageProps)) return []
  const items: RawCandidate[] = []
  for (const row of serverRows(data.props.pageProps.serverData)) {
    if (!isRecord(row)) continue
    const id = row.id ?? row._id ?? row.flatId
    const externalId = typeof id === 'number' ? String(id) : textValue(id)
    if (!/^[a-z0-9_-]+$/i.test(externalId)) continue
    const category = defaultCategory ?? (String(row.pType) === '2' ? 'flat' : 'room')
    const address = textValue(row.address) || textValue(row.locality)
    const society = textValue(row.society) || textValue(row.societyName)
    const title = textValue(row.title) || ({ flat: 'Flat for rent', room: 'Room for rent', pg: 'PG for rent' }[category])
    const rent = rentAmount(row.rent ?? row.price ?? row.monthlyRent ?? row.rentAmount)
    const photos = (Array.isArray(row.images) ? row.images : [row.image])
      .map(textValue).filter(url => isHttpsPhoto(url) && url !== textValue(row.userImage))
    const photoUrls = [...new Set(photos)].slice(0, 3)
    items.push({
      ...(photoUrls.length && { photo_urls: photoUrls }),
      external_id: externalId, canonical_url: 'https://www.flatmate.in/' + (category === 'pg' ? 'pg/' : 'flat/') + externalId,
      posted_at: today, access,
      raw_text: [normalizeLayoutTitle(title, bhkFromText(title)), address, society, rent === null ? '' : 'Rent: ₹' + rent, textValue(row.description)]
        .filter(Boolean).join('\n'),
      structured: {
        post_intent: 'rent_offer', category, rent_basis: category === 'pg' ? 'bed' : category, locality: address || null, society: society || null,
        charges: [rentCharge(rent)], household: household(genderFrom(row.partnerGender) ?? genderFrom(row.gender)),
        bhk: bhkFromText(title), pg_sharing: null, available_on: null,
      },
    })
    if (items.length === 20) break
  }
  return items
}

function itemListEntries(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(itemListEntries)
  if (!isRecord(value)) return []
  if (value['@type'] === 'ItemList' && Array.isArray(value.itemListElement)) return value.itemListElement
  return Array.isArray(value['@graph']) ? value['@graph'].flatMap(itemListEntries) : []
}

function delhiNcrLocality(locality: string | null, market: string) {
  // The locality catalog qualifies similarly named sectors and roads by their market.
  if (!locality || !market) return locality
  const metro = market.toLowerCase().replace(/[-_]/g, ' ').replace(/^gurugram$/, 'gurgaon')
  return locality + ', ' + metro
}

function parseNoBroker(
  html: string, access: string, today: string, defaultCategory: Category = 'flat', listingPath?: RegExp, city?: 'delhi_ncr',
): RawCandidate[] {
  const items: RawCandidate[] = []
  const rejectedPaths = new Set<string>()
  const brokerage = {
    type: 'brokerage', state: 'zero', amount_inr: null, due: null,
    multiplier_months: null, multiplier_basis: null, first_payment_at_signing: null,
  }
  const rentBasis = defaultCategory === 'pg' ? 'bed' : defaultCategory
  const scripts = jsonScripts(html, (tag) => attr(tag, 'type').toLowerCase() === 'application/ld+json')
  const itemList = scripts.flatMap(itemListEntries)
  // On the Bengaluru flats search, Apartment names can be street addresses.
  const entries = itemList.length || defaultCategory !== 'flat' || !listingPath ? itemList
    : scripts.flat().filter((entry) => isRecord(entry) && entry['@type'] === 'Apartment')
  for (const entry of entries) {
    if (!isRecord(entry)) continue
    const item = isRecord(entry.item) ? entry.item : entry
    const url = textValue(item.url ?? item['@id'] ?? entry.item)
    const path = url.match(/^https:\/\/(?:www\.)?nobroker\.in(\/property\/[^\s?#]+\/detail)\/?(?:[?#].*)?$/i)?.[1]
    if (!path || path.length > 480 || (listingPath && !listingPath.test(path))) continue
    const description = textValue(item.description)
    const title = (itemList.length ? textValue(item.name) : description) || textValue(entry.name)
    const listingSlug = path.split('/').at(-3) ?? ''
    const slug = decodeEntities(listingSlug.replace(/-+/g, ' '))
    const rent = rentAmount(path.match(/-for-rs-(\d+)(?=\/|[-_]|$)/i)?.[1])
    const offerPrice = isRecord(item.offers) ? rentAmount(item.offers.price) : null
    const quotedPrice = rent ?? offerPrice
    // A portal price above the monthly range may be a lease amount.
    const monthlyPrice = quotedPrice !== null && quotedPrice <= 500000 ? quotedPrice : null
    if (noBrokerJunk(title + '\n' + description, path, monthlyPrice)) {
      rejectedPaths.add(path)
      continue
    }
    const scope = title.match(/\bin\s+(.+?)\s+for\s+rent\s+in\s+(.+)$/i)
    const locality = (scope?.[2] ?? title.match(/\bfor\s+rent\s+in\s+(.+)$/i)?.[1])
      ?.replace(noBrokerTitleCitySuffix, '').trim() || noBrokerSlugLocality(listingSlug) || slug
    const externalId = path.split('/').at(-2) ?? path
    items.push({
      external_id: externalId, canonical_url: 'https://www.nobroker.in' + path, posted_at: today, access,
      raw_text: [normalizeLayoutTitle(title || slug, bhkFromText(title)), rent === null ? '' : 'Rent: ₹' + rent, description === title ? '' : description]
        .filter(Boolean).join('\n'),
      structured: {
        post_intent: 'rent_offer', category: defaultCategory, rent_basis: rentBasis,
        locality: city ? delhiNcrLocality(locality, noBrokerNcrMarket(listingSlug)) : locality,
        society: scope?.[1] ?? null,
        charges: [rentCharge(rent), brokerage],
        household: household(null), bhk: bhkFromText(title),
        pg_sharing: null, available_on: null,
      },
    })
    if (items.length === 20) break
  }
  if (items.length) return items

  const seen = new Set<string>()
  for (const [path] of html.matchAll(/\/property\/[^\s"'<>?#]+\/detail\b/g)) {
    if (path.length > 480 || rejectedPaths.has(path) || seen.has(path) || (listingPath && !listingPath.test(path))) continue
    seen.add(path)
    const parts = path.split('/')
    const externalId = parts.at(-2) ?? path
    const slug = parts.at(-3) ?? ''
    const locality = noBrokerSlugLocality(slug)
    const audience = slug.match(/-for-(girls|boys|female|male|anyone|unisex)-/i)?.[1]?.toLowerCase()
    const gender = genderFrom(audience === 'girls' ? 'female' : audience === 'boys' ? 'male' : audience === 'anyone' ? 'any' : audience)
    const title = defaultCategory === 'pg' && locality
      ? 'PG / Hostel in ' + locality
      : decodeEntities(slug.replace(/-+/g, ' '))
    const rent = rentAmount(path.match(/-for-rs-(\d+)(?=\/|[-_]|$)/i)?.[1])
    if (noBrokerJunk(title, path, rent !== null && rent <= 500000 ? rent : null)) continue
    items.push({
      external_id: externalId, canonical_url: 'https://www.nobroker.in' + path, posted_at: today, access,
      raw_text: [normalizeLayoutTitle(title, bhkFromText(title)), rent === null ? '' : 'Rent: \u20b9' + rent].filter(Boolean).join('\n'),
      structured: {
        post_intent: 'rent_offer', category: defaultCategory, rent_basis: rentBasis,
        locality: city ? delhiNcrLocality(locality, noBrokerNcrMarket(slug)) : locality,
        society: null, charges: [rentCharge(rent), brokerage],
        household: household(gender), bhk: bhkFromText(title), pg_sharing: null, available_on: null,
      },
    })
    if (items.length === 20) break
  }
  return items
}

const noBrokerMumbaiCities = 'navi[-_]mumbai|mumbai|thane'
const noBrokerNcrCities = 'new[-_]delhi|delhi|gurgaon|gurugram|greater[-_]noida|noida|faridabad|ghaziabad'
const noBrokerCitySuffix = ['pune', 'bangalore|bengaluru|hyderabad', noBrokerMumbaiCities, 'chennai', noBrokerNcrCities].join('|')
const noBrokerNcrSuffix = new RegExp('-(' + noBrokerNcrCities + ')-for-rs-', 'i')
const noBrokerLocality = new RegExp('-in-+(.+?)(?:-+(?:' + noBrokerCitySuffix + '))?-for-rs-', 'i')
const noBrokerTitleCitySuffix = /(?:,\s*|\s+)(?:bangalore|bengaluru|hyderabad|navi[\s_-]+mumbai|mumbai|thane|chennai|new[\s_-]+delhi|delhi|gurgaon|gurugram|greater[\s_-]+noida|noida|faridabad|ghaziabad)$/i

function noBrokerNcrMarket(slug: string) {
  return slug.match(noBrokerNcrSuffix)?.[1] ?? ''
}

function noBrokerSlugLocality(slug: string) {
  return slug.match(noBrokerLocality)?.[1]?.replace(/[-_\s]+/g, ' ').trim() || null
}

function magicBricksHtmlPhotos(html: string) {
  const byId = new Map<string, string[]>()
  for (const [raw] of html.matchAll(/https:\/\/img\.staticmb\.com\/mbphoto\/property\/[^\s"'<>\\]+?\.(?:jpg|jpeg|webp)/gi)) {
    const num = raw.match(/\/(\d{6,12})_\d+_/)?.[1]
    if (!num) continue
    const upgraded = raw.replace('Photo_h180_w240', 'Photo_h300_w450').replace(/_180_240(\.\w+)$/i, '_300_450$1')
    const list = byId.get(num) ?? []
    if (!list.includes(upgraded) && list.length < listingPhotoCandidateLimit) {
      list.push(upgraded)
      byId.set(num, list)
    }
  }
  return byId
}

const portalCityNames = {
  bengaluru: 'bangalore|bengaluru',
  hyderabad: 'hyderabad',
  mumbai: 'navi[ -]mumbai|mumbai|thane',
  chennai: 'chennai',
  delhi_ncr: 'new[ -]delhi|delhi(?:[ -]ncr)?|ncr|gurgaon|gurugram|greater[ -]noida|noida|faridabad|ghaziabad',
}
type ScopedPortalCity = keyof typeof portalCityNames
const portalRegions: Record<ScopedPortalCity, RegExp> = {
  bengaluru: /^(?:bangalore|bengaluru|KA|Karnataka)$/i,
  hyderabad: /^(?:hyderabad|TG|TS|Telangana)$/i,
  mumbai: /^(?:mumbai|navi[ -]mumbai|thane|MH|Maharashtra)$/i,
  chennai: /^(?:chennai|TN|Tamil Nadu)$/i,
  delhi_ncr: /^(?:new[ -]delhi|delhi(?:[ -]ncr)?|gurgaon|gurugram|greater[ -]noida|noida|faridabad|ghaziabad|HR|Haryana|UP|Uttar Pradesh)$/i,
}

async function parseMagicBricks(html: string, access: string, today: string, city?: ScopedPortalCity): Promise<RawCandidate[]> {
  const items: RawCandidate[] = []
  const htmlPhotos = magicBricksHtmlPhotos(html)
  const citySuffix = city && new RegExp('(?:,\\s*|\\s+(?:in\\s+)?|^)(?:' + portalCityNames[city] + ')\\s*$', 'i')
  const entries = jsonScripts(html, (tag) => attr(tag, 'type').toLowerCase() === 'application/ld+json').flatMap(itemListEntries)
  for (const entry of entries) {
    if (!isRecord(entry)) continue
    const item = isRecord(entry.item) ? entry.item : entry
    const url = decodeEntities(textValue(item.url ?? item['@id'] ?? entry.item))
    const path = url.match(/^https:\/\/(?:www\.)?magicbricks\.com(\/propertyDetails\/[^\s?#]+)/i)?.[1]
    if (!path || path.length > 480) continue
    const offer = isRecord(item.offers) ? item.offers : null
    const property = item.itemOffered ?? offer?.itemOffered
    const details = isRecord(property) ? property : null
    const title = textValue(item.name) || textValue(details?.name) || textValue(entry.name)
    const rawAddress = item.address ?? details?.address
    const address = isRecord(rawAddress) ? rawAddress : null
    const region = textValue(address?.addressRegion)
    if (city && (magicBricksListingCity(url) !== city || (region && !portalRegions[city].test(region)))) continue
    const addressLocality = textValue(address?.addressLocality)
    const titleLocality = citySuffix
      ? title.match(/\bfor\s+rent\s+(?:in\s+)?(.+)$/i)?.[1]?.replace(citySuffix, '').split(',').at(-1)
      : title.match(/\bfor\s+rent\s+(?:in\s+)?(.+?)\s+in\s+pune\b/i)?.[1]
        ?? title.match(/\bfor\s+rent\s+in\s+([^,]+?)(?:,\s*pune\b|$)/i)?.[1]
    const slugLocality = magicBricksSlugLocality(path)
    const locality = (citySuffix ? addressLocality.replace(citySuffix, '').trim() : addressLocality) ||
      titleLocality?.trim() || slugLocality || null
    const rent = rentAmount(offer?.price) ?? rentAmount(item.price)
    const hexId = url.split('#', 1)[0]?.match(/(?:[?&]id=|%26id%3d)([a-z0-9]+)(?=&|$)/i)?.[1] ?? ''
    const externalId = hexId || await sha256Hex(path)
    const canonicalPath = hexId && !/(?:&id=|%26id%3d)/i.test(path) ? path + '&id=' + hexId : path
    const numericId = magicBricksPropertyId(url)
    const image = item.image ?? details?.image
    const ldPhotos = (Array.isArray(image) ? image : [image])
      .map(image => decodeEntities(textValue(isRecord(image) ? image.url : image)))
    const photoUrls = numericId ? [...new Set([...(htmlPhotos.get(numericId) ?? []), ...ldPhotos])]
      .filter(photo => isMagicBricksPropertyPhoto(photo, numericId)).slice(0, listingPhotoCandidateLimit) : []
    items.push({
      ...(photoUrls.length && { photo_urls: photoUrls }),
      external_id: externalId, canonical_url: 'https://www.magicbricks.com' + canonicalPath, posted_at: today, access,
      raw_text: [normalizeLayoutTitle(title || 'Flat for rent', bhkFromText(title)), locality, rent === null ? '' : 'Rent: \u20b9' + rent, textValue(item.description)]
        .filter(Boolean).join('\n'),
      structured: {
        post_intent: 'rent_offer', category: 'flat', rent_basis: 'flat',
        locality: city === 'delhi_ncr' ? delhiNcrLocality(locality, magicBricksListingMarketSlug(url) ?? '') : locality,
        society: null, charges: [rentCharge(rent)], household: household(null), bhk: bhkFromText(title),
        pg_sharing: null, available_on: null,
      },
    })
    if (items.length === 30) break
  }
  return items
}

function extractNextFlatResults(html: string): unknown[] {
  const marker = '\\"results\\":['
  const pos = html.indexOf(marker)
  if (pos < 0) return []
  const chunkStart = html.lastIndexOf('self.__next_f.push([1,"', pos)
  const chunkEnd = html.indexOf('"])</script>', pos)
  if (chunkStart < 0 || chunkEnd < 0) return []
  try {
    const unescaped = JSON.parse('"' + html.slice(chunkStart + 'self.__next_f.push([1,"'.length, chunkEnd) + '"') as string
    const rPos = unescaped.indexOf('"results":[')
    if (rPos < 0) return []
    let depth = 0
    let inStr = false
    let esc = false
    const start = rPos + '"results":'.length
    let end = start
    for (let i = start; i < unescaped.length; i++) {
      const ch = unescaped[i]
      if (esc) { esc = false; continue }
      if (ch === '\\') { esc = true; continue }
      if (ch === '"') { inStr = !inStr; continue }
      if (inStr) continue
      if (ch === '[') depth++
      else if (ch === ']') {
        depth--
        if (depth === 0) { end = i + 1; break }
      }
    }
    const parsed = JSON.parse(unescaped.slice(start, end)) as unknown
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function nextFlatPhotoUrl(pic: unknown) {
  if (!isRecord(pic)) return null
  const fp = textValue(pic.file_path)
  if (!fp.startsWith('/uploads/') || /placeholder|default|no[-_]?photo|no[-_]?image|logo/i.test(fp)) return null
  return 'https://v1apinffk.svc.nextflat.in/api' + fp
}

function parseNextFlat(html: string, access: string, today: string, datedRows?: unknown[], city?: ScopedPortalCity): RawCandidate[] {
  const items: RawCandidate[] = []
  const expectedCity = city && new RegExp('^(?:' + portalCityNames[city] + ')$', 'i')
  for (const row of datedRows ?? extractNextFlatResults(html)) {
    if (!isRecord(row)) continue
    const uid = textValue(row.uid)
    if (!/^[a-z0-9_-]{6,40}$/i.test(uid)) continue
    const rawCat = textValue(row.category).toLowerCase()
    const category: Category = rawCat === 'whole_flat' ? 'flat' : rawCat === 'pg' ? 'pg' : 'room'
    const rentBasis: RentBasis = category === 'pg' ? 'bed' : category
    const config = textValue(row.configuration)
    const locObj = isRecord(row.locality) ? row.locality : null
    if (expectedCity) {
      const cities = [textValue(locObj?.city), textValue(row.city)].filter(Boolean)
      if (!cities.length || !cities.every(name => expectedCity.test(name))) continue
    }
    const area = textValue(locObj?.name) || textValue(row.sublocality) || null
    const locality = city === 'delhi_ncr' ? delhiNcrLocality(area, textValue(locObj?.city) || textValue(row.city)) : area
    const sublocality = textValue(row.sublocality) || null
    const rent = rentAmount(row.rent)
    const deposit = rentAmount(row.security_deposit)
    const brokerageAmt = rentAmount(row.brokerage_amount)
    const charges: unknown[] = [rentCharge(rent)]
    if (deposit !== null) {
      charges.push({
        type: 'deposit', state: 'amount', amount_inr: deposit, due: 'signing',
        multiplier_months: null, multiplier_basis: null, first_payment_at_signing: null,
      })
    }
    if (row.brokerage_applicable === false || brokerageAmt === 0) {
      charges.push({
        type: 'brokerage', state: 'zero', amount_inr: null, due: null,
        multiplier_months: null, multiplier_basis: null, first_payment_at_signing: null,
      })
    } else if (brokerageAmt !== null) {
      charges.push({
        type: 'brokerage', state: 'amount', amount_inr: brokerageAmt, due: 'signing',
        multiplier_months: null, multiplier_basis: null, first_payment_at_signing: null,
      })
    }
    const rawFurn = textValue(row.furnishing).toLowerCase()
    const furnishing = rawFurn === 'full' ? 'furnished' : rawFurn === 'semi' ? 'semi_furnished' : rawFurn === 'unfurnished' ? 'unfurnished' : null
    const amenities = Array.isArray(row.amenities) ? row.amenities.map(textValue) : []
    const restrictions = Array.isArray(row.restrictions) ? row.restrictions.map(textValue) : []
    const hh: Household = {
      ...household(genderFrom(row.gender)),
      furnishing,
      attached_washroom: amenities.includes('attached_washroom') ? true : null,
      no_smoking: restrictions.some(r => /no[_ -]?smok/i.test(r)) ? true : null,
      no_alcohol: restrictions.some(r => /no[_ -]?alcohol|no[_ -]?drink/i.test(r)) ? true : null,
      diet: restrictions.some(r => /veg/i.test(r)) ? 'veg_only' : null,
    }
    const photoUrls: string[] = []
    if (row.has_photos === true) {
      const candidates = [row.featured_picture, ...(Array.isArray(row.pictures) ? row.pictures : [])]
      for (const pic of candidates) {
        const u = nextFlatPhotoUrl(pic)
        if (u && !photoUrls.includes(u)) photoUrls.push(u)
        if (photoUrls.length === 3) break
      }
    }
    const posted = textValue(row.created_at)
    const sourceDated = Number.isFinite(Date.parse(posted))
    const label = [config ? config.toUpperCase() : '', category === 'flat' ? 'Flat' : category === 'pg' ? 'PG' : 'Room', locality ? 'in ' + locality : ''].filter(Boolean).join(' ')
    items.push({
      ...(photoUrls.length && { photo_urls: photoUrls }),
      external_id: uid,
      canonical_url: 'https://nextflat.in/listing/' + uid,
      posted_at: sourceDated ? posted : today, source_dated: sourceDated,
      access,
      raw_text: [normalizeLayoutTitle(label, bhkFromText(config)), sublocality, rent === null ? '' : 'Rent: ₹' + rent, textValue(row.description)].filter(Boolean).join('\n'),
      structured: {
        post_intent: 'rent_offer', category, rent_basis: rentBasis, locality, society: sublocality,
        charges, household: hh, bhk: bhkFromText(config) ?? bhkFromText(label),
        pg_sharing: null, available_on: null,
      },
    })
    if (items.length === 20) break
  }
  return items
}

const rentMeUpOrigin = 'https://rentmeup.in'

export function rentMeUpListingLink(value: string) {
  if (!value || !URL.canParse(value, rentMeUpOrigin)) return null
  const url = new URL(value, rentMeUpOrigin)
  if (url.origin !== rentMeUpOrigin || url.username || url.password) return null
  const match = /^\/property\/details\/([1-9]\d*)\/[a-z0-9-]+\/?$/i.exec(url.pathname)
  return match?.[1] ? { id: match[1], url: url.origin + url.pathname.replace(/\/$/, '') } : null
}

export type RentMeUpLink = NonNullable<ReturnType<typeof rentMeUpListingLink>>

export function parseRentMeUpListingLinks(html: string, limit = Infinity): RentMeUpLink[] {
  const links = new Map<string, RentMeUpLink>()
  for (const [tag] of html.matchAll(/<a\b[^>]*>/gi)) {
    const link = rentMeUpListingLink(decodeEntities(attr(tag, 'href')))
    if (link && !links.has(link.id)) links.set(link.id, link)
    if (links.size === limit) break
  }
  return [...links.values()]
}

export function readRentMeUpData(html: string, id: string) {
  const data = jsonScripts(html, tag => attr(tag, 'type').toLowerCase() === 'application/ld+json')
    .find(value => isRecord(value) && value['@type'] === 'Apartment' &&
      rentMeUpListingLink(textValue(value.url))?.id === id)
  return isRecord(data) ? data : null
}

export function rentMeUpFields(data: Record<string, unknown>) {
  const offers = isRecord(data.offers) ? data.offers : {}
  const day = textValue(offers.validFrom)
  const utcDay = new Date(day + 'T00:00:00Z')
  const postedAt = /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(utcDay.getTime()) &&
      utcDay.toISOString().slice(0, 10) === day ? new Date(day + 'T00:00:00+05:30').toISOString() : null
  const photoUrls = new Set<string>()
  for (const raw of Array.isArray(data.image) ? data.image : [data.image]) {
    if (typeof raw !== 'string' || !raw.trim() || !URL.canParse(raw, rentMeUpOrigin)) continue
    const url = new URL(raw, rentMeUpOrigin)
    if (url.protocol === 'https:' && !url.username && !url.password) photoUrls.add(url.href)
  }
  const { longitude, latitude } = isRecord(data.geo) ? data.geo : {}
  return {
    offers, postedAt, photoUrls: [...photoUrls],
    title: textValue(data.name), description: decodeEntities(textValue(data.description)),
    address: isRecord(data.address) ? data.address : {},
    rent: rentAmount(offers.price),
    longitude: typeof longitude === 'number' && Number.isFinite(longitude) ? longitude : null,
    latitude: typeof latitude === 'number' && Number.isFinite(latitude) ? latitude : null,
  }
}

export function parseRentMeUpDetail(html: string, link: RentMeUpLink, access: string,
  data = readRentMeUpData(html, link.id)): RawCandidate | null {
  if (!data) return null
  const { offers, postedAt, title, description, address, rent, photoUrls, longitude, latitude } = rentMeUpFields(data)
  if (!postedAt) return null
  const { businessFunction, priceCurrency } = offers
  if ((textValue(priceCurrency) && priceCurrency !== 'INR') ||
    (textValue(businessFunction) && !/[/#]LeaseOut$/i.test(textValue(businessFunction)))) return null

  const locality = textValue(address.addressLocality)
  const street = textValue(address.streetAddress)
  const stats = new Map<string, string>()
  for (const [, label, value] of html.matchAll(/<div\s+class=["']s-label["'][^>]*>([\s\S]*?)<\/div>\s*<div\s+class=["']s-val["'][^>]*>([\s\S]*?)<\/div>/gi)) {
    stats.set(htmlText(label ?? '').toLowerCase(), htmlText(value ?? ''))
  }
  const type = stats.get('property type') || stats.get('type') || stats.get('bhk type') || title
  const bhk = bhkFromText(type) ?? bhkFromText(title)
  const categoryText = type.replaceAll('-', ' ')
  const category: Category = /\b(?:pg|paying guest|hostel)\b/i.test(categoryText) ? 'pg'
    : /\broom\b/i.test(categoryText) && !/\bflat\b/i.test(categoryText) ? 'room' : 'flat'
  const furnishing = (stats.get('furnishing') ?? '').toLowerCase().replace(/[\s-]/g, '')
  const candidatePhotos = photoUrls.filter(raw => {
    const url = new URL(raw)
    return url.origin === rentMeUpOrigin && /^\/assets\/images\/uploads\/[a-z0-9_-]+\.(?:jpe?g|webp)$/i.test(url.pathname)
  }).slice(0, listingPhotoCandidateLimit)
  return {
    external_id: link.id, canonical_url: link.url, access,
    posted_at: postedAt, source_dated: true,
    raw_text: [normalizeLayoutTitle(title, bhk), locality, street, rent === null ? '' : 'Rent: \u20b9' + rent, description].filter(Boolean).join('\n'),
    ...(candidatePhotos.length && { photo_urls: candidatePhotos }),
    ...(typeof longitude === 'number' && typeof latitude === 'number' && Number.isFinite(longitude) && Number.isFinite(latitude)
      && { source_point: [longitude, latitude] }),
    structured: {
      post_intent: 'rent_offer', category, rent_basis: category === 'pg' ? 'bed' : category,
      locality: locality || street || null, society: null, charges: [rentCharge(rent)],
      household: {
        ...household(null),
        furnishing: furnishing === 'unfurnished' ? 'unfurnished' : furnishing === 'semifurnished' ? 'semi_furnished'
          : furnishing === 'fullyfurnished' || furnishing === 'furnished' ? 'furnished' : null,
      },
      bhk, pg_sharing: null, available_on: null,
    },
  }
}

async function fetchRentMeUpDetails(
  html: string, access: string, httpStatus: number, fetcher: typeof fetch,
  alreadyIngested?: (ids: string[]) => Promise<ReadonlySet<string>>,
): Promise<ConnectorResult> {
  const links = parseRentMeUpListingLinks(html, 20)
  const seen = await alreadyIngested?.(links.map(link => link.id))
  const pending = links.filter(link => !seen?.has(link.id))
  const items: RawCandidate[] = []
  let skippedItems = 0
  let failedItems = 0
  for (let offset = 0; offset < pending.length; offset += 2) {
    if (offset) await new Promise(resolve => setTimeout(resolve, 250))
    const results = await Promise.allSettled(pending.slice(offset, offset + 2).map(async link => {
      const response = await fetcher(link.url, {
        headers: portalHeaders, signal: AbortSignal.timeout(4000), redirect: 'manual',
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error('RentMeUp detail returned HTTP ' + response.status)
      }
      return parseRentMeUpDetail(await response.text(), link, access)
    }))
    for (const result of results) {
      if (result.status === 'rejected') failedItems++
      else if (result.value) items.push(result.value)
      else skippedItems++
    }
  }
  return { status: 'ok', httpStatus, items, skippedItems, failedItems, duplicateItems: links.length - pending.length }
}

const noBrokerAccess = 'Login required on NoBroker'
const noBrokerBengaluruListingPath = /-(?:bangalore|bengaluru)-for-rs-[^/]+\/[^/]+\/detail$/i

const noBrokerHyderabadListingPath = /-hyderabad-for-rs-[^/]+\/[^/]+\/detail$/i

const noBrokerHost = 'https://www.nobroker.in/'
const nextFlatSearch = 'https://nextflat.in/flats/flats-in-'
const magicBricksSearch = 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName='

function scopedNoBroker(cityPattern: string, category: 'flat' | 'pg', city?: 'delhi_ncr') {
  const pathPrefix = category === 'pg' ? '/property/pg/' : '/property/(?!pg/)'
  const listingPath = new RegExp('^' + pathPrefix + '.*-(?:' + cityPattern + ')-for-rs-[^/]+/[^/]+/detail$', 'i')
  return (html: string, access: string, today: string) => parseNoBroker(html, access, today, category, listingPath, city)
}

function scopedMagicBricks(city: ScopedPortalCity, markets: readonly string[]) {
  const urls = markets.map(market => magicBricksSearch + market)
  return {
    url: urls[0]!, freshUrl: urls[0]! + '&postedSince=1',
    allowedUrls: urls.flatMap(url => [url, url + '&postedSince=1']),
    pageParam: 'page', access: 'Public listing on MagicBricks',
    parse: (html: string, access: string, today: string) => parseMagicBricks(html, access, today, city),
  }
}

function scopedNextFlat(city: ScopedPortalCity, markets: readonly string[]) {
  const urls = markets.map(market => nextFlatSearch + market)
  return {
    url: urls[0]!, allowedUrls: urls, pageParam: 'path', access: 'Public listing on NextFlat',
    parse: (html: string, access: string, today: string, rows?: unknown[]) => parseNextFlat(html, access, today, rows, city),
  }
}

const portal = {
  flatmate_pune: {
    url: 'https://www.flatmate.in/flats-for-rent-in-pune', localityPath: /^\/flats-for-rent-in-[a-z]+(?:-[a-z]+)*-pune$/, access: 'Login required on FlatMate.in', parse: parseFlatMate,
  },
  flatmate_pg_pune: {
    url: 'https://www.flatmate.in/pg-in-pune', localityPath: /^\/pg-in-[a-z]+(?:-[a-z]+)*-pune$/, access: 'Login required on FlatMate.in',
    parse: (html: string, access: string, today: string) => parseFlatMate(html, access, today, 'pg'),
  },
  nobroker_pune: {
    url: 'https://www.nobroker.in/flats-for-rent-in-pune_pune', pageParam: 'pageNo', access: noBrokerAccess, parse: parseNoBroker,
  },
  nobroker_pg_pune: {
    url: 'https://www.nobroker.in/pg-in-pune_pune', localityPath: /^\/pg-in-[a-z]+(?:_[a-z]+)*_pune$/, access: noBrokerAccess,
    parse: (html: string, access: string, today: string) => parseNoBroker(html, access, today, 'pg'),
  },
  nobroker_bengaluru: {
    url: 'https://www.nobroker.in/flats-for-rent-in-bangalore_bangalore', pageParam: 'pageNo', access: noBrokerAccess,
    parse: (html: string, access: string, today: string) => parseNoBroker(html, access, today, 'flat', noBrokerBengaluruListingPath),
  },
  nobroker_pg_bengaluru: {
    url: 'https://www.nobroker.in/pg-in-bangalore_bangalore', localityPath: /^\/pg-in-[a-z]+(?:_[a-z]+)*_bangalore$/, access: noBrokerAccess,
    parse: (html: string, access: string, today: string) => parseNoBroker(html, access, today, 'pg', noBrokerBengaluruListingPath),
  },
  nobroker_hyderabad: {
    url: 'https://www.nobroker.in/flats-for-rent-in-hyderabad_hyderabad', pageParam: 'pageNo', access: noBrokerAccess,
    parse: (html: string, access: string, today: string) => parseNoBroker(html, access, today, 'flat', noBrokerHyderabadListingPath),
  },
  nobroker_pg_hyderabad: {
    url: 'https://www.nobroker.in/pg-in-hyderabad_hyderabad', localityPath: /^\/pg-in-[a-z]+(?:_[a-z]+)*_hyderabad$/, access: noBrokerAccess,
    parse: (html: string, access: string, today: string) => parseNoBroker(html, access, today, 'pg', noBrokerHyderabadListingPath),
  },
  nobroker_mumbai: {
    url: noBrokerHost + 'flats-for-rent-in-mumbai_mumbai', pageParam: 'pageNo', access: noBrokerAccess,
    parse: scopedNoBroker(noBrokerMumbaiCities, 'flat'),
  },
  nobroker_pg_mumbai: {
    url: noBrokerHost + 'pg-in-mumbai_mumbai', localityPath: /^\/pg-in-[a-z0-9]+(?:_[a-z0-9]+)*_mumbai$/,
    balanceUrls: true, access: noBrokerAccess, parse: scopedNoBroker(noBrokerMumbaiCities, 'pg'),
  },
  nobroker_chennai: {
    url: noBrokerHost + 'flats-for-rent-in-chennai_chennai', pageParam: 'pageNo', access: noBrokerAccess,
    parse: scopedNoBroker('chennai', 'flat'),
  },
  nobroker_pg_chennai: {
    url: noBrokerHost + 'pg-in-chennai_chennai', localityPath: /^\/pg-in-[a-z0-9]+(?:_[a-z0-9]+)*_chennai$/,
    balanceUrls: true, access: noBrokerAccess, parse: scopedNoBroker('chennai', 'pg'),
  },
  nobroker_delhi_ncr: {
    url: noBrokerHost + 'flats-for-rent-in-delhi-delhi',
    allowedUrls: ['gurgaon-gurgaon', 'noida-noida'].map(market => noBrokerHost + 'flats-for-rent-in-' + market),
    balanceUrls: true, pageParam: 'pageNo', access: noBrokerAccess, parse: scopedNoBroker(noBrokerNcrCities, 'flat', 'delhi_ncr'),
  },
  nobroker_pg_delhi_ncr: {
    url: noBrokerHost + 'pg-in-delhi-delhi', localityPath: /^\/pg-in-[a-z0-9]+(?:-[a-z0-9]+)*-(?:delhi|gurgaon|noida)$/,
    balanceUrls: true, access: noBrokerAccess, parse: scopedNoBroker(noBrokerNcrCities, 'pg', 'delhi_ncr'),
  },
  magicbricks_pune: {
    url: 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Pune',
    freshUrl: 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Pune&postedSince=1',
    pageParam: 'page', access: 'Public listing on MagicBricks', parse: parseMagicBricks,
  },
  magicbricks_bengaluru: {
    url: 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Bangalore',
    freshUrl: 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Bangalore&postedSince=1',
    pageParam: 'page', access: 'Public listing on MagicBricks',
    parse: (html: string, access: string, today: string) => parseMagicBricks(html, access, today, 'bengaluru'),
  },
  magicbricks_hyderabad: {
    url: 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Hyderabad',
    freshUrl: 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Hyderabad&postedSince=1',
    pageParam: 'page', access: 'Public listing on MagicBricks',
    parse: (html: string, access: string, today: string) => parseMagicBricks(html, access, today, 'hyderabad'),
  },
  magicbricks_mumbai: scopedMagicBricks('mumbai', ['Mumbai']),
  magicbricks_chennai: scopedMagicBricks('chennai', ['Chennai']),
  magicbricks_delhi_ncr: {
    ...scopedMagicBricks('delhi_ncr', ['New-Delhi', 'Gurgaon', 'Noida', 'Faridabad', 'Ghaziabad']),
    balanceUrls: true,
  },
  rentmeup_pune: {
    url: rentMeUpOrigin + '/flats-and-rooms-in-pune', access: 'Public listing on RentMeUp', fetchDetails: fetchRentMeUpDetails,
  },
  nextflat_pune: {
    url: 'https://nextflat.in/flats/flats-in-pune',
    pageParam: 'path', access: 'Public listing on NextFlat', parse: parseNextFlat,
  },
  nextflat_bengaluru: {
    url: 'https://nextflat.in/flats/flats-in-bengaluru',
    pageParam: 'path', access: 'Public listing on NextFlat',
    parse: (html: string, access: string, today: string, rows?: unknown[]) => parseNextFlat(html, access, today, rows, 'bengaluru'),
  },
  nextflat_hyderabad: {
    url: 'https://nextflat.in/flats/flats-in-hyderabad',
    pageParam: 'path', access: 'Public listing on NextFlat',
    parse: (html: string, access: string, today: string, rows?: unknown[]) => parseNextFlat(html, access, today, rows, 'hyderabad'),
  },
  nextflat_mumbai: scopedNextFlat('mumbai', ['mumbai']),
  nextflat_delhi_ncr: {
    ...scopedNextFlat('delhi_ncr', ['gurugram', 'noida']),
    balanceUrls: true,
  },
}

type MagicBricksHandle = Extract<keyof typeof portal, `magicbricks_${string}`>

export function magicBricksSearchUrls(handle: MagicBricksHandle, market?: string) {
  const source = portal[handle]
  const url = magicBricksSearch + market
  return 'allowedUrls' in source && source.allowedUrls.includes(url)
    ? [url, url + '&postedSince=1'] : [source.url, source.freshUrl]
}

type Portal = (typeof portal)[keyof typeof portal]

function portalSearchUrls(source: Portal, config: SourceConfig) {
  const configured = textValue(config.url).replace(/\/$/, '') || source.url
  const extra = config.urls ?? []
  if (!Array.isArray(extra) || extra.length > 12) return null
  const base = new URL(source.url)
  const urls = new Set<string>()
  for (const value of [configured, ...extra]) {
    let url: URL
    try { url = new URL(textValue(value).replace(/\/$/, '')) } catch { return null }
    if (url.origin !== base.origin || url.username || url.password || url.href.includes('#')) return null
    const isLocality = 'localityPath' in source && !url.search && source.localityPath.test(url.pathname)
    const isFreshSearch = 'freshUrl' in source && url.href === source.freshUrl
    const isAllowedUrl = 'allowedUrls' in source && source.allowedUrls.includes(url.href)
    if (url.href !== base.href && !isLocality && !isFreshSearch && !isAllowedUrl) return null
    urls.add(url.href)
  }
  return [...urls]
}

function portalPageUrl(url: string, page: number, pageParam: string) {
  if (page === 1) return url
  if (pageParam === 'path') return url + '/page/' + page
  const next = new URL(url)
  next.searchParams.set(pageParam, String(page))
  return next.href
}

function waitBetweenPortalRequests(signal?: AbortSignal) {
  return new Promise<void>(resolve => {
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, 350)
    signal?.addEventListener('abort', done, { once: true })
  })
}

export async function fetchPortalSearch(
  handle: string, config: SourceConfig, fetcher: typeof fetch = fetch,
  backfill?: NextFlatBackfill,
  alreadyIngested?: (ids: string[]) => Promise<ReadonlySet<string>>,
  budgetSignal?: AbortSignal,
): Promise<ConnectorResult> {
  if (!Object.hasOwn(portal, handle)) return failed('Unknown portal connector')
  const source = portal[handle as keyof typeof portal]
  const urls = portalSearchUrls(source, config)
  if (!urls) return failed('Invalid portal search URL')
  if (backfill && (!isNextFlatSource(handle) || !isNextFlatBackfill(backfill))) return failed('Invalid NextFlat backfill page')
  const options = { handle, source, config, fetcher, backfill, alreadyIngested, budgetSignal }
  const balanced = 'balanceUrls' in source && urls.length > 1
  if (!balanced) return collectPortalSearch(backfill ? [source.url] : urls, options)

  // Each search contributes before the runner applies its per-source processing cap.
  const searches: Promise<ConnectorResult>[] = []
  for (const url of urls) {
    if (searches.length && !budgetSignal?.aborted) await waitBetweenPortalRequests(budgetSignal)
    if (budgetSignal?.aborted && searches.length) break
    searches.push(collectPortalSearch([url], options))
  }
  const results = await Promise.all(searches)
  const items = new Map<string, RawCandidate>()
  const count = Math.max(...results.map(result => result.items.length))
  for (let index = 0; index < count; index++) {
    for (const result of results) {
      const item = result.items[index]
      if (item && !items.has(item.external_id)) items.set(item.external_id, item)
    }
  }
  const error = results.find(result => result.status !== 'ok') ??
    (results.length < urls.length ? failed('Portal polling time budget reached') : undefined)
  const httpStatus = error ? error.httpStatus : results.at(-1)?.httpStatus ?? null
  if (error && !items.size) return error
  return {
    status: error ? 'partial' : 'ok', httpStatus, items: [...items.values()],
    ...(error && { error: error.error }),
    ...(backfill && { olderPage: results.length === urls.length && results.every(result => result.olderPage) }),
  }
}

async function collectPortalSearch(urls: string[], {
  handle, source, config, fetcher, backfill, alreadyIngested, budgetSignal,
}: {
  handle: string; source: Portal; config: SourceConfig; fetcher: typeof fetch; backfill?: NextFlatBackfill
  alreadyIngested?: (ids: string[]) => Promise<ReadonlySet<string>>; budgetSignal?: AbortSignal
}): Promise<ConnectorResult> {
  const nextFlatSource = isNextFlatSource(handle) ? portal[handle] : null
  const pageParam = 'pageParam' in source ? source.pageParam : ''
  const cap = config.max_pages
  const maxPages = pageParam && typeof cap === 'number' && Number.isInteger(cap) ? Math.min(10, Math.max(1, cap)) : 1
  const access = accessFrom(config, source.access)
  const today = new Date().toISOString()
  const items = new Map<string, RawCandidate>()
  let httpStatus: number | null = null
  let requested = false

  const partial = (error: string): ConnectorResult => ({ status: 'partial', httpStatus, error, items: [...items.values()] })
  try {
    for (const url of urls) {
      for (let page = 1; page <= (backfill ? 1 : maxPages); page++) {
        budgetSignal?.throwIfAborted()
        if (requested) await waitBetweenPortalRequests(budgetSignal)
        budgetSignal?.throwIfAborted()
        const timeout = AbortSignal.timeout(12_000)
        const signal = budgetSignal ? AbortSignal.any([budgetSignal, timeout]) : timeout
        requested = true
        const response = await fetcher(portalPageUrl(url, backfill?.page ?? page, pageParam), {
          headers: backfill ? { Accept: 'text/html' } : portalHeaders, signal, redirect: 'manual',
        })
        httpStatus = response.status
        if (denied.has(httpStatus)) {
          return { ...blocked('Portal returned HTTP ' + httpStatus, httpStatus), items: [...items.values()] }
        }
        const html = await response.text()
        if (boundary.test(handle === 'rentmeup_pune' ? html.match(/<title[^>]*>[^<]*/i)?.[0] ?? '' : html)) {
          return { ...blocked('Portal returned an access challenge', httpStatus), items: [...items.values()] }
        }
        if (!response.ok) {
          const error = 'Portal returned HTTP ' + httpStatus
          return items.size ? partial(error) : failed(error, httpStatus)
        }
        if (backfill && nextFlatSource) {
          const rows = extractNextFlatResults(html)
          if (!rows.length) return failed('No NextFlat page data found', httpStatus)
          const cutoff = Date.parse(backfill.postedSince)
          const date = (row: unknown) => isRecord(row) ? Date.parse(textValue(row.created_at)) : NaN
          const recent = rows.filter(row => date(row) >= cutoff && date(row) <= Date.parse(today))
          return {
            status: 'ok', httpStatus, olderPage: rows.every(row => date(row) < cutoff),
            items: nextFlatSource.parse(html, access, today, recent),
          }
        }
        if ('fetchDetails' in source) return await source.fetchDetails(html, access, httpStatus, fetcher, alreadyIngested)
        const previousSize = items.size
        for (const item of await source.parse(html, access, today)) {
          if (items.has(item.external_id)) continue
          if (item.structured && item.structured.bhk === null) {
            const slugText = new URL(item.canonical_url).pathname.replace(/%20|[-_/]/g, ' ')
            item.structured.bhk = bhkFromText(item.raw_text) ?? bhkFromText(slugText)
          }
          items.set(item.external_id, item)
        }
        if (items.size === previousSize) break
      }
    }
    return { status: 'ok', httpStatus, items: [...items.values()] }
  } catch {
    if (budgetSignal?.aborted) return partial('Portal polling time budget reached')
    return items.size ? partial('Portal request failed') : failed('Portal request failed')
  }
}

export async function fetchRedditOAuth(
  handle: string, config: SourceConfig, cursor: Cursor | null,
  creds: { clientId?: string; clientSecret?: string }, fetcher: typeof fetch = fetch,
): Promise<ConnectorResult> {
  if (!creds.clientId || !creds.clientSecret) {
    return { status: 'skipped', error: 'Reddit OAuth credentials are unset', httpStatus: null, items: [] }
  }
  const sub = textValue(config.subreddit) || handle
  if (!handlePattern.test(sub)) return failed('Invalid subreddit')
  const headers = { 'User-Agent': 'web:GharJanaHai-ingest:1.0' }
  try {
    const token = await fetcher('https://www.reddit.com/api/v1/access_token', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: {
        ...headers, Authorization: 'Basic ' + btoa(creds.clientId + ':' + creds.clientSecret),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    })
    if (!token.ok) return failed('Reddit OAuth returned HTTP ' + token.status, token.status)
    const auth: unknown = await token.json()
    if (!isRecord(auth) || typeof auth.access_token !== 'string') return failed('Invalid Reddit OAuth response')
    const response = await fetcher('https://oauth.reddit.com/r/' + sub + '/new?limit=50', {
      redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: { ...headers, Authorization: 'Bearer ' + auth.access_token },
    })
    if (!response.ok) return failed('Reddit returned HTTP ' + response.status, response.status)
    const listing: unknown = await response.json()
    if (!isRecord(listing) || !isRecord(listing.data) || !Array.isArray(listing.data.children)) {
      return failed('Invalid Reddit listing response', response.status)
    }
    const items: RawCandidate[] = []
    const cutoff = Date.now() - recentMs
    let newest: string | undefined
    for (const child of listing.data.children) {
      if (!isRecord(child) || !isRecord(child.data)) continue
      const post = child.data
      const id = textValue(post.id)
      const posted = typeof post.created_utc === 'number' ? post.created_utc * 1000 : NaN
      if (!/^[a-z0-9]+$/i.test(id)) continue
      if (id === cursor?.last_id) break
      newest ??= id
      if (!Number.isFinite(posted) || posted < cutoff) continue
      const rawText = [textValue(post.title), textValue(post.selftext)].filter(Boolean).join('\n')
      if (!rawText) continue
      items.push({
        external_id: id, canonical_url: 'https://www.reddit.com/r/' + sub.toLowerCase() + '/comments/' + id,
        raw_text: rawText, posted_at: new Date(posted).toISOString(), source_dated: true, access: accessFrom(config, 'Public Reddit post'),
      })
    }
    return { status: 'ok', httpStatus: response.status, items: items.reverse(), ...(newest && { nextCursor: { last_id: newest } }) }
  } catch {
    return failed('Reddit request failed')
  }
}
