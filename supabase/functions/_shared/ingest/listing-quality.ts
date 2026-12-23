import { isRecord } from '../import-gateway.ts'
import { r2PhotoURL } from '../ingested-photo-url.ts'
import { moderateImage, moderateListingText } from '../photo-guard.ts'
import { parseRentMeUpDetail, rentMeUpListingLink, telegramMessage } from './connectors.ts'
import { marathiRent, redactPhones, rentInSource, safetyFlags } from './normalize.ts'

const sale = /\b(?:for sale|sale only|resale|selling (?:my|our|this|the) (?:flat|apartment|property)|(?:asking|sale) price\s*[:₹\s]*\d[^,;\n]{0,12}\b(?:lakhs?|crores?|cr))\b/i
const unavailable = /\b(?:already (?:rented(?: out)?|let out|occupied|taken|booked)|rented out|let out to (?:a )?(?:tenant|family)|no longer available|(?:property|listing|ad) (?:not found|unavailable|(?:is |has been )?removed|(?:has )?expired)|(?:room|flat|property) (?:is |now )?occupied)\b/i
const rental = /\b(?:for rent|rental (?:flat|room|property)|rent per month|monthly rent|paying guest|pg hostel|room for rent|to let)\b/i
const challenge = /\b(?:access denied|captcha|just a moment|verify that you are human|login to continue|sign in to continue)\b/i

export function saleEvidence(text: string) {
  return sale.test(text.replace(/\bnot for sale\b/gi, '').replace(/[-_]/g, ' '))
}

const noBrokerHost = /^(?:(?:www|old|new)\.)?nobroker\.in$/
const noBrokerPg = /\bpg\s+(?:for|in)\s+\S/i
const reportControl = /<button\b[^>]*\bid\s*=\s*["']rentedOut["'][^>]*>[\s\S]*?<\/button>/gi
const reportOption = /\b((?:report|flag)(?:\s+(?:this\s+)?(?:ad|listing|property|an? issue|incorrect details))?)(?:\s+|\s*[:.\u2026\u2013\u2014|-]+\s*)rented out\b/gi

function sourceUrl(value: string) {
  if (!URL.canParse(value)) return null
  const url = new URL(value)
  if (url.hostname === 'rentmeup.in') return rentMeUpListingLink(value) ? url : null
  const host = /^(?:(?:www\.|old\.|new\.)?(?:nobroker\.in|magicbricks\.com|nextflat\.in|flatmate\.in|reddit\.com|facebook\.com|zolostays\.com|stanzaliving\.com|whatsapp\.com)|t\.me)$/
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && host.test(url.hostname) ? url : null
}

async function readBounded(response: Response, maxBytes: number) {
  const reader = response.body?.getReader()
  if (!reader) return null
  const buffer = new Uint8Array(maxBytes)
  let size = 0
  try {
    while (size < maxBytes) {
      const { value, done } = await reader.read()
      if (done) return { bytes: buffer.subarray(0, size), truncated: false }
      const available = Math.min(value.length, maxBytes - size)
      buffer.set(value.subarray(0, available), size)
      size += available
    }
    return { bytes: buffer.subarray(0, size), truncated: true }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

type Signal = 'sale_candidate' | 'removed_candidate' | 'different_destination' | 'nsfw_candidate' |
  'suspicious_content' | 'unusual_rent' | 'duplicate_source'
type Probe = { reason: Signal | null; verifiedRental: boolean; retry: boolean; destination: string | null; postedAt?: string; blocked?: boolean }

function explicitPostingDate(html: string, url: URL) {
  for (const [, data] of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const node: unknown = JSON.parse(data!)
      if (!isRecord(node) || typeof node.url !== 'string') continue
      const canonical = sourceUrl(new URL(node.url, url).href)
      if (!canonical || canonical.hostname !== url.hostname || canonical.pathname !== url.pathname) continue
      const instant = node.datePosted ?? node.datePublished
      if (typeof instant === 'string' && /^\d{4}-\d{2}-\d{2}/.test(instant) && Number.isFinite(Date.parse(instant))) return new Date(instant).toISOString()
    } catch { continue }
  }
}

export async function probeListing(value: string, fetcher: typeof fetch = fetch, storedText = ''): Promise<Probe> {
  const unknown: Probe = { reason: null, verifiedRental: false, retry: true, destination: null }
  const url = sourceUrl(value)
  if (!url) return { ...unknown, retry: false }
  // The embed keeps the same Telegram post identity while exposing its message body.
  if (url.hostname === 't.me') url.searchParams.set('embed', '1')
  try {
    const response = await fetcher(url.href, {
      headers: { Accept: 'text/html', ...(url.hostname === 'rentmeup.in' && {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      }) }, redirect: 'manual', signal: AbortSignal.timeout(6500),
    })
    if ([401, 403, 406, 429].includes(response.status)) {
      await response.body?.cancel()
      return { ...unknown, blocked: true }
    }
    if ([404, 410].includes(response.status)) {
      await response.body?.cancel()
      return { ...unknown, reason: 'removed_candidate', retry: false }
    }
    if ([301,302,303,307,308].includes(response.status)) {
      await response.body?.cancel()
      const location = response.headers.get('location')
      if (!location) return unknown
      const destination = new URL(location, url)
      const plain = (host: string) => host.replace(/^www\./,'')
      if (destination.pathname.replace(/\/$/,'') === url.pathname.replace(/\/$/,'') && plain(destination.hostname) === plain(url.hostname)) return unknown
      if (/(?:^|\/)(?:auth|login|signin|sign-in|account)(?:\/|$)/i.test(destination.pathname)) return unknown
      return { ...unknown, reason: 'different_destination', retry: false, destination: sourceUrl(destination.href)?.href ?? null }
    }
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) {
      await response.body?.cancel()
      return unknown
    }
    const html = new TextDecoder().decode((await readBounded(response, 512_000))?.bytes)
    const headings = [...html.matchAll(/<(title|h1)\b[^>]*>([\s\S]{0,800}?)<\/\1>/gi)]
      .slice(0, 2).map(match => match[2]!.replace(/<[^>]*>/g, ' ').trim())
    const headline = headings.join(' ')
    if (challenge.test(headline)) return { ...unknown, blocked: true }
    const telegram = url.hostname === 't.me'
    const noBroker = noBrokerHost.test(url.hostname)
    const text = telegram ? telegramMessage(html) : headline
    const markup = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
    const tags = telegram ? text : (noBroker ? markup.replace(reportControl, ' ') : markup)
      .replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ')
    const removalText = noBroker ? tags.replace(reportOption, '$1') : tags
    if (unavailable.test(telegram ? removalText : removalText.slice(0, 3000)) || unavailable.test(text) ||
      headings.some(heading => /^(?:expired|occupied)\W*$/i.test(heading))) return { ...unknown, reason: 'removed_candidate', retry: false }
    if (saleEvidence(text) || (telegram && text && saleEvidence(storedText))) return { ...unknown, reason: 'sale_candidate', retry: false }
    const rentMeUpLink = rentMeUpListingLink(url.href)
    if (rentMeUpLink) {
      const listing = parseRentMeUpDetail(html, rentMeUpLink, '')
      if (!listing) return unknown
      if (saleEvidence(listing.raw_text)) return { ...unknown, reason: 'sale_candidate', retry: false }
      if (unavailable.test(listing.raw_text)) return { ...unknown, reason: 'removed_candidate', retry: false }
      return { reason: null, verifiedRental: true, retry: false, destination: null, postedAt: listing.posted_at }
    }
    const telegramText = text ? text + '\n' + storedText : ''
    const verifiedRental = rental.test(text) || (noBroker && noBrokerPg.test(headline)) ||
      (telegram && (/\brent\b/i.test(telegramText) || marathiRent.test(telegramText)))
    return { reason: null, verifiedRental, retry: !text.trim() || (noBroker && !verifiedRental),
      destination: null, postedAt: explicitPostingDate(html, url) }
  } catch {
    return unknown
  }
}

export async function checkListingText(text: string, key: string, fetcher: typeof fetch) {
  if (!text.trim()) return { reason: null, retry: false } as const
  if (saleEvidence(text)) return { reason: 'sale_candidate', retry: false } as const
  if (safetyFlags(text).some(flag => flag === 'scam' || flag === 'discriminatory')) {
    return { reason: 'suspicious_content', retry: false } as const
  }
  const result = await moderateListingText(redactPhones(text).slice(0, 4000), key, fetcher)
  return {
    reason: result.safe || result.flaggedCategories.includes('moderation_unavailable') ? null
      : result.flaggedCategories.some(category => category.startsWith('sexual')) ? 'nsfw_candidate' : 'suspicious_content',
    retry: result.flaggedCategories.includes('moderation_unavailable'),
  } as const
}

type Rpc = (name: string, params?: object) => Promise<unknown>

export async function recheckPendingIngest(rpc: Rpc, handle: string, after: string | null, key: string, fetcher: typeof fetch) {
  const rows = await rpc('ingest_pending_rechecks', { p_handle: handle, p_after: after })
  if (!Array.isArray(rows) || !rows.every(isRecord)) throw new Error('Invalid pending ingest batch')
  let cursor = after
  let checked = 0
  let published = 0
  let cleared = 0
  let stopped = false
  const held: Record<string, number> = {}
  const hold = (reason: string) => { held[reason] = (held[reason] ?? 0) + 1 }
  for (const row of rows) {
    if (typeof row.id !== 'string' || typeof row.canonical_url !== 'string' || typeof row.raw_text !== 'string' ||
      (typeof row.posted_at !== 'string' && !(row.review_removal === true && row.posted_at === null))) throw new Error('Unexpected pending ingest record')
    cursor = row.id
    if (checked++) await new Promise(resolve => setTimeout(resolve, 900))
    if (row.review_removal !== true) {
      if (typeof row.rent !== 'number' || !rentInSource(row.raw_text, row.rent)) { hold('rent_unconfirmed'); continue }
      if (saleEvidence(row.raw_text) || safetyFlags(row.raw_text).length) { hold('content_needs_review'); continue }
    }
    const source = await probeListing(row.canonical_url, fetcher, row.raw_text)
    if (source.blocked) { hold('source_access_blocked'); stopped = true; break }
    if (source.retry) { hold('source_unavailable'); continue }
    if (!source.verifiedRental) { hold(source.reason ?? 'rental_unconfirmed'); continue }
    if (row.review_removal === true) {
      if (await rpc('ingest_clear_nobroker_removal', { p_item: row.id, p_source_url: row.canonical_url }) === true) cleared++
      else hold('request_changed')
      continue
    }
    const postedAt = row.date_from_connector === true ? row.posted_at : source.postedAt
    if (!postedAt) { hold('posted_date_unconfirmed'); continue }
    const result = await checkListingText(row.raw_text, key, fetcher)
    if (result.retry) { hold('moderation_unavailable'); stopped = true; break }
    if (result.reason) { hold(result.reason); continue }
    const publication = await rpc('ingest_publish_rechecked', { p_item: row.id, p_seen_posted_at: postedAt })
    if (isRecord(publication) && publication.state === 'approved') published++
    else hold('publication_gate')
  }
  return { checked, published, cleared, held, stopped, next: !stopped && rows.length === 8 ? cursor : null }
}

export async function runLiveListingChecks(rpc: Rpc, backend: string, key: string, fetcher: typeof fetch) {
  const rows = await rpc('claim_live_listing_checks', { p_limit: 12 })
  if (!Array.isArray(rows) || !rows.every(isRecord)) throw new Error('Invalid daily scan batch')
  const summary = { checked: 0, flagged: 0, retry: 0, errors: 0 }
  const unavailableHosts = new Set<string>()
  for (const row of rows) {
    try {
      const text = [row.title, row.raw_text].filter(value => typeof value === 'string').join('\n')
      const textCheck = await checkListingText(text, key, fetcher)
      let reason: Signal | null = textCheck.reason
      let retry = textCheck.retry
      let destination: string | null = null
      if (!reason && Array.isArray(row.flags) && row.flags.some(flag => ['scam','discriminatory','nsfw_candidate'].includes(String(flag)))) {
        reason = row.flags.includes('nsfw_candidate') ? 'nsfw_candidate' : 'suspicious_content'
      }
      if (!reason && typeof row.source_url === 'string') {
        const host = sourceUrl(row.source_url)?.hostname
        if (host && !unavailableHosts.has(host)) {
          const result = await probeListing(row.source_url, fetcher, typeof row.raw_text === 'string' ? row.raw_text : '')
          reason = result.reason
          retry ||= result.retry
          destination = result.destination
          if (result.retry) unavailableHosts.add(host)
        } else if (host) retry = true
      }
      if (!reason && row.duplicate_source === true) reason = 'duplicate_source'
      if (!reason && typeof row.monthly_rent === 'number' && (row.monthly_rent < 1000 || row.monthly_rent > 500000)) reason = 'unusual_rent'

      for (const photo of Array.isArray(row.photos) ? row.photos.slice(0, 4) : []) {
        if (reason === 'nsfw_candidate') break
        if (typeof photo !== 'string' || !/^[a-z0-9_-]+\/[a-z0-9_./-]+\.(?:webp|jpg|jpeg|png)$/i.test(photo) || photo.includes('..')) continue
        try {
          const photoUrl = r2PhotoURL(photo) ?? backend + '/storage/v1/object/public/tenant-listing-photos/' + photo
          const response = await fetcher(photoUrl, {
            redirect: 'error', signal: AbortSignal.timeout(5_000),
          })
          const mime = response.headers.get('content-type')?.split(';')[0]
          if (!response.ok || !mime || !['image/jpeg','image/webp','image/png'].includes(mime)) {
            await response.body?.cancel()
            retry = true
            continue
          }
          const media = await readBounded(response, 850_000)
          if (!media || media.truncated) { retry = true; continue }
          const result = await moderateImage(media.bytes, mime, key, fetcher)
          if (result.flaggedCategories.includes('moderation_unavailable')) retry = true
          else if (!result.safe) {
            reason = result.flaggedCategories.some(category => category.startsWith('sexual')) ? 'nsfw_candidate' : 'suspicious_content'
          }
        } catch { retry = true }
      }
      if (await rpc('finish_live_listing_check', {
        p_listing: row.id, p_lease: row.lease, p_reason: reason, p_destination: destination, p_retry: retry,
      }) !== true) throw new Error('Daily scan lease expired')
      summary.checked++
      if (reason) summary.flagged++
      if (retry) summary.retry++
    } catch { summary.errors++ }
  }
  return summary
}
