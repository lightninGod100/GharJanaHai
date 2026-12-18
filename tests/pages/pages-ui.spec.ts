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

    test('support changes topics and submits a suspicious listing report', async ({ page }) => {
      await page.route('**/rest/v1/rpc/submit_support_ticket', async (route) => {
        expect(route.request().postDataJSON()).toEqual({
          p_topic: 'report',
          p_email: 'renter@example.com',
          p_message: 'The listing requests a booking fee.',
          p_listing_url: 'Kothrud',
          p_requester_role: null,
        })
        await route.fulfill({ json: { ok: true, id: 'test-id', reference: 'SUP-TEST01' } })
      })
      await page.goto('/support')
      const listing = page.getByLabel('Listing URL or locality')
      const role = page.getByLabel('I am the...')
      await expect(listing).toBeVisible()
      await role.selectOption('owner')
      for (const topic of ['Account & tools', 'City or feedback']) {
        await page.getByRole('button', { name: new RegExp(topic) }).click()
        await expect(listing).toBeHidden()
        await expect(role).toBeHidden()
        await expect(page.getByLabel('How can we help?')).toBeVisible()
      }
      await page.getByRole('button', { name: /Report a suspicious listing/ }).click()
      await expect(page.getByRole('button', { name: /Report an issue/ })).toHaveAttribute('aria-pressed', 'true')
      await expect(listing).toBeFocused()
      await expect(role).toBeHidden()
      await listing.fill('Kothrud')
      await page.getByLabel('Your email').fill('renter@example.com')
      await page.getByLabel('What looks wrong?').fill('The listing requests a booking fee.')
      await page.getByRole('button', { name: /Send request/ }).click()
      await expect(page.getByText('Reference SUP-TEST01')).toBeVisible()
      await page.getByRole('button', { name: 'Send another request' }).click()
      await expect(page.getByLabel('Your email')).toHaveValue('')
    })

    test('support offers an email fallback', async ({ context, page }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await page.goto('/support')
      await page.getByRole('button', { name: 'Copy', exact: true }).click()
      await expect(page.getByText('Copied', { exact: true })).toBeVisible()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('support@kakshulabs.com')
      await expect(page.getByRole('link', { name: 'Open mail app' })).toHaveAttribute('href',
        'mailto:support@kakshulabs.com')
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
