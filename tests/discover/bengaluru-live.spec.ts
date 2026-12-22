import { expect, test } from '@playwright/test'

for (const width of [1440, 390]) {
  test(`Explore starts with cards and defers pins at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
    await page.route('https://tiles.openfreemap.org/**', route => route.fulfill({
      json: { version: 8, sources: {}, layers: [] },
    }))
    const pinRequests: boolean[] = []
    let mapRequested = false
    page.on('request', request => {
      if (/\/DiscoveryMap(?:\.tsx|-)/.test(request.url())) mapRequested = true
      if (request.url().endsWith('/rpc/discover')) {
        pinRequests.push(request.postDataJSON().p_query.include_pins !== false)
      }
    })
    await page.goto('/explore?city=bangalore')
    await expect(page.getByRole('heading', { name: 'Homes in Bengaluru' })).toBeVisible()
    await expect.poll(() => pinRequests.length).toBeGreaterThan(0)
    expect(pinRequests).not.toContain(true)
    expect(mapRequested).toBe(false)
    await expect(page.locator('#mapcol')).toBeHidden()
    await page.locator('.rbar-ctl').getByRole('button', { name: 'Show map' }).click()
    await expect(page.locator('#map canvas')).toBeVisible()
    await expect.poll(() => pinRequests).toContain(true)
    expect(mapRequested).toBe(true)
    await page.getByRole('button', { name: 'Hide map', exact: true }).click()
    await expect(page.locator('#mapcol')).toBeHidden()
  })
}
