import { expect, test } from '@playwright/test'
import { auth, devRef } from '../import/fixtures'
import { destination, reviewFixture } from './listing-review-fixture'

test('only devs can open the review filter and keep a flagged rental', async ({ page }) => {
  test.setTimeout(90_000)
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
  await page.goto('/explore?review=1')
  await expect(page.getByRole('heading', { name: /homes in Pune/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Needs review/ })).toHaveCount(0)
  const { session } = await auth('CURATOR')
  await page.addInitScript(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)), {
    key: `sb-${devRef}-auth-token`, session,
  })
  await page.goto('/explore')
  const filter = page.getByRole('button', { name: /Needs review/ })
  await expect(filter).toBeVisible()
  const listing = reviewFixture()
  try {
    expect((await listing.report()).error).toBeNull()
    listing.addUserReport('claim')
    listing.addUserReport('taken')
    await page.reload()
    await filter.click()
    const row = page.getByRole('region', { name: 'Automated flags' }).getByRole('article').filter({ hasText: listing.title })
    const claim = page.getByRole('region', { name: 'Listing claims' }).getByRole('article').filter({ hasText: listing.title })
    const report = page.getByRole('region', { name: 'User reports' }).getByRole('article').filter({ hasText: listing.title })
    await expect(claim).toContainText('Synthetic claim note')
    await expect(report).toContainText('Synthetic taken note')
    await expect(row).toContainText('Original link opens a different page')
    await expect(row.getByRole('link', { name: 'Open destination' })).toHaveAttribute('href', destination)
    await row.getByRole('button', { name: 'Keep listing' }).click()
    await expect(row).toHaveCount(0)
    await claim.getByRole('button', { name: 'Dismiss' }).click()
    await expect(claim).toHaveCount(0)
    await expect(report).toBeVisible()
  } finally { listing.remove() }
})
