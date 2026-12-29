import { expect, test, type Page } from '@playwright/test'
import { hosted } from '../hunt/fixtures'
import { completeGoogleSignIn } from './complete-google-sign-in'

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
      // Cancel unrelated writes without emitting a synthetic network failure.
      await route.abort('aborted')
    }
  })
})

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`one-click sign-in at ${viewport.width}px`, async ({ page }) => {
    const errors = trackErrors(page)
    await page.setViewportSize(viewport)
    await page.goto('/choose')

    const dialog = page.getByRole('dialog', { name: 'Log in or sign up' })
    const heading = dialog.getByRole('heading', { name: 'Log in or sign up' })
    await expect(heading).toBeVisible()
    await expect(page.locator('.home-page')).toBeVisible()
    await expect(heading).toHaveCSS('font-family', /House/)
    expect(await page.evaluate(async () => {
      await document.fonts.ready
      return [...document.fonts].some(font => font.family === 'House' && font.status === 'loaded')
    })).toBe(true)
    await expectCleanLayout(page)

    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeEnabled()
    await expect(dialog.locator('.privacy-line')).toHaveText('Your private hunt data stays private.')
    await expect(dialog.getByText('Dev test account')).toHaveCount(0)
    await expect(dialog.getByLabel('Email', { exact: true })).toHaveCount(0)
    await expect(dialog.getByLabel('Password', { exact: true })).toHaveCount(0)
    await expect(dialog.getByText('After sign-in:', { exact: true })).toHaveCount(0)
    for (const [name, path] of [['Terms & Conditions', '/terms'], ['Privacy Policy', '/privacy']] as const) {
      const link = dialog.getByRole('link', { name, exact: true })
      await expect(link).toHaveAttribute('href', path)
      const [policy] = await Promise.all([page.waitForEvent('popup'), link.click()])
      await expect(policy.getByRole('heading', { name, exact: true })).toBeVisible()
      await expect(policy).toHaveTitle(`${name} | GharJanaHai`)
      await policy.close()
      await expect(dialog).toBeVisible()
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
    await page.goto('/choose')
    await page.getByRole('button', { name: 'Close sign-in' }).click()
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

test('Explore stays mounted and Escape restores the sign-in trigger', async ({ page }) => {
  await page.goto('/explore')
  const trigger = page.locator('.ghj-nav-root').getByRole('link', { name: 'Sign in', exact: true })
  const background = await page.locator('#list').elementHandle()
  await trigger.click()
  await expect(page.getByRole('dialog', { name: 'Log in or sign up' })).toBeVisible()
  expect(await background?.evaluate(element => element.isConnected)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL('/explore')
  await expect(trigger).toBeFocused()
  expect(await background?.evaluate(element => element.isConnected)).toBe(true)
})

test('protected page can reopen sign-in after dismissing a refreshed dialog', async ({ page }) => {
  await page.goto('/post?intent=flatmate')
  const dialog = page.getByRole('dialog', { name: 'Log in or sign up' })
  await expect(dialog).toBeVisible()
  await page.reload()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Close sign-in' }).click()
  await expect(page).toHaveURL('/post?intent=flatmate')
  await page.getByRole('main').getByRole('link', { name: 'Sign in' }).click()
  await expect(dialog.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
  await page.goBack()
  await expect(dialog).toHaveCount(0)
  expect(await page.evaluate(() => sessionStorage.getItem('gharjanahai:save-intent'))).toBeNull()
})

test('guest My Hunt links open the shared dialog over the current page', async ({ page }) => {
  await page.goto('/')
  const link = page.locator('.ed-foot').getByRole('link', { name: 'My Hunt', exact: true })
  await link.click()
  await expect(page).toHaveURL('/choose')
  const dialog = page.getByRole('dialog', { name: 'Log in or sign up' })
  await expect(dialog.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
  await expect(page.locator('.home-page')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close sign-in' }).click()
  await expect(page).toHaveURL('/')
  await expect(link).toBeFocused()
})

test('mobile tools open sign-in over the current page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const navbar = page.locator('.ghj-nav-root')
  await navbar.getByRole('button', { name: 'Open menu' }).click()
  await navbar.getByRole('navigation', { name: 'Mobile' }).getByRole('link', { name: /AI Import/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Log in or sign up' })
  await expect(dialog.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
  await expect(page.locator('.home-page')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close sign-in' }).click()
  await expect(page).toHaveURL('/')
})

test('first-time privacy readers see only the sign-in dialog when opening Account', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL })
  try {
    await page.goto('/privacy')
    await page.getByRole('main').getByRole('link', { name: 'Account', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Log in or sign up' })
    await expect(dialog).toBeVisible()
    await expect(page.locator('.ghj-disclaimer')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Close sign-in' }).click()
    await expect(page).toHaveURL('/privacy')
  } finally {
    await page.close()
  }
})

test('the Google callback opens the originally clicked spare-room form', async ({ page }) => {
  const session = await hosted().signIn('OWNER')
  await page.goto('/')
  await page.getByRole('link', { name: 'Post a spare room →' }).click()
  await expect(page.getByRole('dialog', { name: 'Log in or sign up' })).toBeVisible()
  await completeGoogleSignIn(page, session)
  await expect(page).toHaveURL('/post?intent=flatmate')
  await expect(page.getByRole('heading', { name: 'Post a spare room', exact: true })).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('gharjanahai:save-intent'))).toBeNull()
})

test('the popup uses identical copy for every pending intent and clears the intent on cancel', async ({ page }) => {
  const errors = trackErrors(page)
  await page.goto('/choose')
  const dialog = page.getByRole('dialog', { name: 'Log in or sign up' })
  const initialCopy = await dialog.innerText()
  for (const intent of [
    { kind: 'save', source: { kind: 'place', id: 'a1b2c3d4-1111-2222-3333-a1b2c3d4e5f6' } },
    { kind: 'save', source: { kind: 'vacancy', id: 'a1b2c3d4-1111-2222-3333-a1b2c3d4e5f6' } },
    { kind: 'contact', source: { kind: 'vacancy', id: 'a1b2c3d4-1111-2222-3333-a1b2c3d4e5f6' }, intro: 'Can I visit?' },
    { kind: 'hunt', path: '/hunt' },
    { kind: 'hunt', path: '/import' },
    { kind: 'hunt', path: '/post-search' },
    { kind: 'tenant', path: '/requests' },
    { kind: 'tenant', path: '/post?intent=flatmate' },
  ] as const) {
    await page.evaluate(value => sessionStorage.setItem('gharjanahai:save-intent', JSON.stringify(value)), intent)
    await page.reload()
    await expect(dialog).toHaveText(initialCopy, { useInnerText: true })
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeEnabled()
    await expect(page.getByRole('group', { name: 'After sign-in' })).toHaveCount(0)
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('gharjanahai:save-intent') ?? 'null'))).toEqual(intent)
  }
  await page.getByRole('button', { name: 'Close sign-in' }).click()
  await expect(page).toHaveURL('/')
  expect(await page.evaluate(() => sessionStorage.getItem('gharjanahai:save-intent'))).toBeNull()
  expect(errors).toEqual([])
})

for (const width of [1440, 390]) {
  test(`Navbar sign-in returns to the full Explore URL at ${width}px`, async ({ page }) => {
    const session = await hosted().signIn('OWNER')
    const path = '/explore?city=pune#list'
    await page.setViewportSize({ width, height: 844 })
    await page.goto(path)
    await expect(page.locator('#list')).toBeAttached()
    const navbar = page.locator('.ghj-nav-root')
    if (width === 390) await navbar.getByRole('button', { name: 'Open menu' }).click()
    await navbar.getByRole('link', { name: 'Sign in', exact: true }).click()
    await completeGoogleSignIn(page, session)
    await expect(page).toHaveURL(path)
    expect(await page.evaluate(() => sessionStorage.getItem('gharjanahai:save-intent'))).toBeNull()
  })
}

for (const [entry, intent] of [
  ['/choose', { kind: 'return', path: '/' }],
  ['/post', { kind: 'tenant', path: '/post' }],
  ['/post-search', { kind: 'hunt', path: '/post-search' }],
  ['/hunt', { kind: 'hunt', path: '/hunt' }],
  ['/import', { kind: 'hunt', path: '/import' }],
  ['/account', { kind: 'hunt', path: '/account' }],
  ['/requests', { kind: 'tenant', path: '/requests' }],
  ['/post?intent=flatmate', { kind: 'tenant', path: '/post?intent=flatmate' }],
] as const) {
  test(`Google preserves the entry intent from ${entry}`, async ({ page, baseURL }) => {
    const errors = trackErrors(page)
    const callback = new URL('/auth/callback', baseURL).href
    await page.route('https://*.supabase.co/auth/v1/authorize?**', async route => {
      const params = new URL(route.request().url()).searchParams
      expect(params.get('provider')).toBe('google')
      expect(params.get('redirect_to')).toBe(callback)
      await route.fulfill({ status: 302, headers: { location: callback } })
    })
    await page.goto(entry)
    await page.getByRole('button', { name: 'Continue with Google' }).click()
    await expect(page).toHaveURL(callback)
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('gharjanahai:save-intent') ?? 'null'))).toEqual(intent)
    expect(errors).toEqual([])
  })
}
