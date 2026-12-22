type Bindings = {
  ENV?: string
  SUPABASE_URL?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  WAITLIST_IP_SECRET?: string
}

const cityNames = new Set(['pune', 'bengaluru', 'chennai', 'delhi', 'gurgaon', 'hyderabad', 'mumbai'])

function reply(status: number, body: object, headers?: Record<string, string>) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
}

function canonicalIp(value: string | null) {
  if (!value) return null
  if (value.includes(':')) {
    if (!/^[0-9a-f:.]+$/i.test(value)) return null
    try {
      const normalized = new URL('http://[' + value + ']/').hostname.slice(1, -1)
      const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(normalized)
      if (mapped?.[1] && mapped[2]) {
        const high = Number.parseInt(mapped[1], 16)
        const low = Number.parseInt(mapped[2], 16)
        return [high >> 8, high & 255, low >> 8, low & 255].join('.')
      }
      return normalized
    } catch {
      return null
    }
  }
  const parts = value.split('.')
  return parts.length === 4 && parts.every((part) => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255)
    ? value : null
}

async function readInput(request: Request): Promise<Record<string, unknown> | null> {
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return null
  const reader = request.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let text = ''
  let bytes = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > 2048) {
        void reader.cancel().catch(() => undefined)
        return null
      }
      text += decoder.decode(chunk.value, { stream: true })
    }
    const result: unknown = JSON.parse(text + decoder.decode())
    return result !== null && typeof result === 'object' && !Array.isArray(result)
      ? result as Record<string, unknown> : null
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

function normalizePhone(input: string) {
  const raw = input.trim()
  if (!/^\+?[0-9 ().-]+$/.test(raw)) return null
  const digits = raw.replace(/[^0-9]/g, '')
  if (raw.startsWith('+')) {
    if (digits.startsWith('91') && !/^91[6-9][0-9]{9}$/.test(digits)) return null
    return /^[1-9][0-9]{7,14}$/.test(digits) ? '+' + digits : null
  }
  const indian = /^(?:0|91)?([6-9][0-9]{9})$/.exec(digits)
  return indian?.[1] ? '+91' + indian[1] : null
}

function normalizeContact(input: Record<string, unknown>) {
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : ''
  const phone = typeof input.phone === 'string' ? input.phone.trim() : ''
  if ((input.email != null && typeof input.email !== 'string') ||
      (input.phone != null && typeof input.phone !== 'string') || Boolean(email) === Boolean(phone)) return null
  if (email) {
    return email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(email)
      && !email.startsWith('.') && !email.includes('..') && !email.includes('.@') && email.indexOf('@') <= 64
      ? { type: 'email', value: email } : null
  }
  const value = normalizePhone(phone)
  return value ? { type: 'phone', value } : null
}

async function ipDigest(identity: string, secret: string) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const digest = await crypto.subtle.sign('HMAC', key, encoder.encode(identity))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function onRequest({ request, env }: { request: Request; env: Bindings }) {
  if (request.method !== 'POST') return reply(405, { error: 'Method not allowed' }, { Allow: 'POST' })

  const rawIp = request.headers.get('CF-Connecting-IP')
  const requestUrl = new URL(request.url)
  const local = env.ENV === 'local' && ['127.0.0.1', 'localhost', '[::1]'].includes(requestUrl.hostname)
  const ip = canonicalIp(rawIp)
  const usesLoopback = ip === '127.0.0.1' || ip === '::1'
  const identity = rawIp === null || usesLoopback ? (local ? 'local-wrangler' : null) : ip
  if (!identity) return reply(400, { error: 'Visitor address unavailable' })

  const body = await readInput(request)
  const inputCity = typeof body?.city === 'string' ? body.city.trim().toLowerCase() : ''
  const city = inputCity === 'bangalore' ? 'bengaluru' : inputCity
  const property = body?.property_type
  const contact = body && normalizeContact(body)
  if (!contact || !cityNames.has(city) || (property !== 'flat' && property !== 'pg' && property !== 'broker')) {
    return reply(400, { error: 'Invalid waitlist details' })
  }

  const secret = env.WAITLIST_IP_SECRET
  const url = env.SUPABASE_URL?.replace(/\/$/, '')
  const service = env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret || secret.length < 32 || !url || !/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url) || !service) {
    return reply(503, { error: 'Waitlist temporarily unavailable' })
  }
  try {
    const response = await fetch(url + '/rest/v1/rpc/join_waitlist', {
      method: 'POST',
      headers: {
        apikey: service,
        ...(!service.startsWith('sb_secret_') && { Authorization: 'Bearer ' + service }),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_ip_digest: await ipDigest(identity, secret),
        p_city: city,
        p_property: property,
        p_contact_type: contact.type,
        p_contact: contact.value,
      }),
      signal: AbortSignal.timeout(8_000),
    })
    if (response.ok) {
      const result: unknown = await response.json()
      if (result === 0) return reply(200, { ok: true })
      if (typeof result === 'number' && Number.isInteger(result) && result >= 1 && result <= 900) {
        return reply(429, { error: 'Try again later' }, { 'Retry-After': String(result) })
      }
    }
  } catch {
    // Backend failures must fail closed.
  }
  return reply(503, { error: 'Waitlist temporarily unavailable' })
}
