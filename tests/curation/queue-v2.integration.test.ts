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
