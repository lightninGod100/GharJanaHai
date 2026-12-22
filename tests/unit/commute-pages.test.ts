import { expect, it } from 'vitest'
import { commuteQuery, mergeCommutePages, type Commute, type Destination } from '../../src/commute/data'

const eon: Destination = { kind: 'hub', slug: 'eon-it-park' }
const entry: Commute = {
  baseline: null, straight_line_m: 1500, distance_kind: 'straight_line',
  peak_available: false, is_demo: false, pois: [],
}

it('keeps the first commute key when a new catalog page is appended and merges both results', () => {
  const pageOne = [{ kind: 'vacancy', id: 'first' }] as const
  const pageTwo = [{ kind: 'place', id: 'second' }] as const
  const first = commuteQuery([...pageOne], eon, false)
  const queries = [commuteQuery([...pageOne], eon, false), commuteQuery([...pageTwo], eon, false)] as const
  expect(queries[0].queryKey).toEqual(first.queryKey)
  expect(queries[1].queryKey).not.toEqual(first.queryKey)
  expect(commuteQuery([...pageOne], eon).queryKey).not.toEqual(first.queryKey)

  const prior = { data: { 'vacancy:first': entry } }
  expect(mergeCommutePages([prior, {}])).toEqual(prior.data)
  const secondEntry = { ...entry, straight_line_m: 2700 }
  expect(mergeCommutePages([prior, { data: { 'place:second': secondEntry } }])).toEqual({
    'vacancy:first': entry, 'place:second': secondEntry,
  })
})
