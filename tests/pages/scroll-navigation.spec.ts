import { expect, test, type Page } from '@playwright/test'

const scrollY = (page: Page) => page.evaluate(() => window.scrollY)

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

test('footer navigation lands at the top of the next page', async ({ page }) => {
  await page.goto('/terms')
  const link = page.getByRole('contentinfo', { name: 'Site footer' }).getByRole('link', { name: 'FAQ' })
  await link.scrollIntoViewIfNeeded()
  expect(await scrollY(page)).toBeGreaterThan(0)

  await link.click()
  await expect(page).toHaveURL('/faq')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  expect(await scrollY(page)).toBe(0)
})

test('cross-page hash navigation lands at the anchor', async ({ page }) => {
  await page.goto('/terms')
  await page.getByRole('link', { name: 'Popular cities' }).click()

  await expect(page).toHaveURL('/#popular-cities')
  const anchor = page.locator('#popular-cities')
  await expect.poll(() => anchor.evaluate((section) => {
    const margin = Number.parseFloat(getComputedStyle(section).scrollMarginTop)
    return Math.abs(section.getBoundingClientRect().top - margin)
  })).toBeLessThanOrEqual(1)
  expect(await scrollY(page)).toBeGreaterThan(0)
})

test('the sign-in overlay preserves the background scroll position', async ({ page }) => {
  await page.goto('/')
  const trigger = page.getByRole('link', { name: 'Sign in', exact: true })
  await expect(trigger).toBeVisible()
  await page.evaluate(() => window.scrollTo({ top: 240, behavior: 'instant' }))
  const backgroundScroll = await scrollY(page)
  expect(backgroundScroll).toBeGreaterThan(0)

  await trigger.click()
  await expect(page).toHaveURL('/choose')
  await expect(page.getByRole('dialog', { name: 'Log in or sign up' })).toBeVisible()
  expect(await scrollY(page)).toBe(backgroundScroll)

  await page.keyboard.press('Escape')
  await expect(page).toHaveURL('/')
  await expect(trigger).toBeFocused()
  expect(await scrollY(page)).toBe(backgroundScroll)
})

test('Back restores the previous page scroll position', async ({ page }) => {
  await page.goto('/terms')
  const link = page.getByRole('main').getByRole('link', { name: 'Privacy Policy' })
  await link.scrollIntoViewIfNeeded()
  const previousScroll = await scrollY(page)
  expect(previousScroll).toBeGreaterThan(0)

  await link.click()
  await expect(page.getByRole('heading', { name: 'Privacy Policy', exact: true })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL('/terms')
  await expect(page.getByRole('heading', { name: 'Terms & Conditions', exact: true })).toBeVisible()
  await expect.poll(() => scrollY(page)).toBe(previousScroll)
})

test('opening Buddies scrolls to the top and Back restores Home', async ({ page }) => {
  await page.goto('/')
  const link = page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Buddies' })
  await expect(link).toBeVisible()
  await page.evaluate(() => window.scrollTo({ top: 240, behavior: 'instant' }))
  const previousScroll = await scrollY(page)
  expect(previousScroll).toBeGreaterThan(0)

  await link.click()
  await expect(page).toHaveURL('/buddies')
  await expect(page.locator('.buddies-page')).toBeVisible()
  expect(await scrollY(page)).toBe(0)

  await page.goBack()
  await expect(page).toHaveURL('/')
  await expect(link).toBeVisible()
  await expect.poll(() => scrollY(page)).toBe(previousScroll)
})
