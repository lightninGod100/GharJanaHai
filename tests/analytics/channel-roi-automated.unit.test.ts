import { describe, expect, it } from 'vitest'
import { channelGroup, channelRoi, channelScanned, channelWasted, lowChannelData, sortChannels, supportedChannelSource,
  type ChannelPlatform, type ChannelRoiScope, type ChannelRoiSnapshot } from '../../src/analytics/channelRoiModel'
import { percent } from '../../src/analytics/model'

const scope: ChannelRoiScope = { asOf: '2026-12-25', range: '7d', city: '', source: '' }
const daily: ChannelRoiSnapshot['rows'][number] = {
  day: scope.asOf, city: 'pune', platform: 'facebook', channel_key: 'housing',
  scanned: 40, explore: 10, live_now: 5, needs_review: 0, processing: 1, failed: 1,
  wasted: 23, other: 5, duplicate: 17, linkless: 0, with_photos: 0, photo_eligible: 0,
  last_captured_at: '2026-12-25T02:00:00Z', waste_reasons: { duplicate: 17, incomplete: 6 },
}
const automated = ['telegram', 'nobroker', 'magicbricks', 'nextflat', 'rentmeup'] as const
const social = ['facebook', 'reddit', 'wa_channel'] as const
const snapshot: ChannelRoiSnapshot = {
  generated_at: daily.last_captured_at, channels: [],
  rows: [...social, ...automated].map(platform => ({ ...daily, platform })),
}

describe('Channel ROI filters', () => {
  it.each(automated)('recognizes %s as an automated dashboard source', platform => {
    expect(supportedChannelSource(platform)).toBe(true)
    expect(channelGroup(platform)).toBe('automated')
    expect(channelRoi(snapshot, { ...scope, source: platform, group: 'automated' }).rows.map(row => row.platform))
      .toEqual([platform])
    expect(channelRoi(snapshot, { ...scope, source: platform, group: 'social' }).rows).toEqual([])
  })

  it.each<{ group: 'all' | 'social' | 'automated'; platforms: readonly ChannelPlatform[] }>([
    { group: 'all', platforms: [...social, ...automated] }, { group: 'social', platforms: social },
    { group: 'automated', platforms: automated },
  ])('scopes rows and totals to $group', ({ group, platforms }) => {
    const { rows, totals } = channelRoi(snapshot, { ...scope, group })
    expect(rows.map(row => row.platform)).toEqual(platforms)
    expect(totals.scanned).toBe(40 * platforms.length)
  })

  it('adjusts scanned, wasted, ROI and ordering for rows and the total', () => {
    const { rows: [facebook, telegram], rows, totals } = channelRoi({ ...snapshot, rows: [
      daily, { ...daily, platform: 'telegram', explore: 14, wasted: 5, duplicate: 1, waste_reasons: { incomplete: 5 } },
    ] }, scope)
    expect(channelScanned(facebook!, true)).toBe(23)
    expect(channelWasted(facebook!, true)).toBe(6)
    expect(channelWasted(telegram!, true)).toBe(5)
    expect(percent(facebook!.explore, channelScanned(facebook!, true))).toBeCloseTo(1000 / 23)
    expect(channelScanned(totals, true)).toBe(62)
    expect(channelWasted(totals, true)).toBe(11)
    expect(percent(totals.explore, channelScanned(totals, true))).toBeCloseTo(2400 / 62)
    expect(sortChannels(rows, 'roi', false).map(row => row.platform)).toEqual(['telegram', 'facebook'])
    expect(sortChannels(rows, 'roi', false, true).map(row => row.platform)).toEqual(['facebook', 'telegram'])
    expect(lowChannelData({ ...facebook!, duplicate: 18 }, true)).toBe(false)
    expect(lowChannelData({ ...facebook!, duplicate: 19 }, true)).toBe(true)
    expect(lowChannelData({ ...facebook!, duplicate: 19 })).toBe(false)
    expect(channelScanned({ scanned: 0, duplicate: 1 }, true)).toBe(0)
    expect(channelWasted({ wasted: 0, waste_reasons: { duplicate: 1 } }, true)).toBe(0)
  })
})
