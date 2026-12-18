import { isRecord } from '../import-gateway.ts'
import { bhkFromText, sha256Hex } from './normalize.ts'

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
  raw_text: string
  access: string
  photo_urls?: string[]
  structured?: StructuredExtraction
}

type SourceConfig = Record<string, unknown>
export type Cursor = { last_id: number | string }
type ConnectorResult = {
  status: 'ok' | 'blocked' | 'failed' | 'skipped'
  httpStatus: number | null
  pauseReason?: string
  error?: string
  items: RawCandidate[]
  nextCursor?: Cursor
}

const recentMs = 13 * 24 * 60 * 60 * 1000
const handlePattern = /^[a-z0-9_]+$/i
const portalHeaders = {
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

function telegramMessage(html: string) {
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
  if (!handlePattern.test(handle)) return failed('Invalid Telegram channel handle')
  const lastId = Number(cursor?.last_id ?? 0)
  const items = new Map<number, RawCandidate>()
  const cutoff = Date.now() - recentMs
  let maxId = lastId
  let before: number | null = null
  const channel = handle.toLowerCase()
  const access = accessFrom(config, 'Public Telegram channel post')
  try {
    for (let page = 0; page < 2; page++) {
      const url = 'https://t.me/s/' + handle + (before === null ? '' : '?before=' + before)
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
          posted_at: new Date(instant).toISOString(), raw_text: rawText, access,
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
      raw_text: [title, address, society, rent === null ? '' : 'Rent: ₹' + rent, textValue(row.description)]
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

function parseNoBroker(html: string, access: string, today: string, defaultCategory: Category = 'flat'): RawCandidate[] {
  const items: RawCandidate[] = []
  const brokerage = {
    type: 'brokerage', state: 'zero', amount_inr: null, due: null,
    multiplier_months: null, multiplier_basis: null, first_payment_at_signing: null,
  }
  const rentBasis = defaultCategory === 'pg' ? 'bed' : defaultCategory
  const entries = jsonScripts(html, (tag) => attr(tag, 'type').toLowerCase() === 'application/ld+json').flatMap(itemListEntries)
  for (const entry of entries) {
    if (!isRecord(entry)) continue
    const item = isRecord(entry.item) ? entry.item : entry
    const url = textValue(item.url ?? item['@id'] ?? entry.item)
    const path = url.match(/^https:\/\/(?:www\.)?nobroker\.in(\/property\/[^\s?#]+\/detail)\/?(?:[?#].*)?$/i)?.[1]
    if (!path || path.length > 480) continue
    const title = textValue(item.name) || textValue(entry.name)
    const slug = decodeEntities(path.split('/')[2]?.replace(/-/g, ' ') ?? '')
    const rent = rentAmount(path.match(/-for-rs-(\d+)(?=\/|[-_]|$)/i)?.[1])
    const scope = title.match(/\bin\s+(.+?)\s+for\s+rent\s+in\s+(.+)$/i)
    const locality = scope?.[2] ?? title.match(/\bfor\s+rent\s+in\s+(.+)$/i)?.[1] ?? slug
    const externalId = path.split('/').at(-2) ?? path
    items.push({
      external_id: externalId, canonical_url: 'https://www.nobroker.in' + path, posted_at: today, access,
      raw_text: [title || slug, rent === null ? '' : 'Rent: ₹' + rent, textValue(item.description)]
        .filter(Boolean).join('\n'),
      structured: {
        post_intent: 'rent_offer', category: defaultCategory, rent_basis: rentBasis,
        locality, society: scope?.[1] ?? null,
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
    if (path.length > 480 || seen.has(path)) continue
    seen.add(path)
    const parts = path.split('/')
    const externalId = parts.at(-2) ?? path
    const slug = parts.at(-3) ?? ''
    const locality = slug.match(/-in-+(.+?)(?:-pune)?-for-rs-/i)?.[1]?.replace(/[-\s]+/g, ' ').trim() || null
    const audience = slug.match(/-for-(girls|boys|female|male|anyone|unisex)-/i)?.[1]?.toLowerCase()
    const gender = genderFrom(audience === 'girls' ? 'female' : audience === 'boys' ? 'male' : audience === 'anyone' ? 'any' : audience)
    const title = defaultCategory === 'pg' && locality
      ? 'PG / Hostel in ' + locality
      : decodeEntities(slug.replace(/-+/g, ' '))
    const rent = rentAmount(path.match(/-for-rs-(\d+)(?=\/|[-_]|$)/i)?.[1])
    items.push({
      external_id: externalId, canonical_url: 'https://www.nobroker.in' + path, posted_at: today, access,
      raw_text: [title, rent === null ? '' : 'Rent: \u20b9' + rent].filter(Boolean).join('\n'),
      structured: {
        post_intent: 'rent_offer', category: defaultCategory, rent_basis: rentBasis,
        locality, society: null, charges: [rentCharge(rent), brokerage],
        household: household(gender), bhk: bhkFromText(title), pg_sharing: null, available_on: null,
      },
    })
    if (items.length === 20) break
  }
  return items
}

async function parseMagicBricks(html: string, access: string, today: string): Promise<RawCandidate[]> {
  const items: RawCandidate[] = []
  const entries = jsonScripts(html, (tag) => attr(tag, 'type').toLowerCase() === 'application/ld+json').flatMap(itemListEntries)
  for (const entry of entries) {
    if (!isRecord(entry)) continue
    const item = isRecord(entry.item) ? entry.item : entry
    const url = decodeEntities(textValue(item.url ?? item['@id'] ?? entry.item))
    const path = url.match(/^https:\/\/(?:www\.)?magicbricks\.com(\/propertyDetails\/[^\s?#]+)/i)?.[1]
    if (!path || path.length > 480) continue
    const title = textValue(item.name)
    const address = isRecord(item.address) ? textValue(item.address.addressLocality) : ''
    const titleLocality = title.match(/\bfor\s+rent\s+(?:in\s+)?(.+?)\s+in\s+pune\b/i)?.[1]
      ?? title.match(/\bfor\s+rent\s+in\s+([^,]+?)(?:,\s*pune\b|$)/i)?.[1]
    const slugLocality = path.match(/FOR-Rent-(.+?)-in-Pune\b/i)?.[1]?.replace(/-/g, ' ')
    const locality = address || titleLocality?.trim() || slugLocality || null
    const offerPrice = isRecord(item.offers) ? item.offers.price : undefined
    const rent = rentAmount(offerPrice) ?? rentAmount(item.price)
    const externalId = url.split('#', 1)[0]?.match(/[?&]id=([a-z0-9]+)(?=&|$)/i)?.[1] ?? await sha256Hex(path)
    const photos = (Array.isArray(item.image) ? item.image : [item.image])
      .map(image => decodeEntities(textValue(isRecord(image) ? image.url : image)))
      .filter(url => isHttpsPhoto(url) && !/logo/i.test(url))
    const photoUrls = [...new Set(photos)].slice(0, 3)
    items.push({
      ...(photoUrls.length && { photo_urls: photoUrls }),
      external_id: externalId, canonical_url: 'https://www.magicbricks.com' + path, posted_at: today, access,
      raw_text: [title || 'Flat for rent', locality, rent === null ? '' : 'Rent: \u20b9' + rent, textValue(item.description)]
        .filter(Boolean).join('\n'),
      structured: {
        post_intent: 'rent_offer', category: 'flat', rent_basis: 'flat', locality, society: null,
        charges: [rentCharge(rent)], household: household(null), bhk: bhkFromText(title),
        pg_sharing: null, available_on: null,
      },
    })
    if (items.length === 20) break
  }
  return items
}

const portal = {
  flatmate_pune: {
    url: 'https://www.flatmate.in/flats-for-rent-in-pune', access: 'Login required on FlatMate.in', parse: parseFlatMate,
  },
  flatmate_pg_pune: {
    url: 'https://www.flatmate.in/pg-in-pune', access: 'Login required on FlatMate.in',
    parse: (html: string, access: string, today: string) => parseFlatMate(html, access, today, 'pg'),
  },
  nobroker_pune: {
    url: 'https://www.nobroker.in/flats-for-rent-in-pune_pune', access: 'Login required on NoBroker', parse: parseNoBroker,
  },
  nobroker_pg_pune: {
    url: 'https://www.nobroker.in/pg-in-pune_pune', access: 'Login required on NoBroker',
    parse: (html: string, access: string, today: string) => parseNoBroker(html, access, today, 'pg'),
  },
  magicbricks_pune: {
    url: 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Pune',
    access: 'Public listing on MagicBricks', parse: parseMagicBricks,
  },
}

export async function fetchPortalSearch(
  handle: string, config: SourceConfig, fetcher: typeof fetch = fetch,
): Promise<ConnectorResult> {
  if (!Object.hasOwn(portal, handle)) return failed('Unknown portal connector')
  const source = portal[handle as keyof typeof portal]
  const configured = textValue(config.url).replace(/\/$/, '')
  if (configured && configured !== source.url) return failed('Invalid portal search URL')
  try {
    const response = await fetcher(source.url, {
      headers: portalHeaders, signal: AbortSignal.timeout(12_000), redirect: 'manual',
    })
    if (denied.has(response.status)) return blocked('Portal returned HTTP ' + response.status, response.status)
    const html = await response.text()
    if (boundary.test(html)) return blocked('Portal returned an access challenge', response.status)
    if (!response.ok) return failed('Portal returned HTTP ' + response.status, response.status)
    const items = await source.parse(html, accessFrom(config, source.access), new Date().toISOString())
    for (const item of items) {
      if (!item.structured || item.structured.bhk !== null) continue
      const slugText = new URL(item.canonical_url).pathname.replace(/%20|[-_/]/g, ' ')
      item.structured.bhk = bhkFromText(item.raw_text) ?? bhkFromText(slugText)
    }
    return { status: 'ok', httpStatus: response.status, items }
  } catch {
    return failed('Portal request failed')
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
        raw_text: rawText, posted_at: new Date(posted).toISOString(), access: accessFrom(config, 'Public Reddit post'),
      })
    }
    return { status: 'ok', httpStatus: response.status, items: items.reverse(), ...(newest && { nextCursor: { last_id: newest } }) }
  } catch {
    return failed('Reddit request failed')
  }
}
