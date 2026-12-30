import { findCity } from '../cities'

const dayMs = 86_400_000
const hourMs = 3_600_000
const refreshInterval = 3 * hourMs
const refreshOffset = 450_000

export const ranges = ['7d', '30d', '90d', 'all'] as const
export type Range = typeof ranges[number]
export type Metric = 'added' | 'removed' | 'wasted' | 'failed' | 'archived' | 'signups' | 'traffic' | 'ingest_published'
export type SnapshotMetric = Metric | 'live' | 'review' | 'hold' | 'date_unknown_removals'
export type DailyRow = [day: string, source: string, city: string, reason: string, value: number]
export type TotalRow = [metric: SnapshotMetric, source: string, city: string, reason: string, value: number, firstDay?: string | null]
type Scope = { source: string; city: string }
type Dimension = keyof Scope | 'reason'
type Bucket = { key: string; first: string; last: string }
export type Point = { key: string; label: string; values: Record<string, number> }
export type Snapshot = {
  generated_at: string
  as_of_day: string
  totals: Record<Exclude<Metric, 'traffic' | 'ingest_published' | 'failed'> | 'date_unknown_removals', number> & { failed?: number }
  live_now: number
  awaiting_source_link?: number
  in_review: { total: number; source_link_missing: number }
  period_sessions: Record<Range, number>
  dimensions: { cities: string[]; sources: string[] }
  breakdown: TotalRow[]
  daily: Record<Exclude<Metric, 'failed'>, DailyRow[]> & { failed?: DailyRow[] }
}

export function dailyMetric(snapshot: Snapshot, metric: Metric) {
  if (metric === 'failed') return snapshot.daily.failed ?? snapshot.daily.wasted.filter(row => row[3] === 'failed')
  if (metric === 'wasted') return snapshot.daily.wasted.filter(row => row[3] !== 'failed')
  return snapshot.daily[metric]
}

export function snapshotMetric(snapshot: Snapshot, metric: SnapshotMetric) {
  if (metric === 'failed' && snapshot.totals.failed === undefined) {
    return snapshot.breakdown.filter(([key, , , reason]) => key === 'wasted' && reason === 'failed')
  }
  return snapshot.breakdown.filter(([key, , , reason]) =>
    key === metric && (metric !== 'wasted' || reason !== 'failed'))
}

const captureCountKeys = ['received', 'enqueued', 'duplicates', 'rejected', 'with_links', 'with_photos',
  'pending', 'done', 'failed', 'published', 'queued', 'wasted'] as const
export type CaptureCounts = Record<typeof captureCountKeys[number], number> & { held?: number }
export type CaptureBatch = CaptureCounts & {
  photos_attached?: number
  id: string
  pushed_at: string
  platform: string
  source_handle: string
  sort: string | null
  backfilled: boolean
}
export type CaptureActivity = { fetched_at: string; batches: CaptureBatch[] }

export type PipelineHealth = {
  photo_health_24h: {
    published_with_incoming_photos: number
    published_with_attached_photos: number
    listings_missing_photos: number
    latest_missing_at?: string | null
  }
  paused_sources: Array<{
    handle: string
    kind: string
    label: string | null
    paused_reason: string
    consecutive_failures: number
    last_run_at?: string | null
  }>
  extraction_failures_24h: {
    total_failed: number
    extraction_unusable: number
    openai_retry_failed: number
    latest_failed_at?: string | null
  }
}

type PipelineAlert = {
  id: string
  timestamp: string | null
  severity: 'Critical' | 'Warning'
  title: string
  detail: string
}

export function pipelineAlerts(health: PipelineHealth | undefined) {
  const alerts: PipelineAlert[] = (health?.paused_sources ?? []).map(source => {
    const name = source.label || source.handle
    const handle = name === source.handle ? '' : ` (${source.handle})`
    return {
      id: `${source.kind}:${source.handle}`,
      timestamp: source.last_run_at ?? null,
      severity: 'Warning',
      title: `${name}${handle}`,
      detail: source.paused_reason,
    }
  })

  const photos = health?.photo_health_24h
  if (photos) {
    const { published_with_incoming_photos: incoming, published_with_attached_photos: attached } = photos
    if (incoming >= 3 && percent(attached, incoming) < 25) {
      alerts.push({
        id: 'photo-attachment',
        timestamp: photos.latest_missing_at ?? null,
        severity: attached === 0 ? 'Critical' : 'Warning',
        title: attached === 0 ? 'Photo attachment outage' : 'Low photo attachment rate',
        detail: `${count(attached)} of ${count(incoming)} published listings with incoming photos had photos attached in the last 24h.`,
      })
    }
  }

  const failures = health?.extraction_failures_24h
  if (failures && (failures.extraction_unusable >= 5 || failures.openai_retry_failed >= 3 || failures.total_failed >= 10)) {
    alerts.push({
      id: 'extraction-failure',
      timestamp: failures.latest_failed_at ?? null,
      severity: 'Warning',
      title: 'Extraction failure spike',
      detail: `Last 24h · ${count(failures.total_failed)} total failed, ${count(failures.extraction_unusable)} unusable extractions, ${count(failures.openai_retry_failed)} OpenAI retries failed.`,
    })
  }

  return alerts.sort((a, b) => {
    if (a.timestamp === b.timestamp) return 0
    if (a.timestamp === null) return 1
    if (b.timestamp === null) return -1
    return Date.parse(b.timestamp) - Date.parse(a.timestamp)
  })
}

const pollCountKeys = ['fetched_items', 'new_items', 'dup_items', 'skipped_items', 'published', 'queued', 'wasted'] as const
export type PollCounts = Record<typeof pollCountKeys[number], number> & { failed?: number }
export type PollRun = PollCounts & {
  id: string
  started_at: string
  finished_at: string | null
  duration_ms: number | null
  source: string
  handle: string
  label: string
  status: 'ok' | 'partial' | 'failed' | 'blocked' | 'running'
  error: string | null
}
export type PollActivity = { fetched_at: string; runs: PollRun[] }

export function totalPollCounts(runs: PollCounts[]) {
  const totals = Object.fromEntries(pollCountKeys.map(key =>
    [key, runs.reduce((total, run) => total + run[key], 0)])) as PollCounts
  totals.failed = runs.reduce((total, run) => total + (run.failed ?? 0), 0)
  return totals
}

export function pollDuration(milliseconds: number | null) {
  return milliseconds === null ? '—' : (milliseconds / 1000).toLocaleString('en-IN', {
    maximumFractionDigits: 1,
  }) + 's'
}

const istDateTime = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  timeZone: 'Asia/Kolkata',
})
export const captureTime = (timestamp: string) => istDateTime.format(Date.parse(timestamp)) + ' IST'
export const captureSource = (platform: string) => platform === 'wa_channel' ? 'channel' : platform

export function relativeCaptureTime(timestamp: string, now: number) {
  const elapsed = now - Date.parse(timestamp)
  if (elapsed >= dayMs) return `${count(Math.floor(elapsed / dayMs))}d ago`
  if (elapsed >= hourMs) return `${count(Math.floor(elapsed / hourMs))}h ago`
  if (elapsed >= 60_000) return `${count(Math.floor(elapsed / 60_000))}m ago`
  return 'just now'
}

export function totalCaptureCounts(batches: CaptureBatch[]) {
  const totals = Object.fromEntries(captureCountKeys.map(key =>
    [key, batches.reduce((total, batch) => total + batch[key], 0)])) as CaptureCounts
  totals.held = batches.reduce((total, batch) => total + (batch.held ?? 0), 0)
  return totals
}

const windows: Record<Range, number> = { '7d': 7, '30d': 30, '90d': 90, all: 90 }
const dimensionIndex = { source: 1, city: 2, reason: 3 } as const
const dateLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const number = new Intl.NumberFormat('en-IN')

export const count = (value: number) => number.format(value)
export const percent = (part: number, total: number) => total ? 100 * part / total : 0
export const pct = (part: number, total: number) => `${Math.round(percent(part, total))}%`

export function labelFor(key: string) {
  const labels: Record<string, string> = {
    channel: 'WhatsApp', nobroker: 'NoBroker', magicbricks: 'MagicBricks', rentmeup: 'RentMeUp',
    nextflat: 'NextFlat', flatmate: 'FlatMate', direct: 'Direct', incomplete: 'Incomplete extraction',
    skipped_prefilter: 'Prefiltered', rejected_intent: 'Intent rejected', expired_before_publish: 'Expired before publish',
    page_view: 'Page Views', listing_view: 'Listing Views', contact_click: 'Outbound Clicks',
    source_link_hold_expired: 'Source link hold expired',
    published: 'Published', signups: 'Signups', source_link_missing: 'Missing source link',
    total: 'Total live', added: 'Added', removed: 'Removed (churned)',
  }
  return labels[key] ?? findCity(key)?.name ?? key.replace(/(^|[_-])(\w)/g, (_, separator: string, letter: string) =>
    (separator ? ' ' : '') + letter.toUpperCase())
}

export function snapshotFreshness(timestamp: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(timestamp)) / 60_000))
  return `Last updated ${count(minutes)}m ago · On-demand snapshot`
}

export function nextRefresh(time: number) {
  const currentRefresh = Math.floor(time / refreshInterval) * refreshInterval + refreshOffset
  return currentRefresh > time ? currentRefresh : currentRefresh + refreshInterval
}

export function trackedDays(asOf: string, rows: TotalRow[]) {
  const start = rows.reduce((earliest, row) => row[5] && row[5] < earliest ? row[5] : earliest, asOf)
  return Math.max(1, (Date.parse(asOf) - Date.parse(start)) / dayMs + 1)
}

export function bucketLabel(day: string) {
  return dateLabel.format(Date.parse(day))
}

function dayString(time: number) {
  return new Date(time).toISOString().slice(0, 10)
}

export function bucketDays(asOf: string, range: Range, weekly = windows[range] === 90): Bucket[] {
  const end = Date.parse(asOf)
  const start = end - (windows[range] - 1) * dayMs
  const buckets = new Map<string, Bucket>()
  for (let time = start; time <= end; time += dayMs) {
    const day = dayString(time)
    const weekday = (new Date(time).getUTCDay() + 6) % 7
    const key = weekly ? dayString(time - weekday * dayMs) : day
    const bucket = buckets.get(key)
    if (bucket) bucket.last = day
    else buckets.set(key, { key, first: day, last: day })
  }
  return [...buckets.values()]
}

export function filterRows<T extends DailyRow | TotalRow>(rows: T[], { source, city }: Scope): T[] {
  return rows.filter(row => (!source || row[1] === source) && (!city || row[2] === city))
}

export function inBuckets(rows: DailyRow[], buckets: Bucket[]) {
  const first = buckets[0]?.first ?? ''
  const last = buckets.at(-1)?.last ?? ''
  return rows.filter(([day]) => day >= first && day <= last)
}

export function sumRows(rows: (DailyRow | TotalRow)[]) {
  return rows.reduce((sum, row) => sum + row[4], 0)
}

export function groupRows(rows: (DailyRow | TotalRow)[], dimension: Dimension) {
  const result: Record<string, number> = Object.create(null)
  for (const row of rows) {
    const key = row[dimensionIndex[dimension]]
    result[key] = (result[key] ?? 0) + row[4]
  }
  return result
}

export function seriesPoints(rows: DailyRow[], buckets: Bucket[], dimension: Dimension): Point[] {
  return buckets.map(({ key, first, last }) => ({
    key,
    label: first === last ? bucketLabel(first) : `${bucketLabel(first)} – ${bucketLabel(last)}`,
    values: groupRows(rows.filter(([day]) => day >= first && day <= last), dimension),
  }))
}

export function inventoryTrendPoints(addedRows: DailyRow[], removedRows: DailyRow[], buckets: Bucket[], liveNow: number): Point[] {
  const added = buckets.map(({ first, last }) => sumRows(addedRows.filter(([day]) => day >= first && day <= last)))
  const removed = buckets.map(({ first, last }) => sumRows(removedRows.filter(([day]) => day >= first && day <= last)))
  const totals = new Array<number>(buckets.length).fill(0)
  if (buckets.length > 0) {
    totals[buckets.length - 1] = Math.max(0, liveNow)
    for (let index = buckets.length - 2; index >= 0; index--) {
      totals[index] = Math.max(0, totals[index + 1]! - added[index + 1]! + removed[index + 1]!)
    }
  }
  return buckets.map(({ key, first, last }, index) => ({
    key,
    label: first === last ? bucketLabel(first) : `${bucketLabel(first)} – ${bucketLabel(last)}`,
    values: {
      total: totals[index] ?? 0,
      added: added[index] ?? 0,
      removed: removed[index] ?? 0,
    },
  }))
}

export function stackSegments(values: Record<string, number>, keys: string[]) {
  let start = 0
  return keys.flatMap(key => {
    const end = start + (values[key] ?? 0)
    const segment = end > start ? [{ key, start, end }] : []
    start = end
    return segment
  })
}

export function chartTicks(min: number, max: number, divisions = 4) {
  const rough = Math.max(1, (max - min) / divisions)
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const scale = [1, 2, 5, 10].find(step => step >= rough / magnitude) ?? 10
  const step = scale * magnitude
  const bottom = Math.floor(min / step) * step
  const top = Math.max(step, Math.ceil(max / step) * step)
  return Array.from({ length: 1 + (top - bottom) / step }, (_, index) => bottom + index * step)
}
