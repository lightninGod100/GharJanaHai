import { expect, test } from '@playwright/test'

for (const width of [390, 1440]) {
  test('Explore shows original posts and hides dev controls when signed out at ' + width, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
    await page.setViewportSize({ width, height: 900 })
    const roleRequests: string[] = []
    page.on('request', request => {
      if (request.url().endsWith('/rpc/is_dev_user')) roleRequests.push(request.url())
    })
    await page.goto('/explore')
    const original = page.getByRole('link', { name: 'Open original post' }).first()
    await expect(original).toBeVisible()
    await expect(original).toHaveAttribute('href', /^https:\/\//)
    await expect(original).toHaveAttribute('rel', 'noopener noreferrer')
    const [popup] = await Promise.all([page.waitForEvent('popup'), original.click()])
    await popup.close()
    await expect(page).toHaveURL(/\/explore$/)
    await expect(page.getByRole('group', { name: 'Dev filters' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Delete listing' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /feature(d)? on homepage/i })).toHaveCount(0)
    expect(roleRequests).toHaveLength(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  })
}
