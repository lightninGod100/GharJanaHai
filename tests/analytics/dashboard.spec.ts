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

async function signIn(page: Page, now = Date.now()) {
  const exp = Math.floor(now / 1000) + 3600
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
  totals: { added: 12, removed: 2, wasted: 1, failed: 4, signups: 8, archived: 4, date_unknown_removals: 0 },
  live_now: 10, in_review: { total: 3, source_link_missing: 1 },
  period_sessions: { '7d': 3, '30d': 5, '90d': 6, all: 7 },
  dimensions: { cities: ['bengaluru', 'pune'], sources: ['facebook', 'reddit', 'rentmeup'] },
  breakdown: [
    ['added', 'facebook', 'pune', '', 7], ['added', 'reddit', 'pune', '', 5],
    ['live', 'facebook', 'pune', '', 5], ['live', 'reddit', 'pune', '', 5],
    ['ingest_published', 'facebook', 'pune', '', 7],
    ['ingest_published', 'reddit', 'pune', '', 5],
    ['removed', 'facebook', 'pune', 'expired', 2], ['wasted', 'facebook', 'pune', 'duplicate', 1], ['failed', 'facebook', 'pune', 'failed', 4],
    ['signups', '', '', '', 8], ['archived', 'rentmeup', 'bengaluru', '', 4],
    ['review', 'facebook', 'pune', 'source_link_missing', 1], ['review', 'reddit', 'pune', 'pending', 2],
    ['hold', 'facebook', 'pune', 'awaiting_source_link', 4],
  ],
  daily: {
    added: [['2026-12-20', 'facebook', 'pune', '', 7], ['2026-12-22', 'reddit', 'pune', '', 5]],
    removed: [['2026-12-22', 'facebook', 'pune', 'expired', 2]],
    wasted: [['2026-12-22', 'facebook', 'pune', 'duplicate', 1]],
    failed: [['2026-12-22', 'facebook', 'pune', 'failed', 4]],
    ingest_published: [['2026-12-20', 'facebook', 'pune', '', 7], ['2026-12-22', 'reddit', 'pune', '', 5]],
    signups: [['2026-12-22', '', '', '', 3]],
    archived: [['2026-12-21', 'rentmeup', 'bengaluru', '', 4]],
    traffic: [['2026-12-22', '', '', 'sessions', 2], ['2026-12-22', '', '', 'page_view', 11]],
  },
}

const channelRow = {
  day: '2026-12-22', platform: 'facebook', channel_key: 'housing', city: 'pune', scanned: 40,
  explore: 20, live_now: 7, needs_review: 3, processing: 2, wasted: 15, other: 0,
  duplicate: 3, linkless: 4, with_photos: 8, photo_eligible: 32, last_captured_at: '2026-12-22T08:00:00Z',
  waste_reasons: { duplicate: 3, incomplete: 10, failed: 2 },
}
const channelSnapshot = {
  generated_at: snapshot.generated_at,
  channels: [{ platform: 'facebook', channel_key: 'housing', label: 'Housing group' },
    { platform: 'reddit', channel_key: 'small', label: 'Small channel' },
    { platform: 'rentmeup', channel_key: 'rentmeup_bengaluru', label: 'RentMeUp Bengaluru' }],
  rows: [
    channelRow,
    { ...channelRow, day: '2026-12-10', platform: 'reddit', channel_key: 'rooms', scanned: 50, explore: 4, live_now: 2 },
    { ...channelRow, platform: 'reddit', channel_key: 'small', city: 'bengaluru', scanned: 8, explore: 1, live_now: 0 },
    { ...channelRow, channel_key: '__unattributed__', scanned: 2, explore: 1, live_now: 0 },
    { ...channelRow, platform: 'rentmeup', channel_key: 'rentmeup_bengaluru', city: 'bengaluru' },
  ],
}

const pushCounts = {
  received: 5, enqueued: 4, duplicates: 1, rejected: 0, with_links: 3, with_photos: 2,
  pending: 2, done: 1, failed: 1, published: 1, queued: 0, wasted: 1,
}
const pushes = {
  fetched_at: new Date().toISOString(),
  batches: [
    { ...pushCounts, id: 'facebook-batch', platform: 'facebook', source_handle: 'fb_chrome_pune',
      sort: 'CHRONOLOGICAL', held: 1, pushed_at: '2026-12-22T08:07:00Z', backfilled: false },
    { ...pushCounts, id: 'reddit-batch', platform: 'reddit', source_handle: 'PuneClassifieds',
      sort: null, pushed_at: '2026-12-22T07:07:00Z', backfilled: true, pending: 0, done: 3 },
  ],
}

const healthyPipeline = {
  photo_health_24h: {
    published_with_incoming_photos: 8, published_with_attached_photos: 8, listings_missing_photos: 0,
    latest_missing_at: null,
  },
  paused_sources: [],
  extraction_failures_24h: { total_failed: 0, extraction_unusable: 0, openai_retry_failed: 0, latest_failed_at: null },
}

const polls = {
  fetched_at: new Date().toISOString(),
  runs: [
    { id: 'nobroker-run', source: 'nobroker', handle: 'nobroker_pune', label: 'NoBroker Pune',
      started_at: '2026-12-22T08:07:00Z', finished_at: '2026-12-22T08:07:02.400Z', duration_ms: 2400,
      status: 'ok', error: null, fetched_items: 8, new_items: 5, dup_items: 2, skipped_items: 1,
      published: 2, queued: 2, wasted: 1 },
    { id: 'telegram-run', source: 'telegram', handle: 'pune_housing', label: 'Pune housing',
      started_at: '2026-12-22T07:07:00Z', finished_at: '2026-12-22T07:07:01.000Z', duration_ms: 1000,
      status: 'failed', error: 'HTTP 503', fetched_items: 0, new_items: 0, dup_items: 0, skipped_items: 0,
      published: 0, queued: 0, wasted: 0 },
  ],
}

test('city cards show source-scoped totals and toggle the city filter', async ({ page }) => {
  const now = new Date('2026-12-22T11:36:00Z')
  await page.clock.setFixedTime(now)
  await offline(page)
  await signIn(page, now.getTime())
  await page.route(backend.origin + '/**', route => {
    switch (new URL(route.request().url()).pathname.split('/').pop()) {
      case 'user': return route.fulfill({ json: user })
      case 'is_dev_user': case 'curation_role': return route.fulfill({ json: true })
      case 'dev_pipeline_health': return route.fulfill({ json: healthyPipeline })
      case 'dev_analytics': return route.fulfill({ json: {
        ...snapshot,
        breakdown: [...snapshot.breakdown, ['live', 'reddit', 'surat', '', 15]],
        daily: {
          ...snapshot.daily,
          added: [...snapshot.daily.added, ['2026-12-10', 'facebook', 'pune', '', 13188]],
          wasted: [['2026-12-22', 'facebook', 'pune', 'duplicate', 13195]],
        },
      } })
      case 'dev_recent_push_batches': return route.fulfill({ json: pushes })
      case 'dev_recent_ingest_runs': return route.fulfill({ json: polls })
      case 'dev_channel_roi': return route.fulfill({ json: channelSnapshot })
      default: return route.fulfill({ json: [] })
    }
  })
  await page.goto('/analytics')
  const freshness = page.locator('.analytics-heading time')
  await expect(freshness).not.toHaveAttribute('data-stale')
  await expect(freshness).toHaveText('Last updated 209m ago · On-demand snapshot')
  const cards = page.getByRole('group', { name: 'Live listings by city' })
  const cityButtons = cards.getByRole('button')
  const surat = cards.getByRole('button', { name: /Surat/ })
  const pune = cards.getByRole('button', { name: /Pune/ })
  await expect(cityButtons).toHaveCount(7)
  await expect(cityButtons.first()).toHaveAccessibleName(/Surat/)
  await expect(surat).toContainText('60% of live')
  await surat.click()
  await expect(page).toHaveURL(/city=surat/)
  await expect(surat).toHaveAttribute('aria-pressed', 'true')
  await expect(cityButtons).toHaveCount(7)
  await page.getByLabel('Source', { exact: true }).selectOption('facebook')
  await expect(cityButtons.first()).toHaveAccessibleName(/Pune/)
  await expect(surat).toContainText('0% of live')
  await expect(pune).toContainText('100% of live · +13,193 net')
  await page.getByRole('button', { name: '7d', exact: true }).click()
  await expect(pune).toContainText('100% of live · +5 net')
  await page.getByRole('group', { name: 'Date range' }).getByRole('button', { name: 'All', exact: true }).click()
  await expect(pune).toContainText('100% of live · +5 net')
  await page.getByRole('button', { name: '7d', exact: true }).click()
  await pune.click()
  await expect(page).toHaveURL(/city=pune/)
  await expect(pune).toHaveAttribute('aria-pressed', 'true')
  await pune.click()
  await expect(page.getByLabel('City', { exact: true })).toHaveValue('')
  await expect(pune).toHaveAttribute('aria-pressed', 'false')

  const kpi = page.locator('.analytics-kpi dd').filter({ hasText: '13,195' })
  for (const [width, columns] of [[1920, 6], [1280, 6], [900, 3], [390, 2]] as const) {
    await page.setViewportSize({ width, height: 900 })
    expect(await cards.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length)).toBe(columns)
    await expect(kpi).toHaveCSS('white-space', 'nowrap')
    expect(await kpi.evaluate(node => {
      const value = document.createRange()
      value.selectNode(node.firstChild!)
      return value.getBoundingClientRect().width
    })).toBeLessThanOrEqual(await kpi.evaluate(node => node.clientWidth))
  }
})

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test.describe(`Analytics at ${viewport.width}px`, () => {
    test.use({ viewport, hasTouch: viewport.width === 390 })

    test('refreshes the snapshot and live sections while keeping existing data on failure', async ({ page }) => {
      const now = new Date('2026-12-22T11:37:00Z')
      await page.clock.setFixedTime(now)
      await offline(page)
      await signIn(page, now.getTime())
      const refreshedAt = now.toISOString()
      const calls = new Map<string, number>()
      const errors: string[] = []
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
      page.on('pageerror', error => errors.push(error.message))
      let releaseRoi!: () => void
      const pendingRoi = new Promise<void>(resolve => { releaseRoi = resolve })
      let releaseRefresh!: () => void
      const pendingRefresh = new Promise<void>(resolve => { releaseRefresh = resolve })
      await page.route(backend.origin + '/**', async route => {
        const endpoint = new URL(route.request().url()).pathname.split('/').pop()!
        const attempt = (calls.get(endpoint) ?? 0) + 1
        calls.set(endpoint, attempt)
        switch (endpoint) {
          case 'user': return route.fulfill({ json: user })
          case 'is_dev_user': case 'curation_role': return route.fulfill({ json: true })
          case 'dev_analytics': return route.fulfill({ json: snapshot })
          case 'dev_refresh_analytics':
            expect(route.request().method()).toBe('POST')
            if (attempt === 2) return route.fulfill({ status: 503, json: { message: 'Unavailable' } })
            await pendingRefresh
            return route.fulfill({ json: {
              ...snapshot, generated_at: refreshedAt, live_now: 25,
              breakdown: [...snapshot.breakdown, ['live', 'reddit', 'surat', '', 15]],
            } })
          case 'dev_pipeline_health': return route.fulfill({ json: attempt === 1 ? healthyPipeline : {
            ...healthyPipeline,
            paused_sources: [{ handle: 'newly_paused', kind: 'portal_search', label: null,
              paused_reason: 'New pause', consecutive_failures: 5, last_run_at: null }],
          } })
          case 'dev_recent_push_batches': return route.fulfill({ json: attempt === 1 ? pushes : {
            ...pushes, batches: [{ ...pushes.batches[0], source_handle: 'refreshed_capture' }],
          } })
          case 'dev_recent_ingest_runs': return route.fulfill({ json: attempt === 1 ? polls : {
            ...polls, runs: [{ ...polls.runs[0], handle: 'refreshed_poll' }],
          } })
          case 'dev_channel_roi':
            return route.fulfill({ json: channelSnapshot })
          case 'dev_refresh_channel_roi':
            expect(route.request().method()).toBe('POST')
            if (attempt === 2) return route.fulfill({ status: 503, json: { message: 'Unavailable' } })
            if (attempt === 3) return route.fulfill({ status: 404, json: { code: 'PGRST202' } })
            await pendingRoi
            return route.fulfill({ json: {
            ...channelSnapshot, channels: [{ ...channelSnapshot.channels[0], label: 'Refreshed housing group' },
              ...channelSnapshot.channels.slice(1)],
          } })
          default: return route.fulfill({ json: [] })
        }
      })

      await page.goto('/analytics')
      await expect(page.getByText('PuneClassifieds')).toBeVisible()
      await expect(page.getByText('Housing group', { exact: true })).toBeVisible()
      const freshness = page.locator('.analytics-heading time')
      const header = page.locator('.analytics-heading')
      const refresh = header.getByRole('button', { name: 'Refresh data', exact: true })
      const live = page.locator('.analytics-kpis').getByText('Live Listings', { exact: true }).locator('..').locator('dd')
      await expect(freshness).toHaveAttribute('datetime', snapshot.generated_at)
      await expect(freshness).not.toHaveAttribute('data-stale')
      await expect(live).toHaveText(/^10\b/)
      await refresh.evaluate(button => {
        const control = button as HTMLButtonElement
        control.click()
        control.click()
      })
      try {
        const busy = header.getByRole('button', { name: 'Refreshing…', exact: true })
        await expect(busy).toBeDisabled()
        await expect(busy).toHaveAttribute('aria-busy', 'true')
        await expect(live).toHaveText(/^10\b/)
        expect(calls.has('dev_refresh_channel_roi')).toBe(false)
      } finally {
        releaseRefresh()
      }

      await expect(freshness).toHaveAttribute('datetime', refreshedAt)
      await expect(freshness).not.toHaveAttribute('data-stale')
      await expect(live).toHaveText(/^25\b/)
      await expect(page.getByText(/newly_paused/)).toBeVisible()
      await expect(page.getByRole('row', { name: /refreshed_capture/ })).toBeVisible()
      try {
        await expect.poll(() => calls.get('dev_refresh_channel_roi')).toBe(1)
        await expect(header.getByRole('button', { name: 'Refreshing…' })).toBeDisabled()
        await expect(page.getByText('Housing group', { exact: true })).toBeVisible()
        await expect(freshness).toHaveText('Last updated 0m ago · On-demand snapshot')
      } finally {
        releaseRoi()
      }
      const refreshedGroup = page.getByText('Refreshed housing group', { exact: true })
      await expect(refreshedGroup).toBeVisible()
      await page.getByRole('button', { name: 'Automated Polls', exact: true }).click()
      const refreshedPoll = page.getByRole('row', { name: /refreshed_poll/ })
      await expect(refreshedPoll).toBeVisible()
      await expect(refresh).toBeEnabled()
      expect(calls.get('dev_refresh_analytics')).toBe(1)
      expect(calls.get('dev_analytics')).toBe(1)
      expect(calls.get('dev_channel_roi')).toBe(1)
      expect(errors).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)

      await refresh.click()
      await expect(page.getByRole('alert').filter({ hasText: 'Could not refresh analytics data.' })).toBeVisible()
      await expect(refresh).toBeEnabled()
      await expect(freshness).toHaveAttribute('datetime', refreshedAt)
      await expect(live).toHaveText(/^25\b/)
      await expect(refreshedPoll).toBeVisible()
      expect(calls.get('dev_refresh_analytics')).toBe(2)
      expect(calls.get('dev_refresh_channel_roi')).toBe(1)

      await refresh.click()
      await expect(page.getByText('Could not refresh Channel ROI.')).toBeVisible()
      await expect(refreshedGroup).toBeVisible()
      await expect(live).toHaveText(/^25\b/)
      expect(calls.get('dev_channel_roi')).toBe(1)

      await refresh.click()
      await expect(refresh).toBeEnabled()
      await expect(page.getByText('Housing group', { exact: true })).toBeVisible()
      await expect(page.locator('.analytics-refresh-error')).toHaveCount(0)
      expect(calls.get('dev_refresh_channel_roi')).toBe(3)
      expect(calls.get('dev_channel_roi')).toBe(2)
      await expect(page.locator('.analytics-page')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    })

    test('shows channel ROI, follows the shared filters and expands channel details', async ({ page }) => {
      await offline(page)
      await signIn(page)
      await page.route(backend.origin + '/**', async route => {
        switch (new URL(route.request().url()).pathname.split('/').pop()) {
          case 'user': return route.fulfill({ json: user })
          case 'is_dev_user': case 'curation_role': return route.fulfill({ json: true })
          case 'dev_pipeline_health': return route.fulfill({ json: healthyPipeline })
          case 'dev_analytics': return route.fulfill({ json: snapshot })
          case 'dev_recent_push_batches': return route.fulfill({ json: pushes })
          case 'dev_recent_ingest_runs': return route.fulfill({ json: polls })
          case 'dev_channel_roi': return route.fulfill({ json: channelSnapshot })
          default: return route.fulfill({ json: [] })
        }
      })
      await page.goto('/analytics')
      const card = page.getByRole('region', { name: 'Channel ROI' })
      const table = card.getByRole('table')
      await expect(card.getByText(/Kolkata capture day/)).toBeVisible()
      const group = card.getByRole('group', { name: 'Channel group' })
      await expect(group.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
      await expect(table.getByRole('button', { name: 'RentMeUp Bengaluru' })).toBeVisible()
      await group.getByRole('button', { name: 'Automated' }).click()
      await expect(table.locator('tbody th button')).toHaveText(['RentMeUp Bengaluru'])
      const excludeDuplicates = card.getByRole('checkbox', { name: 'Exclude duplicates' })
      await expect(excludeDuplicates).not.toBeChecked()
      await excludeDuplicates.check()
      await expect(card.getByText(/ever-published ÷ non-duplicate posts/)).toBeVisible()
      await expect(table.getByText('Non-duplicate', { exact: true })).toBeVisible()
      await expect(table.locator('tfoot td').first()).toHaveText('37')
      await expect(table.locator('tfoot')).toContainText('54.1%')
      await table.getByRole('button', { name: 'RentMeUp Bengaluru' }).click()
      if (viewport.width === 390) {
        await expect(table.getByText('Wasted', { exact: true }).filter({ visible: true }).locator('..')).toHaveText('Wasted10')
      } else {
        await expect(table.locator('tfoot td').nth(4)).toHaveText('10')
      }
      await expect(table.getByLabel('Waste reasons')).toContainText('Incomplete extraction')
      await expect(table.getByLabel('Waste reasons')).not.toContainText('Duplicate')
      await excludeDuplicates.uncheck()
      await group.getByRole('button', { name: 'Social media' }).click()
      await expect(table.getByRole('columnheader', { name: 'ROI' })).toHaveAttribute('aria-sort', 'descending')
      await expect(table.locator('tbody th button')).toHaveText(['Housing group', 'r/rooms', 'Small channel', 'Unattributed'])
      await expect(table.getByText('Low data', { exact: true })).toBeVisible()
      await expect(table.getByText('Facebook posts captured without a group link.')).toBeVisible()
      await expect(table.locator('tfoot')).toContainText('26%')
      await expect(table.getByRole('columnheader')).toHaveCount(viewport.width === 390 ? 4 : 8)
      const name = table.getByRole('button', { name: 'Housing group' })
      await name.click()
      await expect(name).toHaveAttribute('aria-expanded', 'true')
      await expect(table.getByText('No longer live')).toBeVisible()
      await expect(table.getByText('Incomplete extraction')).toBeVisible()
      await expect(table.getByText('With photos')).toBeVisible()
      await name.click()
      await expect(table.getByText('No longer live')).toHaveCount(0)
      await table.getByRole('button', { name: 'Scanned' }).click()
      await expect(table.locator('tbody th button')).toHaveText(['r/rooms', 'Housing group', 'Small channel', 'Unattributed'])
      await page.getByRole('button', { name: '7d', exact: true }).click()
      await expect(table.locator('tbody th button')).toHaveText(['Housing group', 'Small channel', 'Unattributed'])
      await page.getByLabel('City', { exact: true }).selectOption('bengaluru')
      await expect(table.locator('tbody th button')).toHaveText(['Small channel'])
      await page.getByLabel('Source', { exact: true }).selectOption('rentmeup')
      await expect(card.getByText('No captures in this date range and filter selection.')).toBeVisible()
      await group.getByRole('button', { name: 'All' }).click()
      await expect(table.locator('tbody th button')).toHaveText(['RentMeUp Bengaluru'])
      expect(await group.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    })

    test('switches, filters, auto-updates and refreshes automated polls', async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
      await page.clock.install()
      await offline(page)
      await signIn(page)
      let releaseSnapshot: () => void = () => {}
      const waitForSnapshot = new Promise<void>(resolve => { releaseSnapshot = resolve })
      let pollCalls = 0
      let pushCalls = 0
      let releaseRefresh: () => void = () => {}
      const waitForRefresh = new Promise<void>(resolve => { releaseRefresh = resolve })
      await page.route(backend.origin + '/**', async route => {
        switch (new URL(route.request().url()).pathname.split('/').pop()) {
          case 'user': return route.fulfill({ json: user })
          case 'is_dev_user': case 'curation_role': return route.fulfill({ json: true })
          case 'dev_channel_roi': return route.fulfill({ json: channelSnapshot })
          case 'dev_pipeline_health': return route.fulfill({ json: healthyPipeline })
          case 'dev_analytics':
            await waitForSnapshot
            return route.fulfill({ json: snapshot })
          case 'dev_recent_push_batches': pushCalls++; return route.fulfill({ json: pushes })
          case 'dev_recent_ingest_runs':
            expect(route.request().postDataJSON()).toEqual({ p_limit: 30 })
            pollCalls++
            if (pollCalls === 1) return route.fulfill({ json: polls })
            if (pollCalls === 3) await waitForRefresh
            return route.fulfill({ json: { ...polls, runs: polls.runs.map(run =>
              run.source === 'nobroker' ? { ...run, published: pollCalls + 1, queued: 3 - pollCalls } : run,
            ) } })
          default: return route.fulfill({ json: [] })
        }
      })
      await page.goto('/analytics')
      const activity = page.getByRole('region', { name: 'Recent Activity' })
      const captureTab = activity.getByRole('button', { name: 'Capture Pushes' })
      const pollsTab = activity.getByRole('button', { name: 'Automated Polls' })
      await expect(page.locator('.analytics-kpis + .analytics-city-listings[aria-hidden="true"] .analytics-city-card')).toHaveCount(6)
      await expect(captureTab).toHaveAttribute('aria-pressed', 'true')
      await pollsTab.click()
      await expect(pollsTab).toHaveAttribute('aria-pressed', 'true')
      const history = activity.getByRole('region', { name: 'Automated poll history' })
      const nobroker = history.getByRole('row', { name: /nobroker_pune/ })
      await expect(nobroker).toContainText('2.4s')
      await expect(nobroker).toContainText('5 new')
      await expect(nobroker.locator('time')).toHaveAttribute('title', /13:37:00 IST/)
      await expect(history.getByText('Failed', { exact: true })).toHaveAttribute('title', 'HTTP 503')
      await expect(history.getByRole('row', { name: /Total/ })).toContainText('2 Published')
      await expect(history.locator('tfoot')).toHaveCSS('position', 'sticky')
      if (viewport.width === 390) {
        expect(await history.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true)
        await expect(history.locator('tbody th').first()).toHaveCSS('position', 'sticky')
      }
      releaseSnapshot()
      const source = page.getByLabel('Source', { exact: true })
      await expect(source).toBeVisible()
      await expect(pollsTab).toHaveAttribute('aria-pressed', 'true')
      await source.selectOption('nobroker')
      await expect(history.getByText('pune_housing')).toHaveCount(0)
      await captureTab.click()
      await expect(activity.getByText('No recent pushes for this source.')).toBeVisible()
      await pollsTab.click()
      await expect(nobroker).toBeVisible()

      // The 30s stale time does not trigger a fetch. Automated polls run every 120s.
      await page.clock.fastForward(30_001)
      expect(pollCalls).toBe(1)
      await expect(nobroker).toContainText('2 Published')
      await page.clock.fastForward(90_000)
      await expect(nobroker).toContainText('3 Published')
      const refresh = activity.getByRole('button', { name: 'Refresh', exact: true })
      await expect(refresh).toBeEnabled()
      const previousPushCalls = pushCalls
      await refresh.evaluate(button => {
        const refresh = button as HTMLButtonElement
        refresh.click()
        refresh.click()
      })
      await expect(activity.getByRole('button', { name: /Refreshing/ })).toBeDisabled()
      await expect(nobroker).toContainText('3 Published')
      releaseRefresh()
      await expect(nobroker).toContainText('4 Published')
      await expect(refresh).toBeEnabled()
      expect(pollCalls).toBe(3)
      expect(pushCalls).toBe(previousPushCalls)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
      expect(errors).toEqual([])
    })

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
          case 'dev_channel_roi': return route.fulfill({ json: channelSnapshot })
          case 'dev_pipeline_health': return route.fulfill({ json: healthyPipeline })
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
      await expect(page.getByText('4 awaiting a Facebook source link', { exact: false })).toBeVisible()
      const kpis = page.locator('.analytics-kpis')
      await expect(kpis.getByText('Failed / retryable', { exact: true }).locator('..')).toContainText('4')
      await expect(kpis.getByText('Wasted', { exact: true }).locator('..')).toContainText('8% waste')
      await expect(page.getByRole('status').filter({ hasText: 'Some posts could not be processed' })).toBeVisible()

      await expect(page.getByRole('heading', { name: 'Analytics', exact: true })).toBeVisible()
      const menu = page.getByRole('button', { name: viewport.width === 390 ? 'Open menu' : /My Account/ })
      await menu.click()
      const analyticsLink = page.getByRole('link', { name: 'Analytics', exact: true })
      await expect(analyticsLink).toHaveAttribute('href', '/analytics')
      await expect(analyticsLink.locator('xpath=preceding-sibling::*[1]')).toContainText('Curation')
      await analyticsLink.click()
      const activity = page.getByRole('region', { name: 'Recent Activity' })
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
      const trend = page.getByRole('region', { name: 'Listings Trend' })
      await expect(trend.getByText(/10 total live/)).toBeVisible()
      await trend.getByRole('button', { name: 'Shared axis', exact: true }).click()
      await expect(trend.getByRole('button', { name: 'Shared axis', exact: true })).toHaveAttribute('aria-pressed', 'true')
      const removed = page.getByRole('region', { name: 'Listings Removed / Day' })
      await expect(removed.getByText('2 dated exits', { exact: true })).toBeVisible()
      await removed.getByRole('button', { name: 'By City', exact: true }).click()
      await expect(removed.getByRole('button', { name: 'By City', exact: true })).toHaveAttribute('aria-pressed', 'true')
      await removed.getByText('Source × City breakdown').click()
      await expect(removed.getByRole('region', { name: 'Source by city breakdown' })).toBeVisible()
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
      await page.getByLabel('City', { exact: true }).selectOption('bengaluru')
      await expect(added.getByText('0 listings', { exact: true })).toBeVisible()
      await page.getByRole('group', { name: 'Date range' }).getByRole('button', { name: 'All', exact: true }).click()
      await expect(page.getByText(/Period totals and breakdowns cover all time/)).toBeVisible()
      await page.getByText('Product Engagement', { exact: true }).click()
      await expect(page.getByText('Bengaluru Archive', { exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
      expect(calls).toBe(1)
      expect(errors).toEqual([])
    })
  })
}

test('hides healthy pipeline alerts and shows attachment counts on capture pushes', async ({ page }) => {
  await offline(page)
  await signIn(page)
  await page.route(backend.origin + '/**', route => {
    switch (new URL(route.request().url()).pathname.split('/').pop()) {
      case 'user': return route.fulfill({ json: user })
      case 'is_dev_user': case 'curation_role': return route.fulfill({ json: true })
      case 'dev_analytics': return route.fulfill({ json: snapshot })
      case 'dev_pipeline_health': return route.fulfill({ json: healthyPipeline })
      case 'dev_recent_push_batches': return route.fulfill({ json: {
        ...pushes,
        batches: [
          { ...pushes.batches[0], photos_attached: 0 },
          { ...pushes.batches[1], photos_attached: 12 },
          { ...pushes.batches[0], id: 'pending', source_handle: 'pending_batch', published: 0, photos_attached: 0 },
          { ...pushes.batches[0], id: 'legacy', source_handle: 'legacy_batch' },
        ],
      } })
      default: return route.fulfill({ json: [] })
    }
  })

  const healthResponse = page.waitForResponse(response => response.url().endsWith('/rpc/dev_pipeline_health'))
  await page.goto('/analytics')
  expect((await healthResponse).ok()).toBe(true)
  await expect(page.getByRole('region', { name: 'Pipeline Health Alerts' })).toHaveCount(0)
  const table = page.getByRole('region', { name: 'Capture push history' })
  const stalledPhotos = table.getByRole('row', { name: /fb_chrome_pune/ }).getByRole('cell').nth(3)
  await expect(stalledPhotos).toContainText('2 captured')
  await expect(stalledPhotos.getByText('0 attached')).toHaveAttribute('data-warning', 'true')
  await expect(table.getByRole('row', { name: /PuneClassifieds/ }).getByText('12 attached')).toBeVisible()
  await expect(table.getByRole('row', { name: /pending_batch/ }).getByText('0 attached')).toHaveAttribute('data-warning', 'false')
  await expect(table.getByRole('row', { name: /legacy_batch/ }).getByText(/attached/)).toHaveCount(0)
})

test('lists each pipeline alert newest-first with timestamps on desktop and mobile', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const now = new Date('2026-12-29T08:10:00Z')
  await page.clock.setFixedTime(now)
  await offline(page)
  await signIn(page, now.getTime())
  await page.route(backend.origin + '/**', route => {
    switch (new URL(route.request().url()).pathname.split('/').pop()) {
      case 'user': return route.fulfill({ json: user })
      case 'is_dev_user': case 'curation_role': return route.fulfill({ json: true })
      case 'dev_analytics': return route.fulfill({ json: snapshot })
      case 'dev_pipeline_health': return route.fulfill({ json: {
        photo_health_24h: {
          published_with_incoming_photos: 8, published_with_attached_photos: 0, listings_missing_photos: 8,
          latest_missing_at: '2026-12-29T08:03:00Z',
        },
        paused_sources: [
          { handle: 'HousingBangalore_bengaluru', kind: 'tg_channel', label: 'Housing Bangalore (Telegram)',
            paused_reason: 'Five consecutive run failures', consecutive_failures: 5, last_run_at: '2026-12-29T13:36:00+05:30' },
          { handle: 'magicbricks_mumbai', kind: 'portal_search', label: null,
            paused_reason: 'Portal returned HTTP 403', consecutive_failures: 1, last_run_at: null },
        ],
        extraction_failures_24h: {
          total_failed: 10, extraction_unusable: 5, openai_retry_failed: 3, latest_failed_at: '2026-12-29T08:08:00Z',
        },
      } })
      default: return route.fulfill({ json: [] })
    }
  })

  await page.goto('/analytics')
  const strip = page.getByRole('region', { name: 'Pipeline Health Alerts' })
  const list = strip.getByRole('list')
  await expect(list).toHaveCount(1)
  await expect(strip.getByRole('article')).toHaveCount(0)
  const rows = list.getByRole('listitem')
  await expect(rows).toHaveCount(4)
  await expect(rows.nth(0)).toContainText('Extraction failure spike — Last 24h · 10 total failed, 5 unusable extractions, 3 OpenAI retries failed.')
  await expect(rows.nth(1)).toContainText('Housing Bangalore (Telegram) (HousingBangalore_bengaluru) — Five consecutive run failures')
  await expect(rows.nth(2)).toContainText('Photo attachment outage — 0 of 8 published listings with incoming photos had photos attached in the last 24h.')
  await expect(rows.nth(3)).toContainText('magicbricks_mumbai — Portal returned HTTP 403')
  await expect(rows.nth(2).getByRole('img', { name: 'Critical' })).toHaveCount(1)
  await expect(list.getByRole('img', { name: 'Warning' })).toHaveCount(3)

  const dates = [
    ['2026-12-29T08:08:00Z', '2m ago', '13:38:00 IST'],
    ['2026-12-29T13:36:00+05:30', '4m ago', '13:36:00 IST'],
    ['2026-12-29T08:03:00Z', '7m ago', '13:33:00 IST'],
  ] as const
  for (const [index, [timestamp, relativeTime, ist]] of dates.entries()) {
    const time = rows.nth(index).locator('time')
    await expect(time).toHaveAttribute('datetime', timestamp)
    await expect(time).toHaveText(relativeTime)
    await expect(time).toHaveAttribute('title', `29 Dec 2026, ${ist}`)
  }
  await expect(rows.nth(3).getByText('—', { exact: true })).toBeVisible()
  await expect(rows.nth(3).locator('time')).toHaveCount(0)

  await page.setViewportSize({ width: 390, height: 844 })
  expect(await strip.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  await expect(page.getByText('Live Listings', { exact: true })).toBeVisible()
})

test('retries pipeline health independently and reports a low attach rate', async ({ page }) => {
  await offline(page)
  await signIn(page)
  let healthCalls = 0
  let dashboardCalls = 0
  await page.route(backend.origin + '/**', route => {
    switch (new URL(route.request().url()).pathname.split('/').pop()) {
      case 'user': return route.fulfill({ json: user })
      case 'is_dev_user': case 'curation_role': return route.fulfill({ json: true })
      case 'dev_analytics': dashboardCalls++; return route.fulfill({ json: snapshot })
      case 'dev_pipeline_health':
        if (++healthCalls === 1) return route.fulfill({ status: 503, json: { message: 'Unavailable' } })
        return route.fulfill({ json: {
          ...healthyPipeline,
          photo_health_24h: {
            published_with_incoming_photos: 8, published_with_attached_photos: 1, listings_missing_photos: 7,
          },
        } })
      default: return route.fulfill({ json: [] })
    }
  })

  await page.goto('/analytics')
  const strip = page.getByRole('region', { name: 'Pipeline Health Alerts' })
  await expect(strip.getByRole('alert')).toContainText('Could not load pipeline health.')
  await expect(page.getByText('Live Listings', { exact: true })).toBeVisible()
  await strip.getByRole('button', { name: 'Retry', exact: true }).click()
  const row = strip.getByRole('listitem')
  await expect(row).toContainText('Low photo attachment rate — 1 of 8 published listings')
  await expect(row.getByText('—', { exact: true })).toBeVisible()
  await expect(strip.getByRole('alert')).toHaveCount(0)
  expect(healthCalls).toBe(2)
  expect(dashboardCalls).toBe(1)
})

test('keeps the dashboard available when Channel ROI fails and retries independently', async ({ page }) => {
  await offline(page)
  await signIn(page)
  let channelCalls = 0
  let dashboardCalls = 0
  await page.route(backend.origin + '/**', async route => {
    switch (new URL(route.request().url()).pathname.split('/').pop()) {
      case 'user': return route.fulfill({ json: user })
      case 'is_dev_user': case 'curation_role': return route.fulfill({ json: true })
      case 'dev_pipeline_health': return route.fulfill({ json: healthyPipeline })
      case 'dev_analytics': dashboardCalls++; return route.fulfill({ json: snapshot })
      case 'dev_recent_push_batches': return route.fulfill({ json: pushes })
      case 'dev_recent_ingest_runs': return route.fulfill({ json: polls })
      case 'dev_channel_roi':
        channelCalls++
        return channelCalls === 1
          ? route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } })
          : route.fulfill({ json: channelSnapshot })
      default: return route.fulfill({ json: [] })
    }
  })
  await page.goto('/analytics')
  const card = page.getByRole('region', { name: 'Channel ROI' })
  await expect(card.getByRole('alert')).toContainText('Could not load Channel ROI.')
  await expect(page.getByRole('region', { name: 'Recent Activity' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Listings Added / Day' })).toBeVisible()
  await card.getByRole('button', { name: 'Try again' }).click()
  await expect(card.getByRole('table')).toBeVisible()
  expect(channelCalls).toBe(2)
  expect(dashboardCalls).toBe(1)
})

test('keeps the last capture activity visible when Refresh fails and retries inline', async ({ page }) => {
  await offline(page)
  await signIn(page)
  let calls = 0
  await page.route(backend.origin + '/**', route => {
    switch (new URL(route.request().url()).pathname.split('/').pop()) {
      case 'user': return route.fulfill({ json: user })
      case 'is_dev_user': case 'curation_role': return route.fulfill({ json: true })
      case 'dev_pipeline_health': return route.fulfill({ json: healthyPipeline })
      case 'dev_analytics': return route.fulfill({ json: snapshot })
      case 'dev_recent_push_batches':
        calls++
        if (calls === 2) return route.fulfill({ status: 503, json: { message: 'Unavailable' } })
        return route.fulfill({ json: pushes })
      default: return route.fulfill({ json: [] })
    }
  })

  await page.goto('/analytics')
  const activity = page.getByRole('region', { name: 'Recent Activity' })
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
      case 'user': return route.fulfill({ json: user })
      case 'is_dev_user': return route.fulfill({ json: false })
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
  await signIn(page)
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
      case 'dev_pipeline_health': case 'dev_analytics': case 'dev_recent_push_batches': case 'dev_recent_ingest_runs': calls++; return route.fulfill({ json: snapshot })
      default: return route.fulfill({ json: [] })
    }
  })
  await page.goto('/analytics')
  await expect(page.getByRole('heading', { name: 'Dev access required' })).toBeVisible()
  await page.getByRole('button', { name: /My Account/ }).click()
  await expect(page.getByRole('link', { name: 'Analytics', exact: true })).toHaveCount(0)
  expect(calls).toBe(0)
})
