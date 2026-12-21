import { randomUUID } from 'node:crypto'
import { beforeAll, expect, it } from 'vitest'
import { calculateCosts } from '../../src/domain/costs'
import { expireSyntheticVacancy } from './expire-fixture'
import { bedCharges, hosted, manualLead, place, room, roomCharges } from './fixtures'
import type { HuntDraft, HuntStatus } from './fixtures'

const run = `S2 ${randomUUID()}`
const visitDate = '2099-01-15'
let dev: ReturnType<typeof hosted>
let owner: string
let other: string

beforeAll(async () => {
  dev = hosted()
  const [ownerSession, otherSession] = await Promise.all([dev.signIn('OWNER'), dev.signIn('OTHER')])
  expect(ownerSession.user.id, 'test-account isolation').not.toBe(otherSession.user.id)
  owner = ownerSession.access_token
  other = otherSession.access_token
  const publicRoom = await dev.rpc('listing_detail', { p_ref: room })
  expect(publicRoom.status, 'hosted catalog health prerequisite').toBe(200)
  expect(publicRoom.data, 'hosted synthetic vacancy prerequisite').toMatchObject(room)
}, 30_000)

async function rpc(name: string, params: object, token = owner) {
  const { status, data } = await dev.rpc(name, params, token)
  expect(status, `${name}: ${data?.code ?? 'no API error code'}`).toBe(200)
  return data
}

async function saveManual(item: HuntDraft) {
  const saved = await rpc('save_hunt', { p_item: item })
  expect(saved).toMatchObject({ id: expect.any(String) })
  return String(saved.id)
}

async function read(id: string) {
  return rpc('get_hunt', { p_id: id })
}

it('S2-02 persists a manual lead without a pin, then a pin outside Pune and private fields', async () => {
  const initial = manualLead(`${run} manual`)
  const id = await saveManual(initial)
  expect(await read(id)).toMatchObject({ id, ...initial, source_ref: null })

  const edited: HuntDraft = {
    ...initial, id, point: [77.5946, 12.9716], notes: `${run} private note`, visit_date: visitDate,
  }
  expect(await saveManual(edited)).toBe(id)
  expect(await read(id)).toMatchObject(edited)

  const retry = { ...initial, title: `${run} concurrent manual retry`, create_key: randomUUID() }
  const repeated = await Promise.all([
    rpc('save_hunt', { p_item: retry }),
    rpc('save_hunt', { p_item: retry }),
  ])
  expect(repeated[0]).toMatchObject({ id: expect.any(String) })
  expect(repeated[1]).toEqual(repeated[0])

  for (const extent of [[73.7, 18.4, 74.05, 18.7], [77.5, 12.9, 77.7, 13.1]]) {
    const publicResult = await dev.rpc('discover', { p_query: { extent } })
    expect(publicResult.status).toBe(200)
    expect([...publicResult.data.cards, ...publicResult.data.pins].map((entry: { title: string }) => entry.title))
      .not.toContain(initial.title)
  }
}, 25_000)

it('S2-03 protects both private leads against direct guest and second-account reads and writes', async () => {
  const leads = [
    manualLead(`${run} private A`, { notes: `${run} note A` }),
    manualLead(`${run} private B`, { notes: `${run} note B` }),
  ]
  for (const lead of leads) {
    const id = await saveManual(lead)
    expect(await read(id)).toMatchObject({ id, ...lead })

    for (const token of [other, undefined]) {
      const directRead = await dev.request(`hunt_items?id=eq.${id}&select=*`, { token })
      const directWrite = await dev.request(`hunt_items?id=eq.${id}`, {
        token, method: 'PATCH', body: { notes: 'unauthorized synthetic edit' },
      })
      const [privateRead, privateWrite] = await Promise.all([
        dev.request(`hunt_items?id=eq.${id}&select=*`, { token, schema: 'private' }),
        dev.request(`hunt_items?id=eq.${id}`, {
          token, schema: 'private', method: 'PATCH', body: { notes: 'unauthorized synthetic edit' },
        }),
      ])
      for (const response of [privateRead, privateWrite]) {
        expect(response.status).toBe(406)
        expect(response.data).toMatchObject({ code: 'PGRST106' })
        expect(JSON.stringify(response.data)).not.toContain(lead.notes)
      }
      const rpcRead = await dev.rpc('get_hunt', { p_id: id }, token)
      const rpcWrite = await dev.rpc('save_hunt', {
        p_item: { ...lead, id, notes: 'unauthorized synthetic edit' },
      }, token)
      for (const response of [directRead, directWrite, rpcRead, rpcWrite]) {
        expect([200, 204, 401, 403, 404]).toContain(response.status)
        if (response.status === 200) expect([null, []]).toContainEqual(response.data)
        expect(JSON.stringify(response.data)).not.toContain(lead.notes)
      }
      const list = await dev.rpc('list_hunt', {}, token)
      if (token) expect(list.status).toBe(200)
      else expect([200, 401, 403, 404]).toContain(list.status)
      if (list.status === 200) expect(list.data).not.toContainEqual(expect.objectContaining({ id }))
    }
    expect(await read(id)).toMatchObject({ id, ...lead })
    const edited = { ...lead, id, notes: `${lead.notes} owner edit` }
    expect(await saveManual(edited)).toBe(id)
    expect(await read(id)).toMatchObject(edited)
  }
}, 25_000)

it('S2-04 advances statuses, retains the expired vacancy snapshot and keeps a saved place typed', async () => {
  const id = dev.expirableId
  if (!id) throw new Error('Missing dedicated expirable Slice 2 fixture configuration.')
  const fixture = { kind: 'vacancy', id } as const
  const detail = await rpc('listing_detail', { p_ref: fixture })
  expect(detail).toMatchObject({ ...fixture, title: expect.stringMatching(/^S2 lifecycle /), is_demo: true })
  const query = { p_query: { extent: [74.05, 18.70, 74.07, 18.72], filters: { show_brokers: true } } }
  const before = await dev.rpc('discover', query)
  expect(before.status).toBe(200)
  expect(before.data.pins).toContainEqual(expect.objectContaining(fixture))
  const [saved, concurrent] = await Promise.all([
    rpc('save_listing', { p_ref: fixture }),
    rpc('save_listing', { p_ref: fixture }),
  ])
  expect(saved).toMatchObject({ id: expect.any(String) })
  expect(concurrent).toMatchObject({ id: saved.id })
  expect(await rpc('save_listing', { p_ref: fixture })).toMatchObject({ id: saved.id })
  expect(await read(saved.id)).toMatchObject({
    source_ref: fixture, source_expires_at: expect.any(String), status: 'shortlisted', snapshot: { title: detail.title },
  })

  const notes = `${run} preserved visit note`
  const states: HuntStatus[] = ['shortlisted', 'contacted', 'visit_scheduled', 'visited', 'finalized', 'rejected']
  for (const status of states) {
    await rpc('save_hunt', { p_item: { id: saved.id, status, visit_date: visitDate, notes } })
    expect(await read(saved.id)).toMatchObject({ status, visit_date: visitDate, notes })
  }

  const savedPlace = await rpc('save_listing', { p_ref: place })
  expect(savedPlace.id).not.toBe(saved.id)
  expect(await read(savedPlace.id)).toMatchObject({ source_ref: place, snapshot: { kind: 'place' } })
  expireSyntheticVacancy(id)
  expect(await rpc('listing_detail', { p_ref: fixture })).toBeNull()
  expect(await rpc('save_listing', { p_ref: fixture })).toMatchObject({ id: saved.id })
  const after = await dev.rpc('discover', query)
  expect(after.status).toBe(200)
  expect(after.data.pins).not.toContainEqual(expect.objectContaining(fixture))
  expect(await read(saved.id)).toMatchObject({
    source_ref: fixture, source_expires_at: expect.any(String), notes, visit_date: visitDate,
    status: 'rejected', snapshot: { title: detail.title },
  })
  const expired = await read(saved.id)
  expect(Date.parse(expired.source_expires_at)).toBeLessThanOrEqual(Date.now())
  expect(await rpc('list_hunt', {})).toContainEqual(expect.objectContaining({
    id: saved.id, source_expires_at: expired.source_expires_at,
  }))
  expect(await read(savedPlace.id)).toMatchObject({ source_ref: place, snapshot: { kind: 'place' } })
}, 50_000)

it('S2-05 round-trips distinct rent bases and complete/incomplete comparison charges', async () => {
  const complete = manualLead(`${run} room cost`, { rent_basis: 'room', charges: roomCharges })
  const incomplete = manualLead(`${run} bed cost`, { category: 'pg', rent_basis: 'bed', charges: bedCharges })
  const first = await read(await saveManual(complete))
  const second = await read(await saveManual(incomplete))

  expect(first).toMatchObject({ rent_basis: 'room', charges: roomCharges })
  expect(second).toMatchObject({ rent_basis: 'bed', charges: bedCharges })
  expect(calculateCosts(first.charges, first.rent_basis)).toEqual({
    monthly: { amount: 12000, complete: true }, signing: { amount: 36000, complete: true },
  })
  expect(calculateCosts(second.charges, second.rent_basis)).toEqual({
    monthly: { amount: 6000, complete: true }, signing: { amount: 9000, complete: false },
  })
}, 25_000)
