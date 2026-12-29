import { test, expect, type Page } from '@playwright/test'
import { completeGoogleSignIn } from '../auth/complete-google-sign-in'
import { hosted } from '../hunt/fixtures'
import { devRef, sampleJPEG } from '../import/fixtures'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

const owner = '01000000-0000-4000-8000-000000000001'
const room = { id: owner, title: 'Balcony room in Baner', state: 'published', is_live: true,
  expires_at: '2027-01-01', requests: ['pending', 'accepted', 'declined'].map((state,i) => ({
    id: String(i), state, at: '2026-12-15T12:00:00Z', intro_note: 'Could I visit on Saturday?',
  })) }

async function session(page: Page, rooms = [room], overrides: Record<string, unknown> = {}) {
  const exp = Math.floor(Date.now()/1000) + 3600
  const user = { id: owner, aud: 'authenticated', role: 'authenticated' }
  const payload = Buffer.from(JSON.stringify({ sub: owner, exp })).toString('base64url')
  await page.addInitScript(({key, value}) => localStorage.setItem(key, JSON.stringify(value)), {
    key: 'sb-' + devRef + '-auth-token', value: { access_token: 'eyJhbGciOiJIUzI1NiJ9.' + payload + '.bG9jYWw',
      refresh_token: 'local', expires_at: exp, expires_in: 3600, token_type: 'bearer', user },
  })
  const replies: Record<string, unknown> = { user, is_dev_user: false, track_event: null, list_hunt: [], my_listings: rooms, my_search_buddies: [], tenant_localities: [
    { id: owner, name: 'Baner', point: [73.78,18.55] }], curation_role: false, listing_photos: {}, list_imports: [],
    listing_detail: null, commute_context: {hubs:[], entries:{}}, list_search_buddies: [], list_reports: [], city_summary: [], discover: { cards: [], pins: [], pins_truncated: false, next_cursor: null }, ...overrides }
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
    expect(await page.locator('.post-page-root a[href]').evaluateAll(links =>
      links.map(link => link.getAttribute('href')).filter(href => href?.startsWith('//') || /^\w+:/.test(href ?? '')),
    )).toEqual([])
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
      await expect(page.getByRole('dialog', { name: 'Log in or sign up' })).toBeVisible()
      await completeGoogleSignIn(page, await hosted().signIn('OWNER'))
      await expect(page).toHaveURL(/\/post\?intent=flatmate$/)
      await expect(page.getByRole('heading', {name:'Post a spare room'})).toBeVisible()
      await expect(page.getByText('OCCUPIED FLAT · PUNE', {exact:true})).toBeVisible()
      const title = page.getByRole('textbox', {name:'Title', exact:true})
      await expect(title).toHaveValue('Looking for a flatmate — ')
      await expect(title).toHaveAttribute('placeholder', 'e.g. Looking for a flatmate — spare room in 3BHK')
      await title.fill('Spare room in Baner')
      await expect(page.locator('.c2-plaque h3')).toHaveText('Spare room in Baner')
      await clean()
    })
    test('post preview and request management', async ({page}) => {
      await session(page)
      const clean = monitor(page)
      await page.goto('/post')
      const chapters = page.getByRole('navigation', {name:'Listing chapters'})
      const tab = (name: string) => chapters.getByRole('button', {name, exact:true})
      await expect(page.getByRole('heading', {level:1})).toHaveCount(1)
      await expect(page.locator('.ghj-nav-root header')).toHaveCount(1)
      await expect(page.locator('.c2-badge')).toHaveText('1')
      await expect(page.locator('.post-page-root')).toHaveCSS('font-family', /House/)
      expect(await page.evaluate(async () => (await document.fonts.load('15px House')).length)).toBeGreaterThan(0)
      const tracks = await page.locator('.c2-grid').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').map(parseFloat))
      expect(tracks.length).toBe(width === 390 ? 1 : 2)
      if (width === 1440) expect(tracks[0]! / tracks[1]!).toBeCloseTo(1.32/0.9, 2)
      await expect(page.locator('.c2-stage')).toHaveCSS('position', width === 390 ? 'static' : 'sticky')
      await expect(page.locator('.c2-progress')).toHaveText('0/4 ready')
      const autofill = chapters.getByRole('button', {name:/Autofill from text/})
      await autofill.click()
      await expect(page.getByLabel('Listing text')).toBeVisible()
      await expect(page.getByRole('button', {name:'Autofill',exact:true})).toBeDisabled()
      await autofill.click()
      await expect(page.getByLabel('Listing text')).toBeHidden()
      await page.getByLabel('Title',{exact:true}).fill(room.title)
      await page.getByLabel('Locality',{exact:true}).selectOption({label:'Baner'})
      await expect(page.locator('.c2-plaque h3')).toHaveText(room.title)
      await page.getByRole('button',{name:/Continue to Honest charges/}).click()
      for (const label of ['Monthly rent (per room)', 'Maintenance', 'Security deposit', 'One-time setup', 'Brokerage']) {
        const input = page.getByRole('textbox', {name: label, exact: true})
        await expect(input).toHaveValue('')
        await expect(input).toHaveAttribute('placeholder', '0')
        await expect(input).toHaveAttribute('inputmode', 'numeric')
        await expect(input).toHaveAttribute('pattern', '[0-9]*')
        await input.pressSequentially('1abc2e-+.3')
        await expect(input).toHaveValue('123')
        await input.fill('abc12e-3.456789+0')
        await expect(input).toHaveValue('123456789')
        await input.clear()
      }
      await expect(page.getByRole('button', {name: 'Not quoted', exact: true})).toHaveCount(0)
      await expect(page.getByRole('button', {name: '₹0', exact: true})).toHaveCount(0)
      await expect(page.getByRole('button', {name: 'Amount', exact: true})).toHaveCount(1)
      await expect(page.locator('.c2-progress')).toHaveText('2/4 ready')
      await page.getByRole('button',{name:/Submit room for review/}).click()
      await expect(page.getByRole('status')).toHaveText(/Check the monthly rent/)
      const rentInput = page.getByRole('textbox', {name: 'Monthly rent (per room)', exact: true})
      await rentInput.pressSequentially('0')
      await page.getByRole('button',{name:/Submit room for review/}).click()
      await expect(page.getByRole('status')).toHaveText(/Check the monthly rent/)
      const brokerage = width === 1440 ? 2500 : 0
      const receipt = page.locator('.c2-receipt')
      if (brokerage > 0) await page.getByLabel('Brokerage', {exact: true}).fill(String(brokerage))
      const brokerageLabel = brokerage > 0 ? '₹2,500' : '₹0'
      const brokerageTotal = receipt.getByText('Brokerage', {exact: true}).locator('..').locator('strong')
      await expect(brokerageTotal).toHaveText(brokerageLabel)
      if (brokerage === 0) await expect(brokerageTotal).toHaveClass('c2-green')
      await expect(page.locator('.c2-sub')).toContainText(brokerageLabel + ' brokerage')
      await rentInput.fill('14500')
      await expect(receipt.locator('strong').first()).toHaveText('₹14,500')
      await expect(receipt.locator('strong').nth(1)).toHaveText(brokerage > 0 ? '₹17,000' : '₹14,500')
      const maintenance = page.locator('.c2-lrow').filter({hasText:'Maintenance'})
      await expect(maintenance.getByRole('button',{name:'Amount',exact:true})).toHaveAttribute('aria-pressed', 'true')
      await maintenance.getByRole('button',{name:'Included',exact:true}).click()
      await expect(page.getByRole('textbox', {name: 'Maintenance', exact: true})).toHaveCount(0)
      await maintenance.getByRole('button',{name:'Amount',exact:true}).click()
      const maintenanceAmount = width === 1440 ? 1500 : 0
      if (maintenanceAmount > 0) await page.getByLabel('Maintenance',{exact:true}).fill(String(maintenanceAmount))
      await page.getByLabel('One-time setup', {exact: true}).pressSequentially('0')
      await expect(receipt.locator('strong').first()).toHaveText(maintenanceAmount > 0 ? '₹16,000' : '₹14,500')
      await expect(receipt.locator('strong').nth(1)).toHaveText(brokerage > 0 ? '₹18,500' : '₹14,500')
      await tab('III Location & pin').click()
      await expect(page.getByRole('group',{name:'Room listing'}).getByRole('button',{name:/Honest charges/}))
        .toContainText(brokerageLabel + ' brokerage')
      await page.getByRole('button',{name:'Open map pin picker'}).click()
      const map = page.getByRole('region',{name:'Pin placement map'})
      await expect(map).toBeVisible()
      await expect(map.getByText(/OpenStreetMap contributors/)).toBeVisible()
      await clean()
      await page.getByRole('button',{name:'Hide map'}).click()
      await expect(map).toBeHidden()
      await page.getByRole('radio',{name:/Exact society/}).check()
      await expect(page.locator('.c2-plaque')).toContainText('Exact society')
      await tab('V Private contact').click()
      await page.getByRole('button',{name:'Messaging app',exact:true}).click()
      await page.getByLabel('Private contact handle').fill('1234567890')
      await expect(page.locator('.c2-progress')).toHaveText('4/4 ready')
      await tab('IV Room photos').click()
      const upload = {name:'room.jpg',mimeType:'image/jpeg',buffer:Buffer.from(sampleJPEG)}
      await page.getByLabel('Room photos',{exact:true}).setInputFiles(upload)
      await expect(page.getByRole('img',{name:'Framed room preview'})).toBeVisible()
      await tab('I Room & flat').click()
      await page.getByRole('button',{name:/Submit room for review/}).click()
      await expect(page.getByRole('status')).toHaveText(/photo permission checkbox/)
      const consent = page.getByLabel('I have permission to publish these photos')
      await consent.check()
      const input = page.getByLabel('Room photos',{exact:true})
      await expect(page.getByRole('button',{name:'+ Add photos (1/4)',exact:true})).toBeVisible()
      await input.setInputFiles([2,3,4,5].map(i=>({...upload,name:`room-${i}.jpg`})))
      await expect(consent).not.toBeChecked()
      const thumbnails = page.locator('.c2-photo-grid img')
      await expect(thumbnails).toHaveCount(4)
      await expect(page.getByRole('button',{name:/Add photos/})).toHaveCount(0)
      const second = await thumbnails.nth(1).getAttribute('src')
      await page.getByRole('button',{name:'Make cover',exact:true}).first().click()
      await expect(thumbnails.first()).toHaveAttribute('src',second!)
      await expect(page.getByRole('img',{name:'Framed room preview'})).toHaveAttribute('src',second!)
      await expect(page.locator('.c2-photo-count')).toHaveText('4 photos')
      await clean()
      await page.getByRole('button',{name:'Remove photo 1',exact:true}).click()
      await expect(thumbnails).toHaveCount(3)
      await expect(page.getByRole('button',{name:'+ Add photos (3/4)',exact:true})).toBeVisible()
      await input.setInputFiles({...upload,name:'replacement.jpg'})
      await expect(thumbnails).toHaveCount(4)
      await consent.check()
      await clean()
      await page.route('**/rest/v1/rpc/publish_room',route=>{
        expect(route.request().postDataJSON().p_review.charges).toEqual([
          expect.objectContaining({type:'rent',state:'amount',amount_inr:14500,due:'monthly'}),
          expect.objectContaining({type:'maintenance',state:maintenanceAmount > 0 ? 'amount' : 'zero',
            amount_inr:maintenanceAmount || null,due:'monthly'}),
          expect.objectContaining({type:'deposit',state:'zero',amount_inr:null,due:'signing'}),
          expect.objectContaining({type:'setup',state:'zero',amount_inr:null,due:'signing'}),
          expect.objectContaining({type:'brokerage',state:brokerage > 0 ? 'amount' : 'zero',
            amount_inr:brokerage || null,due:'signing'}),
        ])
        return route.fulfill({json:{id:room.id}})
      })
      const positions: string[] = []
      await page.route('**/functions/v1/tenant-media',async route=>{
        const request=route.request()
        const form=await new Response(new Uint8Array(request.postDataBuffer()!),{
          headers:{'content-type':request.headers()['content-type']!},
        }).formData()
        expect(form.get('listing_id')).toBe(room.id)
        expect(form.get('consent')).toBe('true')
        positions.push(String(form.get('position')))
        await route.fulfill({json:{ok:true}})
      })
      await page.getByRole('button',{name:/Submit room for review/}).click()
      await expect(page).toHaveURL(/\/post$/)
      await expect(page.getByRole('status')).toContainText('Your room was submitted for review')
      expect(positions).toEqual(['0','1','2','3'])
      await page.goto('/post')
      await page.getByRole('navigation',{name:'Tenant workspace'}).getByRole('link',{name:/Intro Requests/}).click()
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
    test('curator reviews room and buddy posts in separate tabs', async ({page}) => {
      const created_at = '2026-12-28T10:00:00Z'
      const roomPost = {id: 'room', title: room.title, city_slug: 'pune', city_name: 'Pune', locality: 'Baner',
        state: 'pending_review', rent_inr: 14500, charges: [], bhk: 2, created_at, thumbnail_key: null}
      const buddyPost = {id: 'buddy', display_name: 'Riya', city_slug: 'pune', seeker_mode: 'room_seeker',
        state: 'pending_review', created_at, role_blurb: 'Looking near Kharadi', preferred_areas: ['Kharadi'],
        budget_min_inr: null, budget_max_inr: 16000, move_in: 'Next month', tags: ['Near transit']}
      await session(page, [], {
        curation_role: true,
        list_curation_v2: {items: [], counts: {}, available_flags: [], next_cursor: null},
        curator_incomplete_ingest: {items: [], filtered_total: 0, available_cities: [], available_flags: []},
        dev_listing_report_queue: {items: [], filtered_total: 0, available_cities: []},
        curator_list_testimonials: [],
        curator_list_room_posts: [roomPost],
        curator_list_buddy_posts: [buddyPost],
      })
      await page.route('**/rest/v1/rpc/curator_review_room_post', route => {
        expect(route.request().postDataJSON()).toEqual({p_id: 'room', p_decision: 'approve'})
        roomPost.state = 'published'
        return route.fulfill({status: 204})
      })
      await page.route('**/rest/v1/rpc/curator_review_buddy_post', route => {
        expect(route.request().postDataJSON()).toEqual({p_id: 'buddy', p_decision: 'reject'})
        buddyPost.state = 'rejected'
        return route.fulfill({status: 204})
      })
      await page.goto('/curator?status=room_posts')
      const roomsTab = page.getByRole('button', {name: /^Room posts/})
      const buddiesTab = page.getByRole('button', {name: /^Buddy posts/})
      await expect(roomsTab).toHaveText('Room posts 1')
      await expect(buddiesTab).toHaveText('Buddy posts 1')
      const rooms = page.getByRole('region', {name: 'Room posts'})
      await expect(rooms).toContainText('Baner, Pune')
      await expect(rooms.getByRole('article')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
      await rooms.getByRole('button', {name: 'Approve & publish'}).click()
      await expect(roomsTab).toHaveText('Room posts 0')
      await expect(rooms).toContainText('Published')

      await buddiesTab.click()
      await expect(page).toHaveURL(/status=buddy_posts/)
      const buddies = page.getByRole('region', {name: 'Buddy posts'})
      await expect(buddies).toContainText('Looking for a room')
      await expect(rooms).toHaveCount(0)
      await buddies.getByRole('button', {name: 'Reject'}).click()
      await expect(buddiesTab).toHaveText('Buddy posts 0')
      await expect(buddies).toContainText('Rejected')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    })

    test('owners see pending and rejected posts in Requests', async ({page}) => {
      const pending = { ...room, title: 'Pending room', state: 'pending_review', is_live: false, requests: [] }
      const rejected = { ...pending, id: 'rejected-room', title: 'Rejected room', state: 'rejected' }
      const buddy = {id: 'pending-buddy', display_name: 'Pending buddy', state: 'pending_review',
        preferred_areas: ['Baner'], budget_min_inr: 12000, budget_max_inr: null, move_in: 'Soon', requests: []}
      await session(page, [pending, rejected], {my_search_buddies: [
        buddy, { ...buddy, id: 'rejected-buddy', display_name: 'Rejected buddy', state: 'rejected' },
      ]})
      await page.goto('/requests')
      const pendingRoom = page.getByRole('region', {name: 'Manage Pending room'})
      const rejectedRoom = page.getByRole('region', {name: 'Manage Rejected room'})
      await expect(pendingRoom).toContainText('Pending review')
      await expect(pendingRoom.getByRole('button', {name: 'Unpublish', exact: true})).toBeVisible()
      await expect(rejectedRoom.locator('.live-pill')).toHaveText('Rejected')
      await expect(page.getByRole('button', {name: 'Reconfirm'})).toHaveCount(0)
      const searches = page.getByRole('region', {name: 'My flat searches'})
      await expect(searches.getByRole('article').filter({hasText: 'Pending buddy'})).toContainText('Pending review')
      await expect(searches.getByRole('article').filter({hasText: 'Rejected buddy'}).locator('.req-top span')).toHaveText('Rejected')
    })

    test('empty workspace and route regressions', async ({page}) => {
      await session(page, [], {homepage_testimonials: [], homepage_listings: []})
      const clean = monitor(page)
      for (const [route, selector] of [['/requests','.state-card a[href="/post"]'],['/','h1'],['/explore','.feed .empty'],['/hunt','.state-card'],['/import','h1']]) {
        await page.goto(route!)
        await expect(page.locator(selector!).first()).toBeVisible()
        if (route === '/requests') {
          await expect(page.getByText('No flat search posted yet')).toBeVisible()
          await expect(page.getByRole('link', {name:'Post a flat search'})).toHaveAttribute('href', '/#buddies')
        } else {
          await expect(page.locator('.post-page-root')).toHaveCount(0)
          if (route === '/import') await expect(page.getByRole('heading',{level:1,name:'AI Import'})).toBeVisible()
        }
        await clean()
      }
    })
  })
}

test('owner can cancel or permanently delete a room in every posted state', async ({page}) => {
  const states = ['pending_review', 'unpublished', 'published', 'rejected', 'taken']
  let rooms = states.map((state, i) => ({
    ...room, id: owner.slice(0, -1) + (i + 1), title: 'Delete room ' + state, state,
    is_live: state === 'published', requests: [],
  }))
  await session(page, rooms)
  await page.route('**/rpc/my_listings', route => route.fulfill({json:rooms}))
  await page.route('**/rpc/delete_my_room', async route => {
    const {p_listing} = route.request().postDataJSON()
    rooms = rooms.filter(room => room.id !== p_listing)
    await route.fulfill({json:{deleted:true,id:p_listing}})
  })
  await page.goto('/requests')
  for (const state of states) {
    const card = page.getByRole('region', {name:'Manage Delete room ' + state})
    await card.getByRole('button', {name:'Delete',exact:true}).click()
    await expect(card.getByText('Delete this room permanently?')).toBeVisible()
    await card.getByRole('button', {name:'Cancel',exact:true}).click()
    await expect(card).toBeVisible()
    await expect(card.getByRole('button', {name:'Confirm delete'})).toHaveCount(0)
    await card.getByRole('button', {name:'Delete',exact:true}).click()
    await card.getByRole('button', {name:'Confirm delete'}).click()
    await expect(card).toHaveCount(0)
    await expect(page.getByRole('status').filter({hasText:'Room deleted'})).toBeVisible()
  }
  expect(rooms).toHaveLength(0)
})
