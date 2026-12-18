import { expect, test, type Page } from '@playwright/test'

async function navbarExplore(page: Page, width: number) {
  const navbar = page.locator('.ghj-nav-root')
  if (width === 390) await navbar.getByRole('button', { name: 'Open menu' }).click()
  const nav = navbar.getByRole('navigation', { name: width === 390 ? 'Mobile' : 'Primary' })
  return nav.getByRole('link', { name: /Explore/ })
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

function trackErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  return errors
}

async function expectCleanLayout(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
  expect(await page.locator('body').innerText()).not.toMatch(/whatsapp/i)
}

test.beforeEach(async ({ page }) => {
  await page.route('https://*.supabase.co/**', async route => {
    const { pathname } = new URL(route.request().url())
    const method = route.request().method()
    const readOnlyRpc = /^\/rest\/v1\/rpc\/(city_summary|discover|commute_context|list_search_buddies)$/.test(pathname)
    if (['GET', 'HEAD', 'OPTIONS'].includes(method) || (method === 'POST' && readOnlyRpc)) {
      await route.continue()
    } else {
      await route.abort()
    }
  })
})

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`one-click sign-in at ${viewport.width}px`, async ({ page }) => {
    const errors = trackErrors(page)
    await page.setViewportSize(viewport)
    await page.goto('/choose')

    const heading = page.getByRole('heading', { name: 'Sign in to continue' })
    await expect(heading).toBeVisible()
    await expect(page.getByRole('link', { name: 'GharJanaHai — home' })).toHaveAttribute('href', '/')
    const explore = await navbarExplore(page, viewport.width)
    await expect(explore).toHaveAttribute('href', '/explore')
    if (viewport.width === 390) await page.keyboard.press('Escape')
    await expect(heading).toHaveCSS('font-family', /House/)
    expect(await page.evaluate(async () => {
      await document.fonts.ready
      return [...document.fonts].some(font => font.family === 'House' && font.status === 'loaded')
    })).toBe(true)
    await expectCleanLayout(page)

    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeEnabled()
    await expect(page.locator('.privacy-line')).toBeVisible()
    await expect(page.getByLabel('Email', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible()
    const destinations = page.getByRole('group', { name: 'After sign-in' })
    await expect(destinations.getByRole('button', { name: 'My Hunt', pressed: true })).toBeVisible()
    const pillRows = await destinations.getByRole('button').evaluateAll(buttons =>
      buttons.map(button => button.getBoundingClientRect().top),
    )
    expect(new Set(pillRows).size).toBe(1)
    for (const name of ['Explore Pune', 'Post a room', 'My Hunt']) {
      await destinations.getByRole('button', { name, exact: true }).click()
      await expect(destinations.getByRole('button', { name, pressed: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeEnabled()
      await expectCleanLayout(page)
    }
    expect(errors).toEqual([])
  })

  test(`unauthenticated callback at ${viewport.width}px`, async ({ page }) => {
    const errors = trackErrors(page)
    await page.setViewportSize(viewport)
    await page.goto('/auth/callback')
    await expect(page.locator('.auth-page-root .stage .card')
      .getByRole('heading', { name: 'Sign-in didn’t complete' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Try signing in again' })).toHaveAttribute('href', '/choose')
    await expect(page.getByRole('link', { name: 'Back to listings' })).toHaveAttribute('href', '/')
    await expectCleanLayout(page)
    expect(errors).toEqual([])
  })

  test(`home and Explore at ${viewport.width}px`, async ({ page }) => {
    const errors = trackErrors(page)
    await page.setViewportSize(viewport)
    // Navigate from auth in the same SPA to check stylesheet isolation.
    await page.goto('/choose')
    await (await navbarExplore(page, viewport.width)).click()
    await expect(page).toHaveURL('/explore')
    await expect(page.locator('#list .card').first()).toBeVisible()
    await expectCleanLayout(page)

    await page.goBack()
    await page.getByRole('link', { name: 'GharJanaHai — home' }).click()
    await expect(page).toHaveURL('/')
    await expect(page.locator('.home-page')).toBeVisible()
    await expect(page.locator('#fmGrid .room-sheet').first()).toBeVisible()
    await expectCleanLayout(page)
    expect(errors).toEqual([])
  })
}

test('pending intent supplies immediate context and clears on cancel', async ({ page }) => {
  const errors = trackErrors(page)
  await page.goto('/choose')
  for (const [intent, hint] of [
    [{ kind: 'save', source: { kind: 'place', id: 'a1b2c3d4-1111-2222-3333-a1b2c3d4e5f6' } }, 'saving this place'],
    [{ kind: 'save', source: { kind: 'vacancy', id: 'a1b2c3d4-1111-2222-3333-a1b2c3d4e5f6' } }, 'saving this listing'],
    [{ kind: 'contact', source: { kind: 'vacancy', id: 'a1b2c3d4-1111-2222-3333-a1b2c3d4e5f6' }, intro: 'Can I visit?' }, 'return right back to this listing'],
    [{ kind: 'hunt', path: '/hunt' }, 'return right back to My Hunt'],
    [{ kind: 'hunt', path: '/import' }, 'return right back to AI Import'],
    [{ kind: 'hunt', path: '/post-search' }, 'posting your flat search'],
    [{ kind: 'tenant', path: '/requests' }, 'private intro requests'],
    [{ kind: 'tenant', path: '/post?intent=flatmate' }, 'posting your room for free with ₹0 brokerage'],
  ] as const) {
    await page.evaluate(value => sessionStorage.setItem('gharjanahai:save-intent', JSON.stringify(value)), intent)
    await page.reload()
    await expect(page.locator('.ctx-hint')).toContainText(hint)
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeEnabled()
    await expect(page.getByRole('group', { name: 'After sign-in' })).toHaveCount(0)
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('gharjanahai:save-intent') ?? 'null'))).toEqual(intent)
  }
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page).toHaveURL('/')
  expect(await page.evaluate(() => sessionStorage.getItem('gharjanahai:save-intent'))).toBeNull()
  expect(errors).toEqual([])
})

for (const [label, intent] of [
  ['My Hunt', { kind: 'hunt', path: '/hunt' }],
  ['Explore Pune', { kind: 'explore', path: '/explore' }],
  ['Post a room', { kind: 'tenant', path: '/post' }],
] as const) {
  test(`Google starts with the ${label} destination`, async ({ page, baseURL }) => {
    const errors = trackErrors(page)
    const callback = new URL('/auth/callback', baseURL).href
    await page.route('https://*.supabase.co/auth/v1/authorize?**', async route => {
      const params = new URL(route.request().url()).searchParams
      expect(params.get('provider')).toBe('google')
      expect(params.get('redirect_to')).toBe(callback)
      await route.fulfill({ status: 302, headers: { location: callback } })
    })
    await page.goto('/choose')
    if (label !== 'My Hunt') {
      await page.getByRole('group', { name: 'After sign-in' }).getByRole('button', { name: label }).click()
    }
    await page.getByRole('button', { name: 'Continue with Google' }).click()
    await expect(page).toHaveURL(callback)
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('gharjanahai:save-intent') ?? 'null'))).toEqual(intent)
    expect(errors).toEqual([])
  })
}
