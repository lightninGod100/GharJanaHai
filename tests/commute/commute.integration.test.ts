import { beforeAll, expect, it } from 'vitest'
import { categories, dev, eon, extent, hidden, keyOf, place, presets, room, wtc } from './fixtures'

let rpc: ReturnType<typeof dev>

beforeAll(async () => {
  rpc = dev()
  const health = await rpc('listing_detail', { p_ref: room })
  expect(health.status, 'hosted catalog health prerequisite').toBe(200)
  expect(health.data, 'synthetic room prerequisite').toMatchObject({ ...room, is_demo: true })
})

async function context(refs: object[], destination: object | null) {
  const { status, data } = await rpc('commute_context', { p_refs: refs, p_destination: destination })
  expect(status, `commute_context: ${data?.code ?? 'no RPC error'}`).toBe(200)
  return data
}

it('S3-02 reads distinct morning modes, excludes hidden refs, and uses straight-line custom fallback', async () => {
  const cached = await context([room, place, ...hidden, { kind: 'place', id: room.id }], eon)
  expect(cached.hubs.map((hub: { name: string }) => hub.name)).toEqual(expect.arrayContaining(presets))
  expect(Object.keys(cached.entries).sort()).toEqual([keyOf(room), keyOf(place)].sort())
  expect(cached.entries[keyOf(room)]).toMatchObject({
    baseline: {
      car_seconds: 1140, motorbike_seconds: 660,
      precision: 'locality', direction: 'home_to_office',
    },
    peak_available: false,
    is_demo: true,
  })
  expect(cached.entries[keyOf(place)].baseline).toBeNull()
  expect(cached.entries[keyOf(place)].distance_kind).toBe('straight_line')
  expect(cached.entries[keyOf(place)].straight_line_m).toBeGreaterThan(100)

  const custom = await context([room], { kind: 'custom', point: [73.960, 18.560] })
  expect(custom.entries[keyOf(room)]).toMatchObject({
    baseline: null, distance_kind: 'straight_line', peak_available: false,
  })
  expect(custom.entries[keyOf(room)].straight_line_m).toBeGreaterThan(100)
  expect(custom.entries[keyOf(room)].straight_line_m).toBeLessThan(3000)

  const invalid = await rpc('commute_context', { p_refs: [room], p_destination: { kind: 'custom', point: [Infinity, 18.5] } })
  expect(invalid.status).toBe(400)
})

it('S3-03 reads only saved versioned context across catalog pan, filters, and detail', async () => {
  const before = await context([room], wtc)
  expect(before.entries[keyOf(room)].baseline).toMatchObject({
    car_seconds: 1380, motorbike_seconds: 840, direction: 'home_to_office',
  })
  const filtered = await rpc('discover', { p_query: {
    extent: [extent[0] + 0.01, extent[1], extent[2], extent[3]], category: 'room', filters: { veg_only: true },
  } })
  expect(filtered.status).toBe(200)
  expect(filtered.data.cards).toContainEqual(expect.objectContaining(room))
  const detail = await rpc('listing_detail', { p_ref: room })
  expect(detail.status).toBe(200)
  const after = await context([room], wtc)
  expect(after.entries[keyOf(room)]).toEqual(before.entries[keyOf(room)])
})

it('S3-04 lists nearby display-only categories for vacancy and place using straight-line distances', async () => {
  const { entries } = await context([room, place], null)
  for (const ref of [room, place]) {
    const { pois } = entries[keyOf(ref)]
    expect(pois.map((poi: { category: string }) => poi.category).sort()).toEqual([...categories].sort())
    for (const item of pois) {
      expect(item).toMatchObject({ name: expect.stringMatching(/^Demo /), distance_kind: 'straight_line' })
      expect(item.distance_m).toBeGreaterThanOrEqual(0)
      expect(item.distance_m).toBeLessThanOrEqual(2000)
    }
    expect(pois.some((poi: { name: string }) => /out of range/.test(poi.name))).toBe(false)
  }
})

it('returns the closest metro beyond 2 km independently of the office destination', async () => {
  const withoutOffice = await context([room], null)
  const withOffice = await context([room], eon)
  const metro = withoutOffice.entries[keyOf(room)].nearest_metro
  expect(metro).toMatchObject({ name: 'Ramwadi', line: 'Aqua Line', distance_kind: 'straight_line' })
  expect(Number.isInteger(metro.distance_m)).toBe(true)
  expect(metro.distance_m).toBeGreaterThan(2000)
  expect(withOffice.entries[keyOf(room)].nearest_metro).toEqual(metro)
})
