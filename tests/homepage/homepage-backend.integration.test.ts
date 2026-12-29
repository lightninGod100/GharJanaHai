import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { approveRoomPost, auth, jwt, reviewedRoom, rpc } from '../connect/fixtures'
import { devEnv, testService } from '../import/fixtures'
import { query } from '../waitlist/fixtures'

const run = randomUUID()
const handle = 'home-' + run
const input = {
  display_name: 'Pune test renter', role_blurb: 'Looking near work', preferred_areas: ['Baner'],
  budget_min_inr: 8000, budget_max_inr: 14000, move_in: 'Next month', tags: ['Quiet'],
  gender: 'any', contact_channel: 'telegram', contact_handle: handle,
}
let owner: string
let other: string
let seeker: string
let seekerId: string
beforeAll(async () => {
  const { url, anonKey } = devEnv()
  const email = 'homepage-' + run + '@example.invalid'
  const password = randomUUID()
  const added = await testService().auth.admin.createUser({ email, password, email_confirm: true })
  if (added.error) throw added.error
  seekerId = added.data.user.id
  const login = await createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
    .auth.signInWithPassword({ email, password })
  if (login.error) throw login.error
  seeker = login.data.session.access_token
  ;[owner, other] = await Promise.all([auth('OWNER'), auth('OTHER')]).then(users => users.map(jwt)) as [string,string]
}, 30000)

afterAll(async () => {
  if (!seekerId) return
  let removalError
  try {
    query(`delete from private.usage_daily where subject='${seekerId}' and scope='contact_reveal'`)
  } finally {
    const removed = await testService().auth.admin.deleteUser(seekerId)
    removalError = removed.error
  }
  if (removalError) throw removalError
}, 45000)

async function ok(name: string, args: object = {}, token?: string) {
  const result = await rpc(name, args, token)
  expect(result.status, name + ' ' + (result.data?.code ?? '')).toBe(200)
  return result.data
}

it('summarizes the six cities in display order using the live Pune catalog', async () => {
  const cities = await ok('city_summary')
  expect(cities.map((city: {slug: string}) => city.slug)).toEqual(['pune','bengaluru','mumbai','hyderabad','delhi-ncr','chennai'])
  expect(cities[0]).toMatchObject({ name: 'Pune', public_enabled: true })
  expect(cities[0].live_count).toBeGreaterThan(0)
  for (const city of cities.slice(1)) expect(city).toMatchObject({ public_enabled: false, live_count: 0 })
  expect(query("select (public.city_summary()->0->>'live_count')::bigint = count(*) as matches from private.catalog_entries"))
    .toEqual([{ matches: true }])
}, 45000)

it('returns public charges and only attached thumbnails, and resolves both flatmate request signatures', async () => {
  const room = reviewedRoom()
  room.p_review.contact.handle = handle
  const { id } = await ok('publish_room', room, owner)
  try {
    expect((await approveRoomPost(id, await auth('CURATOR'))).status).toBe(204)
    const payload = { p_query: { extent: [74.059,18.709,74.061,18.711], category: 'room' } }
    const card = async () => (await ok('discover', payload)).cards.find((item: {id: string}) => item.id === id)
    expect(await card()).toMatchObject({ thumbnail_key: null, charges: expect.arrayContaining([expect.objectContaining({
      type: 'deposit', amount_inr: 24000,
    })]) })
    const insertPhoto = (state: string) => query(`insert into private.room_photos
      (listing_id,owner_id,state,thumbnail_key,detail_key,thumbnail_hash,detail_hash)
      select id,owner_id,'${state}','${run}/${state}','${run}/${state}-detail','test','test'
      from private.listings where id='${id}'`)
    insertPhoto('reserved')
    expect((await card()).thumbnail_key).toBeNull()
    insertPhoto('attached')
    const attached = await card()
    expect(attached.thumbnail_key).toBe(run + '/attached')
    expect(Object.keys(attached.charges[0]).sort()).toEqual([
      'amount_inr','due','first_payment_at_signing','multiplier_basis','multiplier_months','state','type',
    ])
    expect(JSON.stringify(attached)).not.toMatch(/evidence|contact_handle|detail_key|owner_id/)
    const basic = await ok('request_contact', { p_listing: id }, other)
    const withNote = await ok('request_contact', { p_listing: id, p_intro: '  Weekends work for me.  ' }, seeker)
    expect((await ok('my_listings', {}, owner)).find((listing: {id: string}) => listing.id === id).requests)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ id: basic.id, intro_note: null }),
        expect.objectContaining({ id: withNote.id, intro_note: 'Weekends work for me.' }),
      ]))
    expect((await rpc('request_contact', { p_listing: id, p_intro: '  ' }, seeker)).status).toBe(400)
  } finally {
    query(`delete from private.room_photos where listing_id='${id}';
      delete from private.listings where id='${id}';
      delete from private.contact_methods where handle='${handle}'`)
  }
}, 90000)

it('limits buddy disclosure to accepted active cards and leaves control with the owner', async () => {
  const demos = (await ok('list_search_buddies')).filter((item: {is_demo: boolean}) => item.is_demo)
  expect(demos.length).toBeGreaterThanOrEqual(3)
  expect((await rpc('request_buddy_connect', { p_buddy: demos[0].id, p_intro: 'Hello' }, seeker)).status).toBe(404)
  const { id } = await ok('post_search_buddy', { p_input: input }, owner)
  try {
    const review = await rpc('curator_review_buddy_post', { p_id: id, p_decision: 'approve' }, jwt(await auth('CURATOR')))
    expect(review.status).toBe(204)
    const publicRows = await ok('list_search_buddies')
    const publicCard = publicRows.find((card: {id: string}) => card.id === id)
    expect(publicCard).toMatchObject({ is_demo: false, is_owner: false, connection_state: null })
    expect(publicRows.indexOf(publicCard)).toBeLessThan(publicRows.findIndex((item: {is_demo: boolean}) => item.is_demo))
    for (const row of publicRows) {
      for (const key of ['contact_handle','contact_channel','owner_id']) expect(row).not.toHaveProperty(key)
    }
    const buddy = { p_buddy: id }
    expect((await rpc('request_buddy_connect', { ...buddy, p_intro: 'Self' }, owner)).status).toBe(404)
    expect((await rpc('request_buddy_connect', { ...buddy, p_intro: ' ' }, seeker)).status).toBe(400)
    const request = await ok('request_buddy_connect', { ...buddy, p_intro: '  Hi from Baner  ' }, seeker)
    expect(await ok('request_buddy_connect', { ...buddy, p_intro: 'Retry' }, seeker)).toEqual(request)
    expect((await rpc('reveal_buddy_contact', buddy, seeker)).status).toBe(404)
    expect((await rpc('decide_buddy_connect', { p_request: request.id, p_decision: 'accepted' }, other)).status).toBe(404)
    expect((await ok('my_search_buddies', {}, owner)).find((row: {id:string}) => row.id === id))
      .toMatchObject({ is_owner: true, requests: [expect.objectContaining({ id: request.id, intro_note: 'Hi from Baner', state: 'pending' })] })
    await ok('decide_buddy_connect', { p_request: request.id, p_decision: 'accepted' }, owner)
    expect((await ok('list_search_buddies', {}, seeker)).find((row: {id:string}) => row.id === id).connection_state).toBe('accepted')
    expect(await ok('reveal_buddy_contact', buddy, seeker)).toEqual({ channel: 'telegram', handle })
    expect(await ok('reveal_buddy_contact', buddy, seeker)).toEqual({ channel: 'telegram', handle })
    expect(query(`select used from private.usage_daily where subject='${seekerId}' and scope='contact_reveal'`)).toEqual([{used:1}])
    const declined = await ok('request_buddy_connect', { ...buddy, p_intro: 'Another intro' }, other)
    await ok('decide_buddy_connect', { p_request: declined.id, p_decision: 'declined' }, owner)
    expect((await rpc('reveal_buddy_contact', buddy, other)).status).toBe(404)
    expect(await ok('delete_search_buddy', buddy, other)).toEqual({deleted:false})
    query(`update private.search_buddies set expires_at=now()-interval '1 day' where id='${id}'`)
    expect((await rpc('reveal_buddy_contact', buddy, seeker)).status).toBe(404)
    expect((await rpc('request_buddy_connect', { ...buddy, p_intro: 'Expired' }, seeker)).status).toBe(404)
    expect((await ok('list_search_buddies')).some((row: {id:string}) => row.id === id)).toBe(false)
    expect(await ok('delete_search_buddy', buddy, owner)).toEqual({deleted:true})
  } finally {
    query(`delete from private.search_buddies where id='${id}'`)
  }
}, 90000)

it('enforces buddy field bounds and denies direct table access', async () => {
  for (const override of [{ display_name: 'x'.repeat(81) }, { role_blurb: null }, { preferred_areas: [] },
    { preferred_areas: ['  '] }, { tags: [1] }, { move_in: ' ' }, { contact_handle: null }]) {
    const result = await rpc('post_search_buddy', { p_input: { ...input, ...override } }, owner)
    try { expect(result.status).toBe(400) }
    finally { if (result.status === 200) await ok('delete_search_buddy', {p_buddy:result.data.id}, owner) }
  }
  const { url, anonKey } = devEnv()
  for (const table of ['search_buddies','buddy_connections']) {
    const res = await fetch(url + '/rest/v1/' + table, { headers: { apikey: anonKey, Authorization: 'Bearer ' + seeker, 'Accept-Profile': 'private' } })
    expect([403,406]).toContain(res.status)
  }
}, 45000)
