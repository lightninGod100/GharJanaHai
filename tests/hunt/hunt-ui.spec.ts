import { randomUUID } from 'node:crypto'
import { hosted, manualLead, place, room, roomCharges } from './fixtures'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { devEnv, devRef } from '../import/fixtures'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

const owner = '01000000-0000-4000-8000-000000000001'
const leads = ['Garden room', 'Park room'].map((title, i) => ({
  id: owner.slice(0, -1) + (i + 2), title, city: 'Pune', category: 'room',
  status: i ? 'contacted' : 'shortlisted', notes: '', visit_date: null, rent_basis: 'room',
  charges: (i ? ['rent'] : ['rent','maintenance','deposit','setup','brokerage']).map(type => ({
    type, state: type === 'rent' ? 'amount' : 'zero', amount_inr: type === 'rent' ? (i ? 100 : 10000) : null,
    due: ['rent','maintenance'].includes(type) ? 'monthly' : 'signing', first_payment_at_signing: true,
    multiplier_basis: null, multiplier_months: null,
  })), point: i ? null : [73.8,18.5], source_ref: null, snapshot: null,
}))

async function localSession(page: Page) {
  const user = { id: owner, aud: 'authenticated', role: 'authenticated' }
  const exp = Math.floor(Date.now()/1000) + 3600
  const payload = Buffer.from(JSON.stringify({ sub: owner, exp })).toString('base64url')
  await page.addInitScript(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)), {
    key: 'sb-' + devRef + '-auth-token',
    session: { access_token: 'eyJhbGciOiJIUzI1NiJ9.' + payload + '.bG9jYWw', refresh_token: 'local', expires_at: exp, expires_in: 3600, token_type: 'bearer', user },
  })
  await page.route('**/*.supabase.co/**', async route => {
    const endpoint = new URL(route.request().url()).pathname
    const replies: Record<string,unknown> = { '/rest/v1/rpc/list_hunt': leads, '/rest/v1/rpc/share_status': null, '/rest/v1/rpc/get_hunt': leads[0], '/rest/v1/rpc/list_imports': [{id:owner,title:'Unreviewed room',input_kind:'paste',status:'draft'}],
      '/rest/v1/rpc/track_event': null, '/rest/v1/rpc/my_listings': [], '/rest/v1/rpc/curation_role': false,
      '/rest/v1/rpc/is_dev_user': false, '/auth/v1/user': user }
    expect(Object.keys(replies)).toContain(endpoint)
    await route.fulfill({ json: replies[endpoint] })
  })
}

async function expectFlatBackgrounds(root: Locator) {
  const gradients = await root.evaluate(element =>
    [element, ...element.querySelectorAll('*')].flatMap(node =>
      [null, '::before', '::after'].map(pseudo => getComputedStyle(node, pseudo).backgroundImage),
    ).filter(background => background.includes('gradient(')),
  )
  expect(gradients).toEqual([])
}

for (const width of [1440, 390]) {
  test.describe('Hunt at ' + width, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 } })
    function monitor(page: Page) {
      const errors: string[] = []
      page.on('pageerror', e => errors.push(e.message))
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
      return async () => {
        await expect(page.locator('body')).not.toContainText(/whatsapp/i)
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
        expect(errors).toEqual([])
      }
    }
    test('signed-out gate', async ({page}) => {
      const clean = monitor(page)
      await page.goto('/hunt')
      await expect(page.getByRole('link', {name:'GharJanaHai — home'})).toHaveText('GharJanaHai')
      await expect(page.getByRole('main').getByRole('link', { name: 'Sign in', exact: true })).toBeVisible()
      await expect(page.locator('.hunt-page-root')).toHaveCSS('font-family', /House/)
      await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
      expect(await page.evaluate(async () => (await document.fonts.load('15px House')).length)).toBeGreaterThan(0)
      await clean()
    })
    test('authenticated list, comparison and editor', async ({page}) => {
      await localSession(page)
      const clean = monitor(page)
      await page.goto('/hunt')
      await expect(page.locator('.lead')).toHaveCount(2)
      const white = 'rgb(255, 255, 255)'
      await expect(page.locator('.hunt-page-root')).toHaveCSS('background-color', white)
      await expect(page.locator('.lead').first()).toHaveCSS('background-color', white)
      const rails = await page.locator('.o1-inner, .hunt-page-root > main, .ghj-foot-inner').evaluateAll(elements =>
        elements.map(element => {
          const { left, width } = element.getBoundingClientRect()
          return [left, width]
        }),
      )
      expect(rails).toHaveLength(3)
      expect(rails[1]).toEqual(rails[0])
      expect(rails[2]).toEqual(rails[0])
      const draftsToggle = page.locator('.drafts-toggle')
      await expect(draftsToggle).toHaveAttribute('aria-expanded','false')
      await expect(page.locator('.draft-chip a')).toHaveCount(0)
      await draftsToggle.click()
      await expect(draftsToggle).toHaveAttribute('aria-expanded','true')
      await expect(page.locator('.draft-chip a')).toHaveAttribute('href','/import/'+owner)
      await page.getByRole('button',{name:'Show listing map'}).click()
      await expect(page.locator('.map-panel .lpin')).toHaveText('₹10,000', {timeout:15000})
      await page.getByRole('button',{name:'Hide listing map'}).click()
      const first = page.locator('.lead').first()
      await first.getByRole('button',{name:'Delete',exact:true}).click()
      await expect(first.getByRole('button',{name:'Confirm delete'})).toBeVisible()
      await first.getByRole('button',{name:'Cancel'}).click()
      await page.getByRole('button',{name:/^Contacted/}).click()
      await expect(page.locator('.lead')).toHaveCount(1)
      await page.getByRole('button',{name:/^All /}).click()
      await clean()
      for (const checkbox of await page.locator('.cmp-check input').all()) await checkbox.check()
      await page.getByRole('button',{name:'Compare (2/4)'}).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.locator('.modal-box')).toHaveCSS('background-color', white)
      await expect(dialog.locator('.lowest-badge')).toHaveCount(2)
      await expect(dialog.locator('.known')).toHaveCount(2)
      await clean()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      const addLead = page.getByRole('button', { name: '+ Add manual listing', exact: true })
      await addLead.click()
      await expect(dialog).toHaveAccessibleName('Add manual listing')
      await expect(dialog.getByLabel('Listing title')).toBeFocused()
      await expect(dialog.getByRole('heading', { name: 'Honest Cost Receipt' })).toBeVisible()
      await expect(page).toHaveURL(/\/hunt$/)
      await dialog.getByRole('button', { name: 'Pune', exact: true }).click()
      await expect(dialog.getByLabel('City')).toHaveValue('Pune')
      await expect(dialog.getByRole('button', { name: 'Pune', exact: true })).toHaveAttribute('aria-pressed', 'true')
      await expect(dialog.getByRole('button', { name: 'Mumbai', exact: true })).toHaveAttribute('aria-pressed', 'false')
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
      expect(await dialog.locator('.split').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
      await expect(page.locator('body')).toHaveCSS('overflow', 'hidden')
      await dialog.getByRole('button', { name: 'Edit payment timing and charge details' }).click()
      await dialog.getByRole('button', { name: 'Add charge' }).click()
      await expect(dialog.getByLabel('Charge type')).toBeVisible()
      await clean()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(addLead).toBeFocused()
      await addLead.click()
      await expect(dialog.getByLabel('City')).toHaveValue('')
      await dialog.getByRole('button', { name: 'Close dialog' }).click()
      await expect(dialog).toHaveCount(0)
      await addLead.click()
      await page.mouse.click(3, 3)
      await expect(dialog).toHaveCount(0)
      await page.goto('/hunt/new')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('.sheet')).toHaveCSS('background-color', white)
      await expect(dialog.locator('.paper')).toHaveCSS('background-color', white)
      await expect(dialog.getByLabel('Listing title')).toHaveCSS('border-top-color', 'rgb(100, 116, 139)')
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(page).toHaveURL(/\/hunt$/)
      await expect(dialog).toHaveCount(0)
      await page.goto('/hunt/'+leads[0]!.id)
      await expect(page.getByLabel('Title',{exact:true})).toHaveValue('Garden room')
      await expect(page.locator('.hunt-page-root')).toHaveCSS('background-color', white)
      await expect(page.locator('.editor')).toHaveCSS('background-color', white)
      await expect(page.getByRole('region',{name:'Public share preview'})).toBeVisible()
      await clean()
    })
    test('comparison caps selection at four and explains how to swap leads', async ({ page }) => {
      const dev = hosted()
      const session = await dev.signIn('OTHER')
      const token = session.access_token
      const run = randomUUID()
      const ids: string[] = []
      try {
        for (let i = 1; i <= 5; i++) {
          const saved = await dev.rpc('save_hunt', { p_item: manualLead(`Compare ${run} lead ${i}`) }, token)
          expect(saved.status).toBe(200)
          ids.push(saved.data.id)
        }
        await page.addInitScript(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)),
          { key: 'sb-' + devRef + '-auth-token', session })
        await page.goto('/hunt')
        const checkbox = (index: number) => page.locator('#lead-' + ids[index]).getByRole('checkbox')
        await expect(page.getByRole('button', { name: 'Compare (0/4)' })).toBeDisabled()
        for (let i = 0; i < 4; i++) await checkbox(i).check()
        await expect(checkbox(4)).toBeDisabled()
        await expect(page.locator('#lead-' + ids[4]).locator('.cmp-check')).toHaveText('Max 4')
        const status = page.getByRole('status').filter({ hasText: 'Compare limit reached' })
        await expect(status).toContainText('uncheck a listing to swap another in')
        await checkbox(0).uncheck()
        await expect(checkbox(4)).toBeEnabled()
        await checkbox(4).check()
        await expect(checkbox(0)).toBeDisabled()
        await page.getByRole('button', { name: 'Compare (4/4)' }).click()
        const dialog = page.getByRole('dialog', { name: 'Compare 4 listings' })
        await expect(dialog.getByRole('columnheader')).toHaveCount(5)
        await dialog.getByRole('button', { name: 'Done' }).click()
        await status.getByRole('button', { name: 'Clear', exact: true }).click()
        await expect(page.getByRole('button', { name: 'Compare (0/4)' })).toBeDisabled()
        await expect(checkbox(0)).toBeEnabled()
      } finally {
        const deleted = await Promise.all(ids.map(id => dev.rpc('delete_hunt', { p_id: id }, token)))
        for (const result of deleted) expect(result.status).toBe(200)
      }
    })
    test('Explore favourite opens listing details over My Hunt', async ({ page }) => {
      const clean = monitor(page)
      const dev = hosted()
      const session = await dev.signIn('OTHER')
      const token = session.access_token
      const list = await dev.rpc('list_hunt', {}, token)
      expect(list.status).toBe(200)
      const source = width === 1440 ? room : place
      const existing = list.data.find(
        (lead: { source_ref: { id: string } | null }) => lead.source_ref?.id === source.id,
      )
      const saved = existing ? { status: 200, data: existing } : await dev.rpc('save_listing', { p_ref: source }, token)
      expect(saved.status).toBe(200)
      const leadId = saved.data.id
      try {
        const detail = await dev.rpc('listing_detail', { p_ref: source })
        expect(detail.status).toBe(200)
        await page.addInitScript(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)),
          { key: 'sb-' + devRef + '-auth-token', session })
        await page.goto('/hunt')
        const card = page.locator('#lead-' + leadId)
        const title = card.getByRole('heading').getByRole('button')
        const view = card.getByRole('button', { name: 'View listing' })
        const dialog = page.getByRole('dialog', { name: detail.data.title, exact: true })
        await expect(card.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0)
        await expect(card.getByRole('combobox', { name: /^Status for/ })).toBeVisible()
        await expect(card.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
        await title.click({ timeout: 5000 })
        await expect(dialog).toBeVisible()
        await expect(dialog).toHaveCSS('background-color', 'rgb(255, 255, 255)')
        await expect(page.getByRole('heading', { name: 'My Hunt', exact: true })).toBeVisible()
        await expect(page).toHaveURL(/\/hunt$/)
        expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
        await expectFlatBackgrounds(card)
        await expectFlatBackgrounds(dialog)
        await clean()
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
        await expect(title).toBeFocused()
        await view.click()
        await dialog.getByRole('button', { name: 'Close property details' }).click()
        await expect(dialog).toHaveCount(0)
        await view.click()
        await expect(dialog).toBeVisible()
        await page.mouse.click(3, 3)
        await expect(dialog).toHaveCount(0)
      } finally {
        if (!existing) expect((await dev.rpc('delete_hunt', { p_id: leadId }, token)).status).toBe(200)
      }
    })
    test('manual lead opens a prefilled editor over My Hunt and saves in place', async ({ page }) => {
      const clean = monitor(page)
      const dev = hosted()
      const session = await dev.signIn('OTHER')
      const token = session.access_token
      const lead = manualLead('Manual popup ' + randomUUID(), {
        category: 'flat', status: 'visit_scheduled', visit_date: '2099-01-15',
        rent_basis: 'room', charges: roomCharges, point: [77.5946, 12.9716], notes: 'Check the water pressure.',
      })
      const saved = await dev.rpc('save_hunt', { p_item: lead }, token)
      expect(saved.status).toBe(200)
      const leadId = saved.data.id
      try {
        await page.addInitScript(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)),
          { key: 'sb-' + devRef + '-auth-token', session })
        await page.goto('/hunt')
        const card = page.locator('#lead-' + leadId)
        const title = card.getByRole('button', { name: lead.title, exact: true })
        const dialog = page.getByRole('dialog', { name: 'Edit manual listing' })
        await title.click({ timeout: 5000 })
        await expect(dialog.getByLabel('Listing title')).toHaveValue(lead.title)
        await expect(dialog.getByLabel('City')).toHaveValue(lead.city)
        await expect(dialog.getByLabel('Category')).toHaveValue(lead.category)
        await expect(dialog.getByLabel('Status')).toHaveValue(lead.status)
        await expect(dialog.getByLabel('Visit date')).toHaveValue(lead.visit_date!)
        await expect(dialog.getByLabel('Rent basis')).toHaveValue(lead.rent_basis!)
        await expect(dialog.getByLabel('Longitude')).toHaveValue('77.5946')
        await expect(dialog.getByLabel('Latitude')).toHaveValue('12.9716')
        await expect(dialog.getByLabel('Private notes')).toHaveValue(lead.notes)
        await expect(dialog.locator('.totals')).toContainText('12,000')
        expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
        await expectFlatBackgrounds(card)
        await expectFlatBackgrounds(dialog)
        await clean()
        await dialog.getByRole('button', { name: 'Cancel' }).click()
        await expect(title).toBeFocused()

        await card.getByRole('button', { name: 'Edit', exact: true }).click()
        await expect(dialog.getByLabel('Listing title')).toHaveValue(lead.title)
        await dialog.getByLabel('Private notes').fill('Water pressure checked.')
        await dialog.getByRole('button', { name: 'Save listing' }).click()
        await expect(dialog).toHaveCount(0)
        await expect(page).toHaveURL(/\/hunt$/)
        await expect(card).toContainText('Water pressure checked.')
        const updated = await dev.rpc('get_hunt', { p_id: leadId }, token)
        expect(updated.status).toBe(200)
        expect(updated.data).toMatchObject({ id: leadId, notes: 'Water pressure checked.', charges: lead.charges })
        await clean()
      } finally {
        expect((await dev.rpc('delete_hunt', { p_id: leadId }, token)).status).toBe(200)
      }
    })
    test('public route regressions', async ({page,request}) => {
      const clean = monitor(page)
      const { url, anonKey } = devEnv()
      const result = await request.post(url + '/rest/v1/rpc/discover', { headers: {apikey:anonKey},
        data:{p_query:{extent:[73.45,18.15,74.44,19.14],filters:{}}} })
      expect(result.ok()).toBeTruthy()
      const id = (await result.json()).cards.find((c:{kind:string})=>c.kind==='vacancy').id
      for (const [path, selector] of [['/','h1'],['/explore','#list .go'],['/listing/'+id,'.fp-grid aside.rail']] as const) {
        await page.goto(path)
        await expect(page.locator(selector).first()).toBeVisible()
        await expect(page.locator('.hunt-page-root')).toHaveCount(0)
        await clean()
      }
    })
  })
}
