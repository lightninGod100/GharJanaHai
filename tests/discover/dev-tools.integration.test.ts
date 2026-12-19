import { expect, it } from 'vitest'
import { hosted } from '../hunt/fixtures'

it('denies anonymous dev access and dev-only catalog filters', async () => {
  const { rpc } = hosted()
  const role = await rpc('is_dev_user', {})
  expect(role).toEqual({ status: 200, data: false })

  const unpublish = await rpc('dev_unpublish_listing', { p_listing_id: '00000000-0000-0000-0000-000000000000' })
  expect(unpublish.status).toBe(401)
  expect(unpublish.data.code).toBe('42501')

  for (const filters of [{ photo_mode: 'without' }, { platform: 'direct' }]) {
    const response = await rpc('discover', { p_query: { extent: [73.7, 18.4, 74.05, 18.7], filters } })
    expect(response.status).toBe(401)
    expect(response.data.code).toBe('42501')
  }
})

it('allows a signed-in test account to use dev tools and filters before paging', async () => {
  const { rpc, signIn } = hosted()
  const { access_token } = await signIn('OWNER')
  expect(await rpc('is_dev_user', {}, access_token)).toEqual({ status: 200, data: true })

  const listingId = crypto.randomUUID()
  expect(await rpc('dev_unpublish_listing', { p_listing_id: listingId }, access_token)).toEqual({
    status: 200, data: { ok: true, id: listingId },
  })

  const query = {
    extent: [73.45, 18.15, 74.44, 19.14],
    filters: { platform: 'direct', photo_mode: 'without' },
    page_size: 1,
  }
  const first = await rpc('discover', { p_query: query }, access_token)
  expect(first.status).toBe(200)
  expect(first.data.pins.length).toBeGreaterThan(1)
  expect(first.data.cards).toHaveLength(1)
  expect(first.data.cards[0]).toMatchObject({ platform: 'direct', thumbnail_key: null })
  expect(first.data.next_cursor).toBeTruthy()

  const next = await rpc('discover', { p_query: { ...query, cursor: first.data.next_cursor } }, access_token)
  expect(next.status).toBe(200)
  expect(next.data.cards).toHaveLength(1)
  expect(next.data.cards[0]).toMatchObject({ platform: 'direct', thumbnail_key: null })
  expect(next.data.cards[0].id).not.toBe(first.data.cards[0].id)
  expect(next.data.pins).toEqual([])
})
