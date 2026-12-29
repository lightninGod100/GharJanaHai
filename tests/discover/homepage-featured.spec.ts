import { expect, test } from '@playwright/test'
import { auth, devRef } from '../import/fixtures'
import { reviewFixture } from './listing-review-fixture'

test('a dev can feature and unfeature a listing from its detail page', async ({ page }) => {
  const { session } = await auth('CURATOR')
  await page.addInitScript(({ key, session }) => {
    localStorage.setItem(key, JSON.stringify(session))
    localStorage.setItem('gharjanahai:disclaimer-v1', '1')
  }, { key: `sb-${devRef}-auth-token`, session })
  await page.goto('/explore')
  const feature = page.getByRole('button', { name: 'Feature on homepage', exact: true })
  const featured = page.getByRole('button', { name: 'Featured on homepage (click to remove)' })
  await expect(feature.or(featured).first()).toBeVisible()

  const listing = reviewFixture('Homepage feature fixture')
  try {
    await page.goto('/listing/' + listing.id)
    await expect(feature).toHaveAttribute('aria-pressed', 'false')
    const [enable] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/rpc/dev_set_homepage_featured')),
      feature.click(),
    ])
    expect(enable.ok(), await enable.text()).toBe(true)
    await expect(featured).toHaveAttribute('aria-pressed', 'true')
    await page.reload()
    await expect(featured).toHaveAttribute('aria-pressed', 'true')
    const [disable] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/rpc/dev_set_homepage_featured')),
      featured.click(),
    ])
    expect(disable.ok(), await disable.text()).toBe(true)
    await expect(feature).toHaveAttribute('aria-pressed', 'false')
  } finally {
    listing.remove()
  }
})
