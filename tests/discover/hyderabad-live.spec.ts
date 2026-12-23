import { expect, test } from '@playwright/test'

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`Hyderabad Home and Explore at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    const hyderabadExtent = [78.15, 17.20, 78.73, 17.65]
    let releaseListings!: () => void
    const pendingListings = new Promise<void>(resolve => { releaseListings = resolve })
    await page.route('**/rpc/discover', async route => {
      if (JSON.stringify(route.request().postDataJSON().p_query.extent) === JSON.stringify(hyderabadExtent)) {
        await pendingListings
      }
      await route.continue()
    })

    await page.goto('/')
    const featured = page.getByRole('region', { name: 'Featured homes in Hyderabad' })
    const popularCity = page.locator('[data-popcity="Hyderabad"]')
    await expect(popularCity).toContainText(/\d+ live listings/)
    try {
      await expect(featured.locator('.track .skel-wave')).toHaveCount(4)
    } finally {
      releaseListings()
    }
    await expect(featured).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    const card = featured.locator('article.card').first()
    const preview = card.locator('.hover-pop')
    if (viewport.width === 1440) {
      await card.hover()
      await expect(preview).toHaveCSS('top', '-8px')
      await expect(preview).toHaveCSS('opacity', '1')
    } else {
      await card.getByRole('button', { name: 'Quick preview' }).click()
    }
    await preview.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('link', { name: /Open full page/i })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)

    await popularCity.click()
    await expect(page).toHaveURL(/\/explore\?city=hyderabad$/)
    await expect(page.locator('.city-pill')).toContainText('Hyderabad')
    await expect(page.locator('#list .card').first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    await page.route('https://tiles.openfreemap.org/**', route => route.fulfill({
      json: { version: 8, sources: {}, layers: [] },
    }))
    await page.locator('.rbar-ctl').getByRole('button', { name: 'Show map' }).click()
    await expect(page.locator('#map canvas')).toBeVisible()
    await expect(page.locator('#map .pin').first()).toBeAttached()
    await page.getByRole('button', { name: 'Hide map', exact: true }).click()

    await page.goto('/')
    await page.getByRole('combobox', { name: 'City', exact: true }).selectOption('Hyderabad')
    await page.getByPlaceholder('Locality, society or IT hub').fill('Gachibowli')
    await page.getByRole('option', { name: 'Gachibowli', exact: true }).click()
    await page.locator('#search').getByRole('button', { name: 'Search' }).click()
    await expect(page).toHaveURL(/\/explore\?city=hyderabad&hub=Gachibowli$/)
    await expect(page.getByText(/Commute to Gachibowli/)).toBeVisible()
    expect(errors).toEqual([])
  })
}
