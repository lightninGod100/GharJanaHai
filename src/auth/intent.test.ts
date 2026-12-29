import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { intentPath, protectedIntent, readIntent, setIntent } from './intent'

const id = '10000000-0000-4000-8000-000000000001'

beforeEach(() => {
  const storage = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  })
})
afterEach(() => { vi.unstubAllGlobals() })

it.each(['/', '/explore?city=pune', '/explore?city=pune#list', `/listing/${id}`, '/buddies'])(
  'restores %s after sign-in', path => {
    setIntent({ kind: 'return', path })
    expect(readIntent()).toEqual({ kind: 'return', path })
    expect(intentPath(readIntent())).toBe(path)
  })

it('falls back to home without an intent', () => {
  expect(intentPath(readIntent())).toBe('/')
})

it.each(['/hunt', '/post', '/post?intent=flatmate', '/requests', '/import', '/post-search', '/account', '/curator', '/analytics'])(
  'preserves protected intent %s', path => {
    const intent = protectedIntent(path)
    setIntent(intent)
    expect(readIntent()).toEqual(intent)
    expect(intentPath(readIntent())).toBe(path)
  })

it('preserves a pending save', () => {
  const intent = { kind: 'save', source: { kind: 'vacancy', id } } as const
  setIntent(intent)
  expect(readIntent()).toEqual(intent)
})

it.each(['//evil.com', 'https://evil.com', 'javascript:alert(1)', '/\\evil.com', '/\t/evil.com',
  '/choose', '/CHOOSE/?x', '/auth/callback#token', '/a/../choose', '/%63hoose', '/%2Fevil.com'])(
  'rejects unsafe or recursive destinations %j', path => {
    const intent = { kind: 'return', path } as const
    setIntent(intent)
    expect(readIntent()).toBeNull()
    expect(intentPath(intent)).toBe('/')
  })
