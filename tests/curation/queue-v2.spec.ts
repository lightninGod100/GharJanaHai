import { randomUUID } from 'node:crypto'
import { query as fixtureQuery } from '../waitlist/fixtures'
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

test('curator can save a comment and dismiss the submission in one click', async ({ page }) => {
  const { session } = await auth('CURATOR')
  const id = randomUUID()
  const title = '[Test] Curator review ' + randomUUID()
  const comment = 'Confirm the monthly rent'
  await page.addInitScript(({ key, session }) => {
    localStorage.setItem(key, JSON.stringify(session))
    localStorage.setItem('gharjanahai:disclaimer-v1', '1')
  }, { key: `sb-${devRef}-auth-token`, session })
  fixtureQuery(`insert into private.share_requests (id, owner_id, create_key, state, input_kind, preview)
    values ('${id}', '${session.user.id}', gen_random_uuid(), 'pending', 'paste',
      jsonb_build_object('title', '${title}', 'category', 'room', 'charges', '[]'::jsonb))`)
  try {
    await page.goto('/curator?' + new URLSearchParams({ q: title, show_test: '1' }))
    const row = page.getByRole('button', { name: 'Review ' + title })
    const dialog = page.getByRole('dialog')
    await row.click()
    await dialog.getByRole('button', { name: 'Add comment' }).click()
    await dialog.getByLabel(/^Comment \(shown to poster/).fill(comment)
    await dialog.getByRole('button', { name: 'Save comment' }).click()
    await expect(dialog).toBeHidden()

    await page.getByRole('button', { name: /^Comments / }).click()
    await expect(page.getByText(comment, { exact: true })).toBeVisible()
    await row.click()
    await expect(dialog.getByText(comment, { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Dismiss', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(row).toHaveCount(0)

    await page.getByRole('button', { name: /^Dismissed / }).click()
    await expect(page).toHaveURL(/status=dismissed/)
    await expect(row).toBeVisible()
    await row.click()
    await expect(dialog.getByRole('button', { name: 'Dismiss', exact: true })).toHaveCount(0)
  } finally {
    fixtureQuery(`delete from private.share_requests where id = '${id}'`)
  }
})

test('curator can select RentMeUp as a source platform', async ({ page }) => {
  const { session } = await auth('CURATOR')
  await page.addInitScript(({ key, session }) => {
    localStorage.setItem(key, JSON.stringify(session))
    localStorage.setItem('gharjanahai:disclaimer-v1', '1')
  }, { key: 'sb-' + devRef + '-auth-token', session })
  await page.goto('/curator?status=approved&platform=rentmeup&q=No+matching+RentMeUp+fixture')
  const platform = page.getByLabel('Platform', { exact: true })
  await expect(platform).toHaveValue('rentmeup')
  await expect(platform.locator('option:checked')).toHaveText('RentMeUp (0)')
  await expect(page.getByText('No listings match')).toBeVisible()
})
