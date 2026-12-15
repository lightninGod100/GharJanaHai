import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { loadEnv } from 'vite'
import { query } from '../waitlist/fixtures'

test('the Pages endpoint accepts broker early access alongside flat and PG alerts', async ({ request }) => {
  test.setTimeout(60000)
  const email = 'broker-' + randomUUID() + '@example.invalid'
  const ip = '2001:db8::' + randomBytes(4).toString('hex').match(/.{4}/g)!.map(s => parseInt(s,16).toString(16)).join(':')
  const secret = loadEnv('test', process.cwd(), 'S7_').S7_WAITLIST_IP_SECRET!
  const digest = createHmac('sha256', secret).update(new URL('http://[' + ip + ']/').hostname.slice(1,-1)).digest('hex')
  try {
    for (const property_type of ['broker','flat','pg','broker']) {
      const res = await request.post('http://127.0.0.1:8789/api/waitlist', {
        data: { city: 'Pune', property_type, email }, headers: { 'CF-Connecting-IP': ip },
      })
      expect(res.status()).toBe(200)
      expect(await res.json()).toEqual({ ok: true })
    }
    expect(query(`select property_type from private.waitlist where contact='${email}' order by property_type`))
      .toEqual([{property_type:'broker'},{property_type:'flat'},{property_type:'pg'}])
  } finally {
    query(`delete from private.waitlist where contact='${email}'; delete from private.waitlist_windows where ip_digest='${digest}'`)
  }
})
