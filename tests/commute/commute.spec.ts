import { expect, test } from '@playwright/test'
import { dev, presets, room } from './fixtures'
import { findCard } from '../discover/find-card'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

test.use({ actionTimeout: 7_000 })

test.beforeAll(async () => {
  const health = await dev()('listing_detail', { p_ref: room })
  expect(health.status, 'hosted catalog prerequisite').toBe(200)
  expect(health.data).toMatchObject(room)
})

test('S3-01 replaces stale office context, selects each preset, and drops one custom office pin', async ({ page }) => {
  await page.route('https://tiles.openfreemap.org/**', (route) => route.fulfill({
    json: { version: 8, sources: {}, layers: [] },
  }))
  await page.goto('/')
  await findCard(page,'Kharadi room')
  const picker = page.getByLabel('Office', { exact: true })
  await expect(picker).toBeVisible()
  for (const label of presets) {
    await picker.selectOption({ label })
    await expect(picker.locator('option:checked')).toHaveText(label)
  }

  let release!: () => void
  let ready!: () => void
  let delivered!: () => void
  const canRespond = new Promise<void>((resolve) => { release = resolve })
  const staleResponseReady = new Promise<void>((resolve) => { ready = resolve })
  const staleResponseSettled = new Promise<void>((resolve) => { delivered = resolve })
  await page.route('**/rest/v1/rpc/commute_context', async (route) => {
    const body = route.request().postDataJSON()
    if (body.p_destination?.slug !== 'eon-it-park') {
      await route.continue()
      return
    }
    const response = await route.fetch()
    ready()
    await canRespond
    await route.fulfill({ response }).catch(() => undefined)
    delivered()
  })
  try {
    await picker.selectOption({ label: 'EON IT Park' })
    await staleResponseReady
    await picker.selectOption({ label: 'WTC Kharadi' })
    const result = page.getByRole('region', { name: 'Commute for Kharadi room' })
    await expect(result).toContainText('Car 23 min')
    release()
    await staleResponseSettled
    await page.evaluate(() => new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    ))
    await expect(result).toContainText('Car 23 min')
    await expect(result).not.toContainText('Car 19 min')
  } finally {
    release()
  }

  await page.getByRole('button', { name: 'Place custom office pin' }).click()
  await page.locator('canvas.maplibregl-canvas').click()
  await expect(picker.locator('option:checked')).toHaveText('Custom office pin')
  await expect(page.getByRole('region', { name: 'Commute for Kharadi room' })).toContainText('Straight-line distance')
  await expect(page.getByRole('region', { name: 'Commute for Kharadi room' })).toContainText('Peak estimate unavailable')
})

test('S3-03 pan, filter and details use cached routes with the routing provider blocked', async ({ page }) => {
  const providerRequests: string[] = []
  await page.route('**/api.geoapify.com/**', (route) => {
    providerRequests.push(route.request().url())
    return route.abort()
  })
  await page.route('https://tiles.openfreemap.org/**', (route) => route.fulfill({
    json: { version: 8, sources: {}, layers: [] },
  }))
  await page.goto('/')
  await findCard(page,'Kharadi room')
  await page.getByLabel('Office', { exact: true }).selectOption({ label: 'EON IT Park' })
  await expect(page.getByRole('region', { name: 'Commute for Kharadi room' })).toContainText('Car 19 min')
  const changed = page.waitForResponse((response) => response.url().includes('/rpc/discover'))
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  expect((await changed).ok()).toBe(true)
  await page.getByRole('button', { name: 'Flatmates / Rooms', exact: true }).click()
  await page.getByRole('link', { name: 'Kharadi room', exact: true }).click()
  const detail = page.getByRole('region', { name: 'Commute for Kharadi room' })
  await expect(detail).toContainText('Motorbike 11 min')
  await expect(detail).toContainText('Locality estimate')
  await expect(detail).toContainText('Peak estimate unavailable')
  expect(providerRequests).toEqual([])
})

test('S3-04 shows amenity groups in vacancy and PG-place details without adding amenity filters', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'GharJanaHai' })).toBeVisible()
  for (const label of ['Markets', 'Pharmacies', 'Clubs and pubs', 'Cafés', 'Gyms', 'Metro and transit']) {
    await expect(page.getByRole('checkbox', { name: label, exact: true })).toHaveCount(0)
  }
  for (const title of ['Kharadi room', 'Baner PG place']) {
    await (await findCard(page,title)).click()
    const nearby = page.getByRole('region', { name: 'Nearby amenities' })
    for (const label of ['Markets', 'Pharmacies', 'Clubs and pubs', 'Cafés', 'Gyms', 'Metro and transit']) {
      await expect(nearby).toContainText(label)
    }
    await expect(nearby).toContainText(/metro.*straight-line distance/is)
    await expect(nearby).not.toContainText('out of range')
    await page.getByRole('link', { name: /Back to listings/ }).click()
  }
})

test('shows the nearest metro below the office and aligns the desktop cards', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/listing/'+room.id)
  const metro = page.getByRole('region', { name: 'Nearest metro', exact: true })
  const layout = await metro.evaluate((card) => {
    const hubs = card.closest('.cgrid')!.querySelector('.hubs')!.getBoundingClientRect()
    const office = card.previousElementSibling!.getBoundingClientRect()
    const station = card.getBoundingClientRect()
    return { tops: Math.abs(hubs.top - office.top), bottoms: Math.abs(hubs.bottom - station.bottom),
      gap: station.top - office.bottom }
  })
  expect(layout.tops).toBeLessThanOrEqual(1)
  expect(layout.bottoms).toBeLessThanOrEqual(1)
  expect(layout.gap).toBeGreaterThan(0)
  await page.setViewportSize({ width: 360, height: 800 })
  await expect.poll(() => metro.evaluate((card) => {
    const grid = card.closest('.cgrid')!
    return grid.scrollWidth - grid.clientWidth
  })).toBe(0)
  await expect(metro).toContainText('Ramwadi')
  await expect(metro).toContainText('Aqua Line')
  await expect(metro).toContainText(/straight-line from society pin/i)
})
