import { expect, test } from '@playwright/test'

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test.describe(`${viewport.width} × ${viewport.height}`, () => {
    test.use({ viewport })
    const errors = new WeakMap<object, string[]>()

    test.beforeEach(async ({ page }) => {
      const messages: string[] = []
      errors.set(page, messages)
      page.on('pageerror', (error) => messages.push(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error') messages.push(message.text())
      })
      await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
    })

    test.afterEach(async ({ page }) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
      await expect(page.locator('body')).not.toContainText(/WhatsApp/i)
      expect(errors.get(page)).toEqual([])
    })

    test('FAQ filters and expands answers', async ({ page }) => {
      await page.goto('/faq')
      const answers = page.locator('main details')
      await expect(answers).toHaveCount(7)
      await page.getByRole('button', { name: 'Pricing & costs' }).click()
      await expect(answers).toHaveCount(2)
      const cost = answers.filter({ hasText: 'honest-cost breakdown' })
      await cost.locator('summary').click()
      await expect(cost.getByText('Unknown', { exact: true })).toBeVisible()
      await cost.locator('summary').click()
      await expect(cost.getByText('Unknown', { exact: true })).toBeHidden()
      for (const name of ['Privacy & safety', 'Posting & AI Import']) {
        await page.getByRole('button', { name }).click()
        await expect(page.getByRole('status')).toHaveText(name === 'Privacy & safety' ? '3 questions' : '2 questions')
      }
      await page.getByRole('button', { name: 'All', exact: true }).click()
      await expect(answers).toHaveCount(7)
      await expect(page.getByRole('link', { name: 'Contact support' })).toHaveAttribute('href', '/support')
    })

    test('support copies the template and email', async ({ context, page }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await page.goto('/support')
      await page.getByRole('button', { name: 'Copy template' }).click()
      await expect(page.getByText('Copied', { exact: true })).toBeVisible()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Listing URL:')
      await page.getByRole('button', { name: 'Copy email' }).click()
      await expect(page.getByText('Copied', { exact: true })).toHaveCount(2)
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('support@kakshulabs.com')
      await expect(page.getByRole('link', { name: 'Open in mail app' })).toHaveAttribute('href',
        'mailto:support@kakshulabs.com?subject=Listing%20Removal%20Request%20%E2%80%94%20GharJanaHai')
    })

    test('waitlist keeps the form accessible', async ({ page }) => {
      await page.goto('/waitlist')
      await expect(page.getByRole('heading', { name: 'For Landlords and PG Owners' })).toBeVisible()
      await expect(page.getByLabel('City')).toHaveValue('Pune')
      await page.getByLabel('Contact by').selectOption('phone')
      await expect(page.getByLabel('Phone number')).toBeVisible()
      if (viewport.width < 768) {
        const form = await page.locator('main form').boundingBox()
        const promises = await page.getByRole('heading', { name: 'For Landlords and PG Owners' }).boundingBox()
        expect(form!.y).toBeLessThan(promises!.y)
      }
    })

    test('unknown route offers two ways back', async ({ page }) => {
      await page.goto('/does-not-exist')
      await expect(page.getByRole('heading', { name: 'This door leads nowhere.' })).toBeVisible()
      await expect(page.getByText(/14 days/)).toBeVisible()
      await expect(page.getByRole('link', { name: 'Explore Pune' })).toHaveAttribute('href', '/explore')
      await expect(page.getByRole('link', { name: 'Back to homepage' })).toHaveAttribute('href', '/')
    })
  })
}
