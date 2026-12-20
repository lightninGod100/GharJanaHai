// Backfill real room photos for live Pune Reddit and MagicBricks listings that have no attached photo.
//
//   node --experimental-strip-types scripts/sync-reddit-photos.ts --dry-run --limit=3
//   node --experimental-strip-types scripts/sync-reddit-photos.ts --dry-run --source=magicbricks --limit=3
//   node --experimental-strip-types scripts/sync-reddit-photos.ts --check-magicbricks-availability --limit=50
//   node --experimental-strip-types scripts/sync-reddit-photos.ts --report-magicbricks-review --limit=100
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node --experimental-strip-types scripts/sync-reddit-photos.ts --limit=20
//
// Candidates are read through the linked Supabase CLI (read-only). Writes reuse the enrich-photos
// pipeline exactly: bucket `tenant-listing-photos`, keys `<listing>/<uuid>/{thumb,detail}-<sha256>.<ext>`,
// then `public.attach_ingested_photo` (source_origin 'reddit' | 'magicbricks', state 'attached', moderation 'approved').
// --source=all|reddit|magicbricks (default all); with `all`, --limit is shared (each source gets at least half).
// MagicBricks requires the same final detail-page ID and an exact property ID prefix on every image.
//
// Safety: on any CAPTCHA, human-verification, login wall or block page the run stops immediately.
// It never tries to solve or bypass an anti-bot challenge.
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { chromium, type Browser, type Page } from '@playwright/test'
import { isMagicBricksPropertyPhoto, magicBricksPropertyId } from '../supabase/functions/_shared/ingest/magicbricks.ts'

type Source = 'reddit' | 'magicbricks'
type Candidate = { id: string; source_url: string; source: Source }
type Photo = { bytes: Uint8Array<ArrayBuffer>; mime: 'image/jpeg' | 'image/webp'; url: string }

const args = process.argv.slice(2)
const reportReview = args.includes('--report-magicbricks-review')
const checkAvailability = reportReview || args.includes('--check-magicbricks-availability')
const dryRun = checkAvailability || args.includes('--dry-run')
const headed = args.includes('--headed')
const limitArg = args.find(arg => arg.startsWith('--limit='))?.split('=')[1]
const limit = Math.min(100, Math.max(1, Number.parseInt(limitArg ?? '20', 10) || 20))
const requestedSource = args.find(arg => arg.startsWith('--source='))?.split('=')[1]
if (checkAvailability && requestedSource && requestedSource !== 'magicbricks') {
  throw new Error('--check-magicbricks-availability only supports --source=magicbricks')
}
const sourceArg = requestedSource ?? (checkAvailability ? 'magicbricks' : 'all')
if (!['all', 'reddit', 'magicbricks'].includes(sourceArg)) throw new Error('--source must be all, reddit or magicbricks')
const sources = (sourceArg === 'all' ? ['reddit', 'magicbricks'] : [sourceArg]) as Source[]

const bucket = 'tenant-listing-photos'
const maxBytes = 380_000 // bucket file_size_limit is 400 kB; same cap as enrich-photos
const maxPhotos = 3
const qualityScore = 3
const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const blockPatterns = [
  /verify (?:that )?you(?:'|’)?re? (?:a )?human/i, /are you a robot/i, /captcha/i,
  /whoa there,? pardner/i, /you(?:'|’)ve been blocked/i, /blocked by network security/i,
  /prove your humanity/i, /unusual (?:traffic|activity)/i, /log in to (?:continue|view)/i,
  /sign in to (?:continue|view)/i, /too many requests/i, /access denied/i, /request (?:was )?blocked/i,
]
const sourceUrlPatterns: Record<Source, string> = {
  reddit: '^https://(www\\.|old\\.|new\\.)?reddit\\.com/r/[a-z0-9_]+/comments/[a-z0-9]+',
  magicbricks: '^https://([a-z0-9-]+\\.)*magicbricks\\.com/propertyDetails/',
}
const hostPatterns: Record<Source, RegExp> = { reddit: /(^|\.)reddit\.com$/, magicbricks: /(^|\.)magicbricks\.com$/ }
const sourceNames: Record<Source, string> = { reddit: 'Reddit', magicbricks: 'MagicBricks' }
const junkPattern = /avatar|award|snoo|icon|emoji|communityIcon|styles\.redditmedia|\/static\/|banner|flair/i

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))
const politeDelay = () => sleep(1500 + Math.random() * 1000)

class BlockedError extends Error {}

function query<T>(sql: string): T[] {
  const cli = resolve('node_modules/supabase/dist/supabase.js')
  const output = execFileSync(process.execPath, [cli, 'db', 'query', '--remote', '--read-only', '--output-format', 'json', sql], {
    encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'],
  })
  // Scheduled and interactive CLI runs can return a bare array or a rows envelope.
  const payload: unknown = JSON.parse(output)
  if (Array.isArray(payload)) return payload as T[]
  if (payload && typeof payload === 'object' && 'rows' in payload && Array.isArray(payload.rows)) {
    return payload.rows as T[]
  }
  throw new Error('Supabase CLI did not return query rows.')
}

const livePune = (source: Source, extra = '') => `
  select distinct on (l.id) l.id, cp.source_url, l.posted_at
  from private.listings l
  join private.contact_paths cp on cp.listing_id = l.id
  join private.localities loc on loc.id = l.locality_id
  join private.cities c on c.id = loc.city_id and c.slug = 'pune'
  where cp.source_url ~* '${sourceUrlPatterns[source]}'
    and l.state = 'published' and not l.is_demo
    ${reportReview ? 'and not l.is_test and cp.revoked_at is null and cp.verified_at is not null' : ''}
    and (l.expires_at is null or l.expires_at > now())
    ${checkAvailability ? '' : "and not exists (select 1 from private.room_photos p where p.listing_id = l.id and p.state = 'attached')"}
    ${extra}
  order by l.id, cp.source_url`

function candidatesFor(source: Source): Candidate[] {
  return query<Omit<Candidate, 'source'>>(`select id, source_url from (${livePune(source)}) s order by posted_at desc, id limit ${limit}`)
    .map(row => ({ ...row, source }))
}

// One source gets the whole limit; with both, each gets at least half and unused slots flow to the other.
function candidates(): Candidate[] {
  if (sources.length === 1) return candidatesFor(sources[0]!)
  const reddit = candidatesFor('reddit')
  const magicbricks = candidatesFor('magicbricks')
  const redditTake = Math.min(reddit.length, Math.max(Math.ceil(limit / 2), limit - magicbricks.length))
  return [...reddit.slice(0, redditTake), ...magicbricks.slice(0, limit - redditTake)]
}

function stillNeedsPhoto(item: Candidate) {
  if (!uuidPattern.test(item.id)) return false
  return query<{ id: string }>(livePune(item.source, `and l.id = '${item.id}'`)).length > 0
}

async function assertNotBlocked(page: Page, status: number | undefined, source: Source) {
  const host = new URL(page.url()).hostname
  const title = await page.title().catch(() => '')
  const text = await page.locator('body').innerText({ timeout: 5_000 }).catch(() => '')
  // Reddit embeds a hidden size=invisible reCAPTCHA for its login modal on every page; only a visible challenge counts.
  const captchaFrame = await page.locator('iframe[src*="captcha"]:not([src*="size=invisible"]), iframe[src*="challenge"], #px-captcha')
    .filter({ visible: true }).count()
  const loginRedirect = /\/login|\/account\/login/.test(new URL(page.url()).pathname)
  const reason = status === 403 || status === 429 ? 'HTTP ' + status
    : !hostPatterns[source].test(host) ? 'redirected to ' + host
    : loginRedirect ? 'login wall'
    : captchaFrame ? 'captcha frame'
    : blockPatterns.find(pattern => pattern.test(title) || pattern.test(text.slice(0, 4000)))?.source
  if (reason) throw new BlockedError(reason)
}

// Groups i.redd.it / preview.redd.it variants by image id; returns per image the variant URLs, largest first.
function groupPhotos(urls: string[]) {
  const groups = new Map<string, { url: string; width: number }[]>()
  for (const raw of urls) {
    const url = URL.canParse(raw.replaceAll('&amp;', '&')) ? new URL(raw.replaceAll('&amp;', '&')) : null
    if (!url || url.protocol !== 'https:' || !['i.redd.it', 'preview.redd.it'].includes(url.hostname)) continue
    if (junkPattern.test(url.pathname)) continue
    const file = url.pathname.split('/').pop() ?? ''
    if (!/\.(jpe?g|png|webp)$/i.test(file)) continue
    const id = (file.split('-v0-').pop() ?? file).replace(/\.\w+$/, '')
    const width = url.hostname === 'i.redd.it' ? 99_999 : Number(url.searchParams.get('width')) || 5_000
    const list = groups.get(id) ?? []
    if (!list.some(item => item.url === url.href)) list.push({ url: url.href, width })
    groups.set(id, list)
  }
  return [...groups.values()].slice(0, maxPhotos).map(list => list.sort((a, b) => b.width - a.width).map(item => item.url))
}

async function extractPhotoUrls(page: Page) {
  const urls = await page.evaluate(() => {
    const root = document.querySelector('shreddit-post') ?? document.querySelector('[data-testid="post-container"]')
      ?? document.querySelector('main') ?? document.body
    const found: string[] = []
    const scopes = [root, ...Array.from(root.querySelectorAll('*')).map(el => el.shadowRoot).filter(Boolean)] as ParentNode[]
    for (const scope of scopes) {
      for (const img of Array.from(scope.querySelectorAll('img'))) {
        if (img.closest('faceplate-tracker[noun="user_hovercard"], [slot="credit-bar"], shreddit-comment')) continue
        if (img.naturalWidth && img.naturalWidth < 200) continue
        if (img.src) found.push(img.src)
        for (const part of (img.getAttribute('srcset') ?? '').split(',')) found.push(part.trim().split(/\s+/)[0] ?? '')
      }
      for (const link of Array.from(scope.querySelectorAll('a[href]'))) found.push((link as HTMLAnchorElement).href)
    }
    const content = root.getAttribute('content-href')
    if (content) found.push(content)
    return found
  })
  return groupPhotos(urls)
}

const magicbricksSizeRank = ['Photo_h470_w1080', 'Photo_h600_w900', 'Photo_h300_w450', 'Photo_h310_w462']

// Groups img.staticmb.com property photo variants by image file id; returns per image the variant URLs, preferred first.
function groupMagicbricksPhotos(urls: string[], propertyId: string) {
  const groups = new Map<string, Set<string>>()
  for (const raw of urls) {
    const value = raw.replaceAll('&amp;', '&')
    if (!isMagicBricksPropertyPhoto(value, propertyId)) continue
    const url = new URL(value)
    const file = url.pathname.split('/').pop() ?? ''
    const id = file.replace(/_\d+_\d+\.\w+$/, '')
    const variants = groups.get(id) ?? new Set<string>()
    variants.add(url.href)
    // Galleries often render 180x240 / 300x450 crops, some under 6 kB; the same file is served at every size, so try
    // the larger renditions too (largest first, falling back to smaller ones if over the byte cap).
    const size = /\/Photo_h(\d+)_w(\d+)\/(.+)_\1_\2(\.\w+)$/.exec(url.pathname)
    if (size) {
      for (const [h, w] of [[470, 1080], [600, 900], [300, 450]]) {
        variants.add(url.origin + url.pathname.replace(/\/Photo_h\d+_w\d+\/.+$/, `/Photo_h${h}_w${w}/${size[3]}_${h}_${w}${size[4]}`))
      }
    }
    groups.set(id, variants)
  }
  const rank = (url: string) => {
    const index = magicbricksSizeRank.findIndex(size => url.includes('/' + size + '/'))
    return index < 0 ? magicbricksSizeRank.length : index
  }
  return [...groups.values()].slice(0, maxPhotos).map(set => [...set].sort((a, b) => rank(a) - rank(b)))
}

async function extractMagicbricksPhotoUrls(page: Page, propertyId: string) {
  const { gallery, page: all } = await page.evaluate(() => {
    const collect = (root: Element) => {
      const found: string[] = []
      for (const img of Array.from(root.querySelectorAll('img'))) {
        for (const value of [img.src, img.getAttribute('data-src'), img.getAttribute('data-original')]) if (value) found.push(value)
        for (const part of (img.getAttribute('srcset') ?? '').split(',')) found.push(part.trim().split(/\s+/)[0] ?? '')
      }
      // Lazy-loaded slides keep their URLs in markup (data attributes, inline styles) before they render.
      found.push(...(root.outerHTML.match(/https:\/\/img\.staticmb\.com\/mbphoto\/property\/[^"'\s)\\,]+/g) ?? []))
      return found
    }
    const galleryRoot = document.querySelector('.mb-ldp__dtls__photo')
    return { gallery: galleryRoot ? collect(galleryRoot) : [], page: collect(document.documentElement) }
  })
  return groupMagicbricksPhotos([...gallery, ...all], propertyId)
}

function jpegSize(bytes: Uint8Array, view: DataView) {
  if (view.getUint16(0) !== 0xffd8) return
  let offset = 2
  while (offset < bytes.length && bytes[offset++] === 0xff) {
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker === undefined || marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) return
    const length = view.getUint16(offset)
    if (length < 2 || offset + length > bytes.length) return
    if (marker >= 0xc0 && marker <= 0xc2 && length >= 8) return [view.getUint16(offset + 5), view.getUint16(offset + 3)] as const
    offset += length
  }
}

function webpSize(bytes: Uint8Array, view: DataView) {
  if (view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57454250) return
  const chunkSize = view.getUint32(16, true)
  if (20 + chunkSize > bytes.length) return
  switch (view.getUint32(12)) {
    case 0x56503820:
      if (chunkSize >= 10 && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) {
        return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff] as const
      }
      return
    case 0x5650384c: {
      if (chunkSize < 5 || bytes[20] !== 0x2f) return
      const size = view.getUint32(21, true)
      return [(size & 0x3fff) + 1, ((size >>> 14) & 0x3fff) + 1] as const
    }
    case 0x56503858:
      if (chunkSize >= 10) return [(view.getUint32(23, true) & 0xffffff) + 1, (view.getUint32(26, true) & 0xffffff) + 1] as const
  }
}

// Same acceptance rules as enrich-photos: JPEG/WebP only (bucket rejects PNG), 6 kB–380 kB, room-like aspect.
async function download(url: string, source: Source): Promise<Photo | null> {
  const response = await fetch(url, {
    headers: { 'User-Agent': userAgent, Accept: 'image/webp,image/jpeg,image/*;q=0.8' },
    redirect: 'manual', signal: AbortSignal.timeout(10_000),
  }).catch(() => null)
  if (!response?.ok || !response.body) {
    await response?.body?.cancel()
    return null
  }
  const header = response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase()
  const mime = header === 'image/jpg' ? 'image/jpeg' : header
  if (mime !== 'image/jpeg' && mime !== 'image/webp') {
    await response.body.cancel()
    return null
  }
  const buffer = new Uint8Array(maxBytes)
  const reader = response.body.getReader()
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (length + value.length > maxBytes) {
      await reader.cancel()
      return null
    }
    buffer.set(value, length)
    length += value.length
  }
  if (length < 6000) return null
  const bytes = buffer.slice(0, length)
  const view = new DataView(bytes.buffer)
  const size = mime === 'image/jpeg' ? jpegSize(bytes, view) : webpSize(bytes, view)
  if (!size) return null
  const [width, height] = size
  // MagicBricks preserves portrait proportions even in its 900x600 rendition.
  const minWidth = source === 'magicbricks' ? 260 : 280
  const maxRatio = source === 'magicbricks' ? 2.3 : 2.1
  if (width < minWidth || height < 180 || height / width < 0.4 || height / width > maxRatio) return null
  return { bytes, mime, url }
}

async function firstUsable(variants: string[], source: Source) {
  // Largest variant first; full-size i.redd.it is often over the bucket limit, so fall back to smaller previews.
  for (const url of variants) {
    const photo = await download(url, source)
    if (photo) return photo
  }
  return null
}

function supabaseClient() {
  const url = (process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? '').replace(/\/$/, '')
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  if (!url || !serviceKey) throw new Error('Set SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY, or pass --dry-run.')
  const headers = {
    apikey: serviceKey,
    ...(!serviceKey.startsWith('sb_secret_') && { Authorization: 'Bearer ' + serviceKey }),
  }
  const storageUrl = url + '/storage/v1/object/' + bucket

  async function report(observations: { listing_id: string; reason: string; source_url: string; final_url: string }[]) {
    const response = await fetch(url + '/rest/v1/rpc/record_listing_review_observations', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_observations: observations }), signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) throw new Error('Could not save listing review observations: HTTP ' + response.status)
    return await response.json() as number
  }

  async function attach(listing: string, photo: Photo, source: Source) {
    const hash = createHash('sha256').update(photo.bytes).digest('hex')
    const path = listing + '/' + randomUUID()
    const ext = photo.mime === 'image/webp' ? '.webp' : '.jpg'
    const keys = [path + '/thumb-' + hash + ext, path + '/detail-' + hash + ext]
    try {
      for (const key of keys) {
        const response = await fetch(storageUrl + '/' + key, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': photo.mime, 'Cache-Control': 'public, max-age=2592000', 'x-upsert': 'true' },
          body: photo.bytes, signal: AbortSignal.timeout(15_000),
        })
        if (!response.ok) throw new Error('Photo upload failed: ' + response.status)
      }
      const response = await fetch(url + '/rest/v1/rpc/attach_ingested_photo', {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          p_listing: listing, p_source_origin: source, p_source_image_url: photo.url,
          p_thumbnail_key: keys[0], p_detail_key: keys[1], p_thumbnail_hash: hash, p_detail_hash: hash,
          p_quality_score: qualityScore,
        }),
        signal: AbortSignal.timeout(15_000),
      })
      const result = response.ok ? await response.json() as { attached?: boolean } : null
      if (!result?.attached) throw new Error('attach_ingested_photo failed: ' + response.status)
    } catch (error) {
      await fetch(storageUrl, {
        method: 'DELETE', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: keys }), signal: AbortSignal.timeout(15_000),
      }).catch(() => {})
      throw error
    }
  }
  return { attach, report }
}

async function main() {
  const client = dryRun ? null : supabaseClient()
  const reviewClient = reportReview && !args.includes('--dry-run') ? supabaseClient() : null
  const observations: Parameters<ReturnType<typeof supabaseClient>['report']>[0] = []
  const summary = { checked: 0, found_photos: 0, attached: 0, text_only: 0, blocked: 0, errors: 0 }
  const items = candidates()
  const counts = sources.map(source => `${items.filter(item => item.source === source).length} ${sourceNames[source]}`).join(' + ')
  console.log(`${reviewClient ? '[review] ' : dryRun ? '[dry-run] ' : ''}${counts} live Pune listing(s)${checkAvailability ? ' to check for availability' : ' without an attached photo'} (limit ${limit}).`)
  if (!items.length) return console.log(JSON.stringify(summary))

  let browser: Browser | null = null
  try {
    browser = await chromium.launch({ headless: !headed, ...(headed && { channel: 'chrome' }) })
    const context = await browser.newContext({ userAgent, locale: 'en-IN', viewport: { width: 1280, height: 900 } })
    const page = await context.newPage()

    for (const [index, item] of items.entries()) {
      if (index) await politeDelay()
      summary.checked++
      const label = `[${index + 1}/${items.length}] ${item.source} ${item.id}`
      try {
        const target = new URL(item.source_url)
        if (target.protocol !== 'https:' || !hostPatterns[item.source].test(target.hostname)) throw new Error('Unexpected source URL')
        if (item.source === 'reddit') target.hostname = 'www.reddit.com'
        const propertyId = item.source === 'magicbricks' ? magicBricksPropertyId(item.source_url) : null
        if (item.source === 'magicbricks' && !propertyId) {
          console.log(`${label} unverified: missing exact property ID`)
          continue
        }
        if (checkAvailability && index) await sleep(1500)
        const response = await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 30_000 })
        await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {})
        await assertNotBlocked(page, response?.status(), item.source)
        if (propertyId) {
          const sameProperty = magicBricksPropertyId(page.url()) === propertyId
          const status = response?.status()
          if (checkAvailability) {
            const title = await page.title()
            const heading = await page.locator('h1').first().textContent({ timeout: 1000 }).catch(() => '') ?? ''
            const unavailable = sameProperty && await page.getByText(
              /^(?:(?:(?:this|the) )?(?:property|listing) )?(?:(?:is )?no longer available|has expired|has been removed)[.!]?$/i,
            ).filter({ visible: true }).count()
            const outcome = status === 404 || status === 410 ? 'removed_candidate'
              : status !== 200 ? 'unverified_http_status'
              : !sameProperty ? 'different_destination'
              : unavailable ? 'removed_candidate'
              : /\bfor sale\b/i.test(title + ' ' + heading) ? 'sale_candidate'
              : /\bfor rent\b|\brent\b.*\/month/i.test(title + ' ' + heading) ? 'rental_detail_seen'
              : 'unverified_rental_status'
            console.log(`${label} ${outcome} HTTP ${status ?? 'unknown'} ${page.url()}`)
            if (reviewClient && !outcome.startsWith('unverified_')) observations.push({
              listing_id: item.id, source_url: item.source_url, reason: outcome, final_url: page.url(),
            })
            continue
          }
          if (!sameProperty || status !== 200) {
            console.log(`${label} unverified: final page is not the requested MagicBricks property detail (HTTP ${status ?? 'unknown'})`)
            continue
          }
        }
        if (response && response.status() >= 400) {
          console.log(`${label} HTTP ${response.status()} → text_only  ${target.href}`)
          summary.text_only++
          continue
        }

        const images = propertyId ? await extractMagicbricksPhotoUrls(page, propertyId) : await extractPhotoUrls(page)
        if (!images.length) {
          console.log(`${label} no listing photos → text_only  ${target.href}`)
          summary.text_only++
          continue
        }
        summary.found_photos += images.length
        console.log(`${label} ${images.length} photo(s)  ${target.href}`)
        for (const variants of images) console.log('    ' + variants[0])

        // attach_ingested_photo keeps a single attached photo per listing, so attach the first usable one.
        let photo: Photo | null = null
        for (const variants of images) {
          photo = await firstUsable(variants, item.source)
          if (photo) break
        }
        if (!photo) {
          console.log('    no variant passed JPEG/WebP ≤380 kB + size checks; skipped')
          continue
        }
        if (!client) {
          console.log(`    [dry-run] would attach ${photo.mime} ${photo.bytes.length} B from ${photo.url}`)
          continue
        }
        if (!stillNeedsPhoto(item)) {
          console.log('    already has an attached photo; skipped')
          continue
        }
        await client.attach(item.id, photo, item.source)
        summary.attached++
        console.log(`    attached ${photo.mime} ${photo.bytes.length} B from ${photo.url}`)
      } catch (error) {
        if (error instanceof BlockedError) {
          summary.blocked++
          console.error(`${label} BLOCKED by ${sourceNames[item.source]} (${error.message}). Stopping run; no bypass attempted.`)
          break
        }
        summary.errors++
        console.error(`${label} error: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  } finally {
    await browser?.close()
  }
  if (reviewClient && observations.length) {
    console.log('Saved review observations: ' + await reviewClient.report(observations))
  }
  console.log('Summary ' + JSON.stringify(summary))
  if (summary.errors || summary.blocked) process.exitCode = 1
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Photo sync failed.')
  process.exitCode = 1
})
