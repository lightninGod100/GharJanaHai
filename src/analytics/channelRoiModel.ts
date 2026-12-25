import { bucketDays, captureSource, percent, type Range } from './model'

export const unattributed = '__unattributed__'
const platformGroups = {
  facebook: 'social', reddit: 'social', wa_channel: 'social',
  telegram: 'automated', nobroker: 'automated', magicbricks: 'automated', nextflat: 'automated', rentmeup: 'automated',
} as const
export type ChannelPlatform = keyof typeof platformGroups
export type ChannelGroup = 'all' | 'social' | 'automated'
export const channelGroup = (platform: ChannelPlatform) => platformGroups[platform]
const metrics = ['scanned', 'explore', 'live_now', 'needs_review', 'processing', 'wasted', 'other',
  'duplicate', 'linkless', 'with_photos', 'photo_eligible'] as const
type Counts = Record<typeof metrics[number], number> & {
  failed: number
  last_captured_at: string | null
  waste_reasons: Record<string, number>
}

type Channel = { platform: ChannelPlatform; channel_key: string }
type Dimension = Channel & { label: string | null }
type Daily = Channel & Omit<Counts, 'failed'> & { day: string; city: string; failed?: number }
export type ChannelRoiSnapshot = { generated_at: string | null; channels: Dimension[]; rows: Daily[] }
export type ChannelRoiRow = Channel & Counts & { label: string }
export type ChannelRoiScope = { asOf: string; range: Range; city: string; source: string; group?: ChannelGroup }
export type ChannelRoiSort = 'label' | 'scanned' | 'explore' | 'roi' | 'needs_review' | 'wasted' | 'duplicate_rate' | 'last_captured_at'

const channelId = ({ platform, channel_key }: Channel) => JSON.stringify([platform, channel_key])
export const supportedChannelSource = (source: string) =>
  !source || Object.keys(platformGroups).some(platform => captureSource(platform) === source)
export const channelScanned = (row: Pick<Counts, 'scanned' | 'duplicate'>, excludeDuplicates: boolean) =>
  excludeDuplicates ? Math.max(0, row.scanned - row.duplicate) : row.scanned
export const channelWasted = (row: Pick<Counts, 'wasted' | 'waste_reasons'>, excludeDuplicates: boolean) =>
  excludeDuplicates ? Math.max(0, row.wasted - (row.waste_reasons.duplicate ?? 0)) : row.wasted
export const lowChannelData = (row: ChannelRoiRow, excludeDuplicates = false) =>
  channelScanned(row, excludeDuplicates) - row.processing - row.failed < 20

function emptyCounts(): Counts {
  return {
    scanned: 0, explore: 0, live_now: 0, needs_review: 0, processing: 0, failed: 0, wasted: 0, other: 0,
    duplicate: 0, linkless: 0, with_photos: 0, photo_eligible: 0, last_captured_at: null, waste_reasons: {},
  }
}

function addCounts(total: Counts, row: Daily) {
  for (const metric of metrics) total[metric] += row[metric]
  const legacyFailures = row.failed === undefined ? row.waste_reasons.failed ?? 0 : 0
  total.wasted -= legacyFailures
  total.failed += row.failed ?? legacyFailures
  if (row.last_captured_at && (!total.last_captured_at ||
      Date.parse(row.last_captured_at) > Date.parse(total.last_captured_at))) total.last_captured_at = row.last_captured_at
  for (const [reason, value] of Object.entries(row.waste_reasons)) {
    if (reason === 'failed') continue
    total.waste_reasons[reason] = (total.waste_reasons[reason] ?? 0) + value
  }
}

export function channelRoi(snapshot: ChannelRoiSnapshot, { asOf, range, city, source, group = 'all' }: ChannelRoiScope) {
  const first = range === 'all' ? '' : bucketDays(asOf, range)[0]?.first ?? ''
  const labels = new Map(snapshot.channels.map(channel => [channelId(channel), channel.label]))
  const rows = new Map<string, ChannelRoiRow>()
  const totals = emptyCounts()
  for (const day of snapshot.rows) {
    if (day.day < first || day.day > asOf || (city && city !== day.city) ||
      (source && source !== captureSource(day.platform)) || (group !== 'all' && channelGroup(day.platform) !== group)) continue
    const id = channelId(day)
    let row = rows.get(id)
    if (!row) {
      const { platform, channel_key } = day
      const fallback = platform === 'reddit' ? 'r/' + channel_key : channel_key
      const label = channel_key === unattributed ? 'Unattributed' : labels.get(id) || fallback
      row = { ...emptyCounts(), platform, channel_key, label }
      rows.set(id, row)
    }
    addCounts(row, day)
    addCounts(totals, day)
  }
  return { rows: [...rows.values()], totals }
}

function sortValue(row: ChannelRoiRow, key: ChannelRoiSort, excludeDuplicates: boolean) {
  if (key === 'roi') return percent(row.explore, channelScanned(row, excludeDuplicates))
  if (key === 'scanned') return channelScanned(row, excludeDuplicates)
  if (key === 'wasted') return channelWasted(row, excludeDuplicates)
  if (key === 'duplicate_rate') return percent(row.duplicate, row.scanned)
  if (key === 'last_captured_at') return row.last_captured_at ? Date.parse(row.last_captured_at) : 0
  return row[key]
}

const rank = (row: ChannelRoiRow, excludeDuplicates: boolean) =>
  row.channel_key === unattributed ? 2 : Number(lowChannelData(row, excludeDuplicates))

export function sortChannels(rows: ChannelRoiRow[], key: ChannelRoiSort, ascending: boolean, excludeDuplicates = false) {
  return [...rows].sort((a, b) => {
    const order = rank(a, excludeDuplicates) - rank(b, excludeDuplicates)
    if (order) return order
    const left = sortValue(a, key, excludeDuplicates)
    const right = sortValue(b, key, excludeDuplicates)
    const comparison = typeof left === 'string' ? left.localeCompare(String(right)) : left - Number(right)
    return (ascending ? comparison : -comparison) || a.label.localeCompare(b.label) || channelId(a).localeCompare(channelId(b))
  })
}
