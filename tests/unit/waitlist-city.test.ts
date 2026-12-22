import { expect, it, vi } from 'vitest'
import { onRequest } from '../../functions/api/waitlist'

it.each(['Bangalore', ' Bengaluru '])('sends %s to the waitlist RPC as bengaluru', async input => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(0))
  vi.stubGlobal('fetch', fetcher)
  try {
    const response = await onRequest({
      request: new Request('http://127.0.0.1/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ city: input, property_type: 'flat', email: 'local@example.invalid' }),
      }),
      env: {
        ENV: 'local', SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'test-key', WAITLIST_IP_SECRET: 'test'.repeat(8),
      },
    })
    expect(response.status).toBe(200)
    expect(fetcher).toHaveBeenCalledOnce()
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toMatchObject({ p_city: 'bengaluru' })
  } finally {
    vi.unstubAllGlobals()
  }
})
