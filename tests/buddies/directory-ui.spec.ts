import { expect, test, type APIRequestContext, type Route } from '@playwright/test'
import type { BuddyPage, BuddyPageQuery } from '../../src/buddies/data'
import { devEnv } from '../import/fixtures'

function endpoint() {
  const local = process.env.BUDDIES_TEST_LOCAL_URL
  if (local && !/^http:\/\/127\.0\.0\.1:\d+$/.test(local)) throw Error('Expected a loopback RPC endpoint')
  const { url, anonKey } = local ? { url: local, anonKey: 'sb_publishable_local_fixture' } : devEnv()
  return { rpc: url + '/rest/v1/rpc/list_search_buddies_page', anonKey }
}

async function fetchBuddies(request: APIRequestContext, query: Partial<BuddyPageQuery> = {}) {
  const { rpc, anonKey } = endpoint()
  const response = await request.post(rpc, {
    headers: { apikey: anonKey }, data: { p_query: { page_size: 24, ...query } },
  })
  expect(response.ok(), await response.text()).toBe(true)
  return await response.json() as BuddyPage
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

test('Buddies uses a white responsive directory with live search results', async ({ page, request }) => {
  const { items, total } = await fetchBuddies(request)
  expect(items.length).toBeGreaterThanOrEqual(4)
  await page.goto('/buddies')

  await expect(page.locator('.ghj-nav-root header')).toHaveCount(1)
  await expect(page.getByRole('link', { name: 'Post your search' })).toHaveAttribute('href', '/post-search')
  await expect(page.locator('.buddies-page')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(page.locator('.buddies-summary').getByRole('status')).toHaveText(total + ' searches')
  const cards = page.getByRole('article')
  await expect(cards).toHaveCount(items.length)
  for (const [width, columns] of [[320, 1], [390, 1], [599, 1], [600, 2], [899, 2], [900, 3], [1179, 3], [1180, 4], [1440, 4]] as const) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    const boxes = await cards.evaluateAll(nodes => nodes.slice(0, 4).map(node => {
      const { top, bottom } = node.getBoundingClientRect()
      const footer = node.querySelector('footer')!.getBoundingClientRect()
      return { top, bottom, footerBottom: footer.bottom }
    }))
    const first = boxes[0]!
    const firstRow = boxes.filter(box => box.top === first.top)
    expect(firstRow).toHaveLength(columns)
    for (const box of firstRow) {
      expect(box.bottom).toBe(first.bottom)
      expect(box.footerBottom).toBe(first.footerBottom)
    }
  }

  const social = items.find(buddy => buddy.source_url)
  if (social) {
    const source = cards.nth(items.indexOf(social)).getByRole('link', { name: 'Original post ↗', exact: true })
    await expect(source).toHaveAttribute('href', social.source_url!)
    await expect(source).toHaveAttribute('target', '_blank')
    await expect(source).toHaveAttribute('rel', 'noopener noreferrer')
  }

  const sort = page.getByRole('combobox', { name: 'Sort results' })
  for (const direction of ['budget-asc', 'budget-desc'] as const) {
    const sorted = await fetchBuddies(request, { sort: direction })
    await sort.selectOption(direction)
    await expect(cards.getByRole('heading', { level: 2 })).toHaveText(sorted.items.map(buddy => buddy.display_name))
  }

  const city = items[0]!.city_slug
  await page.getByRole('combobox', { name: 'City' }).selectOption(city)
  await page.getByRole('button', { name: 'Team up', exact: true }).click()
  await page.getByRole('searchbox', { name: 'Area' }).fill('no-match-fixture-291')
  await page.getByRole('combobox', { name: 'Gender' }).selectOption('female')
  await page.getByRole('spinbutton', { name: 'Max budget (₹)' }).fill('15000')
  await page.reload()
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    city, mode: 'team_up', area: 'no-match-fixture-291', gender: 'female', max_budget: '15000',
  })
  await expect(page.getByText('No searches match your filters.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click()
  await expect(page).toHaveURL(/\/buddies$/)
  await expect(cards).toHaveCount(items.length)
})

test('Buddies shows skeletons and fetches the next page on scroll', async ({ page, request }) => {
  const first = await fetchBuddies(request)
  expect(first.items).toHaveLength(24)
  expect(first.next_cursor).toBeTruthy()
  const second = await fetchBuddies(request, { cursor: first.next_cursor })
  let releaseInitial!: () => void
  let releaseNext!: () => void
  const initialGate = new Promise<void>(resolve => { releaseInitial = resolve })
  const nextGate = new Promise<void>(resolve => { releaseNext = resolve })
  const queries: BuddyPageQuery[] = []
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route(endpoint().rpc, async route => {
    const { p_query: query } = route.request().postDataJSON() as { p_query: BuddyPageQuery }
    queries.push(query)
    await (query.cursor ? nextGate : initialGate)
    await route.fulfill({ response: await route.fetch() })
  })

  await page.goto('/buddies')
  const skeletons = page.locator('.buddies-card-skeleton')
  const cards = page.getByRole('article')
  await expect(skeletons).toHaveCount(8)
  await expect(page.locator('.buddies-summary .skel-bone')).toBeVisible()
  await expect(skeletons.first().locator(':scope > *')).toHaveCount(5)
  await expect(page.getByText('Loading searches…')).toHaveCount(1)
  releaseInitial()
  await expect(cards).toHaveCount(24)
  await expect(page.locator('.buddies-summary').getByRole('status')).toHaveText(first.total + ' searches')
  expect(queries).toHaveLength(1)

  await cards.last().scrollIntoViewIfNeeded()
  await expect(skeletons).toHaveCount(4)
  await expect(cards).toHaveCount(24)
  expect(queries[1]?.cursor).toEqual(first.next_cursor)
  releaseNext()
  await expect(cards.getByRole('heading', { level: 2 })).toHaveText(
    [...first.items, ...second.items].map(buddy => buddy.display_name),
  )
  await expect(skeletons).toHaveCount(0)
  await expect(page.locator('.buddies-summary').getByRole('status')).toHaveText(first.total + ' searches')

  const sort = page.getByRole('combobox', { name: 'Sort results' })
  await sort.selectOption('budget-desc')
  await expect(cards).toHaveCount(24)
  await sort.selectOption('newest')
  await expect(cards.getByRole('heading', { level: 2 })).toHaveText(first.items.map(buddy => buddy.display_name))
  expect(queries.at(-1)).toMatchObject({ sort: 'newest', cursor: null })
})

test('Buddies can retry a failed next page without hiding the current cards', async ({ page }) => {
  const { rpc } = endpoint()
  const failNext = async (route: Route) => {
    if (route.request().postDataJSON().p_query.cursor) await route.abort('failed')
    else await route.continue()
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route(rpc, failNext)
  await page.goto('/buddies')
  const cards = page.getByRole('article')
  await expect(cards).toHaveCount(24)
  await cards.last().scrollIntoViewIfNeeded()
  const retry = page.getByRole('button', { name: 'Retry loading more searches' })
  await expect(retry).toBeVisible()
  await expect(cards).toHaveCount(24)
  await page.unroute(rpc, failNext)
  await retry.click()
  await expect(cards.nth(24)).toBeVisible()
})

test('Buddies can retry a failed initial request', async ({ page }) => {
  const { rpc } = endpoint()
  await page.route(rpc, route => route.abort('failed'))
  await page.goto('/buddies')
  await expect(page.getByText('Searches could not be loaded.')).toBeVisible({ timeout: 15_000 })
  await page.unroute(rpc)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('article').first()).toBeVisible()
})
