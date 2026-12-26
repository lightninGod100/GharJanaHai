import { expect, test } from '@playwright/test'
import { auth, devEnv, devRef, rpc } from '../import/fixtures'

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`Home requests one responsive hero at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
    const requests: string[] = []
    page.on('request', request => {
      const path = new URL(request.url()).pathname
      if (path.startsWith('/images/hero-home')) requests.push(path)
    })
    await page.goto('/')
    const hero = page.locator('.mast picture img')
    await expect(hero).toHaveAttribute('fetchpriority', 'high')
    await expect.poll(() => hero.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    const variant = viewport.width === 390 ? '/images/hero-home-mobile.webp' : '/images/hero-home-desktop.webp'
    expect(requests).toEqual([variant])
    await expect(hero).toHaveCSS('object-position', viewport.width === 390 ? '61% 50%' : '50% 55%')
  })

  test(`OpenHouse at ${viewport.width}px`, async ({ page, request }) => {
    const { url, anonKey } = devEnv()
    const response = await request.post(url + '/rest/v1/rpc/city_summary', { headers: { apikey: anonKey }, data: {} })
    expect(response.ok()).toBe(true)
    const cities = await response.json() as { slug: string; live_count: number; public_enabled: boolean }[]
    const count = cities.find(city => city.slug === 'pune')!.live_count
    const additionalFeatured = ['bengaluru', 'hyderabad', 'mumbai', 'chennai', 'delhi-ncr']
      .filter(slug => cities.some(city => city.slug === slug && city.public_enabled))
      .map(slug => 'featured-' + slug.replace('-', '_'))
    const buddyResponse = await request.post(url + '/rest/v1/rpc/list_search_buddies', {
      headers: { apikey: anonKey }, data: { p_city: 'pune' },
    })
    expect(buddyResponse.ok()).toBe(true)
    const buddies = await buddyResponse.json() as { source_url?: string | null }[]
    await page.setViewportSize(viewport)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    await page.goto('/')
    const disclaimer = page.getByRole('dialog', { name: 'GharJanaHai is an aggregator, not a broker' })
    await expect(disclaimer).toBeVisible()
    const continueButton = disclaimer.getByRole('button', { name: 'I understand, continue' })
    await expect(continueButton).toBeFocused()
    expect(await disclaimer.evaluate(dialog => dialog.scrollWidth - dialog.clientWidth)).toBe(0)
    await continueButton.click()
    await expect(disclaimer).toBeHidden()
    await expect.poll(() => page.evaluate(() => localStorage.getItem('gharjanahai:disclaimer-v1'))).toBe('1')
    await page.reload()
    await expect(page.locator('.home-page')).toBeVisible()
    await expect(disclaimer).toBeHidden()
    await expect(page.locator('[data-popcity=Pune]')).toContainText(count + ' live listings')
    await expect(page.locator('.featured-homes [aria-busy="true"]')).toHaveCount(0)
    const sectionIds = await page.locator('.home-page > :is(.mast,section,footer)')
      .evaluateAll(nodes => nodes.map(node => node.id || node.className))
    expect(sectionIds).toEqual(['top','popular-cities','explore',
      ...additionalFeatured.filter(id => sectionIds.includes(id)), 'flatmates','buddies','import','host-broker','ed-foot'])
    for (const featured of await page.locator('.featured-homes').all()) {
      await expect(featured.locator('article.card').first()).toBeVisible()
    }
    await expect(page.locator('#carTrack .mini-price').first()).toContainText('₹')
    await expect(page.locator('#fmGrid .price-line').first()).toContainText('₹')
    const homeBuddies = buddies.slice(0, 4)
    const buddiesSection = page.locator('#buddies')
    const buddyCards = buddiesSection.locator('#buddiesGrid article')
    await expect(buddyCards).toHaveCount(homeBuddies.length)
    for (const card of await buddyCards.all()) {
      await expect(card.locator('footer')).toHaveCSS('background-color', 'rgb(250, 247, 242)')
      await expect(card.locator('footer dt')).toHaveText(['Budget / person', 'Move-in'])
    }
    await expect(buddiesSection.getByRole('link', { name: /View post/ }))
      .toHaveCount(homeBuddies.filter(buddy => buddy.source_url).length)
    const connectButtons = buddiesSection.getByRole('button', { name: 'Connect', exact: true })
    await expect(connectButtons).toHaveCount(homeBuddies.filter(buddy => !buddy.source_url).length)
    const buddiesFooter = buddiesSection.locator('.fm-footline')
    const showMoreBuddies = buddiesFooter.getByRole('link', { name: 'Show more →', exact: true })
    await expect(buddiesFooter).toHaveText('Show more →')
    await expect(showMoreBuddies).toHaveAttribute('href', '/buddies')
    await expect(page.locator('#fmGrid .room-sheet')).toHaveCount(4)
    const displayedIds = await page.locator('#carTrack .shot-link, #fmGrid .room-action').evaluateAll(links =>
      Array.from(new Set(links.map(link => link.getAttribute('href')!.split('/').pop()!))))
    await Promise.all(displayedIds.map(async id => {
      const detail = await request.post(url + '/rest/v1/rpc/listing_detail', {
        headers: { apikey: anonKey }, data: { p_ref: { kind: 'vacancy', id } },
      })
      expect(detail.ok()).toBe(true)
      expect((await detail.json()).source_url ?? '').not.toMatch(/nobroker\.in|magicbricks\.com/i)
    }))
    await page.locator('#explore').getByRole('button', {name:'More properties'}).click()
    await expect(page.locator('#carTrack')).not.toHaveCSS('transform','matrix(1, 0, 0, 1, 0, 0)')
    await page.getByRole('button', {name:'Previous properties'}).click()
    const rail = page.locator('#flatmates .editor-rail')
    await expect(rail.getByRole('heading', { name: 'Have a room opening up?' })).toBeVisible()
    await expect(rail.getByRole('link', { name: 'Post a spare room →' })).toHaveAttribute('href', '/post?intent=flatmate')
    const pills = rail.locator('#fmPills')
    await expect(pills.getByRole('button')).toHaveText(['All', 'Female', 'Male'])
    const footer = page.locator('#flatmates .fm-footline')
    const seeAll = footer.getByRole('link', { name: 'See all rooms →' })
    await expect(footer).toHaveText('See all rooms →')
    expect(await seeAll.evaluate(link =>
      link.getBoundingClientRect().right - link.parentElement!.getBoundingClientRect().right)).toBe(0)
    const roomsPath = '/explore?city=pune&category=room'
    await expect(seeAll).toHaveAttribute('href', roomsPath)
    for (const gender of ['Female', 'Male']) {
      const pill = pills.getByRole('button', { name: gender, exact: true })
      await pill.click()
      await expect(pill).toHaveAttribute('aria-pressed', 'true')
      await expect(seeAll).toHaveAttribute('href', roomsPath + '&gender=' + gender.toLowerCase())
      const cards = page.locator('#fmGrid .room-sheet')
      expect(await cards.count()).toBeLessThanOrEqual(4)
      for (const card of await cards.all())
        await expect(card.getByRole('listitem').filter({ hasText: new RegExp('^' + gender + '$', 'i') })).toBeVisible()
    }
    await pills.getByRole('button', { name: 'All', exact: true }).click()
    await expect(seeAll).toHaveAttribute('href', roomsPath)
    await expect(page.locator('#fmGrid .room-sheet')).toHaveCount(4)
    await expect(page.locator('.pop-card img')).toHaveCount(6)
    await page.locator('.pop-grid').scrollIntoViewIfNeeded()
    await expect.poll(() => page.locator('.pop-card img').evaluateAll(imgs => imgs.every(i => (i as HTMLImageElement).naturalWidth > 0))).toBe(true)
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => [...document.fonts].some(f => f.family === 'House' && f.status === 'loaded'))).toBe(true)
    const size = () => page.locator('.flip-stage').evaluate(el => [el.getBoundingClientRect().top + scrollY, el.clientHeight])
    const before = await size()
    await page.getByRole('tab', { name: 'What you get' }).click()
    await expect(page.locator('#flipOut')).toHaveAttribute('data-active','true')
    expect(await size()).toEqual(before)
    await page.getByRole('tab', { name: 'Pasted post' }).click()
    expect(await size()).toEqual(before)
    await expect(page.locator('.ed-foot')).toContainText('owners or portals can request listing removal.')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    await expect(page.locator('body')).not.toContainText(/whatsapp/i)
    if (cities.some(city => city.slug === 'mumbai' && !city.public_enabled)) {
      await page.locator('[data-popcity="Mumbai"]').click()
      await expect(page.getByRole('dialog')).toContainText('Mumbai')
      await page.keyboard.press('Escape')
    }
    await page.getByRole('link',{name:'Post your search'}).click()
    await expect(page).toHaveURL(/\/choose$/)
    await expect(page.getByRole('dialog', { name: 'Log in or sign up' })
      .getByRole('button', { name: 'Continue with Google' })).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL('/')
    if (homeBuddies.some(buddy => !buddy.source_url)) {
      await connectButtons.first().click()
      await expect(page).toHaveURL(/\/choose$/)
      await page.goBack()
    }
    await showMoreBuddies.click()
    await expect(page).toHaveURL('/buddies')
    await page.goBack()
    await expect(page).toHaveURL('/')
    await page.locator('#intent').selectOption('room')
    await page.locator('#near').fill('Baner')
    await page.locator('#budget').selectOption('15000')
    await page.getByRole('button', { name: 'Search', exact: false }).filter({hasText: /^Search/}).click()
    await expect(page).toHaveURL(/\/explore\?city=pune&category=room&hub=Baner&max_rent=15000/)
    expect(errors).toEqual([])
  })

  test(`Featured Pune homes at ${viewport.width}px`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    await page.setViewportSize(viewport)
    await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
    await page.route('**/rest/v1/rpc/discover', async route => {
      const query = route.request().postDataJSON().p_query
      const batch = Number(query.cursor?.key ?? 0)
      const cards = Array.from({ length: batch < 4 ? 2 : 1 }, (_, offset) => ({
        id: `pune-${batch}-${offset}`,
        title: `Pune home ${batch}-${offset}`,
        kind: 'vacancy',
        category: 'flat',
        point: [73.85, 18.52],
        precision: 'approx_area',
        locality: 'Pune',
        rent_inr: 15000,
        rent_basis: 'flat',
        thumbnail_key: null,
        charges: [],
        cost_complete: false,
        is_demo: false,
        is_broker: false,
        source_url: null,
      }))
      await route.fulfill({ json: {
        cards: query.category ? [] : cards,
        pins: [],
        pins_truncated: false,
        next_cursor: query.category || batch === 5 ? null : {
          key: String(batch + 1), sort_at: '2026-01-01T00:00:00Z', scope: {},
        },
      } })
    })

    await page.goto('/')
    const track = page.locator('#carTrack')
    const previous = page.locator('#explore .car-prev')
    const next = page.locator('#explore .car-next')
    const explore = track.locator('a.card')
    await expect(track.locator('article.card')).toHaveCount(10)
    await expect(track.locator(':scope > .card')).toHaveCount(11)
    await expect(explore).toHaveAttribute('href', '/explore?city=pune')
    await expect(explore).toHaveAttribute('inert', '')
    await expect(previous).toBeHidden()
    await expect(next).toBeVisible()

    const card = track.locator('article.card').first()
    const preview = card.locator('.hover-pop')
    const favorite = card.locator('.card-face').getByRole('button', { name: 'Save to My Hunt' })
    await expect(favorite).toBeVisible()
    if (viewport.width === 1440) {
      await card.hover()
      const previewFavorite = preview.getByRole('button', { name: 'Save to My Hunt' })
      await expect(previewFavorite).toBeVisible()
      await expect(previewFavorite).toHaveCSS('top', '10px')
      await expect(previewFavorite).toHaveCSS('right', '10px')
      expect(await preview.locator('.hp-badge').evaluate(badge => {
        const heart = badge.parentElement!.querySelector('button.heart')!
        return badge.getBoundingClientRect().right < heart.getBoundingClientRect().left
      })).toBe(true)
      await previewFavorite.click()
    } else {
      await card.getByRole('button', { name: 'Quick preview' }).click()
      await expect(preview.getByRole('link', { name: 'View home →' })).toBeVisible()
      await card.getByRole('button', { name: 'Hide preview' }).click()
      await expect(preview).toBeHidden()
      await favorite.click()
    }
    await expect(page.getByRole('dialog', { name: 'Log in or sign up' })).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL('/')

    const steps = viewport.width === 1440 ? 7 : 10
    await next.click()
    await expect(previous).toBeVisible()
    for (let step = 1; step < steps; step++) await next.click()
    await expect(next).toBeHidden()
    await expect(explore).not.toHaveAttribute('inert', '')
    await expect.poll(() => explore.evaluate(tile => {
      const bounds = tile.getBoundingClientRect()
      const viewport = tile.closest('#carViewport')!.getBoundingClientRect()
      return bounds.left >= viewport.left && bounds.right <= viewport.right
    })).toBe(true)
    await expect(explore).toBeInViewport()
    await expect(explore).toContainText('See all Pune homes')

    for (let step = 0; step < steps; step++) await previous.click()
    await expect(previous).toBeHidden()
    await expect(next).toBeVisible()
    await expect(explore).toHaveAttribute('inert', '')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    expect(errors).toEqual([])
  })
}

test('Featured preview saves and removes a home from My Hunt', async ({ page }) => {
  const { session } = await auth('OTHER')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(({ key, session }) => {
    localStorage.setItem('gharjanahai:disclaimer-v1', '1')
    localStorage.setItem(key, JSON.stringify(session))
  }, { key: `sb-${devRef}-auth-token`, session })

  await page.goto('/')
  await expect(page.getByRole('link', { name: 'My Hunt', exact: true }).first()).toBeVisible()
  const unsavedCard = page.locator('#carTrack article.card:not([inert])')
    .filter({ has: page.locator('.card-face .heart[aria-pressed="false"]:not([aria-disabled])') }).first()
  const path = (await unsavedCard.locator('.card-face .shot-link').getAttribute('href'))!
  const card = page.locator('#carTrack article.card')
    .filter({ has: page.locator(`.card-face .shot-link[href="${path}"]`) })
  const id = path.split('/').pop()
  const faceHeart = card.locator('.card-face .heart')
  const preview = card.locator('.hover-pop')
  const previewHeart = preview.locator('.heart')
  const entry = async () => {
    const list = await rpc('list_hunt', {}, session.access_token)
    expect(list.status).toBe(200)
    return (list.data as { id: string; source_ref: { kind: string; id: string } | null }[])
      .find(lead => lead.source_ref?.kind === 'vacancy' && lead.source_ref.id === id)
  }
  expect(await entry()).toBeUndefined()

  try {
    await card.hover()
    await expect(preview.getByRole('link', { name: 'View home →' })).toHaveAttribute('href', path)
    await preview.getByRole('link', { name: 'View home →' }).click()
    await expect(page.locator('#shell[role="dialog"]')).toBeVisible()
    await expect(page).toHaveURL('/')
    await page.keyboard.press('Escape')
    await expect(page.locator('#shell[role="dialog"]')).toBeHidden()

    await previewHeart.click()
    await expect(previewHeart).toHaveAttribute('aria-pressed', 'true')
    await expect(faceHeart).toHaveAttribute('aria-pressed', 'true')
    await expect(previewHeart).toBeEnabled()
    expect(await entry()).toBeDefined()

    await previewHeart.click()
    await expect(previewHeart).toHaveAttribute('aria-pressed', 'false')
    await expect(faceHeart).toHaveAttribute('aria-pressed', 'false')
    await expect(previewHeart).toBeEnabled()
    expect(await entry()).toBeUndefined()
    await expect(page).toHaveURL('/')
  } finally {
    const saved = await entry()
    if (saved) {
      const removed = await rpc('delete_hunt', { p_id: saved.id }, session.access_token)
      expect(removed.status).toBe(200)
    }
  }
})
