import { describe, expect, it } from 'vitest'
import { bucketDays, filterRows, nextRefresh, percent, seriesPoints, stackSegments, trackedDays, captureSource, captureTime, relativeCaptureTime } from './model'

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
      ['2026-12-22', 'reddit', 'bangalore', '', 5],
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

  it('aligns cache freshness to minute 7 of the next applicable hour', () => {
    expect(new Date(nextRefresh(Date.parse('2026-12-22T08:03:00Z'))).toISOString()).toBe('2026-12-22T08:07:30.000Z')
    expect(new Date(nextRefresh(Date.parse('2026-12-22T08:08:00Z'))).toISOString()).toBe('2026-12-22T09:07:30.000Z')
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
