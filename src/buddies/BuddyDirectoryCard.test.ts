import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BuddyDirectoryCard } from './BuddyDirectoryCard'
import type { BuddyCard } from './data'

const ids = [
  'a81af548-fc55-4299-9f6c-35f47eff0001',
  'a81af548-fc55-4299-9f6c-35f47eff0002',
  'a81af548-fc55-4299-9f6c-35f47eff0003',
  'a81af548-fc55-4299-9f6c-35f47eff0000',
]

function renderPortrait(id: string, gender: BuddyCard['gender'], displayName = 'Bengaluru renter') {
  const buddy: BuddyCard = {
    id,
    gender,
    display_name: displayName,
    city_slug: 'bengaluru',
    seeker_mode: 'room_seeker',
    role_blurb: 'Looking for a room',
    preferred_areas: [],
    budget_min_inr: null,
    budget_max_inr: null,
    move_in: 'Flexible',
    tags: [],
    is_demo: false,
    created_at: '2026-12-01T00:00:00Z',
    is_owner: false,
    connection_state: null,
  }
  const markup = renderToStaticMarkup(createElement(BuddyDirectoryCard, { buddy, onConnect: () => {} }))
  const portrait = markup.match(/<svg class="buddies-portrait"[^>]*>[\s\S]*?<\/svg>/)?.[0]
  if (!portrait) throw new Error('Expected the directory card to render a portrait')
  return portrait
}

describe('buddy directory portraits', () => {
  const cases = [
    ['female', ['#f9db92', '#f3d4c2', '#e9d3aa', '#f2c9ad']],
    ['male', ['#edcfaa', '#edc7aa', '#f5db9e', '#e5d7ba']],
    [null, ['#f6d98e', '#f1cdb6', '#eedab3', '#e3dfb9']],
    ['any', ['#f6d98e', '#f1cdb6', '#eedab3', '#e3dfb9']],
  ] as const

  it.each(cases)('renders four stable illustrations for gender %s', (gender, backgrounds) => {
    const portraits = ids.map(id => renderPortrait(id, gender))
    const outlines = portraits.map(portrait => portrait.replace(/#[0-9a-f]{6}/gi, ''))
    expect(new Set(outlines).size).toBe(4)
    expect(portraits.map(portrait => portrait.match(/<rect[^>]* fill="(#[0-9a-f]{6})"/)?.[1]))
      .toEqual(backgrounds)
    expect([...ids].reverse().map(id => renderPortrait(id, gender))).toEqual([...portraits].reverse())
  })

  it('uses the same neutral illustrations for missing and any gender even if a name mentions gender', () => {
    for (const id of ids) {
      const neutral = renderPortrait(id, null, 'Female Bengaluru renter')
      expect(neutral).toBe(renderPortrait(id, 'any', 'Male Bengaluru renter'))
      expect(neutral).not.toBe(renderPortrait(id, 'female'))
      expect(neutral).not.toBe(renderPortrait(id, 'male'))
    }
  })
})
