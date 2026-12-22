import { describe, expect, it } from 'vitest'
import { loadEnv } from 'vite'
import { auth } from '../import/fixtures'
import { calculateCosts } from '../../src/domain/costs'
import type { Card } from '../../src/discover/catalog'

const ref = 'cbrdkbgfgrricmimeaed'
const extent = [73.7, 18.4, 74.05, 18.7]
const room = '10000000-0000-4000-8000-000000000001'
const hidden = ['000000000004', '000000000005', '000000000006'].map((id) => '10000000-0000-4000-8000-' + id)
const place = '20000000-0000-4000-8000-000000000001'
const flat = '10000000-0000-4000-8000-000000000002'
const pg = '10000000-0000-4000-8000-000000000003'

function hosted(jwt?: string) {
  const env = loadEnv('test', process.cwd(), 'VITE_SUPABASE_')
  if (env.VITE_SUPABASE_URL?.replace(/\/$/, '') !== `https://${ref}.supabase.co` ||
      !env.VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')) {
    throw new Error('Point the catalog integration suite at the verified hosted dev project.')
  }
  const headers = { apikey: env.VITE_SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json', ...(jwt && { Authorization: 'Bearer ' + jwt }) }
  return {
    get: (path: string, schema = 'public') => fetch(`${env.VITE_SUPABASE_URL}/rest/v1/${path}`, {
      headers: { ...headers, 'Accept-Profile': schema },
    }),
    rpc: async (name: string, body: object, status = 200) => {
      const response = await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/rpc/${name}`, {
        method: 'POST', headers, body: JSON.stringify(body),
      })
      const data = await response.json()
      expect(response.status, JSON.stringify(data)).toBe(status)
      return data
    },
  }
}

async function devCatalog() {
  const { session } = await auth('CURATOR')
  const api = hosted(session.access_token)
  const discover = (query: { filters?: object; [key: string]: unknown } = {}) =>
    api.rpc('discover', { p_query: { extent, ...query, filters: { ...query.filters, show_test: true } } })
  return { api, discover }
}

describe('catalog on hosted development PostgREST', () => {
  it('omits pins on request and validates the new query options', async () => {
    const api = hosted()
    const base = { extent, page_size: 1 }
    const withPins = await api.rpc('discover', { p_query: base })
    const withoutPins = await api.rpc('discover', { p_query: { ...base, include_pins: false } })
    expect(withPins.pins.length).toBeGreaterThan(0)
    expect(withoutPins).toEqual({ ...withPins, pins: [], pins_truncated: false })
    for (const options of [{ sort: 'near' }, { sort: null }, { include_pins: 'false' },
      { unforeseen: true }, { filters: { has_photos: 'true' } }]) {
      expect(await api.rpc('discover', { p_query: { ...base, ...options } }, 400))
        .toMatchObject({ code: '22023' })
    }
  })

  it('paginates SQL sorts in order and binds cursors to the selected sort', async () => {
    const api = hosted()
    for (const sort of ['fresh', 'monthly_asc', 'monthly_desc', 'signing_asc', 'signing_desc']) {
      const query = { extent, sort, include_pins: false, page_size: 7 }
      const first = await api.rpc('discover', { p_query: query })
      expect(first.next_cursor).toBeTruthy()
      const second = await api.rpc('discover', { p_query: { ...query, cursor: first.next_cursor } })
      const cards: Card[] = [...first.cards, ...second.cards]
      expect(cards).toHaveLength(14)
      expect(new Set(cards.map(card => card.kind + ':' + card.id)).size).toBe(cards.length)
      const values = cards.map(card => {
        if (sort === 'fresh') return -Date.parse(card.posted_at ?? card.sort_at!)
        const { monthly, signing } = calculateCosts(card.charges, card.rent_basis)
        const amount = sort.startsWith('monthly')
          ? card.rent_inr === null ? null : Math.max(monthly.amount, card.rent_inr)
          : signing.complete || signing.amount > 0 ? signing.amount : null
        return amount === null ? Infinity : amount * (sort.endsWith('_desc') ? -1 : 1)
      })
      expect(values).toEqual([...values].sort((a, b) => a - b))
      expect(await api.rpc('discover', { p_query: { ...query, sort: 'recommended', cursor: first.next_cursor } }, 400))
        .toMatchObject({ code: '22023' })
    }
  })

  it('filters approved thumbnails and known monthly budgets through SQL', async () => {
    const api = hosted()
    const base = { extent, sort: 'monthly_asc', page_size: 10 }
    const budget = { monthly_budget: true, min_rent: 10000, max_rent: 25000 }
    const page = await api.rpc('discover', { p_query: { ...base, filters: { ...budget, has_photos: true } } })
    expect(page.cards.length).toBeGreaterThan(0)
    expect(page.pins.length).toBeGreaterThanOrEqual(page.cards.length)
    for (const card of page.cards as Card[]) {
      expect(card.kind).toBe('vacancy')
      expect(card.thumbnail_key).toBeTruthy()
      expect(card.rent_inr).not.toBeNull()
      const amount = Math.max(calculateCosts(card.charges, card.rent_basis).monthly.amount, card.rent_inr!)
      expect(amount).toBeGreaterThanOrEqual(budget.min_rent)
      expect(amount).toBeLessThanOrEqual(budget.max_rent)
    }
    const unfiltered = await api.rpc('discover', { p_query: base })
    expect(await api.rpc('discover', { p_query: { ...base, filters: { has_photos: false } } }))
      .toMatchObject({ cards: unfiltered.cards, pins: unfiltered.pins })
  })

  it('hides synthetic cards and pins by default and denies anonymous opt-in and direct detail', async () => {
    const ids = [room, place, '99999999-0000-4000-8000-000000000001']
    const { api } = await devCatalog()
    const anonymous = hosted()
    for (const viewer of [anonymous, api]) {
      const data = await viewer.rpc('discover', { p_query: { extent } })
      expect(data.cards.some((card: { id: string }) => ids.includes(card.id))).toBe(false)
      expect(data.pins.some((pin: { id: string }) => ids.includes(pin.id))).toBe(false)
    }
    for (const id of ids) {
      expect(await anonymous.rpc('listing_detail', { p_ref: { kind: id === place ? 'place' : 'vacancy', id } })).toBeNull()
    }
    for (const show_test of [true, false]) {
      expect(await anonymous.rpc('discover', { p_query: { extent, filters: { show_test } } }, 403))
        .toMatchObject({ code: '42501' })
    }
  })

  it('returns one contactable room and an independent PG place, omitting expired, revoked and uncontactable offers', async () => {
    const { discover } = await devCatalog()
    const data = await discover()
    const cards=[...data.cards]
    let cursor=data.next_cursor
    for(let pages=0;cursor && pages<8;pages++) {
      const next=await discover({cursor})
      cards.push(...next.cards)
      cursor=next.next_cursor
    }
    expect(cursor).toBeNull()
    expect(cards.map(({ id }: { id: string }) => id)).toEqual(expect.arrayContaining([room, pg, place, flat]))
    expect(cards.find((card: { id: string }) => card.id === flat)).toMatchObject({ is_broker: true })
    for (const id of hidden) expect(cards.map((card: { id: string }) => card.id)).not.toContain(id)
    expect(cards.find((card: { id: string }) => card.id === room)).toMatchObject({
      kind: 'vacancy', category: 'room', precision: 'exact_society', contact_kind: 'tenant_request', is_demo: true,
      cost_complete: true, is_test: true,
    })
    for (const title of ['Wakad room', 'Kharadi PG']) {
      expect(cards.find((card: { title: string }) => card.title === title)).toMatchObject({ cost_complete: false })
    }
    expect(data.pins.find((pin: { id: string }) => pin.id === place)).toMatchObject({
      kind: 'place', category: 'pg', precision: 'approx_area', rent_inr: null,
    })
    expect(data.pins.length).toBeGreaterThan(1)
  })

  it('filters confirmed attributes and excludes preferred/unknown from strict matches', async () => {
    const { discover } = await devCatalog()
    const filters = { veg_only: true, no_smoking: true, no_alcohol: true, attached_washroom: true, vibe: 'peaceful' }
    const data = await discover({ category: 'room', filters: { ...filters, bhk: 2, gender: 'any',
      furnishing: 'semi_furnished', move_in_by: '2099-01-01', max_rent: 12000 } })
    expect(data.cards.map((card: { id: string }) => card.id)).toEqual([room])
    expect((await discover({ category: 'pg', filters: { pg_sharing: 2 } })).cards.map((card: { id: string }) => card.id)).toEqual([pg])
    expect((await discover({ category: 'flat', filters: { show_brokers: true } })).cards.map((card: { id: string }) => card.id)).toContain(flat)
    const noBrokerage = await discover({ filters: { show_brokers: false } })
    expect(noBrokerage.cards.every((card: { is_broker: boolean | null }) => card.is_broker !== true)).toBe(true)
    expect(noBrokerage.pins.map((pin: { id: string }) => pin.id)).not.toContain(flat)
    expect((await discover({ category: 'room', filters: { ...filters, max_rent: 11999 } })).cards).toEqual([])
  })

  it('breaks tied confirmation times by typed ID and binds the cursor to its query', async () => {
    const { api, discover } = await devCatalog()
    // Only the two tied room fixtures are in this scope. Newly seen PG places are outside it.
    const tiedScope={extent:[73.76,18.54,73.96,18.61],category:'room',page_size:1}
    const first = await discover(tiedScope)
    expect(first.cards).toHaveLength(1)
    expect(first.next_cursor).toBeTruthy()
    const second = await discover({ ...tiedScope,cursor: first.next_cursor })
    expect(second.cards).toHaveLength(1)
    expect(second.cards[0].id).not.toBe(first.cards[0].id)
    expect(first.cards[0].sort_at).toBe(second.cards[0].sort_at)
    expect(first.cards[0].kind + ':' + first.cards[0].id < second.cards[0].kind + ':' + second.cards[0].id).toBe(true)
    expect([first.cards[0].id,second.cards[0].id]).toEqual([room,'10000000-0000-4000-8000-000000000007'])
    await api.rpc('discover', { p_query: { ...tiedScope,category: 'pg', filters: {show_test: true}, cursor: first.next_cursor } }, 400)
    await hosted().rpc('discover', { p_query: { extent: [71, 18, 74, 19] } }, 400)
    await hosted().rpc('discover', { p_query: { extent, filters: { unforeseen: true } } }, 400)
  })

  it('uses the same visibility for direct detail and keeps charge evidence and base tables private', async () => {
    const { api } = await devCatalog()
    const detail = await api.rpc('listing_detail', { p_ref: { kind: 'vacancy', id: room } })
    expect(detail.charges).toEqual(expect.arrayContaining([expect.objectContaining({
      type: 'deposit', amount_inr: null, state: 'amount', due: 'signing', multiplier_months: 2,
    })]))
    expect(JSON.stringify(detail)).not.toMatch(/evidence|poster_contact|whatsapp/i)
    for (const id of hidden) expect(await hosted().rpc('listing_detail', { p_ref: { kind: 'vacancy', id } })).toBeNull()
    const denied = await hosted().get('listings?select=id')
    expect(denied.ok).toBe(false)
    const privateDenied = await hosted().get('listings?select=id', 'private')
    expect(privateDenied.ok).toBe(false)
    expect(await api.rpc('listing_detail', { p_ref: { kind: 'place', id: place } })).toMatchObject({
      kind: 'place', precision: 'approx_area', charges: [],
    })
  })
})
