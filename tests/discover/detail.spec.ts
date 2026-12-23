import { expect, test } from '@playwright/test'
import { devEnv } from '../import/fixtures'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

test('standalone detail starts photos in parallel and loads one commute context before the map', async ({ page, request }) => {
  const { url, anonKey } = devEnv()
  const response = await request.post(url + '/rest/v1/rpc/discover', {
    headers: { apikey: anonKey }, data: { p_query: { extent: [73.45,18.15,74.44,19.14] } },
  })
  expect(response.ok()).toBe(true)
  const catalog = await response.json() as { cards: { id: string; kind: string }[] }
  const vacancy = catalog.cards.find(card => card.kind === 'vacancy')!
  await page.setViewportSize({ width: 1280, height: 600 })
  const requests: string[] = []
  page.on('request', request => requests.push(request.url()))
  let release!: () => void
  const detailGate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/rpc/listing_detail', async route => {
    const result = await route.fetch()
    await detailGate
    await route.fulfill({ response: result })
  })
  const photos = page.waitForRequest(request => request.url().endsWith('/rpc/listing_photos'))
  try {
    await page.goto('/listing/' + vacancy.id)
    expect((await photos).postDataJSON()).toEqual({ p_ids: [vacancy.id] })
    await expect(page.locator('.head:not(.skel-wave) .ttl')).toHaveCount(0)
  } finally {
    release()
  }
  await expect(page.locator('.mapbox')).toBeAttached()
  await expect.poll(() => requests.filter(url => url.endsWith('/rpc/listing_commute_all_hubs')).length).toBe(1)
  await expect(page.locator('.mapbox canvas')).toHaveCount(0)
  expect(requests.filter(url => url.endsWith('/rpc/commute_context'))).toHaveLength(0)
  await page.locator('.mapbox').scrollIntoViewIfNeeded()
  await expect(page.locator('.mapbox canvas')).toBeAttached()
  await expect(page.locator('.hub').first()).toBeAttached()
})

for (const width of [1440, 390]) {
  test('Live property details at ' + width, async ({ page, request }) => {
    test.setTimeout(120_000)
    const { url, anonKey } = devEnv()
    const response = await request.post(url + '/rest/v1/rpc/discover', {
      headers: { apikey: anonKey }, data: { p_query: { extent: [73.45,18.15,74.44,19.14], filters: {} } },
    })
    expect(response.ok()).toBeTruthy()
    const catalog = await response.json() as { cards: { id: string; contact_kind: string }[]; pins: { id: string; kind: string }[] }
    const vacancy = catalog.cards.find(c => c.contact_kind === 'source_url')!
    const place = catalog.pins.find(c => c.kind === 'place')!
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', e => { if (e.type() === 'error') errors.push(e.text()) })
    await page.setViewportSize({width, height: width === 390 ? 844 : 900})
    const clean = async () => {
      await expect(page.locator('body')).not.toContainText(/whatsapp/i)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
      expect(errors).toEqual([])
    }
    await page.goto('/')
    await expect(page.locator('h1').first()).toBeVisible()
    await clean()
    await page.goto('/explore?city=pune')
    const link = page.locator('#card-' + vacancy.id + ' .go')
    await expect(link).toHaveAttribute('href', '/listing/' + vacancy.id)
    await clean()
    await link.scrollIntoViewIfNeeded()
    const scroll=await page.locator('#feed').evaluate(el=>el.scrollTop)
    await link.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.locator('.split50 h2')).toHaveText(['The home', 'Complete charges'])
    await dialog.locator('.mapbox').scrollIntoViewIfNeeded()
    await expect(dialog.locator('.mapbox canvas')).toBeAttached()
    await expect(dialog.locator('.mapbox .hubmk')).toBeAttached({timeout:30_000})
    await expect(page.locator('.explore-page .chip').filter({hasText:/open vacancy/})).toHaveCount(0)
    await expect(dialog.locator('.bar .fullbtn')).toHaveCount(0)
    await expect(dialog.locator('.dock .btn.gold')).toContainText('Go to original post')
    await expect(dialog.locator('.ttl')).toHaveCSS('font-family', /House/)
    expect(await page.evaluate(async () => (await document.fonts.load('15px House')).length)).toBeGreaterThan(0)
    if (width === 1440) {
      await expect(dialog).toHaveCSS('width','864px')
      await expect(dialog).toHaveCSS('height','864px')
      await expect(dialog).toHaveCSS('left','288px')
      const sizes = await dialog.locator('.split50 > .col').evaluateAll(cols => cols.map(c=>c.clientWidth))
      expect(sizes[0]).toBe(sizes[1])
    }
    await expect(dialog.locator('.src-link-strip')).toHaveAttribute('href',/^https:\/\//)
    await expect(dialog.locator('.hub').first()).toBeVisible()
    const otherHub=dialog.locator('.hub').last()
    await otherHub.click()
    await expect(dialog.locator('.readout h3')).toHaveText(await otherHub.locator('.nm').innerText())
    await dialog.locator('.rep-toggle').click()
    await expect(dialog.getByText('Claim this listing',{exact:true})).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/\/explore\?city=pune$/)
    expect(await page.locator('#feed').evaluate(el=>el.scrollTop)).toBe(scroll)
    if(width===1440){
      await page.locator('#card-'+vacancy.id+' .meta').click()
      await expect(dialog.locator('.head')).toBeVisible()
      await page.locator('#scrim').click({position:{x:15,y:16}})
      await expect(page).toHaveURL(/\/explore\?city=pune$/)
    }
    await link.click()
    await dialog.getByRole('button',{name:'Close property details'}).click()
    await expect(page).toHaveURL(/\/explore\?city=pune$/)
    for(const path of ['/listing/'+vacancy.id, '/place/'+place.id]){
      await page.goto(path)
      await expect(page.locator('.ghj-nav-root header')).toBeVisible()
      for(const cls of ['crumbbar','fp-grid','rail']) await expect(page.locator('.'+cls)).toBeVisible()
      if(width===1440) await expect(page.locator('.rail')).toHaveCSS('position','sticky')
      await page.locator('.mapbox').scrollIntoViewIfNeeded()
      await expect(page.locator('.mapbox canvas')).toBeAttached()
      if(path.startsWith('/place/')){
        await expect(page.locator('.rail')).toContainText('Availability unknown')
        await expect(page.locator('.crumbbar .fullbtn')).toHaveAttribute('href',/^https:\/\/www.openstreetmap.org\//)
      }
      expect(await page.locator('#scroller').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
      await clean()
    }
  })

  test('Similar listings on standalone detail at ' + width, async ({ page, request }) => {
    const { url, anonKey } = devEnv()
    const response = await request.post(url + '/rest/v1/rpc/discover', {
      headers: { apikey: anonKey },
      data: { p_query: { extent: [73.45, 18.15, 74.44, 19.14], filters: {} } },
    })
    expect(response.ok()).toBeTruthy()
    const catalog = await response.json() as { cards: { id: string; kind: string; is_demo: boolean }[] }
    const vacancy = catalog.cards.find(card => card.kind === 'vacancy' && !card.is_demo)!
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/explore?city=pune&open=vacancy:' + vacancy.id)
    const dialog = page.getByRole('dialog')
    await expect(dialog.locator('.head')).toBeVisible()
    await expect(dialog.locator('.sim-sec')).toHaveCount(0)
    await page.goto('/listing/' + vacancy.id)
    const similar = page.getByRole('region', { name: /More homes near/ })
    const tiles = similar.locator('.sim-card')
    await expect(page.locator('.sim-sec')).toHaveCount(0)
    await page.locator('#scroller').evaluate(el => el.scrollTo(0, el.scrollHeight))
    await expect(tiles).toHaveCount(9)
    await expect(similar.locator('.sim-more')).toHaveAttribute('href', /^\/explore\?city=pune(?:&q=.+)?$/)
    expect(await similar.locator('.sim-grid').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(width === 1440 ? 3 : 1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    expect(await page.locator('#scroller').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    const next = tiles.first()
    const href = await next.getAttribute('href')
    expect(href).not.toBe('/listing/' + vacancy.id)
    await next.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await next.click()
    await expect(page).toHaveURL(new URL(href!, page.url()).href)
    await expect.poll(() => page.locator('#scroller').evaluate(el => el.scrollTop)).toBe(0)
  })
}

test('Share copies the standalone URL and guest Save enters the My Hunt sign-in flow', async ({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write'])
  await page.goto('/explore')
  const link=page.locator('#list .go').first()
  const path=await link.getAttribute('href')
  await link.click()
  const dialog=page.getByRole('dialog')
  await dialog.getByRole('button',{name:'Share listing'}).click()
  await expect(dialog.getByRole('status')).toHaveText('Link copied')
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(new URL(path!,page.url()).href)
  await dialog.locator('.bar').getByRole('button',{name:'Save to My Hunt'}).click()
  await expect(page).toHaveURL(/\/choose$/)
})

test('first Details click shows the card while the full listing is still loading', async ({ page }) => {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/rest/v1/rpc/listing_detail', async route => {
    await pending
    await route.continue().catch(() => undefined)
  })
  try {
    await page.goto('/explore')
    const card = page.locator('#list .card').first()
    const title = await card.locator('h3').innerText()
    await card.getByRole('link', { name: 'Details →' }).click()
    await expect(page.getByRole('dialog').getByRole('heading', { level: 1 })).toContainText(title)
  } finally {
    release()
  }
})
