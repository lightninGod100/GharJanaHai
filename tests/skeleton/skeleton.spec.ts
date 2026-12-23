import { expect, test, type Locator, type Page, type Request } from '@playwright/test'
import { devEnv } from '../import/fixtures'

async function hold(page: Page, rpc: string, matches: (request: Request) => boolean = () => true) {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route(devEnv().url + '/rest/v1/rpc/' + rpc, async route => {
    if (matches(route.request())) await gate
    await route.continue()
  })
  return release
}

async function box(locator: Locator) {
  await expect(locator).toBeVisible()
  return (await locator.boundingBox())!
}

function near(actual: number, expected: number, tolerance = 1) {
  expect(Math.abs(actual - expected), `Expected ${actual} to be within ${tolerance}px of ${expected}`).toBeLessThanOrEqual(tolerance)
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => Math.max(
    document.documentElement.scrollWidth - innerWidth,
    ...Array.from(document.querySelectorAll('#feed, #scroller, .skel-scroller'), el => el.scrollWidth - el.clientWidth),
  ))).toBe(0)
}

async function checkCls(page: Page) {
  await expect.poll(() => page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return (window as Window & { skeletonCls?: number }).skeletonCls ?? Infinity
  })).toBeLessThanOrEqual(0.02)
}

test.beforeEach(async ({ page }) => {
  devEnv()
  await page.addInitScript(() => {
    localStorage.setItem('gharjanahai:disclaimer-v1', '1')
    const metrics = window as Window & { skeletonCls?: number }
    metrics.skeletonCls = 0
    new PerformanceObserver(list => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
        if (!entry.hadRecentInput) metrics.skeletonCls = (metrics.skeletonCls ?? 0) + entry.value
      }
    }).observe({ type: 'layout-shift', buffered: true })
  })
})

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test.describe(viewport.width + 'px', () => {
    test.use({ viewport })

    test('Explore hard load starts with the card grid while Discovery is downloading', async ({ page }) => {
      const desktop = viewport.width === 1440
      const releaseListings = await hold(page, 'discover')
      let releaseChunk!: () => void
      const chunkGate = new Promise<void>(resolve => { releaseChunk = resolve })
      const discovery = /\/src\/discover\/Discovery\.tsx(?:\?|$)/
      await page.route(discovery, async route => {
        await chunkGate
        await route.continue()
      })
      try {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const requested = page.waitForRequest(discovery)
        await page.goto('/explore', { waitUntil: 'domcontentloaded' })
        await requested
        const grid = page.locator('.skel-explore-grid')
        const cards = grid.locator('.skel-explore-card')
        const fallback = page.locator('main.skel-explore-content')
        await expect(page.locator('.skel-route > .ghj-nav-root header')).toBeVisible()
        await expect(cards).toHaveCount(8)
        await expect.poll(() => cards.first().evaluate(el => getComputedStyle(el, '::after').animationName)).toBe('none')
        await expect(page.locator('.skel-route-block, .explore-page')).toHaveCount(0)
        await expect(fallback.locator('a[href], button, input, select, textarea, [tabindex], [contenteditable], summary, iframe, audio[controls], video[controls], [id]')).toHaveCount(0)
        expect(await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(desktop ? 4 : 1)
        const card = await box(cards.first())
        const photo = await box(cards.first().locator('.skel-explore-photo'))
        near(photo.width / photo.height, desktop ? 4 / 3 : 16 / 10, 0.01)
        await noOverflow(page)

        releaseChunk()
        const pending = page.locator('#list + .list .card').first()
        const pendingCard = await box(pending)
        const pendingPhoto = await box(pending.locator('.ph'))
        await expect(grid).toHaveCount(0)
        near(card.x, pendingCard.x)
        near(card.y, pendingCard.y)
        near(card.height, pendingCard.height)
        near(photo.width, pendingPhoto.width)
        near(photo.height, pendingPhoto.height)
      } finally {
        releaseChunk()
        releaseListings()
      }
    })

    test('Home reserves carousel geometry and preserves the buddies anchor', async ({ page }) => {
      const release = await hold(page, 'discover')
      try {
        await page.goto('/')
        const paused = await page.addStyleTag({ content: '.skel-wave { animation-play-state: paused !important }' })
        const pending = page.locator('#explore .track .skel-wave').first()
        const card = await box(pending)
        const photo = await box(pending.locator('.photo'))
        await noOverflow(page)
        const properties = await pending.evaluate(el => {
          // Restart the finite fade if it completed before the test attached the style.
          const wave = el as HTMLElement
          wave.style.animationName = 'none'
          void getComputedStyle(wave).animationName
          wave.style.animationName = ''
          return el.getAnimations({ subtree: true }).flatMap(animation => {
            const effect = animation.effect
            return effect instanceof KeyframeEffect ? effect.getKeyframes().flatMap(frame =>
              Object.keys(frame).filter(key => !['offset', 'computedOffset', 'easing', 'composite'].includes(key))) : []
          })
        })
        expect([...new Set(properties)].sort()).toEqual(['opacity', 'transform'])
        await paused.evaluate(style => style.parentNode?.removeChild(style))
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await expect.poll(() => pending.evaluate(el => getComputedStyle(el, '::after').animationName)).toBe('none')
        release()
        const loaded = page.locator('#carTrack .card').first()
        const loadedCard = await box(loaded)
        const loadedPhoto = await box(loaded.locator('.photo'))
        near(loadedCard.y, card.y)
        near(loadedPhoto.width, photo.width)
        near(loadedPhoto.height, photo.height)
        await noOverflow(page)
        await checkCls(page)
        await page.goto('/#buddies')
        await expect.poll(async () => Math.abs(
          (await box(page.locator('#buddies'))).y - await page.locator('.ghj-nav-root header').evaluate(el => el.getBoundingClientRect().bottom),
        )).toBeLessThanOrEqual(24)
      } finally { release() }
    })

    for (const map of [false, true]) {
      test('Explore reserves card geometry with map ' + (map ? 'open' : 'closed'), async ({ page }) => {
        const release = await hold(page, 'discover')
        try {
          await page.goto('/explore')
          if (map) await page.getByRole('button', { name: 'Show map' }).click()
          const pending = page.locator('#list + .list .card').first()
          const card = await box(pending)
          const photo = await box(pending.locator('.ph'))
          await noOverflow(page)
          release()
          const loaded = page.locator('#list .card').first()
          const loadedCard = await box(loaded)
          near(loadedCard.y, card.y)
          near(loadedCard.height, card.height, map ? 24 : 1)
          const loadedPhoto = await box(loaded.locator('.ph'))
          near(loadedPhoto.width, photo.width)
          near(loadedPhoto.height, photo.height)
          await noOverflow(page)
          await checkCls(page)
        } finally { release() }
      })
    }

    test('Explore keeps search loading while it reads further pages', async ({ page }) => {
      const isNextPage = (request: Request) => !!request.postDataJSON().p_query.cursor
      const release = await hold(page, 'discover', isNextPage)
      try {
        const nextPage = page.waitForRequest(request => request.url().endsWith('/rpc/discover') && isNextPage(request))
        await page.goto('/explore?q=zzzskeletonnomatchzzz')
        await nextPage
        await expect(page.locator('#list + .list .card')).toHaveCount(8)
        await expect(page.getByText('No matching homes')).toHaveCount(0)
        release()
        await expect(page.getByText('No matching homes')).toBeVisible({ timeout: 20_000 })
        await expect(page.locator('#list + .list')).toHaveCount(0)
      } finally { release() }
    })

    test('Explore keeps cached filters visible while a refresh is in flight', async ({ page }) => {
      await page.goto('/explore')
      const cards = page.locator('#list .card')
      const sort = page.getByLabel('Sort listings')
      await expect(cards.first()).toBeVisible()
      await sort.selectOption('monthly_desc')
      await expect(cards.first()).toBeVisible()
      const release = await hold(page, 'discover')
      try {
        await sort.selectOption('recommended')
        await expect(cards.first()).toBeVisible()
        await expect(page.locator('#list + .list')).toHaveCount(0)
      } finally { release() }
    })

    test('Detail reserves its photo and can dismiss a pending deep-linked modal', async ({ page }) => {
      await page.goto('/explore')
      const href = await page.locator('#list .go[href^="/listing/"]').first().getAttribute('href')
      const id = href!.split('/').pop()
      const release = await hold(page, 'listing_detail')
      try {
        for (const dismiss of ['click', 'Escape']) {
          await page.goto('/explore?open=vacancy:' + id)
          const dialog = page.getByRole('dialog')
          await expect(dialog.locator('.stage.skel-wave')).toBeVisible()
          if (dismiss === 'click') await dialog.getByRole('button', { name: 'Close property details' }).click()
          else await page.keyboard.press(dismiss)
          await expect(dialog).toHaveCount(0)
        }
        await page.goto(href!)
        const pending = await box(page.locator('.fp-main > .mosaic.skel-wave'))
        await noOverflow(page)
        release()
        const photo = await box(page.locator('.fp-main > .mosaic:not(.skel-wave)'))
        near(photo.y, pending.y)
        near(photo.width, pending.width)
        near(photo.height, pending.height)
        await noOverflow(page)
        await checkCls(page)
      } finally { release() }
    })
  })
}
