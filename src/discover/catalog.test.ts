import { describe, expect, it, vi } from 'vitest'
import { fetchCatalog, PUNE_EXTENT, sourceGroupLabel } from './catalog'
import { supabase } from '../supabase'

vi.mock('../supabase', () => ({ supabase: { rpc: vi.fn() } }))

describe('fetchCatalog location filters', () => {
  it('sends the same location filters for cards and pins and reads first-page totals', async () => {
    const abortSignal = vi.fn().mockResolvedValue({
      data: { cards: [], pins: [], next_cursor: null, pins_truncated: false, total_vacancies: 61, total_places: 4 },
      error: null,
    })
    vi.mocked(supabase!.rpc).mockReturnValue({ abortSignal } as unknown as ReturnType<NonNullable<typeof supabase>['rpc']>)
    const filters = { locations: ['baner', 'wakad'] }
    const signal = new AbortController().signal

    const cards = await fetchCatalog(PUNE_EXTENT, ['room', 'pg'], filters, null, signal, { include_pins: false })
    await fetchCatalog(PUNE_EXTENT, ['room', 'pg'], filters, null, signal, { include_pins: true, page_size: 1 })

    const scope = { extent: PUNE_EXTENT, categories: ['room', 'pg'], filters, cursor: null }
    expect(supabase!.rpc).toHaveBeenNthCalledWith(1, 'discover', { p_query: { ...scope, include_pins: false } })
    expect(supabase!.rpc).toHaveBeenNthCalledWith(2, 'discover', { p_query: { ...scope, include_pins: true, page_size: 1 } })
    expect(cards).toMatchObject({ total_vacancies: 61, total_places: 4 })
  })
})

describe('sourceGroupLabel', () => {
  const vacancy = { kind: 'vacancy' } as const

  it.each(['facebook', 'reddit', 'telegram', 'channel'] as const)(
    'labels the %s platform as Social media',
    platform => expect(sourceGroupLabel({ ...vacancy, platform })).toBe('Social media'),
  )

  it.each(['nobroker', 'magicbricks', 'nextflat', 'rentmeup', 'flatmate'] as const)(
    'labels the %s platform as Rental site',
    platform => expect(sourceGroupLabel({ ...vacancy, platform })).toBe('Rental site'),
  )

  it.each([
    ['facebook.com', 'Social media'],
    ['m.facebook.com', 'Social media'],
    ['reddit.com', 'Social media'],
    ['old.reddit.com', 'Social media'],
    ['t.me', 'Social media'],
    ['web.whatsapp.com', 'Social media'],
    ['www.nobroker.in', 'Rental site'],
    ['magicbricks.com', 'Rental site'],
    ['nextflat.in', 'Rental site'],
    ['www.rentmeup.in', 'Rental site'],
    ['flatmate.in', 'Rental site'],
  ])('classifies the public hostname %s', (host, label) => {
    expect(sourceGroupLabel({ ...vacancy, source_url: `https://${host}/listing` })).toBe(label)
  })

  it('prefers a known platform to the URL', () => {
    expect(sourceGroupLabel({ ...vacancy, platform: 'telegram', source_url: 'https://nobroker.in/listing' }))
      .toBe('Social media')
  })

  it('omits tags for direct listings and places even if they have a recognized URL', () => {
    const source_url = 'https://reddit.com/listing'
    expect(sourceGroupLabel({ ...vacancy, platform: 'direct', source_url })).toBeNull()
    expect(sourceGroupLabel({ kind: 'place', source_url })).toBeNull()
  })

  it.each([undefined, null, 'invalid', 'https://notfacebook.com/', 'https://nobroker.in.example.com/'])(
    'omits tags for missing or unrecognized sources (%s)',
    source_url => expect(sourceGroupLabel({ ...vacancy, source_url })).toBeNull(),
  )
})
