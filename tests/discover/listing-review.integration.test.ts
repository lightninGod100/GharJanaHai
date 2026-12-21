import { expect, it } from 'vitest'
import { auth, rpc } from '../import/fixtures'
import { destination, reviewFixture } from './listing-review-fixture'

it('gates the review queue, keeps a listing published, and reopens only changed evidence', async () => {
  const anon = await rpc('dev_listing_review_queue', {})
  expect(anon.data?.code).toBe('42501')
  const { session } = await auth('CURATOR')
  const jwt = session.access_token
  const listing = reviewFixture()
  const queue = async (includeTest = true) => {
    const result = await rpc('dev_listing_review_queue', includeTest ? { p_include_test: true } : {}, jwt)
    expect(result.status).toBe(200)
    return result.data.find((row: { listing_id: string }) => row.listing_id === listing.id)
  }
  try {
    expect((await listing.report()).error).toBeNull()
    expect(await queue(false)).toBeUndefined()
    const flagged = await queue()
    expect(flagged).toMatchObject({ reason: 'different_destination', final_url: destination, is_test: true })
    const keep = await rpc('dev_keep_listing_review', { p_listing_id: listing.id, p_revision: flagged.revision }, jwt)
    expect(keep.data).toBe(true)
    expect((await listing.report()).error).toBeNull()
    expect(await queue()).toBeUndefined()
    expect((await listing.report('removed_candidate')).error).toBeNull()
    expect(await queue()).toMatchObject({ reason: 'removed_candidate' })
    expect((await rpc('dev_keep_listing_review', { p_listing_id: listing.id, p_revision: flagged.revision }, jwt)).data).toBe(false)
    expect((await rpc('dev_unpublish_listing', { p_listing_id: listing.id }, jwt)).status).toBe(200)
    expect(await queue()).toBeUndefined()
  } finally { listing.remove() }
}, 90_000)

it('exposes pending reports and claims to devs and preserves claim restrictions', async () => {
  expect((await rpc('dev_listing_report_queue', {})).data?.code).toBe('42501')
  const { session } = await auth('CURATOR')
  const listing = reviewFixture()
  const jwt = session.access_token
  try {
    const claim = listing.addUserReport('claim')
    const report = listing.addUserReport('taken')
    const queue = async (includeTest = true) => {
      const result = await rpc('dev_listing_report_queue', includeTest ? { p_include_test: true } : {}, jwt)
      expect(result.status).toBe(200)
      return result.data.filter((row: { listing_id: string }) => row.listing_id === listing.id)
    }
    expect(await queue(false)).toEqual([])
    expect(await queue()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: claim, kind: 'claim', reason: 'Synthetic claim note', is_test: true }),
      expect.objectContaining({ id: report, kind: 'taken' }),
    ]))
    expect((await rpc('resolve_report', { p_report: claim, p_action: 'remove' }, jwt)).data?.code).toBe('22023')
    expect((await rpc('resolve_report', { p_report: claim, p_action: 'dismiss' }, jwt)).status).toBe(200)
    expect(await queue()).toEqual([expect.objectContaining({ id: report })])
    expect((await rpc('resolve_report', { p_report: report, p_action: 'remove' }, jwt)).status).toBe(200)
    expect(await queue()).toEqual([])
  } finally { listing.remove() }
}, 90_000)
