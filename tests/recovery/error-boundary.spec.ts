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
