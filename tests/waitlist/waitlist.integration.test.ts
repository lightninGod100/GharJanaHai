import { createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, it } from 'vitest'
import { loadEnv } from 'vite'
import { devEnv, rpc } from '../import/fixtures'
import { query } from './fixtures'

const local = 'http://127.0.0.1:8788/api/waitlist'
const productionMode = 'http://127.0.0.1:8789/api/waitlist'

function post(url: string, contact: string | Record<string, string>, headers?: Record<string, string>) {
  return fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ city: 'Pune', property_type: 'pg', ...(typeof contact === 'string' ? { email: contact } : contact) }),
    signal: AbortSignal.timeout(20_000),
  })
}

function addressFixture() {
  const secret = loadEnv('test', process.cwd(), 'S7_').S7_WAITLIST_IP_SECRET
  if (!secret || secret.length < 32) throw Error('Set S7_WAITLIST_IP_SECRET to the Wrangler test binding.')
  // Randomize a documentation-prefix IPv6 address to isolate repeated runs.
  const address = '2001:db8:' + Array.from(randomBytes(12), (byte) => byte.toString(16).padStart(2, '0'))
    .join('').match(/.{4}/g)!.map((part) => Number.parseInt(part, 16).toString(16)).join(':')
  const canonical = new URL('http://[' + address + ']/').hostname.slice(1, -1)
  const hash = (ip: string) => createHmac('sha256', secret).update(ip).digest('hex')
  return { address, digest: hash(canonical), localDigest: hash('local-wrangler') }
}

it('S7-01 accepts a missing IP only in local Wrangler and deduplicates concurrent normalized contacts', async () => {
  const email = 's7-' + randomUUID() + '@example.invalid'
  const localEmail = 's7-' + randomUUID() + '@example.invalid'
  const { address, digest, localDigest } = addressFixture()
  const national = '9' + String(randomInt(0, 1_000_000_000)).padStart(9, '0')
  const normalized = '+91' + national
  const headers = { 'CF-Connecting-IP': address }
  expect(query("select 1 from private.waitlist where contact='" + normalized + "'")).toEqual([])
  try {
    const denied = await post(productionMode, email, { 'X-Forwarded-For': address, 'X-Env': 'local' })
    expect(denied.status).toBe(400)
    expect(await denied.json()).toEqual({ error: 'Visitor address unavailable' })

    const response = await post(local, localEmail)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    const concurrent = await Promise.all([
      post(productionMode, '  ' + email.toUpperCase() + '  ', { 'CF-Connecting-IP': address }),
      post(productionMode, email, { 'CF-Connecting-IP': address }),
    ])
    for (const duplicate of concurrent) {
      expect(duplicate.status).toBe(200)
      expect(await duplicate.json()).toEqual({ ok: true })
    }
    expect(query("select city,property_type,contact from private.waitlist where lower(contact)='" + email + "'"))
      .toEqual([{ city: 'pune', property_type: 'pg', contact: email }])

    const phoneResponses = await Promise.all([
      post(productionMode, { phone: national.slice(0, 5) + ' ' + national.slice(5) }, headers),
      post(productionMode, { phone: '+91-' + national }, headers),
    ])
    for (const phone of phoneResponses) {
      expect(phone.status).toBe(200)
      expect(await phone.json()).toEqual({ ok: true })
    }
    expect(query("select contact_type,contact from private.waitlist where contact like '%" + national + "'"))
      .toEqual([{ contact_type: 'phone', contact: normalized }])

    const invalidInputs: Record<string, string>[] = [{ property_type: 'shop', email }, {}, { email, phone: national }]
    for (const payload of invalidInputs) {
      const invalid = await post(productionMode, payload, headers)
      expect(invalid.status).toBe(400)
      expect(await invalid.json()).toEqual({ error: 'Invalid waitlist details' })
    }

    const { url, anonKey } = devEnv()
    for (const [method, profile] of [['GET', 'Accept-Profile'], ['POST', 'Content-Profile']] as const) {
      const direct = await fetch(url + '/rest/v1/waitlist', {
        method, headers: { apikey: anonKey, [profile]: 'private', 'Content-Type': 'application/json' },
        ...(method === 'POST' && { body: JSON.stringify({ city: 'pune', property_type: 'pg', contact_type: 'email', contact: email }) }),
      })
      expect([401, 403, 404, 406]).toContain(direct.status)
      expect(await direct.text()).not.toContain(email)
    }
    const anon = await rpc('join_waitlist', { p_ip_digest: digest, p_city: 'pune', p_property: 'pg', p_contact_type: 'email', p_contact: email })
    expect([401, 403, 404]).toContain(anon.status)
    expect(query("select used from private.waitlist_windows where ip_digest='" + digest + "'"))
      .toEqual([{ used: 4 }])
  } finally {
    query("delete from private.waitlist where contact in ('" + email + "','" + localEmail + "','" + normalized + "'); " +
      "delete from private.waitlist_windows where ip_digest in ('" + digest + "','" + localDigest + "');")
  }
}, 100_000)

it('S7-02 counts duplicates and forwarding-header changes toward 30, then resets after the window expires', async () => {
  const email = 's7-' + randomUUID() + '@example.invalid'
  const blockedEmail = 's7-' + randomUUID() + '@example.invalid'
  const { address, digest } = addressFixture()
  const headers = { 'CF-Connecting-IP': address }
  const snapshot = () => query<{ used: number; start: number; seconds: number }>(
    "select used,window_start as start,ceil(window_start+900-extract(epoch from clock_timestamp()))::integer as seconds " +
    "from private.waitlist_windows where ip_digest='" + digest + "' order by window_start desc",
  )
  try {
    const [clock] = query<{ seconds: number }>('select 900-(floor(extract(epoch from clock_timestamp()))::bigint % 900) as seconds')
    if (clock && clock.seconds < 35) await delay((clock.seconds + 1) * 1000)
    const accepted = await Promise.all(Array.from({ length: 30 }, (_, i) =>
      post(productionMode, email, { ...headers, 'X-Forwarded-For': '192.0.2.' + (i + 1) })))
    expect(accepted.map((response) => response.status)).toEqual(Array(30).fill(200))
    const [before] = snapshot()
    expect(before?.used).toBe(30)
    const denied = await post(productionMode, blockedEmail, headers)
    expect(denied.status).toBe(429)
    expect(denied.headers.get('Retry-After')).toMatch(/^[1-9][0-9]*$/)
    const retry = Number(denied.headers.get('Retry-After'))
    const [after] = snapshot()
    expect(after?.used).toBe(30)
    expect(after?.start).toBe(before?.start)
    expect(retry).toBeGreaterThanOrEqual(Math.max(1, after?.seconds ?? 1))
    expect(retry).toBeLessThanOrEqual(Math.min(900, before?.seconds ?? 0))
    expect(query("select 1 from private.waitlist where contact='" + blockedEmail + "'")).toEqual([])

    // Age only this fixture's counter so the real next request exercises rollover without a 15-minute sleep.
    query('update private.waitlist_windows set window_start=window_start-900 where ip_digest=' + "'" + digest + "'")
    const reset = await post(productionMode, blockedEmail, headers)
    expect(reset.status).toBe(200)
    expect(await reset.json()).toEqual({ ok: true })
    const windows = snapshot()
    expect(windows).toHaveLength(1)
    expect(windows[0]?.used).toBe(1)
  } finally {
    query("delete from private.waitlist where contact in ('" + email + "','" + blockedEmail + "'); " +
      "delete from private.waitlist_windows where ip_digest='" + digest + "';")
  }
}, 150_000)
