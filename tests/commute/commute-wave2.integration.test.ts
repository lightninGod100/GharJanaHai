import { expect, it } from 'vitest'
import { dev, eon, extent, hidden, keyOf } from './fixtures'

it('returns every hub in one listing response and can omit POIs from page context', async () => {
  const rpc = dev()
  const catalog = await rpc('discover', { p_query: { extent } })
  expect(catalog.status).toBe(200)
  const refs = catalog.data.cards.map(({ kind, id }: {kind: string; id: string}) => ({ kind, id }))
  const response = await rpc('commute_context', { p_refs: refs, p_destination: eon })
  expect(response.status).toBe(200)
  const legacy = response.data
  const ref = refs.find((ref: {kind: string; id: string}) => legacy.entries[keyOf(ref)]?.pois.length > 0)
  expect(ref, 'public listing with nearby POIs').toBeDefined()
  const entry = legacy.entries[keyOf(ref)]
  const compact = await rpc('commute_context', { p_refs: [ref], p_destination: eon, p_include_pois: false })
  expect(compact.status).toBe(200)
  expect(compact.data.entries[keyOf(ref)]).toEqual({ ...entry, pois: [] })
  const all = await rpc('listing_commute_all_hubs', { p_ref: ref })
  expect(all.status).toBe(200)
  const { baseline, straight_line_m, distance_kind, peak_available, is_demo, ...location } = entry
  expect(all.data).toMatchObject(location)
  expect(all.data.pois.length).toBeGreaterThan(0)
  expect(all.data.hubs).toEqual(legacy.hubs)
  expect(Object.keys(all.data.entries).sort()).toEqual(legacy.hubs.map((hub: {slug: string}) => hub.slug).sort())
  expect(all.data.entries[eon.slug]).toEqual({ baseline, straight_line_m, distance_kind, peak_available, is_demo })
  expect((await rpc('listing_commute_all_hubs', { p_ref: hidden[0] })).data).toBeNull()
  expect((await rpc('listing_commute_all_hubs', { p_ref: { ...ref, extra: true } })).status).toBe(400)
})
