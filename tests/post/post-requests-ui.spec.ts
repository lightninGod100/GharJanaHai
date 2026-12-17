import { test, expect, type Page } from '@playwright/test'
import { devRef, sampleJPEG } from '../import/fixtures'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

const owner = '01000000-0000-4000-8000-000000000001'
const room = { id: owner, title: 'Balcony room in Baner', state: 'published', is_live: true,
  expires_at: '2027-01-01', requests: ['pending', 'accepted', 'declined'].map((state,i) => ({
    id: String(i), state, at: '2026-12-15T12:00:00Z', intro_note: 'Could I visit on Saturday?',
  })) }

async function session(page: Page, rooms = [room]) {
  const exp = Math.floor(Date.now()/1000) + 3600
  const user = { id: owner, aud: 'authenticated', role: 'authenticated' }
  const payload = Buffer.from(JSON.stringify({ sub: owner, exp })).toString('base64url')
  await page.addInitScript(({key, value}) => localStorage.setItem(key, JSON.stringify(value)), {
    key: 'sb-' + devRef + '-auth-token', value: { access_token: 'eyJhbGciOiJIUzI1NiJ9.' + payload + '.bG9jYWw',
      refresh_token: 'local', expires_at: exp, expires_in: 3600, token_type: 'bearer', user },
  })
  const replies: Record<string, unknown> = { user, list_hunt: [], my_listings: rooms, my_search_buddies: [], tenant_localities: [
    { id: owner, name: 'Baner', point: [73.78,18.55] }], curation_role: false, listing_photos: {}, list_imports: [],
    listing_detail: null, commute_context: {hubs:[], entries:{}}, list_search_buddies: [], list_reports: [], city_summary: [], discover: { cards: [], pins: [], pins_truncated: false, next_cursor: null } }
  await page.route('**/*.supabase.co/**', async route => {
    const endpoint = new URL(route.request().url()).pathname.split('/').pop()!
    expect(Object.keys(replies)).toContain(endpoint)
    await route.fulfill({ json: replies[endpoint] })
  })
  await page.route('https://tiles.openfreemap.org/**', route => route.fulfill({
    json: { version: 8, sources: {}, layers: [] },
  }))
}
function monitor(page: Page) {
  const errors: string[] = []
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', e => errors.push(e.message))
  return async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    expect(await page.locator('body').innerText()).not.toMatch(/whatsapp/i)
    expect(errors).toEqual([])
  }
}
for (const width of [1440,390]) {
  test.describe('Tenant workspace at ' + width, () => {
    test.use({viewport: {width, height: width === 390 ? 844 : 900}})
    test('spare room intent prefills an editable title', async ({page}) => {
      const clean = monitor(page)
      await page.goto('/post?intent=flatmate')
      await expect(page).toHaveURL(/\/choose$/)
      await page.getByRole('button', { name: /I have a room/ }).click()
      await expect(page.getByText(/head straight to posting your room/)).toBeVisible()
      await session(page)
      await page.reload()
      await expect(page).toHaveURL(/\/post\?intent=flatmate$/)
      await expect(page.getByRole('heading', {name:'Post a spare room'})).toBeVisible()
      await expect(page.getByText('Looking for a flatmate · Occupied flat', {exact:true})).toBeVisible()
      const title = page.getByRole('textbox', {name:'Title', exact:true})
      await expect(title).toHaveValue('Looking for a flatmate — ')
      await expect(title).toHaveAttribute('placeholder', 'e.g. Looking for a flatmate — spare room in 2BHK')
      await title.fill('Spare room in Baner')
      await expect(page.locator('.prev-top h3')).toHaveText('Spare room in Baner')
      await clean()
    })
    test('post preview and request management', async ({page}) => {
      await session(page)
      const clean = monitor(page)
      await page.goto('/post')
      for (const selector of ['.autofill','.prec-grid','.priv-note','.ws-tabs','.preview-card'])
        await expect(page.locator(selector)).toBeVisible()
      await expect(page.locator('.ghj-nav-root header')).toHaveCount(1)
      await expect(page.locator('.ws-badge')).toHaveText('1')
      await expect(page.locator('.post-page-root')).toHaveCSS('font-family', /House/)
      expect(await page.evaluate(async () => (await document.fonts.load('15px House')).length)).toBeGreaterThan(0)
      const tracks = await page.locator('.post-grid').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').map(parseFloat))
      expect(tracks.length).toBe(width === 390 ? 1 : 2)
      if (width === 1440) expect(tracks[0]! / tracks[1]!).toBeCloseTo(62/38, 2)
      await expect(page.locator('.sticky-col')).toHaveCSS('position', width === 390 ? 'static' : 'sticky')
      await page.getByLabel('Monthly rent', {exact:true}).fill('14500')
      await expect(page.locator('.prev-ledger')).toContainText('₹14,500')
      await page.getByLabel('Maintenance state').selectOption('amount')
      await page.getByLabel('Maintenance',{exact:true}).fill('1500')
      await expect(page.locator('.prev-ledger b').first()).toHaveText('₹16,000')
      await page.getByLabel('Contact channel',{exact:true}).selectOption({label:'Messaging app'})
      await expect(page.locator('.prev-list')).toContainText('Messaging app')
      await page.getByLabel('Room photo',{exact:true}).setInputFiles({name:'room.jpg',mimeType:'image/jpeg',buffer:Buffer.from(sampleJPEG)})
      await expect(page.getByRole('img',{name:'Room preview'})).toBeVisible()
      await page.getByLabel('I have permission to publish this photo').check()
      await clean()
      await page.locator('.ws-tabs').getByRole('link',{name:/Intro Requests/}).click()
      await expect(page.locator('.ws-tabs [aria-current="page"]')).toContainText('Intro Requests')
      await expect(page.locator('.my-listing')).toContainText(room.title)
      for (const state of ['pending','approved','declined']) await expect(page.locator('.rstatus.'+state)).toBeVisible()
      await expect(page.locator('.req-note').first()).toContainText('Saturday')
      await expect(page.getByRole('button',{name:'Accept',exact:true})).toBeVisible()
      await expect(page.getByRole('button',{name:'Decline',exact:true})).toBeVisible()
      await page.getByRole('button',{name:'Unpublish',exact:true}).click()
      await expect(page.getByRole('button',{name:'Confirm unpublish'})).toBeVisible()
      await page.getByRole('button',{name:'Cancel',exact:true}).click()
      const accept=width===1440
      const state=accept?'accepted':'declined'
      const updated={...room,requests:room.requests.map((r,i)=>i===0?{...r,state}:r)}
      await page.route('**/rest/v1/rpc/decide_contact',async route=>{
        expect(route.request().postDataJSON()).toEqual({p_request:'0',p_decision:state})
        await page.route('**/rest/v1/rpc/my_listings',read=>read.fulfill({json:[updated]}))
        await route.fulfill({json:{}})
      })
      await page.getByRole('button',{name:accept?'Accept':'Decline',exact:true}).click()
      await expect(page.locator('.req-card').first().locator('.rstatus')).toHaveText(accept?'Approved':'Declined')
      await expect(page.locator('.ws-badge')).toHaveCount(0)
      await clean()
    })
    test('manage a flat search and its private intro', async ({page}) => {
      await session(page, [])
      const clean = monitor(page)
      const buddy = { id: 'search-1', display_name: 'Roommates near Baner', preferred_areas: ['Baner', 'Aundh'],
        budget_min_inr: null, budget_max_inr: 14000, move_in: 'January', state: 'active',
        requests: [{ id: 'intro-1', state: 'pending', intro_note: 'I work in Baner too.' }] }
      let searches = [buddy]
      const decision = width === 1440 ? 'accepted' : 'declined'
      await page.route('**/rest/v1/rpc/my_search_buddies', route => route.fulfill({json: searches}))
      await page.route('**/rest/v1/rpc/decide_buddy_connect', route => {
        expect(route.request().postDataJSON()).toEqual({p_request:'intro-1', p_decision:decision})
        searches = [{...buddy, requests:[{...buddy.requests[0]!, state: decision}]}]
        return route.fulfill({json:{id:'intro-1', state:decision}})
      })
      await page.route('**/rest/v1/rpc/delete_search_buddy', route => {
        expect(route.request().postDataJSON()).toEqual({p_buddy:'search-1'})
        searches = []
        return route.fulfill({json:{deleted:true}})
      })
      await page.goto('/requests')
      const section = page.getByRole('region', {name:'My flat searches'})
      await expect(section.getByRole('heading', {name:buddy.display_name})).toBeVisible()
      await expect(section).toContainText('Baner, Aundh')
      await expect(section).toContainText('₹14,000')
      await expect(section).toContainText(buddy.move_in)
      await expect(section).toContainText(buddy.requests[0]!.intro_note)
      await section.getByRole('button', {name:decision === 'accepted' ? 'Accept' : 'Decline', exact:true}).click()
      await expect(section).toContainText(decision === 'accepted' ? 'Approved' : 'Declined')
      page.once('dialog', dialog => dialog.accept())
      await section.getByRole('button', {name:'Delete search'}).click()
      await expect(section.getByText('No flat search posted yet')).toBeVisible()
      await clean()
    })
    test('empty workspace and route regressions', async ({page}) => {
      await session(page, [])
      const clean = monitor(page)
      for (const [route, selector] of [['/requests','.state-card a[href="/post"]'],['/','h1'],['/explore','.feed .empty'],['/hunt','.state-card'],['/import','.import-page-root h1']]) {
        await page.goto(route!)
        await expect(page.locator(selector!).first()).toBeVisible()
        if (route === '/requests') {
          await expect(page.getByText('No flat search posted yet')).toBeVisible()
          await expect(page.getByRole('link', {name:'Post a flat search'})).toHaveAttribute('href', '/#buddies')
        } else await expect(page.locator('.post-page-root')).toHaveCount(0)
        await clean()
      }
    })
  })
}
