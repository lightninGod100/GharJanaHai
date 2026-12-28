import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { devRef, hosted } from '../hunt/fixtures'

async function signIn(page: Page) {
  const session = await hosted().signIn('OWNER')
  await page.addInitScript(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)), {
    key: `sb-${devRef}-auth-token`, session,
  })
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

test('Analytics offers sign-in and an exit to signed-out visitors', async ({ page }) => {
  await page.goto('/analytics')
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: 'Sign in to open analytics.' })).toBeVisible()
  await expect(main.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await expect(main.getByRole('link', { name: 'Explore homes' })).toHaveAttribute('href', '/explore')
})

test('Analytics offers retry when the role check fails', async ({ page }) => {
  await signIn(page)
  const roleCheck = '**/rest/v1/rpc/is_dev_user'
  await page.route(roleCheck, route => route.fulfill({ status: 503, json: { message: 'Role check unavailable' } }))
  await page.goto('/analytics')
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: "Couldn't verify access" })).toBeVisible({ timeout: 10_000 })
  await expect(main.getByRole('heading', { name: 'Dev access required' })).toHaveCount(0)
  await page.unroute(roleCheck)
  const response = page.waitForResponse(response => response.url().endsWith('/rpc/is_dev_user') && response.ok())
  await main.getByRole('button', { name: 'Retry' }).click()
  await response
  await expect(main.getByRole('heading', { name: "Couldn't verify access" })).toHaveCount(0)
})

test('Import distinguishes a network error from a successfully fetched missing draft', async ({ page }) => {
  await signIn(page)
  const draft = '**/rest/v1/rpc/get_import'
  await page.route(draft, route => route.abort())
  await page.goto(`/import/${randomUUID()}`)
  await expect(page.getByRole('heading', { name: 'Couldn’t load this import' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Private import unavailable' })).toHaveCount(0)
  await page.unroute(draft)
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('heading', { name: 'Private import unavailable' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0)
})

test('Requests keeps the loaded rooms and flat searches visible after a failed background refresh', async ({ page }) => {
  await signIn(page)
  await page.goto('/requests')
  const rooms = page.locator('section').filter({ has: page.getByRole('heading', { name: 'My posted rooms' }) })
  const roomCount = rooms.getByText(/active rooms? in Pune · \d+ total/)
  const flatSearches = page.getByRole('region', { name: 'My flat searches' })
  const searchContent = flatSearches.locator('.req-card:not(.skel-wave) h3, :scope > p').first()
  await expect(roomCount).toBeVisible()
  await expect(searchContent).toBeVisible()
  const previousCount = await roomCount.innerText()
  const previousSearch = await searchContent.innerText()

  const refresh = '**/rest/v1/rpc/{my_listings,my_search_buddies}'
  await page.route(refresh, route => route.abort())
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))

  const roomError = rooms.getByRole('alert')
  const searchError = flatSearches.getByRole('alert')
  await expect(roomError).toContainText('Showing your last loaded rooms.')
  await expect(searchError).toContainText('Showing your last loaded flat searches.')
  await expect(roomCount).toHaveText(previousCount)
  await expect(searchContent).toHaveText(previousSearch)

  await page.unroute(refresh)
  await roomError.getByRole('button', { name: 'Retry' }).click()
  await searchError.getByRole('button', { name: 'Retry' }).click()
  await expect(roomError).toHaveCount(0)
  await expect(searchError).toHaveCount(0)
})
