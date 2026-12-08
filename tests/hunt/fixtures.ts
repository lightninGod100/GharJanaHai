import { createClient } from '@supabase/supabase-js'
import { loadEnv } from 'vite'
import type { Charge, RentBasis } from '../../src/domain/costs'

export const devRef = 'cbrdkbgfgrricmimeaed'
const devURL = `https://${devRef}.supabase.co`
export const room = { kind: 'vacancy', id: '10000000-0000-4000-8000-000000000001' } as const
export const place = { kind: 'place', id: '20000000-0000-4000-8000-000000000001' } as const

export function hosted() {
  const env = loadEnv('test', process.cwd(), ['VITE_SUPABASE_', 'S2_'])
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY
  if (env.VITE_SUPABASE_URL?.replace(/\/$/, '') !== devURL || !key?.startsWith('sb_publishable_')) {
    throw new Error('Slice 2 test setup requires the verified hosted Supabase dev project.')
  }

  function credentials(role: 'OWNER' | 'OTHER') {
    const email = env[`S2_${role}_EMAIL`]
    const password = env[`S2_${role}_PASSWORD`]
    if (!email || !email.endsWith('@example.invalid') || !password) {
      throw new Error(`Missing synthetic Slice 2 ${role} test account credentials.`)
    }
    return { email, password }
  }

  async function signIn(role: 'OWNER' | 'OTHER') {
    const auth = createClient(devURL, key!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    }).auth
    const { data, error } = await auth.signInWithPassword(credentials(role))
    if (error || !data.session) throw new Error(`Slice 2 ${role} test login failed: ${error?.code ?? 'no session'}.`)
    const verified = await auth.getUser(data.session.access_token)
    if (verified.error || verified.data.user.id !== data.user.id) {
      throw new Error(`Slice 2 ${role} test JWT did not verify against dev Auth.`)
    }
    return data.session
  }

  async function request(path: string, options: { token?: string; method?: string; body?: object; schema?: string } = {}) {
    const response = await fetch(`${devURL}/rest/v1/${path}`, {
      signal: AbortSignal.timeout(12_000),
      method: options.method,
      headers: {
        apikey: key!,
        ...(options.token && { Authorization: `Bearer ${options.token}` }),
        'Content-Type': 'application/json',
        'Accept-Profile': options.schema ?? 'public',
        'Content-Profile': options.schema ?? 'public',
      },
      ...(options.body && { body: JSON.stringify(options.body) }),
    })
    const text = await response.text()
    return { status: response.status, data: text ? JSON.parse(text) : null }
  }

  return {
    credentials, signIn, request, expirableId: env.S2_EXPIRABLE_VACANCY_ID,
    rpc: (name: string, body: object, token?: string) =>
      request(`rpc/${name}`, { method: 'POST', body, token }),
  }
}

const charge = (data: Partial<Charge> & Pick<Charge, 'type' | 'state' | 'due'>): Charge => ({
  amount_inr: null, multiplier_months: null, multiplier_basis: null, first_payment_at_signing: null,
  ...data,
})

export const roomCharges = [
  charge({ type: 'rent', state: 'amount', due: 'monthly', amount_inr: 12000, first_payment_at_signing: true }),
  charge({ type: 'deposit', state: 'amount', due: 'signing', multiplier_months: 2, multiplier_basis: 'room' }),
  charge({ type: 'maintenance', state: 'included', due: 'monthly' }),
  charge({ type: 'brokerage', state: 'zero', due: 'signing' }),
  charge({ type: 'setup', state: 'amount', due: 'later', amount_inr: 1500 }),
]

export const bedCharges = [
  charge({ type: 'rent', state: 'amount', due: 'monthly', amount_inr: 6000, first_payment_at_signing: true }),
  charge({ type: 'deposit', state: 'amount', due: 'signing', amount_inr: 3000 }),
  charge({ type: 'deposit', state: 'amount', due: 'later', amount_inr: 4000 }),
  charge({ type: 'setup', state: 'amount', due: 'signing', multiplier_months: 2, multiplier_basis: 'flat' }),
  charge({ type: 'maintenance', state: 'included', due: 'monthly' }),
  charge({ type: 'brokerage', state: 'zero', due: 'signing' }),
]

export type HuntStatus = 'shortlisted' | 'contacted' | 'visit_scheduled' | 'visited' | 'finalized' | 'rejected'
export type HuntDraft = {
  id?: string
  title: string
  category: 'room' | 'pg' | 'flat'
  city: string
  point: [number, number] | null
  notes: string
  visit_date: string | null
  status: HuntStatus
  rent_basis: RentBasis | null
  charges: Charge[]
}

export const manualLead = (title: string, fields: Partial<HuntDraft> = {}): HuntDraft => ({
  title, category: 'room', city: 'Bengaluru', point: null, notes: '', visit_date: null,
  status: 'shortlisted', rent_basis: null, charges: [], ...fields,
})
