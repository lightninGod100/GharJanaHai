import { describe, expect, it } from 'vitest'
import { dailyMetric, snapshotMetric, type Snapshot, bucketDays, filterRows, inventoryTrendPoints, snapshotFreshness, nextRefresh, percent, seriesPoints, stackSegments, trackedDays, captureSource, captureTime, relativeCaptureTime, pollDuration, totalPollCounts } from './model'

describe('analytics calculations', () => {
  it('uses inclusive windows, Monday weeks, and the snapshot day at Kolkata midnight', () => {
    expect(bucketDays('2026-12-22', '7d').map(bucket => bucket.key)).toEqual([
      '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22',
    ])
    const weekly = bucketDays('2026-12-22', '90d')
    expect(weekly[0]?.first).toBe('2026-09-24')
    expect(weekly.at(-1)).toEqual({ key: '2026-12-21', first: '2026-12-21', last: '2026-12-22' })
    expect(bucketDays('2026-12-22', 'all')).toEqual(weekly)
  })

  it('reaggregates aligned and sparse series after filtering both dimensions', () => {
    const rows = filterRows([
      ['2026-12-20', 'reddit', 'pune', '', 2],
      ['2026-12-22', 'reddit', 'pune', '', 3],
      ['2026-12-22', 'reddit', 'bengaluru', '', 5],
      ['2026-12-22', 'facebook', 'pune', '', 8],
      ['2026-12-14', 'reddit', 'pune', '', 13],
    ], { source: 'reddit', city: 'pune' })
    const points = seriesPoints(rows, bucketDays('2026-12-22', '7d'), 'source')
    expect(points.map(point => point.values.reddit ?? 0)).toEqual([0, 0, 0, 0, 2, 0, 3])
  })

  it('averages all-time activity from the earliest tracked day in scope', () => {
    expect(trackedDays('2026-12-22', [['removed', 'reddit', 'pune', 'expired', 8, '2026-12-20'],
      ['added', 'reddit', 'pune', '', 12, '2026-12-15']])).toBe(8)
    expect(trackedDays('2026-12-22', [])).toBe(1)
  })

  it('stacks visible segments on a common baseline and handles a zero denominator', () => {
    expect(stackSegments({ reddit: 4, channel: 8, direct: 2 }, ['reddit', 'direct'])).toEqual([
      { key: 'reddit', start: 0, end: 4 }, { key: 'direct', start: 4, end: 6 },
    ])
    expect(percent(2, 0)).toBe(0)
    expect(percent(2, 8)).toBe(25)
  })

  it('shows on-demand snapshot age without a scheduled expiry', () => {
    const at = '2026-12-22T08:07:00Z'
    expect(snapshotFreshness(at, Date.parse(at) - 1)).toBe('Last updated 0m ago \u00b7 On-demand snapshot')
    expect(snapshotFreshness(at, Date.parse(at) + 210 * 60_000)).toBe('Last updated 210m ago \u00b7 On-demand snapshot')
  })

  it('aligns background snapshot reads to the next three-hour cache boundary', () => {
    expect(new Date(nextRefresh(Date.parse('2026-12-22T08:03:00Z'))).toISOString()).toBe('2026-12-22T09:07:30.000Z')
    expect(new Date(nextRefresh(Date.parse('2026-12-22T09:07:29Z'))).toISOString()).toBe('2026-12-22T09:07:30.000Z')
    expect(new Date(nextRefresh(Date.parse('2026-12-22T09:07:30Z'))).toISOString()).toBe('2026-12-22T12:07:30.000Z')
    expect(new Date(nextRefresh(Date.parse('2026-12-22T23:00:00Z'))).toISOString()).toBe('2026-12-23T00:07:30.000Z')
  })

  it('reconstructs daily total live alongside added and removed including churned exits', () => {
    const buckets = bucketDays('2026-12-22', '7d')
    const points = inventoryTrendPoints(
      [['2026-12-20', 'facebook', 'pune', '', 7], ['2026-12-22', 'reddit', 'pune', '', 5]],
      [['2026-12-21', 'facebook', 'pune', 'taken', 1], ['2026-12-22', 'facebook', 'pune', 'expired', 2]],
      buckets,
      10,
    )
    expect(points.map(point => point.values.added)).toEqual([0, 0, 0, 0, 7, 0, 5])
    expect(points.map(point => point.values.removed)).toEqual([0, 0, 0, 0, 0, 1, 2])
    expect(points.map(point => point.values.total)).toEqual([1, 1, 1, 1, 8, 7, 10])
  })
})

describe('capture push activity', () => {
  it('matches WhatsApp to the snapshot source and formats exact times in IST', () => {
    expect(captureSource('wa_channel')).toBe('channel')
    expect(captureSource('reddit')).toBe('reddit')
    const timestamp = '2026-12-22T20:45:15Z'
    expect(captureTime(timestamp)).toMatch(/23 Dec 2026.*02:15:15 IST/)
    expect(relativeCaptureTime(timestamp, Date.parse(timestamp) - 1000)).toBe('just now')
    expect(relativeCaptureTime(timestamp, Date.parse(timestamp) + 125_000)).toBe('2m ago')
  })
})

describe('automated poll activity', () => {
  it('sums the returned run counters without treating a running duration as zero', () => {
    const first = { fetched_items: 7, new_items: 4, dup_items: 2, skipped_items: 1, published: 2, queued: 1, wasted: 1, failed: 2 }
    const second = { fetched_items: 3, new_items: 2, dup_items: 0, skipped_items: 1, published: 0, queued: 2, wasted: 0 }
    expect(totalPollCounts([first, second])).toEqual({
      fetched_items: 10, new_items: 6, dup_items: 2, skipped_items: 2, published: 2, queued: 3, wasted: 1, failed: 2,
    })
    expect(pollDuration(null)).toBe('—')
    expect(pollDuration(0)).toBe('0s')
    expect(pollDuration(2399)).toBe('2.4s')
  })
})

it('separates legacy and current failures from content waste in daily and all-time views', () => {
  const failure = ['2026-12-22', 'facebook', 'chennai', 'failed', 3] as const
  const waste = ['2026-12-22', 'facebook', 'chennai', 'duplicate', 1] as const
  const legacy: Snapshot = {
    generated_at: '2026-12-22T08:00:00Z', as_of_day: '2026-12-22',
    totals: { added: 0, removed: 0, wasted: 4, archived: 0, signups: 0, date_unknown_removals: 0 },
    live_now: 0, in_review: { total: 0, source_link_missing: 0 },
    period_sessions: { '7d': 0, '30d': 0, '90d': 0, all: 0 },
    dimensions: { cities: ['chennai'], sources: ['facebook'] },
    daily: { added: [], removed: [], archived: [], signups: [], traffic: [], ingest_published: [], wasted: [[...failure], [...waste]] },
    breakdown: [['wasted', 'facebook', 'chennai', 'failed', 3], ['wasted', 'facebook', 'chennai', 'duplicate', 1]],
  }
  const current: Snapshot = {
    ...legacy,
    totals: { ...legacy.totals, failed: 3, wasted: 1 },
    daily: { ...legacy.daily, failed: [[...failure]], wasted: [[...waste]] },
    breakdown: [['failed', 'facebook', 'chennai', 'failed', 3], ['wasted', 'facebook', 'chennai', 'duplicate', 1]],
  }
  for (const snapshot of [legacy, current]) {
    expect(dailyMetric(snapshot, 'wasted')).toEqual([waste])
    expect(dailyMetric(snapshot, 'failed')).toEqual([failure])
    expect(snapshotMetric(snapshot, 'wasted').map(row => row[4])).toEqual([1])
    expect(snapshotMetric(snapshot, 'failed').map(row => row[4])).toEqual([3])
  }
})
