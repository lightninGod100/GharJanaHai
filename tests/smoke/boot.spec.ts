import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

test('boots the shell without browser runtime errors', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))

  const response = await page.goto('/')
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1, name: 'Real homes. Full cost upfront.' })).toBeVisible()
  expect(errors).toEqual([])
})

test('serves a direct browser route after reload', async ({ page }) => {
  const response = await page.goto('/missing-page')
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'This door leads nowhere.' })).toBeVisible()

  const reload = await page.reload()
  expect(reload?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'This door leads nowhere.' })).toBeVisible()

  await page.getByRole('link', { name: 'Back to homepage' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Real homes. Full cost upfront.' })).toBeVisible()
})
