import { expect, test } from '@playwright/test'
import { loadEnv } from 'vite'
import { findCard } from './find-card'
import { auth, devRef } from '../import/fixtures'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

test.beforeAll(() => {
  const env = loadEnv('test', process.cwd(), 'VITE_SUPABASE_')
  expect(env.VITE_SUPABASE_URL?.replace(/\/$/, '')).toBe('https://cbrdkbgfgrricmimeaed.supabase.co')
})

test.use({ actionTimeout: 7000 })

test('guests cannot opt into demo listings', async ({ page }) => {
  await page.goto('/explore?show_test=1')
  await expect(page.getByRole('checkbox', { name: 'Show test data' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Kharadi room' })).toHaveCount(0)
})

test.describe('developer catalog fixtures', () => {
  test.beforeEach(async ({ page }) => {
    const { session } = await auth('CURATOR')
    await page.addInitScript(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)), {
      key: `sb-${devRef}-auth-token`, session,
    })
  })

  test('a developer filters the Pune catalog and inspects cash due at signing even when tiles fail', async ({ page }) => {
    await page.route('https://tiles.openfreemap.org/**', (route) => route.abort())
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'GharJanaHai' })).toBeVisible()
    await page.getByRole('button', { name: 'Flatmates / Rooms', exact: true }).click()
    await page.getByRole('checkbox', { name: 'Show test data' }).check()
    await page.getByRole('checkbox', { name: 'Vegetarian only' }).check()
    await page.getByRole('checkbox', { name: 'No smoking' }).check()
    await expect(page.getByText('Map unavailable')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Kharadi room' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Wakad room' })).toHaveCount(0)
    await expect(page.getByRole('list', { name: 'Pune listings' })).toContainText('Exact Society')
    await page.getByRole('link', { name: 'Kharadi room' }).click()
    await expect(page.getByRole('heading', { name: 'Kharadi room' })).toBeVisible()
    await expect(page.getByText('Cash due at signing').locator('..')).toContainText('₹36,000')
    await expect(page.getByText('Recurring monthly cost').locator('..')).toContainText('₹12,000')
  })

  test('a developer can browse the mobile results sheet with no WebGL', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 })
    await page.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type, ...args) {
        if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null
        return Reflect.apply(getContext, this, [type, ...args])
      } as typeof getContext
    })
    await page.goto('/')
    await page.getByRole('button', { name: 'PGs', exact: true }).click()
    await page.getByRole('checkbox', { name: 'Show test data' }).check()
    await expect(page.getByText('Map unavailable')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Results' })).toBeVisible()
    await (await findCard(page,'Baner PG place')).click()
    await expect(page.getByRole('heading', { name: 'Baner PG place' })).toBeVisible()
    await expect(page.getByText('Availability unknown')).toBeVisible()
  })

  test('a late real catalog result cannot put stale cards back after a filter change', async ({ page }) => {
    await page.route('https://tiles.openfreemap.org/**', (route) => route.abort())
    let releaseStale: () => void
    const staleGate = new Promise<void>((resolve) => { releaseStale = resolve })
    let staleResponseReady: () => void
    const staleReady = new Promise<void>((resolve) => { staleResponseReady = resolve })
    let staleWasDelivered: () => void
    const staleDelivered = new Promise<void>((resolve) => { staleWasDelivered = resolve })
    await page.route('**/rest/v1/rpc/discover', async (route) => {
      const query = route.request().postDataJSON()?.p_query
      if (query?.category !== 'room') {
        await route.continue()
        return
      }
      const response = await route.fetch()
      staleResponseReady()
      await staleGate
      // Either accepting the late response or cancelling it is valid.
      await route.fulfill({ response }).catch(() => undefined)
      staleWasDelivered()
    })
    try {
      await page.goto('/explore?show_test=1')
      await expect(page.getByRole('checkbox', { name: 'Show test data' })).toBeChecked()
      await page.getByRole('button', { name: 'Flatmates / Rooms', exact: true }).click()
      await staleReady
      await page.getByRole('button', { name: 'PGs', exact: true }).click()
      await findCard(page,'Baner PG place')
      releaseStale!()
      await staleDelivered
      await expect(page.getByRole('link', { name: 'Baner PG place' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Kharadi room' })).toHaveCount(0)
    } finally {
      releaseStale!()
    }
  })

  test('focusing a card marks its real catalog pin on the map', async ({ page }) => {
    // Replace only the external basemap style. Catalog requests still go to Supabase.
    await page.route('https://tiles.openfreemap.org/**', (route) => route.fulfill({
      json: { version: 8, sources: {}, layers: [] },
    }))
    await page.goto('/explore?show_test=1')
    const card = await findCard(page,'Kharadi room')
    await card.focus()
    await expect(page.getByRole('status', { name: 'Selected map pin' })).toContainText('Kharadi room')
    await expect(page.getByRole('status', { name: 'Selected map pin' })).toContainText('Exact Society')
    const changedViewport = page.waitForResponse((response) => {
      const request = response.request()
      return request.method() === 'POST' && request.url().includes('/rest/v1/rpc/discover') &&
        JSON.stringify(request.postDataJSON().p_query.extent) !== JSON.stringify([73.7, 18.4, 74.05, 18.7])
    })
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
    expect((await changedViewport).ok()).toBe(true)
  })

  test('cards show freshness and incomplete costs and recover from empty filters', async ({ page }) => {
    await page.route('https://tiles.openfreemap.org/**', (route) => route.abort())
    await page.goto('/explore?show_test=1')
    const kharadi = (await findCard(page,'Kharadi room')).locator('..').locator('..')
    const wakad = (await findCard(page,'Wakad room')).locator('..').locator('..')
    await expect(kharadi.getByText(/^Posted /)).toBeVisible()
    await expect(kharadi.getByText('Incomplete costs')).toHaveCount(0)
    await expect(wakad.getByText('Incomplete costs')).toBeVisible()
    await page.getByRole('button', { name: 'Flatmates / Rooms', exact: true }).click()
    await page.getByRole('spinbutton', { name: 'Max rent' }).fill('1')
    const results = page.getByRole('region', { name: 'Results' })
    await expect(results.getByText('No listings match this area and filters.')).toBeVisible()
    await results.getByRole('button', { name: 'Clear filters' }).click()
    await expect(page.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('spinbutton', { name: 'Max rent' })).toHaveValue('')
    await page.getByRole('checkbox', { name: 'Show test data' }).check()
    await findCard(page,'Kharadi room')
  })
})
