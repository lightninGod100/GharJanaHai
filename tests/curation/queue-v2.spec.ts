import { randomUUID } from 'node:crypto'
import { query as fixtureQuery } from '../waitlist/fixtures'
import { expect, test } from '@playwright/test'
import { auth, devRef } from '../import/fixtures'

test('curator filters are reflected in the URL and can be cleared', async ({ page }) => {
  const { session } = await auth('CURATOR')
  await page.addInitScript(({ key, session }) => {
    localStorage.setItem(key, JSON.stringify(session))
    localStorage.setItem('gharjanahai:disclaimer-v1', '1')
  }, { key: `sb-${devRef}-auth-token`, session })
  await page.goto('/curator?status=approved&platform=reddit')
  await expect(page.getByRole('heading', { name: 'Curation', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Approved/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('Platform', { exact: true })).toHaveValue('reddit')
  await page.getByRole('searchbox').fill('No matching curator fixture')
  await expect(page).toHaveURL(/q=No\+matching\+curator\+fixture/)
  await page.getByRole('button', { name: 'Clear', exact: true }).first().click()
  await expect(page).toHaveURL(/\/curator\?status=approved$/)
  await page.goto('/curator?status=approved&q=No+matching+curator+fixture')
  await expect(page.getByText('No listings match')).toBeVisible()
  await page.goto('/curator?status=approved&platform=reddit&q=No+matching+curator+fixture')
  await expect(page.getByText('No listings match')).toBeVisible()
  await expect(page.getByLabel('Platform').locator('option:checked')).toHaveText('Reddit (0)')
})

test('curator can open the Expired tab and search its queue', async ({ page }) => {
  const { session } = await auth('CURATOR')
  await page.addInitScript(({ key, session }) => {
    localStorage.setItem(key, JSON.stringify(session))
    localStorage.setItem('gharjanahai:disclaimer-v1', '1')
  }, { key: `sb-${devRef}-auth-token`, session })
  await page.goto('/curator')
  const expired = page.getByRole('button', { name: /^Expired / })
  await expired.click()
  await expect(expired).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(/status=expired/)
  await expect(page.getByLabel('Platform', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Issue', { exact: true })).toBeVisible()
  await page.getByRole('searchbox').fill('No matching expired curator fixture')
  await expect(page).toHaveURL(/status=expired&q=No\+matching\+expired\+curator\+fixture/)
  await expect(page.getByText('No listings match')).toBeVisible()
})

test('curator can save a comment and dismiss the submission in one click', async ({ page }) => {
  const { session } = await auth('CURATOR')
  const id = randomUUID()
  const title = '[Test] Curator review ' + randomUUID()
  const comment = 'Confirm the monthly rent'
  await page.addInitScript(({ key, session }) => {
    localStorage.setItem(key, JSON.stringify(session))
    localStorage.setItem('gharjanahai:disclaimer-v1', '1')
  }, { key: `sb-${devRef}-auth-token`, session })
  fixtureQuery(`insert into private.share_requests (id, owner_id, create_key, state, input_kind, preview)
    values ('${id}', '${session.user.id}', gen_random_uuid(), 'pending', 'paste',
      jsonb_build_object('title', '${title}', 'category', 'room', 'charges', '[]'::jsonb))`)
  try {
    await page.goto('/curator?' + new URLSearchParams({ q: title, show_test: '1' }))
    const row = page.getByRole('button', { name: 'Review ' + title })
    const dialog = page.getByRole('dialog')
    await row.click()
    await dialog.getByRole('button', { name: 'Add comment' }).click()
    await dialog.getByLabel(/^Comment \(shown to poster/).fill(comment)
    await dialog.getByRole('button', { name: 'Save comment' }).click()
    await expect(dialog).toBeHidden()

    await page.getByRole('button', { name: /^Comments / }).click()
    await expect(page.getByText(comment, { exact: true })).toBeVisible()
    await row.click()
    await expect(dialog.getByText(comment, { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Dismiss', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(row).toHaveCount(0)

    await page.getByRole('button', { name: /^Dismissed / }).click()
    await expect(page).toHaveURL(/status=dismissed/)
    await expect(row).toBeVisible()
    await row.click()
    await expect(dialog.getByRole('button', { name: 'Dismiss', exact: true })).toHaveCount(0)
  } finally {
    fixtureQuery(`delete from private.share_requests where id = '${id}'`)
  }
})

test('curator can select RentMeUp as a source platform', async ({ page }) => {
  const { session } = await auth('CURATOR')
  await page.addInitScript(({ key, session }) => {
    localStorage.setItem(key, JSON.stringify(session))
    localStorage.setItem('gharjanahai:disclaimer-v1', '1')
  }, { key: 'sb-' + devRef + '-auth-token', session })
  await page.goto('/curator?status=approved&platform=rentmeup&q=No+matching+RentMeUp+fixture')
  const platform = page.getByLabel('Platform', { exact: true })
  await expect(platform).toHaveValue('rentmeup')
  await expect(platform.locator('option:checked')).toHaveText('RentMeUp (0)')
  await expect(page.getByText('No listings match')).toBeVisible()
})

test('fetch dates and sorting follow the Curation URL across all tabs', async ({ page }) => {
  const { session } = await auth('CURATOR')
  const source = randomUUID()
  const title = '[Test] Curation fetch sort ' + source
  const request = randomUUID()
  const listing = randomUUID()
  await page.addInitScript(({ key, session }) => {
    localStorage.setItem(key, JSON.stringify(session))
    localStorage.setItem('gharjanahai:disclaimer-v1', '1')
  }, { key: 'sb-' + devRef + '-auth-token', session })

  fixtureQuery(`with source as (
    insert into private.ingest_sources (id, kind, handle, label, city_id)
    select '${source}', 'reddit_api', '${source}', '${title}', id from private.cities where slug = 'pune'
    returning id
  ), items as (
    insert into private.ingest_items (source_id, external_id, stage, seen_at, raw_text, flags, extraction)
    select source.id, fixture.kind, fixture.stage, fixture.seen_at::timestamptz, fixture.kind, array['fetch_sort_${source}'],
      jsonb_build_object('title', '${title}')
    from source cross join (values
      ('older', 'failed', '2026-12-24 06:10Z'),
      ('newer', 'failed', '2026-12-25 06:10Z'),
      ('queued', 'queued', '2026-12-23 06:10Z')
    ) fixture(kind, stage, seen_at)
    returning id, stage
  ), listing as (
    insert into private.listings (id, locality_id, title, category, source_kind, point, precision, is_test)
    select '${listing}', locality.id, '${title}', 'flat', 'curated',
      extensions.st_setsrid(extensions.st_makepoint(73.94, 18.55), 4326), 'approx_area', true
    from private.localities locality join private.cities city on city.id = locality.city_id
    where city.slug = 'pune' order by locality.id limit 1
    returning id
  ), report as (
    insert into private.listing_reports (listing_id, reporter_id, kind, created_at)
    select id, '${session.user.id}', 'taken', '2026-12-25 06:10Z' from listing
  )
  insert into private.share_requests (id, owner_id, create_key, input_kind, state, preview, ingest_item_id, created_at)
  select '${request}', '${session.user.id}', gen_random_uuid(), 'paste', 'pending',
    jsonb_build_object('title', '${title}', 'category', 'flat', 'charges', '[]'::jsonb), id, '2026-12-25 06:10Z'
  from items where stage = 'queued'`)

  try {
    const sort = page.getByRole('combobox', { name: 'Sort', exact: true })
    const toolbar = page.locator('.curation-filters')
    const requestedSort = (rpc: string, key: string) => page.waitForRequest(req => {
      if (!req.url().endsWith('/rpc/' + rpc) || req.method() !== 'POST') return false
      const body = req.postDataJSON()
      return (rpc === 'list_curation_v2' ? body.p_query.sort : body.p_sort) === key
    })
    await page.goto('/curator?' + new URLSearchParams({ city: 'pune', q: title, show_test: '1' }))
    await expect(sort).toHaveValue('fetched_desc')
    const row = page.getByRole('button', { name: 'Review ' + title })
    await expect(row).toContainText('Fetched 23 Dec, 11:40 AM')
    await expect(row).toContainText('Date unknown')

    const queueRequest = requestedSort('list_curation_v2', 'fetched_asc')
    await sort.selectOption('fetched_asc')
    expect((await queueRequest).postDataJSON().p_query).toMatchObject({ status: 'pending', sort: 'fetched_asc', cursor: null })
    await expect(page).toHaveURL(/sort=fetched_asc/)
    for (const tab of ['Comments', 'Approved', 'Dismissed', 'Expired', 'Incomplete', 'Reports']) {
      await page.getByRole('button', { name: new RegExp('^' + tab + ' ') }).click()
      await expect(sort).toHaveValue('fetched_asc')
      await expect(page).toHaveURL(/sort=fetched_asc/)
    }

    const reportsRequest = requestedSort('dev_listing_report_queue', 'fetched_desc')
    await sort.selectOption('fetched_desc')
    expect((await reportsRequest).postDataJSON()).toMatchObject({ p_city: 'pune', p_sort: 'fetched_desc' })
    const report = page.getByRole('region', { name: 'Listing reports' }).getByRole('listitem').filter({ hasText: title })
    await expect(report).toContainText('25 Dec, 11:40 AM')
    await page.getByRole('button', { name: /^Incomplete / }).click()
    const issue = page.getByRole('combobox', { name: 'Issue' })
    // Use the fixture flag to keep the capped incomplete queue small on hosted Dev.
    await issue.selectOption('fetch_sort_' + source)
    const cards = page.locator('article.curation-incomplete').filter({ hasText: title })
    const dates = cards.locator('.curation-date')
    await expect(dates).toHaveText(['Fetched 25 Dec, 11:40 AM', 'Fetched 24 Dec, 11:40 AM'])

    const incompleteRequest = requestedSort('curator_incomplete_ingest', 'fetched_asc')
    await sort.selectOption('fetched_asc')
    expect((await incompleteRequest).postDataJSON()).toMatchObject({ p_city: 'pune', p_sort: 'fetched_asc' })
    await expect(dates).toHaveText(['Fetched 24 Dec, 11:40 AM', 'Fetched 25 Dec, 11:40 AM'])
    await page.reload()
    await expect(sort).toHaveValue('fetched_asc')
    await expect(dates).toHaveText(['Fetched 24 Dec, 11:40 AM', 'Fetched 25 Dec, 11:40 AM'])
    await toolbar.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(page).toHaveURL(/\/curator\?status=incomplete$/)
    await expect(sort).toHaveValue('fetched_desc')

    await sort.selectOption('fetched_asc')
    await expect(toolbar.getByRole('button', { name: 'Clear', exact: true })).toBeVisible()
  } finally {
    fixtureQuery(`with removed_request as (delete from private.share_requests where id = '${request}'),
      removed_listing as (delete from private.listings where id = '${listing}')
      delete from private.ingest_items where source_id = '${source}'`)
    fixtureQuery(`delete from private.ingest_sources where id = '${source}'`)
  }
})

for (const width of [1440, 390]) for (const tab of ['pending', 'incomplete']) {
  test(`curator loads only the active ${tab} queue at ${width}px`, async ({ page }) => {
    const { session } = await auth('CURATOR')
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.addInitScript(({ key, session }) => {
      localStorage.setItem(key, JSON.stringify(session))
      localStorage.setItem('gharjanahai:disclaimer-v1', '1')
    }, { key: `sb-${devRef}-auth-token`, session })
    const errors: string[] = []
    const requests: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().includes('/rpc/')) requests.push(new URL(request.url()).pathname.split('/').pop()!)
    })
    await page.goto(tab === 'pending' ? '/curator' : '/curator?status=incomplete')
    const status = page.locator('.curation-count')
    await expect(status).toBeVisible({ timeout: 15000 })
    const active = tab === 'pending' ? 'list_curation_v2' : 'curator_incomplete_ingest'
    expect(requests).toContain(active)
    for (const rpc of ['list_curation_v2', 'curator_incomplete_ingest', 'dev_listing_report_queue',
      'curator_list_room_posts', 'curator_list_buddy_posts', 'curator_list_testimonials']) {
      if (rpc !== active) expect(requests).not.toContain(rpc)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    if (tab === 'incomplete') {
      await expect(status).toHaveText(/Showing \d+ of \d+ imports/, { timeout: 15000 })
      const imports = page.locator('article.curation-incomplete')
      const total = Number((await status.innerText()).split(' ')[3])
      await expect(imports).toHaveCount(Math.min(total, 20))
      if (total > 20) {
        await imports.last().scrollIntoViewIfNeeded()
        await expect(imports).toHaveCount(Math.min(total, 40))
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    expect(errors).toEqual([])
  })
}
