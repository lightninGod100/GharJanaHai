import { loadEnv } from 'vite'

export const devRef = 'cbrdkbgfgrricmimeaed'
export const room = { kind: 'vacancy', id: '10000000-0000-4000-8000-000000000001' } as const
export const place = { kind: 'place', id: '20000000-0000-4000-8000-000000000001' } as const
export const hidden = [4, 5, 6].map((suffix) => ({
  kind: 'vacancy', id: `10000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`,
}))
export const keyOf = (ref: { kind: string; id: string }) => `${ref.kind}:${ref.id}`
export const eon = { kind: 'hub', slug: 'eon-it-park' }
export const wtc = { kind: 'hub', slug: 'wtc-kharadi' }
export const extent = [73.7, 18.4, 74.05, 18.7] as const
export const presets = [
  'Hinjewadi Phase 1', 'Hinjewadi Phase 2', 'Hinjewadi Phase 3',
  'EON IT Park', 'WTC Kharadi', 'Magarpatta Cybercity', 'Commerzone',
  'Baner / Balewadi', 'SP Infocity',
]
export const categories = ['market', 'pharmacy', 'nightlife', 'cafe', 'fitness', 'transit'] as const

export function dev() {
  const env = loadEnv('test', process.cwd(), 'VITE_SUPABASE_')
  const url = `https://${devRef}.supabase.co`
  if (env.VITE_SUPABASE_URL?.replace(/\/$/, '') !== url ||
      !env.VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')) {
    throw new Error('Slice 3 tests require the verified hosted Supabase Dev API.')
  }
  const headers = { apikey: env.VITE_SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' }
  return async function rpc(name: string, body: object) {
    const result = await fetch(`${url}/rest/v1/rpc/${name}`, {
      method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    })
    return { status: result.status, data: await result.json() }
  }
}
