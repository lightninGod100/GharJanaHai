import { expect, test } from '@playwright/test'

test('recovers from render errors on retry and browser Back', async ({ page }) => {
  await page.goto('/tests/recovery/fixture.html')
  await expect(page.getByText('Map ready', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Break map' }).click()
  await expect(page.getByText("Map couldn't load right now.")).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reload page' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('button', { name: 'Reload page' })).toBeVisible()
  await page.getByRole('button', { name: 'Repair map' }).click()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Map ready', { exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'Broken route' }).click()
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Go home' })).toBeVisible()
  await page.goBack()
  await expect(page.getByText('Map ready', { exact: true })).toBeVisible()
})

test('calls the lazy loader again after a rejection', async ({ page }) => {
  await page.goto('/tests/recovery/fixture.html')
  await page.getByRole('button', { name: 'Open lazy map' }).click()
  await expect(page.getByText('Lazy map unavailable')).toBeVisible()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Lazy map ready')).toBeVisible()
})

test('offers a full reload when a route module cannot be imported', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
  await page.route('**/src/pages/Faq.tsx*', route => route.abort())
  await page.goto('/faq')
  await expect(page.getByRole('heading', { name: 'Time for a fresh start.' })).toBeVisible()
  await expect(page.getByRole('banner').getByRole('link', { name: 'GharJanaHai' })).toHaveAttribute('href', '/')
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await page.unroute('**/src/pages/Faq.tsx*')
  await page.getByRole('button', { name: 'Reload page' }).click()
  await expect(page.locator('main details')).toHaveCount(7)
})

test('Explore shows an unknown count after a failed search and updates its offline copy', async ({ context, page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
  await page.route('**/rest/v1/rpc/discover', route => route.abort())
  await page.goto('/explore')
  const feed = page.getByRole('region', { name: 'Listings' })
  await expect(feed.getByRole('heading', { name: 'Listings couldn’t load.' })).toBeVisible()
  await expect(feed.getByRole('heading', { name: 'Homes in Pune', exact: true })).toBeVisible()
  await expect(feed.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(1)
  await context.setOffline(true)
  await expect(feed.getByRole('heading', { name: 'You’re offline.' })).toBeVisible()
  await expect(feed.getByRole('button', { name: 'Retry connection' })).toBeVisible()
  await context.setOffline(false)
  await expect(feed.getByRole('heading', { name: 'Listings couldn’t load.' })).toBeVisible()
})
