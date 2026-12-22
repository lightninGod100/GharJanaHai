import { expect, test, type Page } from '@playwright/test'
import type { Detail } from '../../src/discover/catalog'
import { loadEnv } from 'vite'

const backend = new URL(loadEnv('development', process.cwd(), 'VITE_SUPABASE_').VITE_SUPABASE_URL!)
const sessionKey = `sb-${backend.hostname.split('.')[0]}-auth-token`
const user = { id: '01000000-0000-4000-8000-000000000001', role: 'authenticated', email: 'dev@example.invalid' }
const listing: Detail = {
  id: user.id, kind: 'vacancy', title: 'Fixture room in Baner', category: 'room',
  point: [73.8, 18.53], precision: 'approx_area', rent_inr: null, rent_basis: null,
  charges: [], thumbnail_key: null, locality: 'Baner', cost_complete: false, is_demo: false,
  is_broker: null, contact_kind: 'source_url', source_access: null,
  source_url: 'https://www.reddit.com/r/pune/comments/fixture/room/',
  bhk: null, pg_sharing: null, gender: null, furnishing: null, available_on: null, diet: null,
  no_smoking: null, no_alcohol: null, attached_washroom: null, vibe: null,
  posted_at: null, bumped_at: null, last_confirmed_at: null,
}
const emptyDiscovery = { cards: [], pins: [], next_cursor: null, pins_truncated: false }

async function offline(page: Page) {
  await page.context().route(url => !['127.0.0.1', backend.hostname].includes(url.hostname),
    route => route.fulfill(route.request().url() === listing.source_url ? { body: 'Original post' } : { status: 204 }))
  await page.routeWebSocket(/^wss?:/, () => {})
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
}

async function signIn(page: Page) {
  const exp = Math.floor(Date.now() / 1000) + 3600
  const claims = Buffer.from(JSON.stringify({ sub: user.id, exp })).toString('base64url')
  await page.addInitScript(({ sessionKey, session }) => {
    localStorage.setItem(sessionKey, JSON.stringify(session))
  }, { sessionKey, session: {
    access_token: `eyJhbGciOiJIUzI1NiJ9.${claims}.bG9jYWw`, refresh_token: 'local',
    expires_at: exp, expires_in: 3600, token_type: 'bearer', user,
  } })
}

const snapshot = {
  generated_at: '2026-12-22T08:07:00Z', as_of_day: '2026-12-22',
  totals: { added: 12, removed: 2, wasted: 1, signups: 8, archived: 4, date_unknown_removals: 0 },
  live_now: 10, in_review: { total: 3, source_link_missing: 1 },
  period_sessions: { '7d': 3, '30d': 5, '90d': 6, all: 7 },
  dimensions: { cities: ['bangalore', 'pune'], sources: ['facebook', 'reddit', 'rentmeup'] },
  breakdown: [
    ['added', 'facebook', 'pune', '', 7], ['added', 'reddit', 'pune', '', 5],
    ['live', 'facebook', 'pune', '', 5], ['live', 'reddit', 'pune', '', 5],
    ['ingest_published', 'facebook', 'pune', '', 7],
    ['ingest_published', 'reddit', 'pune', '', 5],
    ['removed', 'facebook', 'pune', 'expired', 2], ['wasted', 'facebook', 'pune', 'failed', 1],
    ['signups', '', '', '', 8], ['archived', 'rentmeup', 'bangalore', '', 4],
    ['review', 'facebook', 'pune', 'source_link_missing', 1], ['review', 'reddit', 'pune', 'pending', 2],
  ],
  daily: {
    added: [['2026-12-20', 'facebook', 'pune', '', 7], ['2026-12-22', 'reddit', 'pune', '', 5]],
    removed: [['2026-12-22', 'facebook', 'pune', 'expired', 2]],
    wasted: [['2026-12-22', 'facebook', 'pune', 'failed', 1]],
    ingest_published: [['2026-12-20', 'facebook', 'pune', '', 7], ['2026-12-22', 'reddit', 'pune', '', 5]],
    signups: [['2026-12-22', '', '', '', 3]],
    archived: [['2026-12-21', 'rentmeup', 'bangalore', '', 4]],
    traffic: [['2026-12-22', '', '', 'sessions', 2], ['2026-12-22', '', '', 'page_view', 11]],
  },
}

const pushCounts = {
  received: 5, enqueued: 4, duplicates: 1, rejected: 0, with_links: 3, with_photos: 2,
  pending: 2, done: 1, failed: 1, published: 1, queued: 0, wasted: 1,
}
const pushes = {
  fetched_at: new Date().toISOString(),
  batches: [
    { ...pushCounts, id: 'facebook-batch', platform: 'facebook', source_handle: 'fb_chrome_pune',
      sort: 'CHRONOLOGICAL', pushed_at: '2026-12-22T08:07:00Z', backfilled: false },
    { ...pushCounts, id: 'reddit-batch', platform: 'reddit', source_handle: 'PuneClassifieds',
      sort: null, pushed_at: '2026-12-22T07:07:00Z', backfilled: true, pending: 0, done: 3 },
  ],
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test.describe(`Analytics at ${viewport.width}px`, () => {
    test.use({ viewport, hasTouch: viewport.width === 390 })

    test('filters one snapshot and inspects the chart without overflow or console errors', async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
      await offline(page)
      await signIn(page)
      let calls = 0
      let pushCalls = 0
      let releaseRefresh: () => void = () => {}
      const waitForRefresh = new Promise<void>(resolve => { releaseRefresh = resolve })
      await page.route(`${backend.origin}/**`, async route => {
        switch (new URL(route.request().url()).pathname.split('/').pop()) {
          case 'user': return route.fulfill({ json: user })
          case 'is_dev_user': case 'curation_role': return route.fulfill({ json: true })
          case 'dev_analytics': calls++; return route.fulfill({ json: snapshot })
          case 'dev_recent_push_batches':
            expect(route.request().postDataJSON()).toEqual({ p_limit: 25 })
            pushCalls++
            if (pushCalls === 1) return route.fulfill({ json: pushes })
            await waitForRefresh
            return route.fulfill({ json: { ...pushes, batches: pushes.batches.map(batch => ({
              ...batch, pending: 0, done: 3, queued: 2,
            })) } })
          default: return route.fulfill({ json: [] })
        }
      })
      await page.goto('/analytics')
      await expect(page.getByRole('heading', { name: 'Analytics', exact: true })).toBeVisible()
      const menu = page.getByRole('button', { name: viewport.width === 390 ? 'Open menu' : /My Account/ })
      await menu.click()
      const analyticsLink = page.getByRole('link', { name: 'Analytics', exact: true })
      await expect(analyticsLink).toHaveAttribute('href', '/analytics')
      await expect(analyticsLink.locator('xpath=preceding-sibling::*[1]')).toContainText('Curation')
      await analyticsLink.click()
      const activity = page.getByRole('region', { name: 'Recent Capture Pushes' })
      await expect(activity.getByText('Live · updated just now')).toBeVisible()
      await expect(activity.getByText('Draining (2 left)', { exact: true }).first()).toBeVisible()
      await expect(activity.locator('tbody time').first()).toHaveAttribute('title', /13:37:00 IST/)
      await expect(activity.getByRole('row', { name: /Total/ })).toContainText('6 (60%)')
      await activity.getByRole('button', { name: 'Refresh', exact: true }).evaluate(button => {
        const refresh = button as HTMLButtonElement
        refresh.click()
        refresh.click()
      })
      await expect(activity.getByRole('button', { name: 'Refreshing…' })).toBeDisabled()
      await expect(activity.getByText('PuneClassifieds')).toBeVisible()
      releaseRefresh()
      await expect(activity.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled()
      await expect(activity.getByText('Draining (2 left)', { exact: true })).toHaveCount(0)
      expect(pushCalls).toBe(2)
      const added = page.getByRole('region', { name: 'Listings Added / Day' })
      await expect(added.getByText('12 listings', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: '7d', exact: true }).click()
      await page.getByLabel('Source', { exact: true }).selectOption('facebook')
      await expect(page).toHaveURL(/range=7d.*source=facebook/)
      await expect(added.getByText('7 listings', { exact: true })).toBeVisible()
      await expect(activity.getByText('PuneClassifieds')).toHaveCount(0)
      await expect(activity.getByRole('row', { name: /Total/ })).toContainText('3 (60%)')
      const activityScroll = activity.getByRole('region', { name: 'Capture push history' })
      if (viewport.width === 390) {
        expect(await activityScroll.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true)
        await expect(activity.locator('tbody th').first()).toHaveCSS('position', 'sticky')
      }

      const bar = added.getByRole('button', { name: /20 Dec/ })
      if (viewport.width === 390) await bar.tap()
      else await bar.hover()
      await expect(added.getByText('Facebook: 7', { exact: true })).toBeVisible()
      await added.getByRole('button', { name: /Facebook.*100%/ }).click()
      await expect(added.getByRole('button', { name: /Facebook.*100%/ })).toHaveAttribute('aria-pressed', 'false')
      await page.getByRole('button', { name: 'Clear', exact: true }).click()
      await expect(added.getByText('12 listings', { exact: true })).toBeVisible()
      await page.getByLabel('City', { exact: true }).selectOption('bangalore')
      await expect(added.getByText('0 listings', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'All', exact: true }).click()
      await expect(page.getByText(/Period totals and breakdowns cover all time/)).toBeVisible()
      await page.getByText('Product Engagement', { exact: true }).click()
      await expect(page.getByText('Bangalore Archive', { exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
      expect(calls).toBe(1)
      expect(errors).toEqual([])
    })
  })
}

test('keeps the last capture activity visible when Refresh fails and retries inline', async ({ page }) => {
  await offline(page)
  await signIn(page)
  let calls = 0
  await page.route(backend.origin + '/**', route => {
    switch (new URL(route.request().url()).pathname.split('/').pop()) {
      case 'user': return route.fulfill({ json: user })
      case 'is_dev_user': case 'curation_role': return route.fulfill({ json: true })
      case 'dev_analytics': return route.fulfill({ json: snapshot })
      case 'dev_recent_push_batches':
        calls++
        if (calls === 2) return route.fulfill({ status: 503, json: { message: 'Unavailable' } })
        return route.fulfill({ json: pushes })
      default: return route.fulfill({ json: [] })
    }
  })

  await page.goto('/analytics')
  const activity = page.getByRole('region', { name: 'Recent Capture Pushes' })
  await expect(activity.getByText('PuneClassifieds')).toBeVisible()
  await activity.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(activity.getByRole('alert')).toContainText('Showing the last update')
  await expect(activity.getByText('PuneClassifieds')).toBeVisible()
  await activity.getByRole('button', { name: 'Try again' }).click()
  await expect(activity.getByRole('alert')).toHaveCount(0)
  await expect(activity.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled()
  expect(calls).toBe(3)
})

test('public routes load zero dashboard assets and detail records outbound contact', async ({ page }) => {
  const assets: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/\/analytics\/(Dashboard|analytics\.css|charts|model)|\/assets\/Dashboard-/.test(path)) assets.push(path)
  })
  await offline(page)
  await page.route(`${backend.origin}/**`, route => {
    switch (new URL(route.request().url()).pathname.split('/').pop()) {
      case 'discover': return route.fulfill({ json: emptyDiscovery })
      case 'listing_detail': return route.fulfill({ json: listing })
      default: return route.fulfill({ json: [] })
    }
  })
  for (const path of ['/', '/explore', `/listing/${listing.id}`]) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  }
  const tracked = page.waitForRequest(request => request.url().endsWith('/rpc/track_event') &&
    request.postDataJSON()?.p_event_type === 'contact_click')
  const popup = page.waitForEvent('popup')
  await page.locator('.crumbbar').getByRole('link', { name: /Go to original post/ }).click()
  expect((await tracked).postDataJSON()).toMatchObject({
    p_event_type: 'contact_click', p_listing_id: listing.id, p_listing_kind: 'vacancy',
    p_path: `/listing/${listing.id}`,
  })
  await expect(await popup).toHaveURL(listing.source_url!)
  await page.goto('/analytics')
  await expect(page.getByRole('heading', { name: 'Dev access required' })).toBeVisible()
  expect(assets).toEqual([])
})

test('a signed-in non-dev cannot open Analytics or request the snapshot', async ({ page }) => {
  await offline(page)
  await signIn(page)
  let calls = 0
  await page.route(`${backend.origin}/**`, route => {
    switch (new URL(route.request().url()).pathname.split('/').pop()) {
      case 'user': return route.fulfill({ json: user })
      case 'is_dev_user': case 'curation_role': return route.fulfill({ json: false })
      case 'dev_analytics': case 'dev_recent_push_batches': calls++; return route.fulfill({ json: snapshot })
      default: return route.fulfill({ json: [] })
    }
  })
  await page.goto('/analytics')
  await expect(page.getByRole('heading', { name: 'Dev access required' })).toBeVisible()
  await page.getByRole('button', { name: /My Account/ }).click()
  await expect(page.getByRole('link', { name: 'Analytics', exact: true })).toHaveCount(0)
  expect(calls).toBe(0)
})
