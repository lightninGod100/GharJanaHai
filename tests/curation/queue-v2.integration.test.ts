import { randomUUID } from 'node:crypto'
import { query as fixtureQuery } from '../waitlist/fixtures'
import { expect, it } from 'vitest'
import { auth, rpc } from '../import/fixtures'

it('guards queue and detail RPCs and returns an empty page for non-matching filters', async () => {
  const [curator, owner] = await Promise.all([auth('CURATOR'), auth('OWNER')])
  const request = { p_request_id: '00000000-0000-4000-8000-000000000000' }
  const query = { p_query: { status: 'all', q: request.p_request_id, platform: 'reddit', limit: 1 } }
  for (const [name, args] of [['list_curation_v2', query], ['get_curation_detail', request]] as const) {
    expect((await rpc(name, args, owner.session.access_token)).status).toBe(403)
    expect((await rpc(name, args)).status).toBeGreaterThanOrEqual(400)
  }
  const response = await rpc('list_curation_v2', query, curator.session.access_token)
  expect(response.status).toBe(200)
  expect(response.data).toMatchObject({
    items: [], next_cursor: null, counts: { filtered_total: 0 }, available_flags: [], available_platforms: [],
  })
  const detail = await rpc('get_curation_detail', request, curator.session.access_token)
  expect(detail.status).toBe(200)
  expect(detail.data).toBeNull()
})

it('hides synthetic submissions from the queue and facets until opted in', async () => {
  const { session } = await auth('CURATOR')
  const call = (name: string, args: object) => rpc(name, args, session.access_token)
  const title = '[Test] Queue ' + randomUUID()
  const id = randomUUID()
  fixtureQuery(`insert into private.share_requests (id, owner_id, create_key, state, input_kind, flags, preview)
    values ('${id}', '${session.user.id}', gen_random_uuid(), 'pending', 'paste', array['broker'],
      jsonb_build_object('title', '${title}'))`)
  try {
    const query = { status: 'pending', q: title }
    const hidden = await call('list_curation_v2', { p_query: query })
    const shown = await call('list_curation_v2', { p_query: { ...query, show_test: true } })
    expect(hidden.status).toBe(200)
    expect(shown.status).toBe(200)
    expect(hidden.data).toMatchObject({
      items: [], counts: { filtered_total: 0 }, available_platforms: [], available_flags: [],
    })
    expect(shown.data).toMatchObject({
      items: [{ id, is_test: true }],
      counts: { filtered_total: 1 },
      available_flags: [{ flag: 'broker', count: 1 }],
      available_platforms: [{ platform: 'direct', count: 1 }],
    })
    expect(shown.data.counts.pending).toBeGreaterThan(hidden.data.counts.pending)
  } finally {
    fixtureQuery(`delete from private.share_requests where id = '${id}' and owner_id = '${session.user.id}'`)
  }
}, 90_000)

it('filters manual submissions by city and keeps the other city available', async () => {
  const { session } = await auth('CURATOR')
  const title = '[Test] City queue ' + randomUUID()
  const ids = [randomUUID(), randomUUID()]
  fixtureQuery(`insert into private.share_requests (id, owner_id, create_key, state, input_kind, preview)
    select fixture.id, '${session.user.id}', gen_random_uuid(), 'pending', 'paste',
      jsonb_build_object('title', '${title}', 'locality_id', locality.id)
    from (values ('${ids[0]}'::uuid, 'pune'), ('${ids[1]}'::uuid, 'bengaluru')) fixture(id, city)
    join private.cities c on c.slug = fixture.city
    cross join lateral (select id from private.localities where city_id = c.id order by id limit 1) locality`)
  try {
    const response = await rpc('list_curation_v2', {
      p_query: { status: 'pending', q: title, show_test: true, city: 'pune' },
    }, session.access_token)
    expect(response.status).toBe(200)
    expect(response.data.items).toEqual([expect.objectContaining({ id: ids[0], city: 'pune' })])
    expect(response.data.counts.filtered_total).toBe(1)
    expect(response.data.available_cities).toEqual(expect.arrayContaining([
      { city: 'pune', count: 1 }, { city: 'bengaluru', count: 1 },
    ]))
  } finally {
    fixtureQuery(`delete from private.share_requests where id in ('${ids[0]}', '${ids[1]}')
      and owner_id = '${session.user.id}'`)
  }
}, 90_000)

it('moves stale pending and needs-changes submissions into the expired queue', async () => {
  const { session } = await auth('CURATOR')
  const title = '[Test] Expired queue ' + randomUUID()
  const expiredPending = randomUUID()
  const expiredNeedsChanges = randomUUID()
  const undatedPending = randomUUID()
  const freshNeedsChanges = randomUUID()
  fixtureQuery(`insert into private.share_requests (id, owner_id, create_key, state, input_kind, flags, preview)
    select fixtures.id, '${session.user.id}', gen_random_uuid(), fixtures.state, 'paste', array['broker'],
      jsonb_build_object('title', '${title}', 'posted_on', fixtures.posted_on)
    from (values
      ('${expiredPending}'::uuid, 'pending', current_date - 30),
      ('${expiredNeedsChanges}'::uuid, 'needs_changes', current_date - 30),
      ('${undatedPending}'::uuid, 'pending', null),
      ('${freshNeedsChanges}'::uuid, 'needs_changes', current_date)
    ) fixtures(id, state, posted_on)`)
  try {
    const list = async (status: string, filters: object = {}) => {
      const response = await rpc('list_curation_v2', {
        p_query: { status, q: title, show_test: true, ...filters },
      }, session.access_token)
      expect(response.status).toBe(200)
      return response.data
    }
    const [pending, needsChanges, expired, all, hidden] = await Promise.all([
      list('pending'),
      list('needs_changes'),
      list('expired', { platform: 'direct', flag: 'expired' }),
      list('all'),
      list('expired', { show_test: false }),
    ])
    expect(pending.items.map((item: { id: string }) => item.id)).toEqual([undatedPending])
    expect(needsChanges.items.map((item: { id: string }) => item.id)).toEqual([freshNeedsChanges])
    expect(expired.items).toHaveLength(2)
    expect(expired.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: expiredPending, state: 'pending', flags: ['broker', 'expired'] }),
      expect.objectContaining({ id: expiredNeedsChanges, state: 'needs_changes', flags: ['broker', 'expired'] }),
    ]))
    for (const item of expired.items) expect(item).not.toHaveProperty('is_expired')
    expect(expired.counts.filtered_total).toBe(2)
    expect(expired.counts.expired).toBeGreaterThanOrEqual(2)
    expect(expired.available_flags).toEqual([{ flag: 'broker', count: 2 }, { flag: 'expired', count: 2 }])
    expect(expired.available_platforms).toEqual([{ platform: 'direct', count: 2 }])
    expect(all.counts.filtered_total).toBe(4)
    expect(hidden.items).toEqual([])
  } finally {
    fixtureQuery(`delete from private.share_requests where id in
      ('${expiredPending}', '${expiredNeedsChanges}', '${undatedPending}', '${freshNeedsChanges}')`)
  }
}, 90_000)

it('updates curator comments and dismisses pending and commented submissions, including expired ones', async () => {
  const [curator, owner] = await Promise.all([auth('CURATOR'), auth('OWNER')])
  const title = '[Test] Dismiss queue ' + randomUUID()
  const pending = randomUUID()
  const commented = randomUUID()
  const expired = randomUUID()
  fixtureQuery(`insert into private.share_requests (id, owner_id, create_key, state, input_kind, preview)
    select ids.id, '${owner.session.user.id}', gen_random_uuid(), 'pending', 'paste',
      jsonb_build_object('title', '${title}', 'posted_on', ids.posted_on)
    from (values ('${pending}'::uuid, current_date), ('${commented}'::uuid, current_date),
      ('${expired}'::uuid, current_date - 30)) ids(id, posted_on)`)
  const review = (id: string, action: string, evidence = {}, jwt = curator.session.access_token) =>
    rpc('review_share', { p_request: id, p_action: action, p_evidence: evidence }, jwt)
  const list = async (status: string) => {
    const response = await rpc('list_curation_v2', {
      p_query: { status, q: title, show_test: true },
    }, curator.session.access_token)
    expect(response.status).toBe(200)
    return response.data
  }
  try {
    expect((await review(pending, 'dismiss', {}, owner.session.access_token)).status).toBe(403)
    const before = await list('dismissed')
    expect(before.items).toEqual([])
    expect((await review(commented, 'needs_changes', { reason: 'Check the rent' })).status).toBe(200)
    expect((await review(commented, 'needs_changes', { reason: 'Confirm the monthly rent' })).status).toBe(200)
    expect((await list('needs_changes')).items).toEqual([
      expect.objectContaining({ id: commented, reason: 'Confirm the monthly rent' }),
    ])
    for (const id of [pending, commented, expired]) {
      const response = await review(id, 'dismiss')
      expect(response.status).toBe(200)
      expect(response.data).toEqual({ id, state: 'dismissed' })
    }
    const [dismissed, all, ...active] = await Promise.all(
      ['dismissed', 'all', 'pending', 'needs_changes', 'expired'].map(list),
    )
    expect(dismissed.counts.dismissed).toBeGreaterThanOrEqual(before.counts.dismissed + 3)
    expect(dismissed.counts.filtered_total).toBe(3)
    expect(dismissed.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: pending, state: 'dismissed' }),
      expect.objectContaining({ id: commented, state: 'dismissed', reason: 'Confirm the monthly rent' }),
      expect.objectContaining({ id: expired, state: 'dismissed', flags: [] }),
    ]))
    expect(all.counts.filtered_total).toBe(3)
    for (const page of active) expect(page.items).toEqual([])
  } finally {
    fixtureQuery(`delete from private.share_requests where id in ('${pending}', '${commented}', '${expired}')`)
  }
}, 90_000)
