import { describe, expect, it } from 'vitest'
import { channelRoi, lowChannelData, sortChannels, supportedChannelSource, unattributed,
  type ChannelRoiScope, type ChannelRoiSnapshot } from './channelRoiModel'
import { labelFor, percent } from './model'

const daily: ChannelRoiSnapshot['rows'][number] = {
  day: '2026-12-22', city: 'pune', platform: 'facebook', channel_key: 'housing',
  scanned: 25, explore: 10, live_now: 3, needs_review: 2, processing: 2, wasted: 11, other: 0,
  duplicate: 1, linkless: 3, with_photos: 2, photo_eligible: 25,
  last_captured_at: '2026-12-22T06:00:00+00:00', waste_reasons: { failed: 3, duplicate: 1, incomplete: 7 },
}
const snapshot: ChannelRoiSnapshot = {
  generated_at: '2026-12-22T09:06:00Z',
  channels: [{ platform: 'facebook', channel_key: 'housing', label: 'Housing group' }],
  rows: [
    daily,
    { ...daily, city: 'bengaluru', explore: 11, wasted: 9, other: 1, last_captured_at: '2026-12-22T13:00:00+05:30',
      waste_reasons: { failed: 2, duplicate: 1, incomplete: 6 } },
    { ...daily, city: 'bengaluru', platform: 'reddit', day: '2026-12-10', channel_key: 'housing', scanned: 100, explore: 3 },
    { ...daily, platform: 'wa_channel', channel_key: 'MixedCase', scanned: 23, explore: 12 },
    { ...daily, channel_key: unattributed, scanned: 7, explore: 6 },
  ],
}
const scope: ChannelRoiScope = { asOf: '2026-12-22', range: '30d', source: '', city: '' }

describe('channel ROI', () => {
  it('merges days and cities by platform and channel and sums the reason buckets', () => {
    const { rows, totals } = channelRoi(snapshot, scope)
    expect(rows.find(row => row.label === 'Housing group')).toMatchObject({
      scanned: 50, explore: 21, wasted: 15, failed: 5, last_captured_at: '2026-12-22T13:00:00+05:30',
      waste_reasons: { duplicate: 2, incomplete: 13 },
    })
    expect(rows.find(row => row.platform === 'reddit')?.label).toBe('r/housing')
    expect(percent(totals.explore, totals.scanned)).toBeCloseTo(100 * 42 / 180)
  })

  it('uses inclusive Kolkata days, city and the shared source values', () => {
    expect(channelRoi(snapshot, { ...scope, range: '7d', city: 'bengaluru' }).totals.scanned).toBe(25)
    expect(channelRoi(snapshot, { ...scope, range: '7d', source: 'channel' }).rows.map(row => row.label))
      .toEqual(['MixedCase'])
    expect(channelRoi(snapshot, { ...scope, range: 'all', source: 'reddit' }).totals.scanned).toBe(100)
    expect(supportedChannelSource('nobroker')).toBe(false)
    const empty = channelRoi(snapshot, { ...scope, source: 'nobroker' })
    expect(empty.rows).toEqual([])
    expect(percent(empty.totals.explore, empty.totals.scanned)).toBe(0)
  })

  it('subtracts processing and failed rows for the threshold and pins unranked groups', () => {
    const { rows } = channelRoi(snapshot, { ...scope, city: 'pune' })
    expect(sortChannels(rows, 'roi', false).map(row => [row.label, lowChannelData(row)]))
      .toEqual([['Housing group', false], ['MixedCase', true], ['Unattributed', true]])
    expect(sortChannels(rows, 'scanned', true).map(row => row.label))
      .toEqual(['Housing group', 'MixedCase', 'Unattributed'])
  })

  it('filters Hyderabad independently and formats its dashboard label', () => {
    const withHyderabad = { ...snapshot, rows: [...snapshot.rows,
      { ...daily, city: 'hyderabad', scanned: 19, explore: 5 },
    ] }
    const { rows, totals } = channelRoi(withHyderabad, { ...scope, city: 'hyderabad' })
    expect(rows.map(row => row.label)).toEqual(['Housing group'])
    expect(totals).toMatchObject({ scanned: 19, explore: 5 })
    expect(labelFor('hyderabad')).toBe('Hyderabad')
  })
})
