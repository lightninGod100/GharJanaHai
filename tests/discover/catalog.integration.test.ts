import { describe, expect, it } from 'vitest'
import { loadEnv } from 'vite'

const ref = 'cbrdkbgfgrricmimeaed'
const extent = [73.7, 18.4, 74.05, 18.7]
const room = '10000000-0000-4000-8000-000000000001'
const hidden = ['000000000004', '000000000005', '000000000006'].map((id) => '10000000-0000-4000-8000-' + id)
const place = '20000000-0000-4000-8000-000000000001'
const flat = '10000000-0000-4000-8000-000000000002'
const pg = '10000000-0000-4000-8000-000000000003'

function hosted() {
  const env = loadEnv('test', process.cwd(), 'VITE_SUPABASE_')
  if (env.VITE_SUPABASE_URL?.replace(/\/$/, '') !== `https://${ref}.supabase.co` ||
      !env.VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')) {
    throw new Error('Point the catalog integration suite at the verified hosted dev project.')
  }
  const headers = { apikey: env.VITE_SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' }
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

async function discover(query: object = {}) {
  return hosted().rpc('discover', { p_query: { extent, ...query } })
}

describe('anonymous catalog on hosted development PostgREST', () => {
  it('returns one contactable room and an independent PG place, omitting expired, revoked and uncontactable offers', async () => {
    const data = await discover()
    const cards=[...data.cards]
    let cursor=data.next_cursor
    for(let pages=0;cursor && pages<8;pages++) {
      const next=await discover({cursor})
      cards.push(...next.cards)
      cursor=next.next_cursor
    }
    expect(cursor).toBeNull()
    expect(cards.map(({ id }: { id: string }) => id)).toEqual(expect.arrayContaining([room, pg, place]))
    expect(cards.map(({ id }: { id: string }) => id)).not.toEqual(expect.arrayContaining([flat]))
    for (const id of hidden) expect(cards.map((card: { id: string }) => card.id)).not.toContain(id)
    expect(cards.find((card: { id: string }) => card.id === room)).toMatchObject({
      kind: 'vacancy', category: 'room', precision: 'exact_society', contact_kind: 'tenant_request', is_demo: true,
      cost_complete: true,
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
    const filters = { veg_only: true, no_smoking: true, no_alcohol: true, attached_washroom: true, vibe: 'peaceful' }
    const data = await discover({ category: 'room', filters: { ...filters, bhk: 2, gender: 'any',
      furnishing: 'semi_furnished', move_in_by: '2099-01-01', max_rent: 12000 } })
    expect(data.cards.map((card: { id: string }) => card.id)).toEqual([room])
    expect((await discover({ category: 'pg', filters: { pg_sharing: 2 } })).cards.map((card: { id: string }) => card.id)).toEqual([pg])
    expect((await discover({ category: 'flat', filters: { show_brokers: true } })).cards.map((card: { id: string }) => card.id)).toContain(flat)
    expect((await discover({ category: 'room', filters: { ...filters, max_rent: 11999 } })).cards).toEqual([])
  })

  it('breaks tied confirmation times by typed ID and binds the cursor to its query', async () => {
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
    await hosted().rpc('discover', { p_query: { ...tiedScope,category: 'pg', cursor: first.next_cursor } }, 400)
    await hosted().rpc('discover', { p_query: { extent: [71, 18, 74, 19] } }, 400)
    await hosted().rpc('discover', { p_query: { extent, filters: { unforeseen: true } } }, 400)
  })

  it('uses the same visibility for direct detail and keeps charge evidence and base tables private', async () => {
    const detail = await hosted().rpc('listing_detail', { p_ref: { kind: 'vacancy', id: room } })
    expect(detail.charges).toEqual(expect.arrayContaining([expect.objectContaining({
      type: 'deposit', amount_inr: null, state: 'amount', due: 'signing', multiplier_months: 2,
    })]))
    expect(JSON.stringify(detail)).not.toMatch(/evidence|poster_contact|whatsapp/i)
    for (const id of hidden) expect(await hosted().rpc('listing_detail', { p_ref: { kind: 'vacancy', id } })).toBeNull()
    const denied = await hosted().get('listings?select=id')
    expect(denied.ok).toBe(false)
    const privateDenied = await hosted().get('listings?select=id', 'private')
    expect(privateDenied.ok).toBe(false)
    expect(await hosted().rpc('listing_detail', { p_ref: { kind: 'place', id: place } })).toMatchObject({
      kind: 'place', precision: 'approx_area', charges: [],
    })
  })
})
