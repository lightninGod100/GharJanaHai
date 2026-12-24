import { expect, test } from '@playwright/test'
import { cities } from '../../src/cities'

const expansionCities = [
  { name: 'Mumbai', slug: 'mumbai', summarySlug: 'mumbai' },
  { name: 'Chennai', slug: 'chennai', summarySlug: 'chennai' },
  { name: 'Delhi NCR', slug: 'delhi_ncr', summarySlug: 'delhi-ncr' },
]

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`Home hides empty Featured homes and aligns the buddies anchor at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
    // Simulate the frontend rollout flag while keeping Dev catalog requests real and read-only.
    await page.route('**/rpc/city_summary', async route => {
      const response = await route.fetch()
      expect(response.ok()).toBe(true)
      const summary = await response.json() as { slug: string; public_enabled: boolean }[]
      await route.fulfill({
        response,
        json: summary.map(city => city.slug === 'chennai' ? { ...city, public_enabled: true } : city),
      })
    })
    const chennaiExtent = JSON.stringify(cities.chennai.extent)
    await page.route('**/rpc/discover', async route => {
      const body = route.request().postDataJSON()
      if (JSON.stringify(body.p_query.extent) !== chennaiExtent) return route.continue()

      // Keep the empty result stable as listings are added by querying a small offshore area.
      body.p_query.extent = [80.349, 13.15, 80.35, 13.151]
      const response = await route.fetch({ postData: body })
      await route.fulfill({ response })
    })
    const chennaiResponse = page.waitForResponse(response =>
      response.url().endsWith('/rpc/discover') &&
      JSON.stringify(response.request().postDataJSON().p_query.extent) === chennaiExtent)
    await page.goto('/#buddies')
    const catalog = await chennaiResponse
    expect(catalog.ok()).toBe(true)
    expect(await catalog.json()).toMatchObject({ cards: [], next_cursor: null })
    await expect(page.locator('[data-popcity="Chennai"] .pop-badge')).toHaveText('Live')
    await expect(page.locator('#explore article.card').first()).toBeVisible()
    await expect.poll(async () => Math.abs(await page.locator('#buddies').evaluate(section =>
      section.getBoundingClientRect().top - document.querySelector('.ghj-nav-root header')!.getBoundingClientRect().bottom,
    )), { timeout: 15_000 }).toBeLessThanOrEqual(24)
    await expect(page.getByRole('region', { name: 'Featured homes in Chennai' })).toHaveCount(0)
  })

  test(`Home and Explore respect expansion city availability at ${viewport.width}px`, async ({ page }) => {
    test.setTimeout(90_000)
    await page.setViewportSize(viewport)
    await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    async function gotoHome(path = '/') {
      const summaryResponse = page.waitForResponse('**/rpc/city_summary')
      await page.goto(path)
      return (await summaryResponse).json()
    }
    const summary = await gotoHome('/#buddies') as {
      slug: string; public_enabled: boolean; live_count: number
    }[]
    await expect.poll(async () => Math.abs(await page.locator('#buddies').evaluate(section =>
      section.getBoundingClientRect().top - document.querySelector('.ghj-nav-root header')!.getBoundingClientRect().bottom,
    )), { timeout: 15_000 }).toBeLessThanOrEqual(24)
    expect(await noOverflow()).toBe(0)

    for (const city of expansionCities) {
      const status = summary.find(item => item.slug === city.summarySlug)!
      const tile = page.locator('[data-popcity="' + city.name + '"]')
      const featured = page.getByRole('region', { name: 'Featured homes in ' + city.name })
      if (status.public_enabled) {
        await expect(tile).toContainText(status.live_count + ' live listings')
        await expect(featured.locator('[aria-busy="true"]')).toHaveCount(0)
        if (await featured.count()) {
          await expect(featured).toHaveCSS('background-color', 'rgb(255, 255, 255)')
          const card = featured.locator('article.card').first()
          await expect(card).toBeVisible()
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
          await expect(page.locator('.home-page')).toHaveAttribute('inert', '')
          await dialog.locator('a.brand').click()
          await expect(dialog).toBeHidden()
          await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
        }
        await tile.click()
        await expect(page).toHaveURL('/explore?city=' + city.slug)
      } else {
        await expect(tile).toContainText('Coming soon')
        await expect(featured).toHaveCount(0)
        await tile.click()
        await expect(page.getByRole('dialog')).toContainText(city.name)
        await page.keyboard.press('Escape')
        await page.goto('/explore?city=' + city.summarySlug)
      }

      const pill = page.locator('.city-pill')
      await expect(pill).toContainText(city.name)
      await expect(pill).toContainText(status.live_count + ' live')
      expect(await noOverflow()).toBe(0)
      await gotoHome()
    }

    await expect(page.locator('#city option[value="Delhi NCR"]')).toBeEnabled()
    await page.locator('#city').selectOption('Delhi NCR')
    if (!summary.find(item => item.slug === 'delhi-ncr')!.public_enabled) {
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
    }
    await page.getByPlaceholder('Locality, society or IT hub').fill('Hauz Khas')
    await expect(page.getByRole('option', { name: 'Hauz Khas', exact: true })).toBeVisible()
    expect(errors).toEqual([])
  })
}
