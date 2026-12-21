import { expect, it } from 'vitest'
import { query } from '../waitlist/fixtures'

it('schedules RentMeUp and accepts only listing links as its publication source', () => {
  const rows = query('select kind, enabled, cadence_minutes, config, ' +
    "private.usable_post_url('https://rentmeup.in/property/details/1201/3bhk-flat') as detail_ok, " +
    "private.usable_post_url('https://rentmeup.in/flats-and-rooms-in-pune') as search_ok, " +
    "private.curation_platform('https://rentmeup.in/property/details/1201/3bhk-flat', kind, handle) as platform " +
    "from private.ingest_sources where handle = 'rentmeup_pune'")
  expect(rows).toEqual([{
    kind: 'portal_search', enabled: true, cadence_minutes: 360,
    config: { url: 'https://rentmeup.in/flats-and-rooms-in-pune', access: 'Public listing on RentMeUp' },
    detail_ok: true, search_ok: false, platform: 'rentmeup',
  }])
}, 30_000)
