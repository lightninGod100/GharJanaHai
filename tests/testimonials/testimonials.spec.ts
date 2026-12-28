import { randomUUID } from 'node:crypto'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { loadEnv } from 'vite'
import { auth, devRef, devURL, rpc } from '../import/fixtures'
import { query } from '../waitlist/fixtures'

const homepageRpc = '**/rest/v1/rpc/homepage_testimonials'
const submitRpc = '**/rest/v1/rpc/submit_testimonial'
const openFromFooter = (page: Page) => page.getByRole('navigation', { name: 'Explore', exact: true })
  .getByRole('button', { name: 'User testimonial' })
const modal = (page: Page) => page.getByRole('dialog', { name: 'User testimonial' })
const section = (page: Page) => page.getByRole('region', { name: 'User testimonials' })
const rating = (page: Page) => modal(page).getByRole('group', { name: 'Rating' })
const star = (page: Page, value: number) => rating(page).getByRole('button', {
  name: value === 1 ? '1 star' : `${value} stars`, exact: true,
})

test.beforeEach(async ({ page }) => {
  expect(loadEnv('development', process.cwd(), 'VITE_SUPABASE_').VITE_SUPABASE_URL).toBe(devURL)
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

async function useSession(page: Page, session: Awaited<ReturnType<typeof auth>>['session']) {
  await page.addInitScript(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)),
    { key: `sb-${devRef}-auth-token`, value: session })
}

async function visitHome(page: Page) {
  const response = page.waitForResponse(homepageRpc)
  await page.goto('/')
  expect((await response).ok()).toBe(true)
}

test('footer opens a blurred dialog, preserves its draft until navigation, and submits it', async ({ page }) => {
  const name = 'E2E testimonial ' + randomUUID()
  const comment = 'The move-in cost breakdown helped me plan my budget.'
  try {
    await page.goto('/')
    await openFromFooter(page).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(modal(page)).toBeVisible()
    const blur = await modal(page).evaluate(dialog => getComputedStyle(dialog, '::backdrop').backdropFilter)
    expect(blur).toBe('blur(6px)')
    await modal(page).getByLabel('Name').fill(name)
    await modal(page).getByLabel('City').selectOption('Pune')
    await modal(page).getByLabel('Comments').fill(comment)
    await expect(rating(page)).toBeVisible()
    const ratingField = await rating(page).boundingBox()
    const cityField = await modal(page).getByLabel('City').boundingBox()
    const commentsField = await modal(page).getByLabel('Comments').boundingBox()
    expect(ratingField!.y).toBeGreaterThan(cityField!.y + cityField!.height)
    expect(commentsField!.y).toBeGreaterThan(ratingField!.y + ratingField!.height)
    await expect(rating(page).getByRole('button')).toHaveCount(5)
    await star(page, 5).hover()
    await expect(star(page, 1).locator('svg')).toHaveCSS('color', 'rgb(217, 119, 6)')
    await expect(star(page, 5).locator('svg')).toHaveCSS('color', 'rgb(217, 119, 6)')
    await expect(star(page, 5)).toHaveAttribute('aria-pressed', 'false')
    await star(page, 4).focus()
    await page.keyboard.press('Space')
    await expect(star(page, 4)).toHaveAttribute('aria-pressed', 'true')
    await modal(page).getByLabel('Comments').hover()
    await expect(star(page, 5).locator('svg')).toHaveCSS('color', 'rgb(214, 208, 198)')
    await page.mouse.click(5, 5)
    await expect(modal(page)).toBeHidden()
    await openFromFooter(page).click()
    await expect(modal(page).getByLabel('Name')).toHaveValue(name)
    await expect(modal(page).getByLabel('City')).toHaveValue('Pune')
    await expect(modal(page).getByLabel('Comments')).toHaveValue(comment)
    await expect(star(page, 4)).toHaveAttribute('aria-pressed', 'true')
    await modal(page).getByRole('button', { name: 'Cancel' }).click()
    await expect(modal(page)).toBeHidden()
    await openFromFooter(page).click()
    await expect(modal(page).getByLabel('Comments')).toHaveValue(comment)
    await modal(page).getByRole('button', { name: 'Close testimonial' }).click()
    await openFromFooter(page).click()
    await expect(modal(page).getByLabel('Comments')).toHaveValue(comment)
    await page.keyboard.press('Escape')
    await expect(modal(page)).toBeHidden()
    await page.getByRole('contentinfo').getByRole('link', { name: 'FAQ' }).click()
    await expect(page).toHaveURL(/\/faq$/)
    await expect(page.getByRole('heading', { name: 'Before you pack a bag.' })).toBeVisible()
    await openFromFooter(page).click()
    await expect(modal(page).getByLabel('Name')).toHaveValue('')
    await expect(modal(page).getByLabel('City')).toHaveValue('')
    await expect(modal(page).getByLabel('Comments')).toHaveValue('')
    await expect(rating(page).locator('[aria-pressed="true"]')).toHaveCount(0)
    await star(page, 3).click()
    await page.reload()
    await openFromFooter(page).click()
    await expect(rating(page).locator('[aria-pressed="true"]')).toHaveCount(0)

    await modal(page).getByRole('button', { name: 'Submit testimonial' }).click()
    await expect(modal(page).getByRole('alert')).toContainText(/name/i)
    await modal(page).getByLabel('Name').fill(name)
    await modal(page).getByLabel('City').selectOption('Pune')
    await modal(page).getByLabel('Comments').fill(comment)
    const submit = modal(page).getByRole('button', { name: 'Submit testimonial' })
    await submit.click()
    await expect(modal(page).getByRole('alert')).toContainText('Select a rating from 1 to 5 stars.')
    await star(page, 5).click()
    const response = page.waitForResponse(submitRpc)
    await submit.click()
    const submitted = await response
    expect(submitted.request().postDataJSON()).toEqual({ p_name: name, p_city: 'Pune', p_comment: comment, p_rating: 5 })
    expect(submitted.ok(), `Submit testimonial returned HTTP ${submitted.status()}`).toBe(true)
    expect(query<{ rating: number }>(`select rating from private.testimonials where author_name = '${name}'`))
      .toEqual([{ rating: 5 }])
    await expect(modal(page)).toBeHidden()
    await openFromFooter(page).click()
    await expect(modal(page).getByLabel('Name')).toHaveValue('')
    await expect(modal(page).getByLabel('City')).toHaveValue('')
    await expect(modal(page).getByLabel('Comments')).toHaveValue('')
    await expect(rating(page).locator('[aria-pressed="true"]')).toHaveCount(0)
  } finally {
    query(`delete from private.testimonials where author_name = '${name}'`)
  }
})

test('shows a loader and preserves the draft after a four-second submit timeout', async ({ page }) => {
  const name = 'Testimonial timeout'
  const comment = 'The move-in cost breakdown helped me plan my budget.'
  let releaseResponse!: () => void
  const delayedResponse = new Promise<void>(resolve => { releaseResponse = resolve })
  await page.route(submitRpc, async route => {
    await delayedResponse
    await route.fulfill({ json: null })
  })

  await page.clock.install()
  await page.goto('/faq')
  await openFromFooter(page).click()
  const dialog = modal(page)
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel('City').selectOption('Pune')
  await star(page, 4).click()
  await dialog.getByLabel('Comments').fill(comment)
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 1000))

  try {
    const request = page.waitForRequest(submitRpc)
    const submit = dialog.getByRole('button', { name: 'Submit testimonial' })
    await submit.press('Enter')
    await request

    const busy = dialog.getByRole('button', { name: 'Submitting…' })
    await expect(busy).toBeDisabled()
    await expect(busy).toHaveAttribute('aria-busy', 'true')
    await expect(busy.locator('.testimonial-dialog-spinner')).toBeVisible()
    await page.clock.runFor(3999)
    await expect(busy).toBeDisabled()
    await page.clock.runFor(1)
    await expect(dialog.getByRole('alert')).toHaveText('Please try again.')
    await expect(submit).toBeEnabled()

    const response = page.waitForResponse(submitRpc)
    releaseResponse()
    await (await response).finished()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByLabel('Name')).toHaveValue(name)
    await expect(dialog.getByLabel('City')).toHaveValue('Pune')
    await expect(dialog.getByLabel('Comments')).toHaveValue(comment)
    await expect(star(page, 4)).toHaveAttribute('aria-pressed', 'true')
  } finally {
    releaseResponse()
  }
})

for (const width of [1440, 390]) {
  test(`signed-in menu places the testimonial above account settings at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const { session } = await auth('OWNER')
    await useSession(page, session)
    await page.goto('/faq')
    await expect(page.getByRole('heading', { name: 'Before you pack a bag.' })).toBeVisible()
    await page.getByRole('button', { name: width === 390 ? 'Open menu' : /^My Account, signed in/ }).click()
    const menu = width === 390 ? page.getByRole('dialog', { name: 'Site menu' }) : page.locator('.o1-panel--account[data-state="open"]')
    await expect(menu).toBeVisible()
    const trigger = menu.getByRole('button', { name: 'User testimonial' })
    await expect(trigger.locator('xpath=following-sibling::*[1]')).toHaveText(/Account & settings/)
    await trigger.click()
    await expect(modal(page)).toBeVisible()
    const name = session.user.user_metadata.full_name || session.user.user_metadata.name
    if (typeof name === 'string' && name.trim()) await expect(modal(page).getByLabel('Name')).toHaveValue(name.trim())
  })
}

test('developer sample cards show aligned ratings and a black hover border', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { session } = await auth('CURATOR')
  await useSession(page, session)
  await visitHome(page)
  await expect(section(page).getByText(/DEV PREVIEW · Sample quotes/)).toBeVisible()
  const cards = section(page).getByRole('article')
  await expect(cards).toHaveCount(10)
  await expect(section(page).getByRole('img', { name: /^[45] out of 5 stars$/ })).toHaveCount(10)
  await expectRatingAlignment(page, cards, 4, 4)
  await expect(cards.first()).toHaveCSS('padding-top', '38px')
  await cards.first().hover()
  await expect(cards.first()).toHaveCSS('border-top-color', 'rgb(0, 0, 0)')
})

async function expectRatingAlignment(page: Page, cards: Locator, ratedCount: number, cityCount: number) {
  await page.evaluate(() => document.fonts.ready)
  const visibleCards = await cards.evaluateAll(elements => {
    const track = document.getElementById('home-testimonials-track')!.getBoundingClientRect()
    return elements.flatMap(card => {
      const bounds = card.getBoundingClientRect()
      if (bounds.left < track.left || bounds.right > track.right) return []
      const stars = card.querySelector('[role="img"]')?.getBoundingClientRect()
      const footer = card.querySelector('.home-testimonial-footer')!.getBoundingClientRect()
      const name = card.querySelector('strong')!.getBoundingClientRect()
      return [{
        quoteHeight: card.querySelector('blockquote')!.getBoundingClientRect().height,
        nameY: name.bottom,
        nameTop: name.top,
        nameRight: name.right,
        footerY: footer.top,
        starsY: stars?.bottom,
        starsRight: stars?.right,
        cityY: card.querySelector('.home-testimonial-attribution span')?.getBoundingClientRect().bottom,
      }]
    })
  })
  expect(visibleCards).toHaveLength(4)
  expect(new Set(visibleCards.map(card => card.quoteHeight)).size).toBeGreaterThan(1)
  expect(new Set(visibleCards.map(card => card.nameY)).size).toBe(1)
  expect(new Set(visibleCards.map(card => card.footerY)).size).toBe(1)
  const ratedCards = visibleCards.filter(card => card.starsY !== undefined)
  expect(ratedCards).toHaveLength(ratedCount)
  expect(new Set(ratedCards.map(card => card.starsY)).size).toBe(1)
  for (const card of ratedCards) {
    expect(card.starsY).toBeLessThan(card.footerY)
    expect(card.footerY).toBeLessThan(card.nameTop)
    expect(card.starsRight).toBe(card.nameRight)
  }
  const cityYs = visibleCards.flatMap(card => card.cityY === undefined ? [] : [card.cityY])
  expect(cityYs).toHaveLength(cityCount)
  expect(new Set(cityYs).size).toBe(1)
}

test('homepage hides an empty rail for the public, previews it for devs, and shows the newest 10 real quotes', async ({ page, browser }) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const prefix = 'E2E rail ' + randomUUID()
  const publicRows = await rpc('homepage_testimonials', {})
  expect(publicRows.status).toBe(200)
  expect(publicRows.data, 'The hosted Dev homepage must have an empty testimonial rail for this test').toEqual([])
  await visitHome(page)
  await expect(section(page)).toHaveCount(0)

  const { session } = await auth('CURATOR')
  const role = await rpc('is_dev_user', {}, session.access_token)
  expect(role.data).toBe(true)
  const devPage = await browser.newPage()
  await devPage.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
  try {
    await useSession(devPage, session)
    await visitHome(devPage)
    await expect(section(devPage).getByText(/DEV PREVIEW · Sample quotes/)).toBeVisible()
    await expect(section(devPage).getByRole('article')).toHaveCount(10)
    expect(await section(devPage).evaluate(element => [element.previousElementSibling?.id, element.nextElementSibling?.id]))
      .toEqual(['import', 'host-broker'])

    query(`insert into private.testimonials (author_name, city, comment, rating, curator_tag, status, show_on_home, created_at)
      select '${prefix} ' || n || case when n = 9 then ' With a long name for layout' else '' end,
             case when n = 10 then null when n = 9 then 'A long city name to verify attribution alignment' else 'Pune' end,
             case when n = 11 then 'The shortlist helped.'
                  else 'Seeing the deposit and monthly costs together made it much easier to compare places before I booked visits.'
             end,
             case when n = 8 then null when n % 2 = 0 then 4 else 5 end, 'Verified fixture',
             'approved', true, now() + n * interval '1 second'
      from generate_series(1,11) n`)
    await visitHome(page)
    const cards = section(page).getByRole('article')
    await expect(cards).toHaveCount(10)
    await expect(cards.first()).toContainText(prefix + ' 11')
    await expect(cards.last()).toContainText(prefix + ' 2')
    await expect(cards.first().getByRole('img', { name: '5 out of 5 stars' })).toBeVisible()
    const fourStars = cards.nth(1).getByRole('img', { name: '4 out of 5 stars' }).locator('svg')
    await expect(fourStars).toHaveCount(5)
    await expect(fourStars.nth(3)).toHaveCSS('color', 'rgb(217, 119, 6)')
    await expect(fourStars.nth(4)).toHaveCSS('color', 'rgb(214, 208, 198)')
    await expect(cards.nth(3).getByRole('img')).toHaveCount(0)
    await expectRatingAlignment(page, cards, 3, 3)
    await expect(section(page).getByText(/DEV PREVIEW/)).toHaveCount(0)
    await visitHome(devPage)
    await expect(section(devPage).getByRole('article').first()).toContainText(prefix + ' 11')
    await expect(section(devPage).getByText(/DEV PREVIEW/)).toHaveCount(0)
    await devPage.goto('/curator?status=testimonials')
    const beyond = devPage.getByRole('article').filter({
      has: devPage.getByText(prefix + ' 1', { exact: true }),
    })
    await expect(beyond.getByText(/Beyond the first 10 homepage slots/)).toBeVisible()
  } finally {
    await devPage.close()
    query(`delete from private.testimonials where author_name like '${prefix} %'`)
  }
})

test('curator can save a tag, show a testimonial on the homepage, dismiss and restore it', async ({ page }) => {
  const name = 'E2E moderated ' + randomUUID()
  const { session } = await auth('CURATOR')
  const tag = 'Found a room in Baner'
  try {
    query(`insert into private.testimonials (author_name, city, comment, rating)
      values ('${name}', 'Pune', 'The commute estimates helped me shortlist a place.', 5)`)
    await useSession(page, session)
    await page.goto('/curator')
    const tab = page.getByRole('button', { name: /^Testimonials \d+$/ })
    await tab.click()
    await expect(tab).toHaveAttribute('aria-pressed', 'true')
    const row = page.getByRole('article').filter({ hasText: name })
    await expect(row).toBeVisible()
    await expect(row.getByText('★ 5/5', { exact: true })).toBeVisible()
    await row.getByLabel('Tag', { exact: true }).fill(tag)
    await row.getByRole('button', { name: 'Save tag' }).click()
    await expect(row.getByRole('button', { name: 'Save tag' })).toBeDisabled()
    const visible = row.getByLabel('Show on Homepage')
    await visible.click()
    await expect(visible).toBeChecked()
    await expect(row.getByText(/Live on homepage/i)).toBeVisible()
    const saved = await rpc('curator_list_testimonials', {}, session.access_token)
    expect(saved.data.find((item: { author_name: string }) => item.author_name === name))
      .toMatchObject({ curator_tag: tag, show_on_home: true, status: 'approved', rating: 5 })
    await row.getByRole('button', { name: 'Dismiss' }).click()
    await expect(row.getByRole('button', { name: 'Restore' })).toBeVisible()
    await row.getByRole('button', { name: 'Restore' }).click()
    await expect(row.getByRole('button', { name: 'Dismiss' })).toBeVisible()
    await expect(row.getByLabel('Show on Homepage')).not.toBeChecked()
  } finally {
    query(`delete from private.testimonials where author_name = '${name}'`)
  }
})
