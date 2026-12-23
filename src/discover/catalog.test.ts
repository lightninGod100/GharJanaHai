import { describe, expect, it } from 'vitest'
import { sourceGroupLabel } from './catalog'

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
