// Local public channel ingestion. Use --login once, then --dry-run before a write run.
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium, type Page } from '@playwright/test'
import {
  bhkFromText, extractIndianPhones, hmacHex, isRentalRelevant, matchLocality, normText,
  redactPhones, safetyFlags, sha256Hex, type Locality,
} from '../supabase/functions/_shared/ingest/normalize.ts'

const args = process.argv.slice(2)
const option = (name: string) => args.find(arg => arg.startsWith(name + '='))?.slice(name.length + 1)
const login = args.includes('--login')
const dryRun = args.includes('--dry-run')
const home = join(homedir(), '.gharjanahai')
const profile = option('--profile') || process.env.WA_PROFILE_DIR || join(home, 'wa-profile')
const channelsFile = option('--channels-file') || join(home, 'wa-channels.txt')
const limitArg = option('--limit') ?? '15'
const limit = Math.min(30, Number(limitArg))
const web = 'https://web.whatsapp.com'
const publicOrigin = 'https://whatsapp.com'
const channelPattern = /^\/channel\/([a-z0-9_-]+)\/?$/i
const posts = '#main [data-id*="@newsletter"], [data-testid="conversation-panel-messages"] [data-id*="@newsletter"], [data-testid="newsletter-message"]'
const shell = '#pane-side, [data-testid="chat-list"], [data-testid="newsletter-tab-drawer"], [data-testid="conversation-panel-messages"]'
const qr = 'canvas[aria-label*="QR" i], [data-ref] canvas, [data-testid="qrcode"]'
const jitter = (min: number, max: number) => sleep(min + Math.random() * (max - min))
const maxBytes = 380_000
const maxPhotos = 3
const bucket = 'tenant-listing-photos'
const dateInPune = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })

type Post = { text: string; timestamp: string | null; msgId: string | null; photos: string[] }
type Candidate = { id: string; source_url: string }

async function channelIds() {
  const lines = (await readFile(channelsFile, 'utf8')).split(/\r?\n/)
  const ids = new Set<string>()
  for (const [index, line] of lines.entries()) {
    const value = line.trim()
    if (!value || value.startsWith('#')) continue
    const url = URL.canParse(value) ? new URL(value) : null
    const id = url && [publicOrigin, 'https://www.whatsapp.com'].includes(url.origin) &&
      !url.username && !url.password && channelPattern.exec(url.pathname)?.[1]
    if (!id || id.length > 100) throw new Error('Invalid public channel URL on line ' + (index + 1))
    ids.add(id)
  }
  if (!ids.size) throw new Error('No public channel URLs found in ' + channelsFile)
  return [...ids]
}

function query<T>(sql: string): T[] {
  const output = execFileSync(process.execPath, [
    resolve('node_modules/supabase/dist/supabase.js'),
    'db', 'query', '--remote', '--read-only', '--output-format', 'json', sql,
  ], { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] })
  return (JSON.parse(output.slice(output.indexOf('{'))) as { rows: T[] }).rows
}

function config() {
  const url = (process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? '').replace(/\/$/, '')
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  const headers = { apikey: key, ...(!key.startsWith('sb_secret_') && { Authorization: 'Bearer ' + key }) }
  const json = { ...headers, 'Content-Type': 'application/json' }
  const storage = url + '/storage/v1/object/' + bucket

  async function rpc<T>(name: string, params: object = {}): Promise<T> {
    const response = await fetch(url + '/rest/v1/rpc/' + name, {
      method: 'POST', headers: json, body: JSON.stringify(params),
      signal: AbortSignal.timeout(20_000), redirect: 'error',
    })
    if (!response.ok) throw new Error(name + ' failed with HTTP ' + response.status)
    return response.json() as Promise<T>
  }

  async function attach(listing: string, canonical: string, photos: string[]) {
    const keys: string[] = []
    const gallery = []
    const hashes = new Set<string>()
    let attachmentPending = false
    try {
      for (const encoded of photos.slice(0, maxPhotos)) {
        const bytes = Buffer.from(encoded, 'base64')
        if (!bytes.length || bytes.length > maxBytes) continue
        const hash = createHash('sha256').update(bytes).digest('hex')
        if (hashes.has(hash)) continue
        hashes.add(hash)
        const path = listing + '/' + randomUUID()
        const ext = '.jpg'
        for (const variant of ['thumb', 'detail']) {
          const objectKey = path + '/' + variant + '-' + hash + ext
          keys.push(objectKey)
          const response = await fetch(storage + '/' + objectKey, {
            method: 'POST', headers: { ...headers, 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=2592000' },
            body: bytes, signal: AbortSignal.timeout(15_000), redirect: 'error',
          })
          if (!response.ok) throw new Error('Photo upload failed with HTTP ' + response.status)
        }
        gallery.push({ path, hash, ext })
      }
      if (!gallery.length) return false
      attachmentPending = true
      const result = await rpc<{ attached: boolean }>('attach_ingested_photo', {
        p_listing: listing, p_canonical_url: canonical, p_source_origin: 'wa_channel', p_photos: gallery,
      })
      if (result.attached === true) return true
      attachmentPending = false
      return false
    } finally {
      // An interrupted attach request may have committed. Keep its objects intact in that case.
      if (!attachmentPending && keys.length) {
        await fetch(storage, {
          method: 'DELETE', headers: json, body: JSON.stringify({ prefixes: keys }),
          signal: AbortSignal.timeout(15_000), redirect: 'error',
        }).catch(() => {})
      }
    }
  }
  return { rpc, attach }
}

async function guard(page: Page, allowed: (url: URL) => boolean, qrAllowed = false) {
  if (!allowed(new URL(page.url()))) throw new Error('Unexpected redirect to ' + new URL(page.url()).origin + new URL(page.url()).pathname)
  const visible = (selector: string) => page.locator(selector).filter({ visible: true }).first().isVisible()
  const warning = page.getByText(/verify (?:that )?you are (?:a )?human|captcha|too many requests|access denied|account (?:is |has been )?(?:restricted|blocked|banned|suspended)|unusual activity|can no longer use|official app to log in|request (?:was )?blocked/i)
  if (await visible('iframe[src*="captcha"]:not([src*="size=invisible"]), iframe[src*="challenge"]') ||
    await warning.filter({ visible: true }).first().isVisible()) throw new Error('Access or account warning displayed. Sync stopped.')
  const phoneLogin = page.getByText(/link with phone number|log in with phone number/i).filter({ visible: true }).first()
  if (!qrAllowed && (await visible(qr) || await phoneLogin.isVisible())) {
    throw new Error('The local profile needs login. Run this script with --login.')
  }
  if (qrAllowed && (await visible('input[type="tel"], input[autocomplete="tel"]') ||
    await page.getByRole('heading', { name: /enter (?:your )?phone number|link with phone number/i }).first().isVisible())) {
    throw new Error('Phone-number login screen displayed. Use QR login.')
  }
}

async function navigate(page: Page, url: string) {
  const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 })
  if (response && response.status() >= 400) throw new Error('Channel access stopped with HTTP ' + response.status())
}

async function openChannel(page: Page, id: string) {
  const pathname = '/channel/' + id
  const allowedWeb = (url: URL) => url.origin === web && [pathname, pathname + '/', '/'].includes(url.pathname)
  const allowedLanding = (url: URL) => [publicOrigin, 'https://www.whatsapp.com'].includes(url.origin) &&
    [pathname, pathname + '/'].includes(url.pathname)
  await navigate(page, web + pathname)
  const ready = async (timeout: number) => {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      await guard(page, allowedWeb)
      const onChannelRoute = new URL(page.url()).pathname !== '/'
      const matchingLink = page.locator('#main a[href], [data-testid="conversation-panel-messages"] a[href]')
        .filter({ visible: true })
      const channelIdentified = onChannelRoute || await matchingLink.evaluateAll((links, expected) =>
        links.some(link => {
          const url = new URL((link as HTMLAnchorElement).href)
          return ['https://whatsapp.com', 'https://www.whatsapp.com', 'https://web.whatsapp.com'].includes(url.origin) &&
            (url.pathname === expected || url.pathname.startsWith(expected + '/'))
        }), pathname)
      if (channelIdentified && await page.locator(posts).filter({ visible: true }).first().isVisible()) return true
      await sleep(750)
    }
    return false
  }
  if (!allowedLanding(new URL(page.url()))) {
    if (await ready(12_000)) return allowedWeb
    await jitter(4000, 9000)
    await navigate(page, publicOrigin + pathname)
  }
  await guard(page, allowedLanding)
  const link = page.getByRole('link', { name: /view channel|open channel/i }).filter({ visible: true }).first()
  await link.waitFor({ timeout: 10_000 })
  const href = await link.getAttribute('href')
  const target = href ? new URL(href, page.url()) : null
  if (!target || target.origin !== web || ![pathname, pathname + '/'].includes(target.pathname)) {
    throw new Error('Unexpected channel landing link for ' + id)
  }
  await navigate(page, target.href)
  if (!await ready(20_000)) throw new Error('Channel post view did not load for ' + id)
  return allowedWeb
}

async function capture(card: ReturnType<Page['locator']>, id: string): Promise<Post> {
  return card.evaluate(async (element, { id, maxBytes, maxPhotos }) => {
    const el = element as HTMLElement
    const text = Array.from(el.querySelectorAll<HTMLElement>(
      '[data-testid="selectable-text"], .selectable-text, [data-testid$="-caption"]',
    )).filter(node => !node.closest('[data-testid="quoted-message"]') &&
      !node.querySelector('[data-testid="selectable-text"], .selectable-text')).map(node => node.innerText.trim())
    const body = [...new Set(text.filter(Boolean))].join('\n') || (el.querySelector<HTMLElement>(
      '.copyable-text[data-pre-plain-text]',
    )?.innerText ?? '')
    const timestamp = el.querySelector('time[datetime]')?.getAttribute('datetime') ??
      el.closest('[data-timestamp]')?.getAttribute('data-timestamp') ??
      el.querySelector('[data-timestamp]')?.getAttribute('data-timestamp') ??
      el.querySelector('[data-pre-plain-text]')?.getAttribute('data-pre-plain-text') ?? null
    const msgId = [...el.querySelectorAll<HTMLAnchorElement>('a[href]')].map(anchor => {
      const url = new URL(anchor.href)
      if (!['https://whatsapp.com', 'https://www.whatsapp.com', 'https://web.whatsapp.com'].includes(url.origin)) return null
      const parts = url.pathname.split('/').filter(Boolean)
      return parts.length === 3 && parts[0] === 'channel' && parts[1] === id && /^\d+$/.test(parts[2] ?? '')
        ? parts[2] : null
    }).find(Boolean) ?? null

    const photos: string[] = []
    const sources = new Set<string>()
    for (const img of el.querySelectorAll('img')) {
      if (photos.length >= maxPhotos) break
      if (img.closest('[data-testid="quoted-message"], [data-testid*="link-preview"], [data-testid*="avatar"], [data-testid*="sticker"]')) continue
      const box = img.getBoundingClientRect()
      if (!img.complete || img.naturalWidth < 200 || img.naturalHeight < 160 ||
        box.width < 80 || box.height < 80 || img.checkVisibility?.() === false || sources.has(img.currentSrc)) continue
      sources.add(img.currentSrc)
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight))
      canvas.width = Math.round(img.naturalWidth * scale)
      canvas.height = Math.round(img.naturalHeight * scale)
      try {
        const ctx = canvas.getContext('2d')
        if (!ctx) continue
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        for (const quality of [0.8, 0.6, 0.4]) {
          const image = canvas.toDataURL('image/jpeg', quality).split(',')[1]
          if (image && Math.floor(image.length * 3 / 4) <= maxBytes) {
            photos.push(image)
            break
          }
        }
      } catch {
        // The page may display cross-origin media without allowing byte access.
      }
    }
    const serverId = el.getAttribute('data-server-id')
    return { text: body.trim().slice(0, 12_000), timestamp, msgId: msgId ?? (
      serverId && /^\d+$/.test(serverId) ? serverId : null
    ), photos }
  }, { id, maxBytes, maxPhotos })
}

function postedAt(value: string | null) {
  if (value && /^\d{10}(?:\d{3})?$/.test(value)) {
    return new Date(Number(value) * (value.length === 10 ? 1000 : 1)).toISOString()
  }
  if (value && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value) && Number.isFinite(Date.parse(value))) {
    return new Date(value).toISOString()
  }
  // A browser using en-GB can expose message metadata such as [15:08, 20/12/2026].
  const local = value?.match(/^\[(\d{1,2}):(\d{2})(?:\s*(AM|PM))?,\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\]/i)
  if (local) {
    const [, hours, minutes, period, day, month, year] = local
    const hour = period ? Number(hours) % 12 + (period.toUpperCase() === 'PM' ? 12 : 0) : Number(hours)
    const date = new Date(Number(year), Number(month) - 1, Number(day), hour, Number(minutes))
    if (date.getDate() === Number(day) && date.getHours() === hour && Number(minutes) < 60) return date.toISOString()
  }
  return new Date().toISOString()
}

function amount(text: string, label: string) {
  const match = new RegExp('\\b' + label + '(?:[ \\t]+(?:is|amount))?[ \\t]*[:=â€“â€”-]?[ \\t]*(?:\\u20b9|rs\\.?|inr)?[ \\t]*([\\d,]+(?:\\.\\d+)?)[ \\t]*(k|lakh)?\\b(?![.,]\\d)', 'i').exec(text)
  if (!match?.[1] || /^[ \t]*months?\b/i.test(text.slice(match.index + match[0].length))) return null
  const value = Math.round(Number(match[1].replaceAll(',', '')) *
    (match[2]?.toLowerCase() === 'k' ? 1_000 : match[2]?.toLowerCase() === 'lakh' ? 100_000 : 1))
  return value >= 0 && value <= 999_999_999 ? value : null
}

function charge(type: 'rent' | 'deposit', value: number | null) {
  return {
    type, state: value === null ? 'unknown' : value === 0 ? 'zero' : 'amount',
    amount_inr: value || null, due: type === 'rent' ? 'monthly' : 'signing',
    multiplier_months: null, multiplier_basis: null, first_payment_at_signing: null,
  }
}

function parse(text: string, localities: Locality[]) {
  const bhk = bhkFromText(text)
  const category = /\b(?:pg|paying guest)\b/i.test(text) ? 'pg'
    : /\b(?:single room|private room|shared room|room\s*mate|flat\s*mate|room for rent|one room|bed space)\b/i.test(text) ? 'room'
    : bhk !== null || /\b(?:flat|apartment)\b/i.test(text) ? 'flat'
    : /\b(?:room|bedroom)\b/i.test(text) ? 'room' : null
  const rent = amount(text, '(?:(?:monthly|per person|per bed)\\s+)?rent')
  const deposit = /\b(?:no|zero)\s+(?:security\s+)?deposit\b/i.test(text) ? 0 : amount(text, '(?:security\\s+)?deposit')
  const female = /\b(?:female|women|girls?)\b/i.test(text)
  const male = /\b(?:male|men|boys?)\b/i.test(text)
  const gender = female && male ? 'any' : female ? 'female' : male ? 'male' : null
  const furnishing = /\bsemi[\s-]*furnished\b/i.test(text) ? 'semi_furnished'
    : /\b(?:unfurnished|not furnished|non[\s-]*furnished)\b/i.test(text) ? 'unfurnished'
    : /\bfurnished\b/i.test(text) ? 'furnished' : null
  const wanted = /\b(?:looking for|seeking|need|wanted|required)\s+(?:(?:an?|shared|single|private|furnished|unfurnished)\s+)*(?:[0-9]+\s*bhk|flat\b(?!\s*mate)|room\b(?!\s*mate)|pg\b|apartment\b|accommodation\b)/i.test(text)
  const rentBasis = /\bper\s*(?:bed|person|head)\b/i.test(text) ? 'bed' : category === 'pg' ? null : category
  return { category, rent, deposit, bhk, locality: matchLocality(text, localities), gender, furnishing, wanted, rentBasis }
}

async function ingestPost(
  post: Post, id: string, client: ReturnType<typeof config>, sourceId: string | undefined,
  localities: Locality[], candidates: Map<string, string>, seen: Set<string>,
) {
  const rawText = redactPhones(post.text)
  const normalized = normText(post.text)
  if (!normalized && !post.msgId) return false
  const textHash = normalized ? await sha256Hex(normalized) : null
  const externalId = id + ':' + (post.msgId ?? textHash?.slice(0, 16))
  if (seen.has(externalId)) return false
  seen.add(externalId)
  const canonical = publicOrigin + '/channel/' + id + (post.msgId ? '/' + post.msgId : '')
  const timestamp = postedAt(post.timestamp)
  const { category, rent, deposit, bhk, locality, gender, furnishing, wanted, rentBasis } = parse(rawText, localities)
  const relevant = isRentalRelevant(post.text)
  console.log(JSON.stringify({
    external_id: externalId, permalink: canonical, posted_at: timestamp, text: rawText,
    locality: locality?.name ?? null, category, rent, deposit, gender, furnishing, images: post.photos.length,
    relevant, wanted,
  }))
  if (!client || !sourceId) return true

  const listing = post.msgId ? candidates.get(canonical) : undefined
  if (listing && post.photos.length) {
    if (await client.attach(listing, canonical, post.photos)) {
      candidates.delete(canonical)
      console.log('Attached channel photos to listing ' + listing)
    }
  }

  const pepper = process.env.INGEST_PHONE_PEPPER
  const phones = pepper ? await Promise.all(extractIndianPhones(post.text).map(phone => hmacHex(phone, pepper))) : []
  const check = await client.rpc<{ duplicate: boolean; reason: string | null; phone_clusters_30d: number }>('ingest_check_item', {
    p_source_id: sourceId, p_external_id: externalId, p_canonical_url: canonical,
    p_text_hash: textHash, p_norm_text: normalized, p_phone_hashes: phones,
  })
  if (check.duplicate && check.reason === 'external_id') return true
  const flags = safetyFlags(post.text, check.phone_clusters_30d)
  if (!locality && relevant && !wanted) flags.push('locality_unmatched')
  if (!category && relevant && !wanted) flags.push('category_unknown')
  const stage = check.duplicate ? 'duplicate' : !relevant ? 'skipped_prefilter' : wanted ? 'rejected_intent'
    : locality && category ? 'queued' : 'extracted'
  const charges = [charge('rent', rent), ...(deposit === null ? [] : [charge('deposit', deposit)])]
  const point = locality ? [locality.lng, locality.lat] : null
  const precision = point ? 'approx_area' : null
  const preview = stage === 'queued' && locality && category ? {
    title: ({ flat: 'Flat for rent', room: 'Room for rent', pg: 'PG vacancy' }[category]) + ' in ' + locality.name,
    locality_id: locality.id, category, rent_basis: rentBasis, charges, point, precision,
    posted_on: dateInPune.format(new Date(timestamp)), source_url: canonical,
    broker_hint: flags.includes('broker'), bhk, gender, furnishing,
  } : null
  const extraction = ['queued', 'extracted', 'rejected_intent'].includes(stage) ? {
    post_intent: wanted ? 'wanted_seeker' : 'rent_offer', category, rent_basis: rentBasis,
    locality: locality?.name ?? null, charges, bhk, household: { gender, furnishing },
  } : null
  const saved = await client.rpc<{ stage: string }>('ingest_save_item', { p_item: {
    source_id: sourceId, external_id: externalId, canonical_url: canonical, posted_at: timestamp,
    raw_text: rawText, norm_text: normalized, text_hash: textHash, phone_hashes: phones,
    extraction, stage, flags, preview, locality_id: locality?.id ?? null, category, rent_inr: rent, bhk,
    point, precision, would_auto_publish: false,
  } })
  console.log(externalId + ' saved as ' + saved.stage)
  return true
}

async function scrollOlder(page: Page) {
  const first = page.locator(posts).first()
  if (!await first.count()) return false
  return first.evaluate(card => {
    for (let pane = card.parentElement; pane && pane !== document.body; pane = pane.parentElement) {
      if (!/(auto|scroll)/.test(getComputedStyle(pane).overflowY) || pane.scrollHeight <= pane.clientHeight) continue
      pane.scrollBy({ top: -Math.min(380, pane.clientHeight / 2), behavior: 'smooth' })
      return true
    }
    return false
  })
}

async function runLogin(page: Page) {
  const allowed = (url: URL) => url.origin === web && url.pathname === '/'
  await navigate(page, web)
  console.log('Scan the QR code in the browser to link this local profile. Waiting up to 3 minutes.')
  const end = Date.now() + 180_000
  while (Date.now() < end) {
    await guard(page, allowed, true)
    if (await page.locator(shell).filter({ visible: true }).first().isVisible() &&
      !await page.locator(qr).filter({ visible: true }).first().isVisible()) {
      await sleep(5000)
      await guard(page, allowed)
      console.log('Local profile is ready.')
      return
    }
    await sleep(1000)
  }
  throw new Error('QR login timed out after 3 minutes.')
}

async function main() {
  if (!/^\d+$/.test(limitArg) || limit < 1) throw new Error('--limit must be a positive integer (maximum 30)')
  const ids = login ? [] : await channelIds()
  const readClient = login ? null : config()
  const client = dryRun ? null : readClient
  if (!login && !dryRun && !client) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, or pass --dry-run.')
  const localities = login ? [] : readClient ? await readClient.rpc<Locality[]>('ingest_localities') : query<Locality>(
    "select l.id, l.name, l.aliases, extensions.st_x(l.representative_point) lng, extensions.st_y(l.representative_point) lat " +
    "from private.localities l join private.cities c on c.id = l.city_id where c.slug = 'pune' and l.representative_point is not null order by l.name",
  )
  const sourceId = client ? query<{ id: string }>(
    "select id from private.ingest_sources where kind = 'wa_export' and handle = 'wa_channel_pune'",
  )[0]?.id : undefined
  if (client && !sourceId) throw new Error('Channel sync source is missing. Apply the migration to the linked project first.')
  const candidates = new Map((client ? query<Candidate>([
    "select distinct on (cp.source_url) l.id, cp.source_url from private.listings l",
    "join private.contact_paths cp on cp.listing_id = l.id",
    "join private.localities loc on loc.id = l.locality_id join private.cities c on c.id = loc.city_id and c.slug = 'pune'",
    "where cp.source_url ~ '^https://(www[.])?whatsapp[.]com/channel/[A-Za-z0-9_-]+/[0-9]+/?$'",
    "and l.state = 'published' and not l.is_demo and (l.expires_at is null or l.expires_at > now())",
    "and not exists (select 1 from private.room_photos p where p.listing_id = l.id and p.state = 'attached')",
    "order by cp.source_url, l.posted_at desc, l.id",
  ].join('\n')) : []).map(row => [row.source_url.replace('https://www.', 'https://').replace(/\/$/, ''), row.id]))

  const context = await chromium.launchPersistentContext(profile, {
    headless: !login && !args.includes('--headed'), locale: 'en-GB',
  })
  try {
    const page = context.pages()[0] ?? await context.newPage()
    if (login) return await runLogin(page)
    if (dryRun) console.log('Dry run. Supabase writes are disabled.')
    for (const id of ids) {
      await jitter(4000, 9000)
      const allowed = await openChannel(page, id)
      const seen = new Set<string>()
      const inspected = new Set<string>()
      let count = 0
      for (let step = 0; step <= 3 && count < limit; step++) {
        const cards = page.locator(posts).filter({ visible: true })
        for (const card of (await cards.all()).reverse()) {
          const key = await card.evaluate(el => el.getAttribute('data-id') ?? el.innerHTML)
          if (inspected.has(key)) continue
          if (count > 0) await jitter(1500, 3000)
          await guard(page, allowed)
          const post = await capture(card, id)
          await guard(page, allowed)
          inspected.add(key)
          count++
          await ingestPost(post, id, client, sourceId, localities, candidates, seen)
          if (count >= limit) break
        }
        if (step === 3 || count >= limit) break
        await guard(page, allowed)
        if (!await scrollOlder(page)) break
        await jitter(2000, 5000)
      }
      await guard(page, allowed)
      console.log('Inspected ' + count + ' recent post(s) in channel ' + id)
    }
  } finally {
    await context.close()
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
