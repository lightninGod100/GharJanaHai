import { expect, test } from '@playwright/test'
import { auth, devRef } from '../import/fixtures'

test('curator filters are reflected in the URL and can be cleared', async ({ page }) => {
  const { session } = await auth('CURATOR')
  await page.addInitScript(({ key, session }) => {
    localStorage.setItem(key, JSON.stringify(session))
    localStorage.setItem('gharjanahai:disclaimer-v1', '1')
  }, { key: `sb-${devRef}-auth-token`, session })
  await page.goto('/curator?status=approved&platform=reddit')
  await expect(page.getByRole('heading', { name: 'Curation', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Approved/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('Platform', { exact: true })).toHaveValue('reddit')
  await page.getByRole('searchbox').fill('No matching curator fixture')
  await expect(page).toHaveURL(/q=No\+matching\+curator\+fixture/)
  await page.getByRole('button', { name: 'Clear', exact: true }).first().click()
  await expect(page).toHaveURL(/\/curator\?status=approved$/)
  await page.goto('/curator?status=approved&q=No+matching+curator+fixture')
  await expect(page.getByText('No listings match')).toBeVisible()
  await page.goto('/curator?status=approved&platform=reddit&q=No+matching+curator+fixture')
  await expect(page.getByText('No listings match')).toBeVisible()
  await expect(page.getByLabel('Platform').locator('option:checked')).toHaveText('Reddit (0)')
})

test('curator can open the Expired tab and search its queue', async ({ page }) => {
  const { session } = await auth('CURATOR')
  await page.addInitScript(({ key, session }) => {
    localStorage.setItem(key, JSON.stringify(session))
    localStorage.setItem('gharjanahai:disclaimer-v1', '1')
  }, { key: `sb-${devRef}-auth-token`, session })
  await page.goto('/curator')
  const expired = page.getByRole('button', { name: /^Expired / })
  await expired.click()
  await expect(expired).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(/status=expired/)
  await expect(page.getByLabel('Platform', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Issue', { exact: true })).toBeVisible()
  await page.getByRole('searchbox').fill('No matching expired curator fixture')
  await expect(page).toHaveURL(/status=expired&q=No\+matching\+expired\+curator\+fixture/)
  await expect(page.getByText('No listings match')).toBeVisible()
})
