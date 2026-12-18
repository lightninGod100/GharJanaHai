import { expect, test } from '@playwright/test'
import { devEnv } from '../import/fixtures'

test('shows one live presence per browsing session and dedupes reloads', async ({ browser, request }) => {
  const { url, anonKey } = devEnv()
  const catalog = await request.post(url + '/rest/v1/rpc/discover', {
    headers: { apikey: anonKey },
    data: { p_query: { extent: [73.45, 18.15, 74.44, 19.14], filters: {} } },
  })
  expect(catalog.ok()).toBeTruthy()
  const { cards } = await catalog.json()
  expect(cards.length).toBeGreaterThan(0)

  const first = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const second = await browser.newContext()
  try {
    for (const context of [first, second]) {
      await context.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
    }
    const listing = '/listing/' + cards[0].id
    const page = await first.newPage()
    await page.goto(listing)
    const total = page.locator('.pill.view-count')
    await expect.soft(total).toHaveText(/^\d+ views?$/)
    if (await total.count()) {
      const initial = await total.innerText()
      await page.reload()
      await expect.soft(total).toHaveText(initial)
    }
    const other = await second.newPage()
    await other.goto(listing)
    const live = page.locator('.pill.live-viewers')
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 'mobile horizontal overflow').toBe(0)
    await expect(live).toContainText('2 viewing now')
    await other.goto('/')
    await expect(live).toHaveCount(0)
  } finally {
    await Promise.all([first.close(), second.close()])
  }
})
