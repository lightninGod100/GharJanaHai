import { timingSafeEqual } from 'node:crypto'
import { cities, ingestCityFromHandle, isIngestCity } from '../geo-cities.ts'
import { extractProvider } from '../extract-provider.ts'
import { isRecord, type ExtractionSettings } from '../import-gateway.ts'
import {
  parseRentMeUpDetail, rentMeUpListingLink, fetchPortalSearch, fetchRedditOAuth, fetchTelegramChannel, isNextFlatBackfill, isNextFlatSource,
  type ConnectorResult, type Cursor, type Household, type NextFlatBackfill, type RawCandidate, type StructuredExtraction,
} from './connectors.ts'
import { resolveIngestLocality, resolvePin, resolvePlaceFallback, type IngestCity, type Rpc } from './geocode.ts'
import { checkListingText, probeListing, recheckPendingIngest, runLiveListingChecks, saleEvidence } from './listing-quality.ts'
import { fetchRentMeUpBackfillDetail, inPublishWindow } from './rentmeup-backfill.ts'
import { collectRentMeUpBangalore, type RentMeUpArchiveStore } from './rentmeup-bangalore.ts'
import { scoreRentRichness } from './richness.ts'
import {
  bhkFromText, explicitlyOffersRentalAlongsideSale, extractIndianPhones, hasImplausiblyLowFlatRent, hmacHex, inferSeekerMode, isCommercialPortalListing, isFlatmateOffer, isPublishableRent, isRentalRelevant, layoutLabel,
  matchLocality, normText, parseSourceRent, redactPhones, sourceRentEvidence,
  safetyFlags, sha256Hex, shouldSkipSocialRental, type Locality,
} from './normalize.ts'

export type IngestConfig = ExtractionSettings & {
  url: string
  serviceKey: string
  invocationSecret: string
  phonePepper: string
  geoapifyKey?: string
  redditClientId?: string
  redditClientSecret?: string
  autoPublish?: boolean
  backendFetch?: typeof fetch
  providerFetch?: typeof fetch
  rentMeUpArchive?: RentMeUpArchiveStore
}

type Source = {
  run_id: string
  source_id: string
  handle: string
  kind: string
  city?: IngestCity
  config: Record<string, unknown>
  cursor: Cursor | null
}

type Stats = {
  http_status: number | null
  fetched: number
  new_items: number
  dup_items: number
  skipped_items: number
  llm_calls: number
  llm_tokens: number
  geocode_calls: number
  error: string | null
}

type RunStatus = 'ok' | 'partial' | 'failed' | 'blocked'
type ItemStage = 'duplicate' | 'skipped_prefilter' | 'rejected_intent' | 'extracted' | 'queued' | 'failed' | 'published'

type ItemResult = { stage: ItemStage; listingId?: string; held?: boolean; rematched?: boolean }

type UnmatchedItem = {
  id: string
  source_id: string
  run_id: string | null
  city_slug: IngestCity
  source_kind: string
  source_handle: string
  external_id: string
  raw_text: string | null
  extraction: Record<string, unknown> | null
  canonical_url: string | null
  posted_at: string | null
  seen_at: string
  flags: string[]
  access: string
}

const cityMentions: Record<IngestCity, RegExp> = {
  pune: /\b(?:pune|pcmc)\b/,
  bengaluru: /\b(?:bengaluru|bangalore|blr)\b/,
  hyderabad: /\b(?:hyderabad|cyberabad|secunderabad|hyd)\b/,
  mumbai: /\b(?:navi\s+mumbai|mumbai|bombay|thane)\b/,
  chennai: /\b(?:chennai|madras)\b/,
  delhi_ncr: /\b(?:delhi\s+ncr|new\s+delhi|delhi|ncr|gurgaon|gurugram|greater\s+noida|noida|faridabad|ghaziabad)\b/,
}
const captureCityNames = new RegExp(Object.values(cityMentions).map(pattern => pattern.source).join('|'), 'g')
const captureCityOrigin = new RegExp('\\bmoving from (?:' + captureCityNames.source + ')', 'g')
const captureCityLandmarks = [
  /\bold\s+madras\s+road\b/g,
  /\b(?:old\s+)?(?:mumbai|bombay)(?:\s+(?:pune|bangalore|bengaluru|hyderabad))?\s+(?:highway|expressway|road)\b/g,
  /\bdelhi\s+public\s+school\b/g,
]

function isWrongCaptureCity(text: string, city: IngestCity, localities: Locality[], otherLocalities: Locality[]) {
  // These landmarks can contain another city's name and still describe a local post.
  const cityEvidence = captureCityLandmarks.reduce((value, landmark) => value.replace(landmark, ' '), text)
  // An explicit move origin gives no evidence of the listing's locality or city.
  const listingText = cityEvidence.replace(captureCityOrigin, ' ')
  const localityText = listingText.replace(captureCityNames, name =>
    cityMentions[city].test(name) && city !== 'pune' && city !== 'bengaluru' ? name : ' ')
  if (matchLocality(localityText, localities)) return false

  const ownCityMention = cityMentions[city].test(listingText)
  const otherCityMention = Object.entries(cityMentions).some(([slug, pattern]) => slug !== city && pattern.test(cityEvidence))
  if (ownCityMention && !otherCityMention) return false

  return (otherCityMention && !ownCityMention) ||
    matchLocality(cityEvidence.replace(captureCityNames, ' '), otherLocalities) !== null
}

const encoder = new TextEncoder()
const kolkata = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' })
const maxItems = 15
const expandedPortalMaxItems = 40
const portalCollectionTimeoutMs = 50_000
const pollWorkTimeoutMs = 100_000
const maxGeocodeCalls = 30
const rematchLimit = 50
const pendingRecheckLimit = 25
const supportsPortalDating = (kind: string, handle: string) =>
  kind === 'portal_search' && /^(nobroker|magicbricks|nextflat|flatmate)_/.test(handle)
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const portalNames = new Map([
  ['nobroker', 'NoBroker'], ['nobroker_pg', 'NoBroker'], ['magicbricks', 'MagicBricks'], ['nextflat', 'NextFlat'],
])

const buddyTagLabels: Record<string, string> = {
  semi_furnished: 'Semi-furnished',
  furnished: 'Furnished',
  unfurnished: 'Unfurnished',
  balanced: 'Balanced',
  quiet: 'Quiet',
  peaceful: 'Peaceful',
  social: 'Social',
  veg_only: 'Veg only',
}

export function matchesSecret(received: string | null, expected: string) {
  if (!received || expected.length < 32 || expected.length > 128) return false
  const supplied = encoder.encode(received)
  const secret = encoder.encode(expected)
  return supplied.length === secret.length && timingSafeEqual(supplied, secret)
}

function keyValue(value: unknown): value is string | number {
  return typeof value === 'string' || (typeof value === 'number' && Number.isSafeInteger(value))
}

function isSource(value: unknown): value is Source {
  return isRecord(value) && typeof value.run_id === 'string' && typeof value.source_id === 'string' &&
    typeof value.handle === 'string' && typeof value.kind === 'string' && isRecord(value.config) &&
    (value.city === undefined || isIngestCity(value.city)) &&
    (value.cursor === null || (isRecord(value.cursor) && keyValue(value.cursor.last_id)))
}

function isLocality(value: unknown): value is Locality {
  return isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string' &&
    typeof value.lng === 'number' && Number.isFinite(value.lng) && typeof value.lat === 'number' && Number.isFinite(value.lat) &&
    Array.isArray(value.aliases) && value.aliases.every((alias: unknown) => typeof alias === 'string')
}

function isUnmatchedItem(value: unknown): value is UnmatchedItem {
  if (!isRecord(value) || !isIngestCity(value.city_slug)) return false
  return ['id', 'source_id', 'source_kind', 'source_handle', 'external_id', 'seen_at', 'access']
    .every(key => typeof value[key] === 'string') &&
    ['run_id', 'raw_text', 'canonical_url', 'posted_at'].every(key => value[key] === null || typeof value[key] === 'string') &&
    (value.extraction === null || isRecord(value.extraction)) &&
    Array.isArray(value.flags) && value.flags.every(flag => typeof flag === 'string')
}

function choice<T extends string>(value: unknown, choices: readonly T[]): T | null {
  return choices.find((allowed) => allowed === value) ?? null
}

function safeString(value: unknown) {
  return typeof value === 'string' ? redactPhones(value).trim().slice(0, 180) || null : null
}

function householdFrom(value: unknown): Household {
  const data = isRecord(value) ? value : {}
  const flag = (key: string) => typeof data[key] === 'boolean' ? data[key] : null
  return {
    gender: choice(data.gender, ['male', 'female', 'any']),
    furnishing: choice(data.furnishing === 'fully_furnished' ? 'furnished' : data.furnishing, ['unfurnished', 'semi_furnished', 'furnished']),
    diet: choice(data.diet, ['veg_only', 'veg_preferred', 'no_restriction']),
    no_smoking: flag('no_smoking'),
    no_alcohol: flag('no_alcohol'),
    attached_washroom: flag('attached_washroom'),
    vibe: choice(data.vibe, ['peaceful', 'balanced', 'social']),
  }
}

function availability(text: string) {
  const date = text.match(/\b(?:available|move[ -]?in)\s*(?:from|on|:)\s*(\d{4}-\d{2}-\d{2})\b/i)?.[1]
  if (!date) return null
  const parsed = new Date(date)
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().startsWith(date + 'T') ? date : null
}

function extractionFrom(data: Record<string, unknown>, sourceText: string): StructuredExtraction {
  return {
    post_intent: choice(data.post_intent, ['rent_offer', 'wanted_seeker', 'for_sale', 'other']) ?? 'other',
    category: choice(data.category, ['flat', 'room', 'pg']),
    rent_basis: choice(data.rent_basis, ['flat', 'room', 'bed']),
    locality: safeString(data.locality),
    society: safeString(data.society),
    charges: Array.isArray(data.charges) ? data.charges : [],
    household: householdFrom(data.household),
    bhk: bhkFromText(sourceText),
    pg_sharing: Number(sourceText.match(/\b([1-9]|10)[ -]*(?:person|bed)?[ -]*sharing\b/i)?.[1]) || null,
    available_on: availability(sourceText),
  }
}

function countUsage(usage: unknown, key: string) {
  const value = isRecord(usage) ? usage[key] : null
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000 ? value : 0
}

function extractionTokens(usage: unknown) {
  return countUsage(usage, 'total_tokens') ||
    countUsage(usage, 'input_tokens') + countUsage(usage, 'output_tokens') ||
    countUsage(usage, 'prompt_tokens') + countUsage(usage, 'completion_tokens')
}

function getRent(charges: readonly unknown[]) {
  for (const charge of charges) {
    if (!isRecord(charge) || charge.type !== 'rent') continue
    if (charge.state === 'zero') return 0
    if (charge.state === 'amount' && typeof charge.amount_inr === 'number') return charge.amount_inr
  }
  return null
}

function titleFor(category: NonNullable<StructuredExtraction['category']>, locality: string, bhk: number | null, text: string) {
  if (category === 'flat' && bhk !== null) return layoutLabel(bhk, text) + ' flat for rent in ' + locality
  const labels = { room: 'Room for rent', pg: 'PG vacancy', flat: 'Flat for rent' }
  return labels[category] + ' in ' + locality
}

function sourceCursor(source: Source, id: string): Cursor | null {
  if (source.kind === 'tg_channel') return { last_id: Number(id) }
  if (source.kind === 'reddit_api') return { last_id: id }
  return null
}

function isStage(value: unknown): value is ItemStage {
  return value === 'duplicate' || value === 'skipped_prefilter' || value === 'rejected_intent' ||
    value === 'extracted' || value === 'queued' || value === 'failed' || value === 'published'
}

const localityCacheTtlMs = 15 * 60_000
const localityCache = new Map<string, { promise: Promise<Locality[]>; expiresAt: number }>()

const ingestWriteRpcConcurrency = 3
let activeIngestWriteRpcs = 0
const waitingIngestWriteRpcs = new Set<() => void>()

async function acquireIngestWriteRpc(budget?: AbortSignal) {
  budget?.throwIfAborted()
  if (activeIngestWriteRpcs < ingestWriteRpcConcurrency) {
    activeIngestWriteRpcs++
    return
  }
  await new Promise<void>((resolve, reject) => {
    const start = () => {
      budget?.removeEventListener('abort', cancel)
      resolve()
    }
    const cancel = () => {
      waitingIngestWriteRpcs.delete(start)
      reject(budget?.reason)
    }
    waitingIngestWriteRpcs.add(start)
    budget?.addEventListener('abort', cancel, { once: true })
  })
}

function releaseIngestWriteRpc() {
  const next = waitingIngestWriteRpcs.values().next().value
  if (next) {
    waitingIngestWriteRpcs.delete(next)
    next()
  } else {
    activeIngestWriteRpcs--
  }
}

const publishableFlags = ['broker', 'date_estimated', 'rent_on_request']
export const dailyLlmBudgetExhausted = 'Ingest LLM daily budget exhausted'

const openAIRetryHistory = new Set<string>()
const openAIRetryHistoryLimit = 4096

export function createIngestProcessor(config: IngestConfig) {
  const send = config.backendFetch ?? fetch
  const externalFetch = config.providerFetch ?? fetch
  const headers = {
    'Content-Type': 'application/json',
    apikey: config.serviceKey,
    ...(!config.serviceKey.startsWith('sb_secret_') && { Authorization: 'Bearer ' + config.serviceKey }),
  }
  const callRpc = async (name: string, params: object = {}, budget?: AbortSignal): Promise<unknown> => {
    const limited = name === 'ingest_check_item' || name === 'ingest_save_item'
    if (limited) await acquireIngestWriteRpc(budget)
    try {
      if (limited) budget?.throwIfAborted()
      const timeout = AbortSignal.timeout(limited ? 10_000 : 5_000)
      let response: Response
      try {
        response = await send(config.url + '/rest/v1/rpc/' + name, {
          method: 'POST', headers, body: JSON.stringify(params),
          signal: budget ? AbortSignal.any([timeout, budget]) : timeout,
        })
      } catch {
        if (timeout.aborted) throw new DOMException(name + ' timed out', 'TimeoutError')
        throw new Error(name + ' request failed')
      }
      if (!response.ok) throw new Error(`${name} failed (HTTP ${response.status})`)
      return await response.json().catch(() => { throw new Error(name + ' returned invalid JSON') })
    } finally {
      if (limited) releaseIngestWriteRpc()
    }
  }

  const rpc = callRpc

  async function processCandidate(
    source: { source_id: string; run_id: string | null; city?: IngestCity },
    candidate: Omit<RawCandidate, 'posted_at'> & {
      posted_at: string | null; verification_url?: string; seenAt?: string; allowDateEstimate?: boolean
    },
    localities: Locality[],
    stats: Pick<Stats, 'llm_calls' | 'llm_tokens' | 'geocode_calls'>, providerFetch: typeof fetch,
    { skipSourceFetch = false, chromeLinkHeal = false, budgetSignal, llmPauseSignal, otherCityLocalities, rematch }: {
      skipSourceFetch?: boolean; chromeLinkHeal?: boolean; budgetSignal?: AbortSignal; llmPauseSignal?: AbortSignal
      otherCityLocalities?: Locality[]
      rematch?: { id: string; flags: string[]; allowGeocode: boolean; portal: boolean }
    } = {},
  ): Promise<ItemResult | { defer: string; failed?: boolean; retryable?: boolean }> {
    const rpc: Rpc = (name, params) => callRpc(name, params, budgetSignal)
    const text = candidate.raw_text.slice(0, 12_000)
    const rawText = redactPhones(text).slice(0, 12_000)
    const normalized = normText(text)
    const seenAt = candidate.seenAt ?? new Date().toISOString()
    const city = source.city ?? 'pune'
    const key = !rematch || rematch.allowGeocode ? config.geoapifyKey : undefined
    // Locality and society reservations share the per-run provider call cap.
    const trackGeoBudget: Rpc = async (name, params) => {
      if (name !== 'ingest_reserve_budget') return rpc(name, params)
      if (stats.geocode_calls >= maxGeocodeCalls) return false
      stats.geocode_calls++
      let reserved = false
      try {
        reserved = await rpc(name, params) === true
        return reserved
      } finally {
        if (!reserved) stats.geocode_calls--
      }
    }
    async function locate(extraction: StructuredExtraction) {
      const locality = resolveIngestLocality(extraction.locality, text, localities, city, extraction.society)
      return locality ? { locality, pin: null } :
        resolvePlaceFallback(extraction.locality, extraction.society, text, localities, city, trackGeoBudget, key, providerFetch)
    }
    if (source.city && otherCityLocalities && isWrongCaptureCity(normalized, source.city, localities, otherCityLocalities)) {
      if (rematch) return { stage: 'extracted' }
      // The source-scoped external ID records the rejection. Omitting the URL and
      // text fingerprints lets a later capture in the correct city pass deduplication.
      await rpc('ingest_save_item', { p_item: {
        source_id: source.source_id, run_id: source.run_id, external_id: candidate.external_id,
        posted_at: candidate.posted_at, seen_at: seenAt, raw_text: rawText,
        canonical_url: null, text_hash: null, norm_text: null,
        stage: 'skipped_prefilter', flags: ['wrong_city'], would_auto_publish: false,
      } })
      return { stage: 'skipped_prefilter' }
    }
    // An unresolved replay leaves its original row untouched.
    const recovered = rematch && candidate.structured ? await locate(candidate.structured) : null
    if (rematch && !recovered) return { stage: 'extracted' }
    const [textHash, phones] = rematch ? [null, []] : await Promise.all([
      normalized ? sha256Hex(normalized) : null,
      Promise.all(extractIndianPhones(text).map((phone) => hmacHex(phone, config.phonePepper))),
    ])
    const check = rematch ? await rpc('ingest_check_unmatched_locality', { p_item: rematch.id }) : await rpc('ingest_check_item', {
      p_source_id: source.source_id, p_external_id: candidate.external_id, p_canonical_url: candidate.canonical_url || null,
      p_text_hash: textHash, p_norm_text: normalized, p_phone_hashes: phones,
    })
    if (rematch && check === null) return { stage: 'extracted' }
    if (!isRecord(check) || typeof check.duplicate !== 'boolean' || typeof check.phone_clusters_30d !== 'number') {
      throw new Error('Invalid ingest duplicate check')
    }
    let postedAt = candidate.posted_at
    let sourceDated = candidate.source_dated === true
    const base = {
      source_id: source.source_id, run_id: source.run_id, external_id: candidate.external_id,
      canonical_url: candidate.canonical_url || null,
      seen_at: seenAt, raw_text: rawText, norm_text: normalized, text_hash: textHash, phone_hashes: phones,
    }

    async function healLink(match: unknown): Promise<ItemResult | null> {
      if (!chromeLinkHeal || !candidate.canonical_url || !isRecord(match) || typeof match.id !== 'string') return null
      const flags = Array.isArray(match.flags) ? match.flags : null
      let ready = config.autoPublish === true && match.stage === 'queued' &&
        flags?.every(flag => publishableFlags.includes(flag)) === true
      let moderationFlag: string | null = null
      if (ready) {
        if (typeof match.text !== 'string' || !match.text.trim()) moderationFlag = 'moderation_unavailable'
        else if (match.needs_rent_check === true && !flags?.includes('rent_on_request') &&
          (!isPublishableRent(match.rent) || parseSourceRent(match.text, match.rent, typeof match.category === 'string' ? match.category : null) !== match.rent)) moderationFlag = 'rent_unconfirmed'
        else {
          llmPauseSignal?.throwIfAborted()
          const screened = await checkListingText(match.text, config.openAIKey ?? '', providerFetch)
          moderationFlag = screened.reason ?? (screened.retry ? 'moderation_unavailable' : null)
        }
        ready = moderationFlag === null
      }
      const healed = await rpc('ingest_heal_chrome_link', { p_item: {
        source_id: base.source_id, external_id: base.external_id, canonical_url: base.canonical_url,
        text_hash: base.text_hash, norm_text: base.norm_text, existing_id: match.id,
        moderation_flag: moderationFlag, would_auto_publish: ready,
      } })
      if (!isRecord(healed) || !isStage(healed.stage)) throw new Error('Invalid ingest link recovery')
      return healed.stage === 'published' && typeof healed.listing_id === 'string'
        ? { stage: 'published', listingId: healed.listing_id } : { stage: healed.stage }
    }

    async function save(stage: ItemStage, fields: object = {}, ready = false): Promise<ItemResult> {
      const saved = await rpc('ingest_save_item', { p_item: {
        ...base, posted_at: postedAt, stage, ...fields, ...(chromeLinkHeal && { chrome_link_heal: true }),
        ...(rematch && { rematch_id: rematch.id, locality_id: recovered?.locality.id }),
      } })
      if (!isRecord(saved) || !isStage(saved.stage)) throw new Error('Invalid ingest item response')
      if (rematch && saved.rematch_applied !== true) return { stage: saved.stage }
      if (saved.link_heal) {
        const healed = await healLink(saved.link_heal)
        if (healed) return healed
      }
      if (ready && saved.stage === 'queued' && typeof saved.id === 'string') {
        const published = await rpc('ingest_auto_publish', { p_item: saved.id }).catch((error: unknown) => {
          // callRpc supplies only the RPC name and transport status.
          console.warn('Ingest auto-publish failed', { itemId: saved.id, diagnostic: error instanceof Error ? error.message : 'RPC error' })
          return null
        })
        if (isRecord(published) && published.state === 'approved') {
          return typeof published.listing_id === 'string'
            ? { stage: 'published', listingId: published.listing_id, rematched: Boolean(rematch) }
            : { stage: 'published', rematched: Boolean(rematch) }
        }
      }
      return { stage: saved.stage, ...(saved.held === true && { held: true }), ...(rematch && { rematched: true }) }
    }

    if (check.duplicate) {
      const healed = await healLink(check.link_heal)
      if (healed) return healed
      return check.reason === 'external_id' ? { stage: 'duplicate' } : save('duplicate')
    }
    const structuredSource = rematch ? rematch.portal : Boolean(candidate.structured)
    if (structuredSource && isCommercialPortalListing(text, candidate.canonical_url)) return save('skipped_prefilter')
    const hasSaleEvidence = saleEvidence(text)
    if (hasSaleEvidence && !explicitlyOffersRentalAlongsideSale(text)) return save('rejected_intent', { flags: ['sale_candidate'] })
    if (!structuredSource && !isRentalRelevant(text)) {
      return hasSaleEvidence ? save('extracted', { flags: ['sale_candidate'] }) : save('skipped_prefilter')
    }
    if (!structuredSource && !candidate.structured && shouldSkipSocialRental(text, normalized, localities)) return save('skipped_prefilter')

    const flags = [...new Set([
      ...safetyFlags(text, check.phone_clusters_30d),
      ...(rematch?.flags.filter(flag => flag !== 'locality_unmatched' &&
        !(candidate.allowDateEstimate && (flag === 'date_unconfirmed' || flag === 'date_estimated'))) ?? []),
    ])]
    let extraction = candidate.structured
    let usage: object | null = null
    if (!extraction) {
      llmPauseSignal?.throwIfAborted()
      if (!config.openCodeKey && !config.openAIKey) return { defer: 'Ingest LLM credentials are unset', failed: true }
      if (await rpc('ingest_reserve_budget', { p_scope: 'ingest_llm', p_count: 1 }) !== true) {
        return { defer: dailyLlmBudgetExhausted }
      }
      llmPauseSignal?.throwIfAborted()
      stats.llm_calls++
      const providerConfig = { ...config, publishableKey: '', providerFetch }
      let output = await extractProvider(providerConfig, rawText)
      if (output.state === 'ambiguous' || output.state === 'confirmed_failure') {
        budgetSignal?.throwIfAborted()
        const details = output.state === 'ambiguous' ? { transport: output.transport, status: output.status }
          : { status: output.status, code: output.code, type: output.type }
        console.warn('Ingest extraction request failed', { step: 'extractProvider', sourceId: source.source_id, ...details })
        const http = output.status === undefined ? null : `HTTP ${output.status}`
        const diagnostic = (output.state === 'ambiguous' ? [http, output.transport] : [http, output.code, output.type])
          .filter(Boolean).join(' / ')
        return {
          defer: `Ingest LLM request failed (${diagnostic})`, failed: true,
          retryable: output.state === 'ambiguous' || output.retryable,
        }
      }
      let tokens = extractionTokens(output.usage)
      if (output.state === 'unusable') {
        const diagnostic = output.diagnostic
        let retryAttempted = false
        let retryDiagnostic: object | undefined
        if (diagnostic.provider === 'opencode' && config.openAIKey && textHash &&
          !llmPauseSignal?.aborted && !budgetSignal?.aborted && !openAIRetryHistory.has(textHash)) {
          // Claim the normalized-text hash before awaiting the budget RPC, so concurrent captures share the limit.
          openAIRetryHistory.add(textHash)
          const oldest = openAIRetryHistory.values().next().value
          if (openAIRetryHistory.size > openAIRetryHistoryLimit && oldest) openAIRetryHistory.delete(oldest)
          try {
            if (await rpc('ingest_reserve_budget', { p_scope: 'ingest_llm', p_count: 1 }) === true &&
              !llmPauseSignal?.aborted && !budgetSignal?.aborted) {
              retryAttempted = true
              stats.llm_calls++
              const retry = await extractProvider({ ...providerConfig, openCodeKey: undefined }, rawText)
              if ('usage' in retry) tokens += extractionTokens(retry.usage)
              if (retry.state === 'completed') output = retry
              else if (retry.state === 'unusable') retryDiagnostic = retry.diagnostic
              else if (retry.state === 'ambiguous') {
                retryDiagnostic = { reason: 'transport_error', transport: retry.transport,
                  ...(retry.status !== undefined && { status: retry.status }) }
              } else retryDiagnostic = { reason: 'http_error', status: retry.status }
            }
          } finally {
            if (!retryAttempted) openAIRetryHistory.delete(textHash)
          }
        }
        usage = {
          total_tokens: tokens,
          extraction_diagnostic: diagnostic,
          openai_retry_attempted: retryAttempted,
          ...(retryAttempted && { openai_retry_succeeded: output.state === 'completed' }),
          ...(retryDiagnostic && { openai_retry_diagnostic: retryDiagnostic }),
        }
        console.warn('Ingest extraction unusable', usage)
      } else usage = { total_tokens: tokens }
      stats.llm_tokens += tokens
      if (output.state === 'unusable') return save('failed', { usage, flags: ['extraction_unusable'] })
      extraction = extractionFrom(output.result, text)
    }
    if (extraction.post_intent === 'wanted_seeker' && isFlatmateOffer(text, getRent(extraction.charges))) {
      extraction = { ...extraction, post_intent: 'rent_offer', category: 'room',
        rent_basis: extraction.rent_basis === 'bed' ? 'bed' : 'room' }
      flags.push('intent_overridden')
    }

    if (hasSaleEvidence) flags.push('sale_candidate')
    const society = safeString(extraction.society)
    extraction = {
      ...extraction, locality: safeString(extraction.locality),
      society: society && !safetyFlags(society).includes('discriminatory') ? society : null,
    }
    // Persist only the mapped fields. The provider's free-form title, phone and evidence are not stored.
    const extracted = { extraction, usage, flags }
    if (extraction.post_intent !== 'rent_offer') {
      if (!rematch && extraction.post_intent === 'wanted_seeker' && flags.length === 0 && candidate.canonical_url &&
        !/join\s+on\s+below|जॉइन\s+करा|telegram\s+link|t[.]me\/(?:joinchat\/|[+])/i.test(text)) {
        const locality = matchLocality(extraction.locality ?? '', localities) ?? matchLocality(text, localities)
        if (locality) {
          const { gender, furnishing, diet, vibe, no_smoking } = extraction.household
          const housing = extraction.bhk !== null ? layoutLabel(extraction.bhk, text) : extraction.category === 'pg' ? 'PG' : 'room/flat'
          await rpc('upsert_ingested_buddy', { p_input: {
            city_slug: city,
            seeker_mode: inferSeekerMode(text),
            display_name: gender === 'female' ? 'Female seeker' : gender === 'male' ? 'Male seeker' : cities[city].name + ' renter',
            role_blurb: `Looking for ${housing} in ${locality.name}`,
            preferred_areas: [locality.name],
            budget_max_inr: getRent(extraction.charges),
            move_in: extraction.available_on ?? 'Flexible',
            tags: [
              furnishing && buddyTagLabels[furnishing], diet === 'veg_only' && buddyTagLabels[diet],
              vibe && buddyTagLabels[vibe], no_smoking && 'Non-smoker',
            ].filter(Boolean),
            gender,
            source_url: candidate.canonical_url || null,
            source_label: candidate.access || 'Social media post',
          } }).catch(() => {})
          return save('rejected_intent', { ...extracted, locality_id: locality.id })
        }
      }
      return save('rejected_intent', extracted)
    }

    const located = recovered ?? await locate(extraction)
    const category = extraction.category
    if (!located || !category) {
      flags.push(!located ? 'locality_unmatched' : 'category_unknown')
      return save('extracted', extracted)
    }

    const { locality } = located
    const pin = located.pin ??
      await resolvePin(locality, extraction.society, trackGeoBudget, key, providerFetch, candidate.external_id, candidate.source_point, city)
    const extractedRent = getRent(extraction.charges)
    // Keep unstructured captures with a missed extraction in curator review.
    const rentEvidence = structuredSource || config.autoPublish ? sourceRentEvidence(text, extractedRent, category) : null
    const parsedRent = rentEvidence?.amount ?? null
    if (structuredSource && !flags.includes('multi_listing') && extractedRent !== 0 &&
      isPublishableRent(parsedRent) && parsedRent !== extractedRent) {
      extraction.charges = [
        { type: 'rent', state: 'amount', amount_inr: parsedRent, due: 'monthly', first_payment_at_signing: false },
        ...extraction.charges.filter(charge => !isRecord(charge) || charge.type !== 'rent'),
      ]
    }
    const rent = getRent(extraction.charges)
    const bhk = extraction.bhk ?? bhkFromText(text)
    if (hasImplausiblyLowFlatRent(extractedRent, category, bhk) || hasImplausiblyLowFlatRent(rent, category, bhk)) {
      flags.push('rent_below_layout_minimum')
    }
    const richness = rent === null ? scoreRentRichness(extraction, text, rawText, {
      precision: pin.precision, hasPhotos: Boolean(candidate.photo_urls?.length),
      hasPhone: phones.length > 0 || check.has_phone === true, isBroker: flags.includes('broker'),
    }) : null
    const resolved = {
      ...extracted, ...pin, locality_id: locality.id, category, rent_inr: rent, bhk: extraction.bhk,
      extraction: richness ? {
        ...extraction, richness_score: richness.richness_score, amenity_count: richness.amenity_count,
      } : extraction,
    }
    if (richness && !richness.qualifies && !richness.missed_rent) {
      flags.push('low_detail_no_rent')
      return save('extracted', { ...resolved, would_auto_publish: false })
    }

    const title = titleFor(category, locality.name, extraction.bhk, text).slice(0, 180)
    const hasOnlyPublishableFlags = () => flags.every(flag => publishableFlags.includes(flag))
    const shadowEligible = flags.length === 0 && rent !== null && rent > 0 && pin.precision === 'exact_society' &&
      candidate.access.startsWith('Public') && Boolean(candidate.canonical_url)
    if (config.autoPublish) {
      if (rentEvidence?.ambiguous) flags.push('rent_unconfirmed')
      else if (rent === null) flags.push(richness?.qualifies ? 'rent_on_request' : 'rent_unconfirmed')
      else if (!isPublishableRent(rent) || parsedRent !== rent) flags.push('rent_unconfirmed')
      const verificationUrl = candidate.verification_url ?? candidate.canonical_url
      if (!verificationUrl && !chromeLinkHeal) flags.push(skipSourceFetch ? 'source_link_missing' : 'source_unverified')
      if (hasOnlyPublishableFlags() && !skipSourceFetch) {
        const sourceCheck = await probeListing(verificationUrl, providerFetch, text)
        if (!sourceCheck.verifiedRental) flags.push(sourceCheck.reason ?? 'source_unverified')
        if (source.run_id !== null && !sourceDated && sourceCheck.verifiedRental && sourceCheck.postedAt) {
          postedAt = sourceCheck.postedAt
          sourceDated = true
        }
      }
      const posted = Date.parse(postedAt ?? '')
      const now = Date.now()
      const seen = Date.parse(seenAt)
      if (!sourceDated || !Number.isFinite(posted)) {
        if (postedAt === null && candidate.allowDateEstimate && seen <= now && seen >= now - 7 * 86_400_000) {
          flags.push('date_estimated')
        } else flags.push('date_unconfirmed')
      }
      else if (!inPublishWindow(posted, now)) flags.push('date_outside_publish_window')
      if (hasOnlyPublishableFlags() && verificationUrl) {
        llmPauseSignal?.throwIfAborted()
        const result = await checkListingText(text, config.openAIKey ?? '', providerFetch)
        if (result.reason || result.retry) flags.push(result.reason ?? 'moderation_unavailable')
      }
    }
    const missingFacebookLink = chromeLinkHeal && !candidate.canonical_url
    if (missingFacebookLink) flags.push('source_link_missing')
    const ready = config.autoPublish === true && hasOnlyPublishableFlags()

    return save('queued', {
      ...resolved,
      would_auto_publish: config.autoPublish ? ready : shadowEligible,
      preview: {
        title, locality_id: locality.id, category, rent_basis: extraction.rent_basis,
        point: pin.point, precision: pin.precision, charges: extraction.charges,
        posted_on: !postedAt || (config.autoPublish && !sourceDated) ? null : kolkata.format(new Date(postedAt)),
        source_url: candidate.canonical_url || null,
        broker_hint: flags.includes('broker'), society: extraction.society,
        bhk: extraction.bhk, pg_sharing: extraction.pg_sharing, available_on: extraction.available_on,
        ...extraction.household,
      },
    }, ready)
  }

  async function fetchLocalities(city: IngestCity, budgetSignal?: AbortSignal) {
    const rows = await rpc('ingest_localities', { p_city: city }, budgetSignal)
    if (!Array.isArray(rows) || !rows.every(isLocality)) throw new Error('Invalid locality list')
    return rows
  }

  async function loadLocalities(city: IngestCity = 'pune', budgetSignal?: AbortSignal): Promise<Locality[]> {
    budgetSignal?.throwIfAborted()
    if (config.backendFetch !== undefined) return fetchLocalities(city, budgetSignal)

    const key = `${config.url}::${city}`
    let entry = localityCache.get(key)
    if (!entry || entry.expiresAt <= Date.now()) {
      // The shared RPC has its own timeout. Start the TTL after a successful fetch.
      const pending = { promise: fetchLocalities(city), expiresAt: Infinity }
      pending.promise = pending.promise.then(rows => {
        if (rows.length) pending.expiresAt = Date.now() + localityCacheTtlMs
        else localityCache.delete(key)
        return rows
      }).catch(error => {
        localityCache.delete(key)
        throw error
      })
      localityCache.set(key, pending)
      entry = pending
    }

    const { promise } = entry
    if (!budgetSignal) return promise
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(budgetSignal.reason)
      budgetSignal.addEventListener('abort', onAbort, { once: true })
      if (budgetSignal.aborted) onAbort()
      void promise.then(resolve, reject).finally(() => budgetSignal.removeEventListener('abort', onAbort))
    })
  }

  return { rpc, externalFetch, processCandidate, loadLocalities }
}

export function createIngestPollHandler(config: IngestConfig) {
  const { rpc, externalFetch, processCandidate, loadLocalities } = createIngestProcessor(config)

  async function rematchUnmatched(
    limit: number, after: string | null, allowGeocode: boolean, signal: AbortSignal, fetcher: typeof fetch,
  ) {
    const batch = await rpc('ingest_claim_unmatched_localities', { p_limit: limit, p_after: after }, signal)
    if (!isRecord(batch) || !Array.isArray(batch.items)) {
      throw new Error('Invalid unmatched locality batch')
    }
    const stats = { llm_calls: 0, llm_tokens: 0, geocode_calls: 0 }
    const byCity = new Map<IngestCity, Promise<Locality[]>>()
    function areasFor(city: IngestCity) {
      let pending = byCity.get(city)
      if (!pending) {
        pending = loadLocalities(city, signal).catch(error => {
          byCity.delete(city)
          throw error
        })
        byCity.set(city, pending)
      }
      return pending
    }
    let scanned = 0
    let matched = 0
    let published = 0
    let queued = 0
    let failed = 0
    let timedOut = false
    let nextAfter = after
    for (const item of batch.items as unknown[]) {
      if (signal.aborted) break
      if (!isRecord(item) || typeof item.id !== 'string' || !uuid.test(item.id)) {
        throw new Error('Invalid unmatched locality cursor')
      }
      try {
        if (!isUnmatchedItem(item)) throw new Error('Invalid unmatched locality item')
        if (item.raw_text?.trim() && item.extraction) {
          const chrome = item.source_kind === 'chrome_push'
          const portal = item.source_kind === 'portal_search'
          const supportedPortal = supportsPortalDating(item.source_kind, item.source_handle)
          const sourceDated = item.posted_at !== null && (!portal || isNextFlatSource(item.source_handle))
          const [localities, otherAreas] = await Promise.all([
            areasFor(item.city_slug),
            chrome ? Promise.all((Object.keys(cities) as IngestCity[]).filter(city => city !== item.city_slug).map(areasFor)) : [],
          ])
          const structured = extractionFrom(item.extraction, item.raw_text)
          structured.bhk = typeof item.extraction.bhk === 'number' ? item.extraction.bhk : structured.bhk
          structured.pg_sharing = typeof item.extraction.pg_sharing === 'number' ? item.extraction.pg_sharing : structured.pg_sharing
          if (structured.society && safetyFlags(structured.society).includes('discriminatory')) structured.society = null
          const canonical = item.canonical_url ?? ''
          const outcome = await processCandidate({
            source_id: item.source_id, run_id: item.run_id, city: item.city_slug,
          }, {
            external_id: item.external_id, canonical_url: canonical,
            posted_at: supportedPortal && !sourceDated ? null : item.posted_at,
            source_dated: sourceDated, allowDateEstimate: supportedPortal,
            seenAt: item.seen_at, raw_text: item.raw_text, access: item.access, structured,
            verification_url: item.source_handle.startsWith('wa_channel_') && !/\/\d+$/.test(canonical) ? '' : undefined,
          }, localities, stats, fetcher, {
            rematch: { id: item.id, flags: item.flags, allowGeocode, portal },
            skipSourceFetch: chrome, budgetSignal: signal, otherCityLocalities: chrome ? otherAreas.flat() : undefined,
          })
          if ('stage' in outcome && outcome.rematched) {
            matched++
            if (outcome.stage === 'published') published++
            if (outcome.stage === 'queued') queued++
          }
        }
      } catch (error) {
        if (signal.aborted || (error instanceof DOMException && error.name === 'TimeoutError')) {
          timedOut = true
          break
        }
        failed++
      }
      scanned++
      nextAfter = item.id
    }
    const checkMore = !signal.aborted && !timedOut && scanned === limit
    const count = await rpc('ingest_claim_unmatched_localities', {
      p_limit: checkMore ? 1 : 0, ...(checkMore && { p_after: nextAfter }),
    })
    if (!isRecord(count) || typeof count.remaining_unmatched !== 'number' || (checkMore && !Array.isArray(count.items))) {
      throw new Error('Invalid unmatched locality count')
    }
    const done = !signal.aborted && !timedOut && scanned === batch.items.length &&
      (!checkMore || (Array.isArray(count.items) && count.items.length === 0))
    return {
      scanned, matched, published, queued, failed, geocoded: stats.geocode_calls, remaining_unmatched: count.remaining_unmatched,
      next_after: done ? null : nextAfter, done,
    }
  }

  async function archivedBengaluru(runId: string): Promise<ConnectorResult> {
    const rows = await rpc('ingest_rentmeup_bengaluru_candidates', { p_run_id: runId })
    if (!Array.isArray(rows)) throw new Error('Invalid RentMeUp archive response')
    const items: RawCandidate[] = []
    let skippedItems = 0
    for (const row of rows) {
      const link = isRecord(row) && typeof row.canonical_url === 'string' ? rentMeUpListingLink(row.canonical_url) : null
      if (!link || link.id !== row.external_id || typeof row.posted_at !== 'string' || !isRecord(row.json_ld)) {
        skippedItems++
        continue
      }
      const candidate = parseRentMeUpDetail('', link, 'Public listing on RentMeUp', row.json_ld)
      if (!candidate || Date.parse(candidate.posted_at ?? '') !== Date.parse(row.posted_at)) {
        skippedItems++
        continue
      }
      items.push(candidate)
    }
    return { status: 'ok' as const, items, skippedItems, httpStatus: null }
  }

  async function runSource(
    source: Source, localitiesFor: (city?: IngestCity) => Promise<Locality[]>, budgetSignal: AbortSignal, providerFetch: typeof fetch,
    backfill?: NextFlatBackfill, rentMeUpCandidate?: RawCandidate,
  ) {
    const stats: Stats = {
      http_status: null, fetched: 0, new_items: 0, dup_items: 0, skipped_items: 0,
      llm_calls: 0, llm_tokens: 0, geocode_calls: 0, error: null,
    }
    let status: RunStatus = 'ok'
    let pauseReason: string | null = null
    let cursor: Cursor | null = null
    let olderPage = false
    const stages: Partial<Record<ItemStage, number>> = {}
    const expectedCity = ingestCityFromHandle(source.handle)
    const portalName = expectedCity && source.handle.slice(0, -(expectedCity.length + 1))
    const portalLabel = portalName && portalNames.get(portalName)
    const cityScopedSource = source.kind === 'tg_channel' ? 'Telegram' : portalLabel
    const wrongCitySource = cityScopedSource && expectedCity && expectedCity !== 'pune' && source.city !== expectedCity
      ? cityScopedSource + ' ' + cities[expectedCity].name : undefined
    async function alreadyIngested(ids: string[]) {
      const checks = await Promise.all(ids.map(async id => {
        const result = await rpc('ingest_check_item', {
          p_source_id: source.source_id, p_external_id: id, p_canonical_url: null,
          p_text_hash: null, p_norm_text: null, p_phone_hashes: [],
        }, budgetSignal)
        return isRecord(result) && result.duplicate === true && result.reason === 'external_id' ? id : null
      }))
      return new Set(checks.filter((id): id is string => id !== null))
    }
    try {
      if (wrongCitySource) throw new Error(wrongCitySource + ' source has an invalid city')
      if (!['tg_channel', 'portal_search', 'reddit_api'].includes(source.kind)) {
        throw new Error('Unsupported pull source kind')
      }
      const localities = await localitiesFor(source.city)
      const supportedPortal = supportsPortalDating(source.kind, source.handle)
      const hasExtraPortalSearches = Array.isArray(source.config.urls) && source.config.urls.length > 0
      const expandedPortal = supportedPortal && (
        (typeof source.config.max_pages === 'number' && source.config.max_pages > 1) || hasExtraPortalSearches
      )
      const collectionSignal = expandedPortal && !backfill
        ? AbortSignal.any([budgetSignal, AbortSignal.timeout(portalCollectionTimeoutMs)]) : budgetSignal
      const itemLimit = backfill && !hasExtraPortalSearches ? 20
        : expandedPortal ? expandedPortalMaxItems : maxItems
      const result = source.handle === 'rentmeup_bengaluru'
        ? await archivedBengaluru(source.run_id)
        : rentMeUpCandidate
          ? { status: 'ok' as const, items: [rentMeUpCandidate], httpStatus: 200 }
        : source.kind === 'tg_channel'
        ? await fetchTelegramChannel(source.handle, source.config, source.cursor, providerFetch)
        : source.kind === 'portal_search'
          ? await fetchPortalSearch(source.handle, source.config, providerFetch, backfill, alreadyIngested, collectionSignal)
          : await fetchRedditOAuth(source.handle, source.config, source.cursor,
            { clientId: config.redditClientId, clientSecret: config.redditClientSecret }, providerFetch)
      stats.http_status = result.httpStatus
      stats.skipped_items = result.skippedItems ?? 0
      stats.dup_items = result.duplicateItems ?? 0
      stats.fetched = result.items.length + stats.skipped_items + stats.dup_items
      olderPage = result.olderPage === true
      pauseReason = result.pauseReason ?? null
      if (result.status !== 'ok') {
        status = result.status === 'skipped' ? 'failed' : result.status
        stats.error = pauseReason ?? result.error ?? 'Source unavailable'
      }
      if (result.status === 'ok' || result.items.length > 0) {
        if (result.failedItems) {
          status = stats.fetched === 0 ? 'failed' : 'partial'
          stats.error = 'RentMeUp detail requests failed: ' + result.failedItems
        }
        // Cursor sources are oldest-first. A cap or a deferred item must not move the cursor past unread posts.
        let processed = 0
        const seenAt = new Date().toISOString()
        for (const candidate of result.items) {
          if (stats.new_items >= itemLimit || budgetSignal.aborted) {
            status = 'partial'
            if (budgetSignal.aborted && !stats.error) stats.error = 'Ingest processing time budget reached'
            break
          }
          const outcome = await processCandidate(source, {
            ...candidate,
            posted_at: supportedPortal && !candidate.source_dated ? null : candidate.posted_at,
            seenAt, allowDateEstimate: supportedPortal && !backfill,
          }, localities, stats, providerFetch, { budgetSignal })
          if ('defer' in outcome) {
            status = outcome.failed && processed === 0 ? 'failed' : 'partial'
            stats.error = outcome.defer
            break
          }
          processed++
          cursor = sourceCursor(source, candidate.external_id)
          stages[outcome.stage] = (stages[outcome.stage] ?? 0) + 1
          if (outcome.stage === 'duplicate') stats.dup_items++
          else {
            stats.new_items++
            if (outcome.stage === 'skipped_prefilter' || outcome.stage === 'rejected_intent') stats.skipped_items++
            if (outcome.stage === 'failed') {
              status = 'partial'
              stats.error = 'At least one extraction was unusable'
            }
          }
        }
        if (processed === result.items.length && result.nextCursor) cursor = result.nextCursor
      }
    } catch (error) {
      status = budgetSignal.aborted || Object.keys(stages).length ? 'partial' : 'failed'
      stats.error = wrongCitySource && error instanceof Error ? error.message
        : budgetSignal.aborted ? 'Ingest processing time budget reached' : 'Ingest item processing failed'
    }

    if (pauseReason) {
      status = 'blocked'
      stats.error = pauseReason
    }
    let finalized = false
    try {
      finalized = await rpc('ingest_finish_run', {
        p_run_id: source.run_id, p_status: status, p_stats: stats, p_cursor: cursor, p_pause_reason: pauseReason,
      }) === true
      if (!finalized) stats.error = 'Run lease no longer active'
    } catch {
      stats.error = 'Could not finalize ingest run'
    }
    return { run_id: source.run_id, source_id: source.source_id, handle: source.handle, status, finalized, ...stats, stages,
      ...(backfill && { page: backfill.page, older_page: olderPage }) }
  }

  return async (request: Request) => {
    const responseHeaders = { 'Cache-Control': 'no-store' }
    const reply = (data: object, status: number) => Response.json(data, { status, headers: responseHeaders })
    if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405)
    if (!matchesSecret(request.headers.get('x-ingest-secret'), config.invocationSecret)) {
      return reply({ error: 'Unauthorized' }, 401)
    }
    let body: unknown
    try {
      const text = await request.text()
      body = text ? JSON.parse(text) as unknown : {}
    } catch {
      return reply({ error: 'Invalid ingest request' }, 400)
    }
    if (!isRecord(body) || (body.force !== undefined && typeof body.force !== 'boolean') ||
      (body.handles !== undefined && (!Array.isArray(body.handles) ||
        body.handles.some((handle: unknown) => typeof handle !== 'string' || !/^[a-z0-9_]+$/i.test(handle))))) {
      return reply({ error: 'Invalid ingest request' }, 400)
    }
    const backfill = body.nextflat_backfill
    if (backfill !== undefined && !isNextFlatBackfill(backfill)) return reply({ error: 'Invalid NextFlat backfill request' }, 400)
    const nextFlatHandles = body.handles ?? ['nextflat_pune']
    if (backfill && (nextFlatHandles.length !== 1 || !isNextFlatSource(nextFlatHandles[0] ?? ''))) {
      return reply({ error: 'Invalid NextFlat backfill source' }, 400)
    }

    const withBudget = (budget: AbortSignal): typeof fetch => (input, init) => externalFetch(input, {
      ...init, signal: init?.signal ? AbortSignal.any([init.signal, budget]) : budget,
    })
    const budgetSignal = AbortSignal.timeout(115_000)
    const providerFetch = withBudget(budgetSignal)
    if (body.action === 'rentmeup_bangalore_archive') {
      if (!config.rentMeUpArchive) return reply({ error: 'RentMeUp archive unavailable' }, 503)
      try {
        const result = await collectRentMeUpBangalore(config.rentMeUpArchive, providerFetch)
        return reply(result, result.failed && !result.archived && !result.skipped ? 502 : 200)
      } catch {
        return reply({ error: 'RentMeUp Bangalore archive run failed' }, 503)
      }
    }
    if (!config.url || !config.serviceKey || !config.phonePepper) return reply({ error: 'Ingest not configured' }, 503)
    if (body.action === 'rematch_unmatched_localities') {
      const limit = body.limit ?? 40
      const after = body.after ?? null
      if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 ||
        (after !== null && (typeof after !== 'string' || !uuid.test(after))) ||
        (body.allowGeocode !== undefined && typeof body.allowGeocode !== 'boolean')) {
        return reply({ error: 'Invalid locality rematch request' }, 400)
      }
      const signal = AbortSignal.timeout(pollWorkTimeoutMs)
      try {
        return reply(await rematchUnmatched(Math.min(limit, rematchLimit), after, body.allowGeocode === true, signal, withBudget(signal)), 200)
      } catch {
        return reply({ error: 'Locality rematch failed' }, 503)
      }
    }
    if (body.action === 'scan_live_listings') {
      try { return reply(await runLiveListingChecks(rpc, config.url, config.openAIKey ?? '', providerFetch), 200) }
      catch { return reply({ error: 'Live listing scan could not start' }, 503) }
    }
    if (body.action === 'recheck_pending_ingest') {
      const handle = body.handle ?? 'all'
      const limit = body.limit ?? pendingRecheckLimit
      const after = body.after ?? null
      if (typeof handle !== 'string' || !/^[a-z0-9_]{1,80}$/i.test(handle) ||
        typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 ||
        (after !== null && (typeof after !== 'string' || !uuid.test(after)))) {
        return reply({ error: 'Invalid pending ingest request' }, 400)
      }
      if (!config.autoPublish || !config.openAIKey) return reply({ error: 'Publication checks are unavailable' }, 503)
      const signal = AbortSignal.timeout(pollWorkTimeoutMs)
      try {
        const options = { limit: Math.min(limit, pendingRecheckLimit), signal }
        return reply(await recheckPendingIngest(rpc, handle, after, config.openAIKey, withBudget(signal), options), 200)
      } catch { return reply({ error: 'Pending ingest check failed' }, 503) }
    }
    const promoteBengaluru = body.action === 'rentmeup_bengaluru_promote'
    if (promoteBengaluru && backfill !== undefined) return reply({ error: 'Invalid Bengaluru promotion request' }, 400)
    let rentMeUpCandidate: RawCandidate | undefined
    if (body.action === 'rentmeup_backfill') {
      const id = body.id
      if (typeof id !== 'string' || !/^[1-9]\d{0,14}$/.test(id) || backfill !== undefined) {
        return reply({ error: 'Invalid RentMeUp backfill request' }, 400)
      }
      try {
        const detail = await fetchRentMeUpBackfillDetail(id, providerFetch, Date.now())
        if (detail.kind !== 'pune') return reply({ status: 'skipped' }, 200)
        rentMeUpCandidate = detail.candidate
      } catch {
        return reply({ error: 'RentMeUp detail unavailable' }, 502)
      }
    }
    // Leave time for the finish and purge RPCs after the regular poll stops.
    const pollSignal = AbortSignal.any([budgetSignal, AbortSignal.timeout(pollWorkTimeoutMs)])
    const pollFetch = withBudget(pollSignal)
    let sources: Source[]
    const byCity = new Map<IngestCity, Promise<Locality[]>>()
    function localitiesFor(city: IngestCity = 'pune') {
      let pending = byCity.get(city)
      if (!pending) {
        pending = loadLocalities(city, rentMeUpCandidate ? budgetSignal : pollSignal).catch(error => {
          byCity.delete(city)
          throw error
        })
        byCity.set(city, pending)
      }
      return pending
    }
    try {
      const claims = await rpc('ingest_claim_sources', {
        p_force: backfill || rentMeUpCandidate || promoteBengaluru ? true : body.force ?? false,
        p_handles: promoteBengaluru ? ['rentmeup_bengaluru'] : rentMeUpCandidate ? ['rentmeup_pune'] : backfill ? nextFlatHandles : body.handles ?? null,
      })
      if (!Array.isArray(claims) || !claims.every(isSource)) throw new Error('Invalid ingest claims')
      sources = claims
    } catch {
      return reply({ error: 'Ingest queue unavailable' }, 503)
    }

    if (rentMeUpCandidate) {
      const source = sources.find(source => source.handle === 'rentmeup_pune' && source.kind === 'portal_search')
      if (!source) return reply({ error: 'RentMeUp source is busy, paused, or disabled' }, 409)
      const run = await runSource(source, localitiesFor, budgetSignal, providerFetch, undefined, rentMeUpCandidate)
      const status = Object.keys(run.stages)[0] ?? run.status
      return reply({ status }, !run.finalized || run.status !== 'ok' ? 503 : 200)
    }

    if (promoteBengaluru) {
      const source = sources.find(source => source.handle === 'rentmeup_bengaluru' && source.city === 'bengaluru')
      if (!source) return reply({ error: 'RentMeUp Bengaluru source is busy, paused, or disabled' }, 409)
      const run = await runSource(source, localitiesFor, pollSignal, pollFetch)
      return reply(run, !run.finalized || run.status === 'failed' ? 503 : 200)
    }

    const runs = await Promise.all(sources.map((source) => runSource(source, localitiesFor, pollSignal, pollFetch, backfill)))
    const summary = runs.reduce((total, run) => ({
      fetched: total.fetched + run.fetched, new_items: total.new_items + run.new_items,
      dup_items: total.dup_items + run.dup_items, skipped_items: total.skipped_items + run.skipped_items,
      llm_calls: total.llm_calls + run.llm_calls, llm_tokens: total.llm_tokens + run.llm_tokens,
      geocode_calls: total.geocode_calls + run.geocode_calls,
    }), { fetched: 0, new_items: 0, dup_items: 0, skipped_items: 0, llm_calls: 0, llm_tokens: 0, geocode_calls: 0 })

    let purged: number | null = null
    try {
      const count = backfill ? 0 : await rpc('ingest_purge_expired')
      if (typeof count === 'number') purged = count
    } catch {
      // Run results remain available when the independent purge fails.
    }
    const errors = runs.flatMap((run) => run.error ? [{ handle: run.handle, error: run.error }] : [])
    if (purged === null) errors.push({ handle: '', error: 'Could not purge expired ingest text' })
    return reply({ claimed: runs.length, runs, ...summary, purged, errors },
      purged === null || runs.some((run) => !run.finalized) ? 503 : 200)
  }
}
