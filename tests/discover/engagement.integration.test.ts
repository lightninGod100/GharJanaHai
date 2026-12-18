import { expect, it } from 'vitest'
import { devEnv } from '../import/fixtures'

it('exposes anonymous view counts and validates events on hosted dev', async () => {
  const { url, anonKey } = devEnv()
  const rpc = (name: string, body: object) => fetch(url + '/rest/v1/rpc/' + name, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const count = await rpc('listing_view_count', {
    p_listing_kind: 'place', p_listing_id: crypto.randomUUID(),
  })
  expect(count.status).toBe(200)
  expect(await count.json()).toBe(0)
  const invalid = await rpc('track_event', { p_event_type: 'invalid', p_path: '/explore' })
  expect((await invalid.json()).code).toBe('22023')
})
