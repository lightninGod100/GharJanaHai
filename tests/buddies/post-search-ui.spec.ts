import { expect, test } from '@playwright/test'
import { devRef } from '../import/fixtures'

const owner = '01000000-0000-4000-8000-000000000001'
const peer = {
  id: 'peer', display_name: 'Meera, 25', role_blurb: 'UX researcher near EON IT Park',
  preferred_areas: ['Kharadi', 'Baner'], budget_min_inr: 12000, budget_max_inr: 15000,
  move_in: 'Next month', tags: [], gender: 'female', is_owner: false, is_demo: false,
}

for (const width of [1440, 390]) {
  test('flat search composer at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    const expiry = Math.floor(Date.now() / 1000) + 3600
    const user = { id: owner, aud: 'authenticated', role: 'authenticated' }
    const token = Buffer.from(JSON.stringify({ sub: owner, exp: expiry })).toString('base64url')
    await page.addInitScript(({ key, session }) => {
      localStorage.setItem('gharjanahai:disclaimer-v1', '1')
      localStorage.setItem(key, JSON.stringify(session))
    }, {
      key: 'sb-' + devRef + '-auth-token',
      session: { access_token: 'eyJhbGciOiJIUzI1NiJ9.' + token + '.bG9jYWw', refresh_token: 'local',
        expires_at: expiry, expires_in: 3600, token_type: 'bearer', user },
    })
    const submissions: unknown[] = []
    const buddyCities: string[] = []
    await page.route('**/*.supabase.co/**', async route => {
      const endpoint = new URL(route.request().url()).pathname.split('/').at(-1)
      switch (endpoint) {
        case 'user': return route.fulfill({ json: user })
        case 'list_hunt':
        case 'my_listings': return route.fulfill({ json: [] })
        case 'track_event': return route.fulfill({ json: null })
        case 'is_dev_user':
        case 'curation_role': return route.fulfill({ json: false })
        case 'list_search_buddies': {
          const { p_city, p_mode } = route.request().postDataJSON()
          expect(['pune', 'mumbai']).toContain(p_city)
          expect(p_mode).toBeNull()
          buddyCities.push(p_city)
          return route.fulfill({ json: p_city === 'pune' ? [peer] : [] })
        }
        case 'my_search_buddies': return route.fulfill({ json: Array(1 + submissions.length).fill(peer) })
        case 'post_search_buddy':
          submissions.push(route.request().postDataJSON())
          return route.fulfill({ json: { id: 'mock-post' } })
        default:
          await route.abort()
          throw new Error('Unexpected Supabase endpoint ' + endpoint)
      }
    })

    await page.goto('/post-search')
    await expect(page.locator('.ghj-nav-root header')).toHaveCount(1)
    await expect(page.locator('.ws-badge')).toHaveText('1')
    const toggles = page.locator('.chapter-toggle')
    const chapterStates = () => toggles.evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-expanded')))
    expect(await chapterStates()).toEqual(['true', 'false', 'false', 'false'])
    const city = page.getByLabel('City', { exact: true })
    await expect(city.locator('option')).toHaveCount(6)
    await city.selectOption('mumbai')
    await expect.poll(() => buddyCities).toContain('mumbai')
    await city.selectOption('pune')
    const submit = page.getByRole('button', { name: width === 390 ? 'Submit' : 'Submit for review →', exact: true })
    await submit.click()
    await expect(page.getByLabel('First name & age')).toBeFocused()
    expect(submissions).toHaveLength(0)
    await page.getByLabel('First name & age').fill('Riya, 26')
    await page.getByLabel('I’m looking to').selectOption('room_seeker')
    await page.getByRole('button', { name: '+ EON IT Park' }).click()
    await expect(page.getByLabel('Work, college or weekday routine')).toHaveValue('Product analyst near EON IT Park, hybrid 3 days')
    await page.getByRole('button', { name: 'Continue to Areas & budget →' }).click()
    await expect(toggles.nth(1)).toHaveAttribute('aria-expanded', 'true')
    await page.getByRole('button', { name: /East IT/ }).click()
    const localities = page.getByRole('group', { name: 'Popular Pune localities' })
    await expect(localities.getByRole('button', { name: 'Baner' })).toHaveCount(0)
    const areas = ['Kharadi', 'Viman Nagar', 'Magarpatta', 'Kalyani Nagar', 'Koregaon Park', 'Hadapsar']
    for (const area of areas) await localities.getByRole('button', { name: area, exact: true }).click()
    await page.getByRole('button', { name: 'All (39)' }).click()
    await expect(localities.getByRole('button')).toHaveCount(39)
    await expect(localities.getByRole('button', { name: 'Wadgaon Sheri', exact: true })).toBeVisible()
    await expect(localities.getByRole('button', { name: 'Baner' })).toBeDisabled()
    for (const area of areas.slice(2)) await page.getByRole('button', { name: 'Remove ' + area }).click()
    const timelineTop = () => page.getByRole('heading', { name: 'Move-in timeline' }).evaluate(el => el.getBoundingClientRect().top + scrollY)
    const timelineBefore = await timelineTop()
    await page.getByRole('button', { name: 'Up to max' }).click()
    await page.getByLabel('Maximum monthly rent per person').fill('14000')
    await expect(page.locator('.proof-stage .fact-pair')).toContainText('Up to ₹14,000')
    expect(await timelineTop()).toBeCloseTo(timelineBefore, 0)
    await page.getByRole('button', { name: 'Open / flexible' }).click()
    await expect(page.locator('.proof-stage .fact-pair')).toContainText('Open')
    expect(await timelineTop()).toBeCloseTo(timelineBefore, 0)
    await page.getByRole('button', { name: 'Min–Max range' }).click()
    await page.getByLabel('Minimum / month (optional)').fill('12000')
    await page.getByRole('button', { name: '₹15k' }).click()
    await page.getByRole('button', { name: 'Next month' }).click()
    await page.getByLabel('Or enter a specific date / month').fill('15 February')
    await toggles.nth(1).click()
    await expect(toggles.nth(1)).toContainText('Kharadi, Viman Nagar · ₹12,000–₹15,000 · 15 February')
    await page.getByRole('navigation', { name: 'Form chapters' }).getByRole('button', { name: /Areas & budget/ }).click()
    await expect(page.getByRole('searchbox')).toBeFocused()
    const continuePreferences = page.getByRole('button', { name: 'Continue to Preferences →' })
    await continuePreferences.evaluate(button => button.scrollIntoView({ block: 'center' }))
    await continuePreferences.click()
    const avatar = page.locator('.proof-stage .monogram')
    await page.getByRole('radio', { name: /Female/ }).check()
    await expect(avatar).toHaveClass(/avatar-female/)
    await page.getByRole('radio', { name: /^Male/ }).check()
    await expect(avatar).toHaveClass(/avatar-male/)
    await page.getByRole('radio', { name: /^Any/ }).check()
    await expect(avatar).toHaveClass('monogram')
    await page.getByRole('radio', { name: /Female/ }).check()
    for (const tag of ['2BHK', 'Gated society', 'Non-smoker', 'Hybrid work']) await page.getByRole('button', { name: tag, exact: true }).click()
    await page.getByRole('textbox', { name: 'Custom preference' }).fill('Balcony')
    await page.getByRole('button', { name: '+ Add tag' }).click()
    await expect(page.getByRole('button', { name: '3BHK' })).toBeDisabled()
    await page.getByRole('button', { name: 'Continue to Private contact →' }).click()
    expect(await chapterStates()).toEqual(['true', 'true', 'true', 'true'])
    await page.getByRole('button', { name: 'Collapse others' }).click()
    expect(await chapterStates()).toEqual(['true', 'false', 'false', 'false'])
    await page.getByRole('button', { name: 'Expand all' }).click()
    expect(await chapterStates()).toEqual(['true', 'true', 'true', 'true'])
    await toggles.nth(3).click()
    await page.getByRole('tabpanel').getByRole('button', { name: /Private contact/ }).click()
    await expect(page.getByLabel('Private Telegram handle')).toBeFocused()
    await page.getByRole('radio', { name: /Messaging app/ }).check()
    await page.getByLabel('Private messaging app number').fill('+91 98765 43210')
    await expect(page.locator('.proof-stage')).not.toContainText('98765')

    const railGeometry = () => page.locator('.cta-foot').evaluate(el => {
      const rect = el.getBoundingClientRect()
      return [rect.top - el.closest('.proof-rail')!.getBoundingClientRect().top, rect.height]
    })
    const before = await railGeometry()
    await page.getByRole('tab', { name: 'Pune overlap peek' }).click()
    await expect(page.locator('.peek-areas .match')).toHaveText('Kharadi')
    if (width === 1440) expect(await railGeometry()).toEqual(before)
    await page.getByRole('tab', { name: /Submission checklist/ }).click()
    if (width === 1440) expect(await railGeometry()).toEqual(before)
    else {
      await page.getByRole('button', { name: 'Preview card' }).click()
      await expect(page.getByRole('dialog')).toContainText('Riya, 26')
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toBeHidden()
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    await expect(page.locator('body')).not.toContainText(/whatsapp/i)
    await submit.click()
    await expect(page.getByRole('heading', { name: /Your flat search was submitted for review/ })).toBeVisible()
    expect(submissions).toEqual([{ p_input: {
      display_name: 'Riya, 26', city_slug: 'pune', seeker_mode: 'room_seeker', role_blurb: 'Product analyst near EON IT Park, hybrid 3 days',
      preferred_areas: ['Kharadi', 'Viman Nagar'], budget_min_inr: 12000, budget_max_inr: 15000,
      move_in: '15 February', gender: 'female', tags: ['2BHK', 'Gated society', 'Non-smoker', 'Hybrid work', 'Balcony'],
      contact_channel: 'whatsapp', contact_handle: '+91 98765 43210',
    } }])
    await expect(page.getByRole('link', { name: 'Manage my searches' })).toHaveAttribute('href', '/requests')
    await expect(page.getByRole('link', { name: /Browse searches/ })).toHaveAttribute('href', '/buddies?city=pune')
    await expect(page.locator('.ws-badge')).toHaveText('2')
    await expect(page.locator('body')).not.toContainText(/whatsapp/i)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    await page.getByRole('button', { name: 'Post another search' }).click()
    expect(await chapterStates()).toEqual(['true', 'false', 'false', 'false'])
    expect(errors).toEqual([])
  })
}

