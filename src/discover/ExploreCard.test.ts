import { createElement } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { expect, test, vi } from 'vitest'
import { ExploreCard } from './ExploreCard'
import { formatCatalogDate, type Card } from './catalog'

vi.mock('../hunt/SaveListing', () => ({ SaveListing: () => null }))
vi.mock('./DevUnpublish', () => ({ DevUnpublish: () => null }))

const listing: Card = {
  kind: 'vacancy', id: 'listing-1', title: 'Home in Wakad', category: 'flat',
  point: [73.76, 18.6], precision: 'approx_area', locality: 'Wakad',
  charges: [], rent_inr: null, rent_basis: null, cost_complete: false,
  thumbnail_key: null, is_demo: false, is_broker: null, contact_kind: null,
  bhk: null, pg_sharing: null, furnishing: null, gender: null,
  attached_washroom: null, available_on: null, diet: null, no_smoking: null,
  no_alcohol: null, vibe: null, posted_at: null, bumped_at: null, last_confirmed_at: null,
}

function renderTags(overrides: Partial<Card>, isDev = false) {
  const noop = () => {}
  const card = createElement(ExploreCard, {
    card: { ...listing, ...overrides }, isDev, selected: false, hovered: false, office: '',
    onOpen: noop, onPrefetch: noop, onHover: noop, onMap: noop,
  })
  const markup = renderToStaticMarkup(createElement(QueryClientProvider, {client: new QueryClient()},
    createElement(MemoryRouter, null, card)))
  return Array.from(markup.matchAll(/<span class="(spec(?: [^"]+)?)">([^<]+)<\/span>/g),
    ([, className, label]) => ({ label, className }))
}

test.each([
  [0, '1 RK / Studio'], [1, '1 BHK'], [2, '2 BHK'], [2.5, '2.5 BHK'],
  [3, '3 BHK'], [4, '4 BHK'], [5, '5 BHK'],
] as const)('renders layout %s first, before the test and rental-site tags', (bhk, label) => {
  const tags = renderTags({ bhk, is_test: true, platform: 'nobroker', is_broker: true }, true)
  expect(tags.map(tag => tag.label)).toEqual([label, 'Test', 'Rental site'])
})

test('keeps the rental-site tag before Brokerage and keeps the warning style', () => {
  expect(renderTags({ platform: 'nobroker', is_broker: true })).toEqual([
    { label: 'Rental site', className: 'spec dev-platform' },
    { label: 'Brokerage', className: 'spec warn' },
  ])
})

const availableOn = '2026-12-31'
test.each([
  [{}, []],
  [{ bhk: 2, is_broker: true }, ['2 BHK', 'Brokerage']],
  [{ pg_sharing: 2, furnishing: 'semi_furnished' }, ['2 sharing', 'semi furnished']],
  [{ gender: 'female', attached_washroom: true }, ['Women', 'Attached bath']],
  [{ available_on: availableOn }, ['From ' + formatCatalogDate(availableOn)]],
] satisfies [Partial<Card>, string[]][])('shows Social media after all eligible tags for %j', (overrides, labels) => {
  expect(renderTags({ platform: 'facebook', ...overrides }).map(tag => tag.label))
    .toEqual([...labels, 'Social media'])
})

test('drops Social media when three higher-priority tags fill the row', () => {
  expect(renderTags({ platform: 'facebook', bhk: 3, is_broker: true, furnishing: 'furnished' })
    .map(tag => tag.label)).toEqual(['3 BHK', 'Brokerage', 'furnished'])
})
