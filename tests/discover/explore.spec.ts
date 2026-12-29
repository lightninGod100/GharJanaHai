import { expect, test } from '@playwright/test'
import { devEnv } from '../import/fixtures'
import type { CatalogPage } from '../../src/discover/catalog'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

for (const [width, height, columns] of [
  [1600, 900, 4],
  [1440, 900, 4],
  [1280, 720, 4],
  [1279, 720, 3],
  [999, 720, 2],
  [390, 844, 1],
] as const) {
  test('Explore rail aligns cards and controls at ' + width, async ({ page }) => {
    const { url } = devEnv()
    await page.setViewportSize({ width, height })
    const listings = page.waitForResponse(response => response.url() === url + '/rest/v1/rpc/discover')
    await page.goto(width === 1600 ? '/explore?rail=home' : '/explore')
    expect((await listings).ok()).toBe(true)
    const cards = page.locator('#list .card')
    await expect(cards.nth(3)).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByRole('group', { name: 'Explore rail preview' })).toHaveCount(0)
    await expect(page.locator('.chips')).toBeHidden()

    const readEdges = (selector: string) => page.locator(selector).evaluate(element => {
      const { left, right, width } = element.getBoundingClientRect()
      return { left, right, width }
    })
    const [navbar, filters, grid] = await Promise.all([
      readEdges('.explore-page .o1-inner'),
      readEdges('.cmd-row'),
      readEdges('#list'),
    ])
    const railWidth = width <= 760 ? width - 56 : Math.min(width * 0.92, 1380)
    expect(navbar.width).toBeCloseTo(railWidth, 1)
    expect(filters).toEqual(navbar)
    expect(grid).toEqual(navbar)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    expect(await page.locator('#list').evaluate(element =>
      getComputedStyle(element).gridTemplateColumns.split(' ').length,
    )).toBe(columns)
    await expect(cards.first().locator('.ph')).toHaveCSS('aspect-ratio', width <= 760 ? '16 / 10' : '3 / 2')
    if (width === 1440) {
      for (let index = 0; index < 4; index++) {
        await expect(cards.nth(index).locator('.ledger')).toBeInViewport({ ratio: 1 })
      }
    }
  })
}

test('Explore keeps the live pin set out of the DOM and promotes a hovered listing', async ({ page }) => {
  const { url } = devEnv()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.route('https://tiles.openfreemap.org/**', route => route.fulfill({
    json: { version: 8, sources: {}, layers: [] },
  }))
  await page.goto('/explore')
  const response = page.waitForResponse(result => result.url() === url + '/rest/v1/rpc/discover' &&
    result.request().postDataJSON().p_query.include_pins === true)
  await page.getByRole('button', { name: 'Show map', exact: true }).click()
  const result = await response
  expect(result.ok()).toBe(true)
  const { pins } = await result.json() as CatalogPage
  expect(pins.length).toBeGreaterThan(100)
  const markers = page.locator('#map .pin')
  await expect(markers.first()).toBeVisible()
  expect(await markers.count()).toBeLessThanOrEqual(100)

  const mountedLabels = new Set(await markers.evaluateAll(elements => elements.map(pin => pin.getAttribute('aria-label'))))
  const mapButtons = page.locator('#list .card button[aria-label$=" on map"]')
  const labels = await mapButtons.evaluateAll(elements => elements.map(button => button.getAttribute('aria-label')!))
  const label = labels.find(value => !mountedLabels.has(value.slice(5, -7)))
  if (!label) throw new Error('Expected a visible listing without a price pill')
  const button = page.getByRole('button', { name: label, exact: true }).first()
  await button.hover()
  await expect(page.locator('#map .pin-wrap.is-hl').getByRole('button')).toHaveAttribute('aria-label', label.slice(5, -7))
  await button.click()
  await expect(page.getByRole('button', { name: 'Close preview' })).toBeVisible()
})

for (const [width, height] of [[320, 800], [360, 800], [390, 844], [760, 844]] as const) {
  test('Explore fits the two-row mobile filter bar at ' + width, async ({ page }) => {
    devEnv()
    await page.setViewportSize({ width, height })
    await page.goto('/explore')
    const row = page.locator('.cmd-row')
    const city = row.locator('.city-pill')
    const location = row.getByRole('button', { name: 'Location', exact: true })
    const filters = row.getByRole('button', { name: 'Filters', exact: true })
    const category = row.getByRole('group', { name: 'Category' })
    await expect(city).toContainText(/Pune.*\d+ live/)
    await page.evaluate(() => document.fonts.ready)
    const top = (await city.boundingBox())!.y
    for (const control of [city, location, filters]) {
      await expect(control).toBeInViewport({ ratio: 1 })
      expect((await control.boundingBox())!.y).toBe(top)
    }
    for (const name of ['All', 'Rooms', 'Full Flats', 'PG']) {
      const button = category.getByRole('button', { name, exact: true })
      await expect(button).toBeInViewport({ ratio: 1 })
      expect((await button.boundingBox())!.y).toBeGreaterThan(top)
      expect(await button.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0)
    }
    const overflow = () => page.evaluate(() => [
      document.documentElement.scrollWidth - innerWidth,
      ...Array.from(document.querySelectorAll('.cmd-row, .cmd-filters, .chips'), element =>
        element.scrollWidth - element.clientWidth),
    ])
    expect(await overflow()).toEqual([0, 0, 0, 0])
    await expect(row.getByRole('button', { name: /Budget|Social & direct/ })).toHaveCount(0)

    await filters.click()
    const sheet = page.getByRole('dialog', { name: 'All filters' })
    await expect(sheet).toBeVisible()
    const sheetBounds = (await sheet.boundingBox())!
    expect(sheetBounds.y).toBeGreaterThan(0)
    expect(sheetBounds.y + sheetBounds.height).toBe(height)
    const min = sheet.getByRole('spinbutton', { name: /Min/ })
    const max = sheet.getByRole('spinbutton', { name: /Max/ })
    await expect(sheet.getByRole('heading', { name: 'Monthly budget' })).toBeVisible()
    await sheet.getByRole('button', { name: 'Under ₹18k' }).click()
    await expect(page).toHaveURL(/max_rent=18000/)
    await expect(max).toHaveValue('18000')
    await min.fill('12000')
    await max.fill('16000')
    await sheet.getByRole('button', { name: 'Apply budget' }).click()
    await expect(page).toHaveURL(url =>
      url.searchParams.get('min_rent') === '12000' && url.searchParams.get('max_rent') === '16000')
    const furnished = sheet.getByRole('button', { name: 'Furnished', exact: true })
    await furnished.click()
    await expect(furnished).toHaveAttribute('aria-pressed', 'true')
    const social = sheet.getByRole('button', { name: 'Social & direct (free)', exact: true })
    await social.click()
    await expect(social).toHaveAttribute('aria-pressed', 'true')
    await sheet.getByRole('button', { name: 'Close filters' }).click()
    await expect(page.locator('#allBadge')).toHaveText('3')
    const stickyOffsetMatches = () => page.locator('.explore-page').evaluate(root =>
      getComputedStyle(root).getPropertyValue('--top') === root.querySelector<HTMLElement>('.top')!.offsetHeight + 'px')
    await expect.poll(stickyOffsetMatches).toBe(true)
    expect(await overflow()).toEqual([0, 0, 0, 0])
  })
}

for (const width of [1440, 390]) {
  test('Explore ends with footer links on white at ' + width, async ({ page }) => {
    devEnv()
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto('/')
    const footer = page.getByRole('contentinfo', { name: 'Site footer' })
    const footerContent = () => footer.locator('h3').allTextContents()
    const footerBanner = footer.getByText('Full cost upfront.', { exact: true })
    await expect(footer).toHaveCSS('background-color', 'rgb(30, 27, 23)')
    await expect(footerBanner).toBeVisible()
    const homeHeadings = await footerContent()
    expect(homeHeadings).toEqual(['Explore', 'Tools', 'Help & legal', 'Our promise'])

    await page.route('https://tiles.openfreemap.org/**', route => route.fulfill({
      json: { version: 8, sources: {}, layers: [] },
    }))
    await page.goto('/explore?category=room&q=Wakad')
    const sentinel = page.locator('.load-more')
    const cards = page.locator('#list .card')
    await expect(sentinel).toBeAttached()
    await expect(footer).toHaveCount(0)
    while (await sentinel.count()) {
      const previousCount = await cards.count()
      await sentinel.evaluate(element => element.scrollIntoView({ block: 'end' }))
      await expect.poll(() => cards.count()).toBeGreaterThan(previousCount)
    }
    await expect(footer).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(footerBanner).toHaveCount(0)
    await expect(footer).toHaveCSS('border-top', '1px solid rgb(229, 220, 201)')
    await expect(footer.getByRole('link', { name: 'GharJanaHai' })).toBeVisible()
    await expect(footer.getByRole('link', { name: 'Places to rent in Pune' })).toBeVisible()
    await expect(footer.getByRole('link', { name: 'Privacy Policy' })).toBeVisible()
    await expect(footer.getByText('© 2026 GharJanaHai')).toBeVisible()

    await page.goto('/explore?q=NoSuchLocalityFooterCheck')
    await expect(page.getByText('No matching homes')).toBeVisible()
    await page.getByRole('button', { name: 'Show map' }).click()
    if (width === 390) {
      await expect(footer).toHaveCount(0)
      await page.getByRole('button', { name: 'Hide map' }).click()
    }
    await expect(footer).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(footerBanner).toHaveCount(0)
    expect(await footerContent()).toEqual(homeHeadings)
    const backToTop = footer.getByRole('button', { name: 'Back to top' })
    await backToTop.scrollIntoViewIfNeeded()
    expect(await backToTop.evaluate(element => {
      const footer = element.closest('footer')!
      const listings = document.querySelector('.ws')!
      const map = document.querySelector('#mapcol')
      const footerTop = footer.getBoundingClientRect().top
      return footerTop >= listings.getBoundingClientRect().bottom &&
        (!map || footerTop >= map.getBoundingClientRect().bottom) &&
        document.documentElement.scrollWidth === innerWidth && window.scrollY > 0
    })).toBe(true)
    await backToTop.click()
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
  })
}

for (const width of [1440, 390]) {
  test('Explore shows public source tags at ' + width, async ({ page }) => {
    const { url } = devEnv()
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    for (const [filter, hosts, label] of [
      ['social', /(^|\.)(facebook\.com|reddit\.com|t\.me|whatsapp\.com)$/, 'Social media'],
      ['portal', /(^|\.)(nobroker\.in|magicbricks\.com|nextflat\.in|rentmeup\.in|flatmate\.in)$/, 'Rental site'],
    ] as const) {
      const response = page.waitForResponse(response => response.url() === url + '/rest/v1/rpc/discover' &&
        response.request().postDataJSON().p_query.filters.source_type === filter)
      await page.goto('/explore?source_type=' + filter)
      const result = await response
      expect(result.ok(), `${filter} catalog returned HTTP ${result.status()}`).toBe(true)
      const { cards } = await result.json() as CatalogPage
      const sample = cards.find(card => card.kind === 'vacancy' && card.source_url && hosts.test(new URL(card.source_url).hostname))
      if (!sample) throw new Error(`Expected a ${filter} listing in the public catalog`)
      expect(sample.platform).toBeUndefined()
      const tags = page.locator('#card-' + sample.id + ' .specs')
      const pills = tags.locator('.spec')
      if (filter === 'social') {
        const higherPriorityCount = [sample.bhk != null, sample.is_broker, sample.pg_sharing, sample.furnishing,
          sample.gender, sample.attached_washroom, sample.available_on].filter(Boolean).length
        await expect(pills).toHaveCount(Math.min(3, higherPriorityCount + 1))
        const sourcePill = tags.getByText(label, { exact: true })
        if (higherPriorityCount < 3) {
          await expect(pills.last()).toHaveText(label)
          await expect(sourcePill).toBeVisible()
        } else {
          await expect(sourcePill).toHaveCount(0)
        }
      } else {
        await expect(tags.getByText(label, { exact: true })).toBeVisible()
        expect(await pills.count()).toBeLessThanOrEqual(3)
      }
      expect(await tags.evaluate(element => getComputedStyle(element).flexWrap)).toBe('nowrap')
    }
  })
}

for (const width of [1440, 390]) {
  test('Explore live Pune catalog at ' + width, async ({ page, request }) => {
    const { url, anonKey } = devEnv()
    const summary = await request.post(url + '/rest/v1/rpc/city_summary', { headers: { apikey: anonKey }, data: {} })
    expect(summary.ok()).toBeTruthy()
    const count = (await summary.json() as {slug:string; live_count:number}[]).find(c => c.slug === 'pune')!.live_count
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', e => { if (e.type() === 'error') errors.push(e.text()) })
    await page.goto('/explore')
    await expect(page.getByLabel('Sort listings')).toHaveValue('recommended')
    await expect(page.locator('.cmd .city-pill .live')).toHaveText(count + ' live')
    await expect(page.locator('#allBadge')).toBeHidden()
    const cards = page.locator('#list .card')
    await expect(cards.first()).toBeVisible()
    await expect(page.locator('body')).not.toContainText(/whatsapp/i)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    expect(await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('15px House') })).toBe(true)
    if (width === 1440) {
      const sort = page.getByLabel('Sort listings')
      for (const [column, label] of ['Highest monthly', 'Highest move-in'].entries()) {
        await sort.selectOption({ label })
        await expect(sort).toHaveValue(column === 0 ? 'monthly_desc' : 'signing_desc')
        await expect.poll(async () => {
          const amounts = (await cards.locator(`.ledger > div:nth-child(${column + 1}) b`).allTextContents())
            .map(value => /\d/.test(value) ? Number(value.replace(/[^0-9]/g, '')) : -Infinity)
          return amounts.length > 1 && Number.isFinite(amounts[0]) &&
            amounts.every((amount, index) => amount >= (amounts[index + 1] ?? -Infinity))
        }).toBe(true)
      }
      await sort.selectOption('recommended')
    }
    const columns = () => page.locator('#list').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)
    await page.route('https://tiles.openfreemap.org/**', route => route.fulfill({
      json: { version: 8, sources: {}, layers: [] },
    }))
    const show = page.locator('.rbar-ctl').getByRole('button', {name:'Show map'})
    await expect(page.locator('#mapcol')).toBeHidden()
    expect(await columns()).toBe(width === 1440 ? 4 : 1)
    await show.click()
    await expect(page.locator('#map canvas')).toBeVisible()
    await expect(page.locator('#map .pin').first()).toBeAttached()
    if (width === 1440) {
      expect((await page.locator('#mapcol').boundingBox())!.x).toBeLessThan((await cards.first().boundingBox())!.x)
      expect(await columns()).toBe(2)
    }
    await page.getByRole('button', {name:'Hide map', exact:true}).click()
    await expect(page.locator('#mapcol')).toBeHidden()
    expect(await columns()).toBe(width === 1440 ? 4 : 1)
    await page.goto('/explore?category=room&max_rent=15000')
    await expect(cards.first()).toBeVisible()
    await expect(page.getByRole('button', {name:'Rooms',exact:true})).toHaveAttribute('aria-pressed','true')
    expect(await cards.locator('.cat-tag').allTextContents()).toEqual(Array(await cards.count()).fill('Room'))
    await page.locator('#officeBtn').click()
    await page.locator('.hub-row').first().click()
    await expect(cards.first().locator('.commute')).toContainText(/min drive|km straight-line/)
    for(const label of await cards.locator('.ledger > div:first-child b').allTextContents()){
      expect(Number(label.replace(/[^0-9]/g,''))).toBeLessThanOrEqual(15000)
    }
    await expect(page.locator('body')).not.toContainText(/whatsapp/i)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    expect(errors).toEqual([])
  })
}

test('No brokerage only is a URL-synced All filters option', async ({page}) => {
  await page.goto('/explore')
  await expect(page.locator('.cmd-row').getByRole('checkbox')).toHaveCount(0)
  await page.locator('#allBtn').click()
  const drawer=page.getByRole('dialog',{name:'All filters'})
  const noBrokerage = drawer.getByRole('checkbox', { name: 'No brokerage only' })
  await expect(noBrokerage).not.toBeChecked()
  await drawer.getByText('No brokerage only', { exact: true }).click()
  await expect(noBrokerage).toBeChecked()
  await expect(page).toHaveURL(/show_brokers=false/)
  await expect(page.locator('#allBadge')).toHaveText('1')
  await page.reload()
  await page.locator('#allBtn').click()
  await expect(noBrokerage).toBeChecked()
  await drawer.getByText('No brokerage only', { exact: true }).click()
  await expect(noBrokerage).not.toBeChecked()
  await expect(page).not.toHaveURL(/show_brokers=/)
  await expect(page.locator('#allBadge')).toBeHidden()
  await drawer.getByText('No brokerage only', { exact: true }).click()
  await drawer.getByRole('button',{name:/Show .* homes/}).click()
  await page.getByRole('button', { name: 'Remove No brokerage only' }).click()
  await expect(page).not.toHaveURL(/show_brokers=/)
  await expect(page.locator('#allBadge')).toBeHidden()
})

test('Explore requests commute only for each new page and retains earlier results', async ({ page }) => {
  devEnv()
  await page.setViewportSize({ width: 1280, height: 720 })
  const commute: { refs: { kind: string; id: string }[]; includePois: boolean }[] = []
  page.on('request', request => {
    if (!request.url().endsWith('/rpc/commute_context')) return
    const body = request.postDataJSON()
    if (body.p_refs.length) commute.push({ refs: body.p_refs, includePois: body.p_include_pois })
  })
  await page.goto('/explore?pin=73.95,18.55')
  await page.getByLabel('Sort listings').selectOption('recommended')
  await expect.poll(() => commute.length).toBeGreaterThanOrEqual(1)
  const cards = page.locator('#list .card')
  await expect(cards.first()).toBeVisible()
  for (let i = 0; i < 3 && await cards.count() <= 50; i++) {
    const before = await cards.count()
    await page.locator('.load-more').evaluate(el => el.scrollIntoView({ block: 'end' }))
    await expect.poll(() => cards.count()).toBeGreaterThan(before)
  }
  await expect.poll(() => commute.length).toBeGreaterThanOrEqual(2)
  const refs = commute.flatMap(batch => batch.refs.map(ref => ref.kind + ':' + ref.id))
  expect(new Set(refs).size).toBe(refs.length)
  expect(commute.every(batch => batch.includePois === false)).toBe(true)
  await expect(cards.first().locator('.commute')).toContainText('straight-line')
  const newerId = commute[1]!.refs[0]!.id
  await expect(page.locator('#card-' + newerId).locator('.commute')).toContainText('straight-line')
})

test('Explore sends budget, photos and sort to SQL', async ({ page }) => {
  devEnv()
  await page.goto('/explore?max_rent=50000&has_photos=true')
  const sorted = page.waitForRequest(request => request.url().endsWith('/rpc/discover') &&
    request.postDataJSON().p_query.sort === 'monthly_desc')
  await page.getByLabel('Sort listings').selectOption('monthly_desc')
  expect((await sorted).postDataJSON().p_query.filters).toMatchObject({
    max_rent: 50000, has_photos: true, monthly_budget: true,
  })
})

test('Pune pagination, pin preview and custom office', async ({page, request}) => {
  test.setTimeout(90_000) // infinite scroll walks the whole live Pune catalog (~300 cards, 24 per page)
  const {url,anonKey}=devEnv()
  const summary=await request.post(url+'/rest/v1/rpc/city_summary',{headers:{apikey:anonKey},data:{}})
  const count=(await summary.json() as {slug:string;live_count:number}[]).find(c=>c.slug==='pune')!.live_count
  await page.setViewportSize({width:1440,height:900})
  await page.goto('/explore')
  const cards=page.locator('#list .card')
  await expect(cards.first()).toBeVisible()
  while(await cards.count()<count){
    const before=await cards.count()
    // Infinite scroll: bring the IntersectionObserver sentinel into view (no-op once it unmounts at the end).
    await page.evaluate(()=>document.querySelector('.load-more')?.scrollIntoView({block:'end'}))
    await expect.poll(()=>cards.count()).toBeGreaterThan(before)
  }
  await expect(cards).toHaveCount(count)
  await expect(page.locator('.load-more')).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Load more'})).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText(/whatsapp/i)
  await cards.first().getByRole('button',{name:/Show .* on map/}).click()
  await expect(page.locator('.mini .mt')).toHaveText(await cards.first().locator('h3').innerText())
  await expect(page.locator('.pin.sel')).toHaveCount(1)
  await page.getByRole('button',{name:'Close preview'}).click()
  await page.locator('#officeBtn').click()
  await page.getByRole('button',{name:'Drop custom pin on map'}).click()
  await page.locator('#map canvas').click({position:{x:35,y:150}})
  await expect(page.locator('#officeBtn')).toContainText('Your office pin')
  await expect(cards.first().locator('.commute')).toContainText('km straight-line')
  await page.getByRole('button',{name:'Clear all',exact:true}).click()
  await expect(page.locator('#allBadge')).toBeHidden()
  await cards.first().locator('h3 a').click()
  await expect(page.getByRole('dialog').locator('.ttl')).toBeVisible()
})

test('a pin outside the first page opens Details using one listing lookup', async ({page}) => {
  await page.setViewportSize({width:1440,height:900})
  await page.route('https://tiles.openfreemap.org/**', route => route.fulfill({
    json: { version: 8, sources: {}, layers: [] },
  }))
  let pinRequests=0
  let detailRequests=0
  page.on('request', request => {
    if(request.url().endsWith('/rpc/discover')&&request.postDataJSON().p_query.include_pins)pinRequests++
    if(request.url().endsWith('/rpc/listing_detail'))detailRequests++
  })
  await page.goto('/explore')
  await expect(page.locator('#list .card').first()).toBeVisible()
  const ids=await page.locator('#list .card').evaluateAll(cards=>cards.map(card=>card.id.replace('card-','')))
  const pinsResponse=page.waitForResponse(response=>response.url().endsWith('/rpc/discover')&&
    response.request().postDataJSON().p_query.include_pins)
  await page.getByRole('button', {name:'Show map'}).click()
  const catalog=await (await pinsResponse).json() as {pins:{id:string; title:string}[]}
  const pin=catalog.pins.find(candidate=>!ids.includes(candidate.id)
    && catalog.pins.filter(other=>other.title===candidate.title).length===1)!
  const marker=page.locator('#map .pin').and(page.getByRole('button',{name:pin.title,exact:true}))
  await expect(marker).toBeAttached()
  const cards=page.locator('#list .card')
  const count=await cards.count()
  // Dense marker clusters can overlap. Target this specific marker's handler.
  await marker.dispatchEvent('click')
  const preview=page.locator('.mini')
  await expect(preview.locator('.mt')).toHaveText(pin.title)
  await expect(cards).toHaveCount(count)
  await expect(page.locator('#list .card.sel, #list .card.hl')).toHaveCount(0)
  await preview.getByRole('link',{name:/^Details/}).click()
  await expect(page.getByRole('dialog',{name:pin.title,exact:true})).toBeVisible()
  expect(pinRequests).toBe(1)
  expect(detailRequests).toBe(1)
})

for (const width of [1440, 390]) {
  test('Explore source and contact filters at ' + width, async ({ page }) => {
    const { url } = devEnv()
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    const discover = (filters: Record<string, string | boolean>) => page.waitForRequest(request => {
      if (request.url() !== url + '/rest/v1/rpc/discover') return false
      const { filters: actual, cursor } = request.postDataJSON().p_query
      return cursor === null && Object.keys(actual).length === Object.keys(filters).length &&
        Object.entries(filters).every(([key, value]) => actual[key] === value)
    })
    const initialRequest = discover({})
    await page.goto('/explore')
    await initialRequest

    const quick = page.getByRole('button', { name: 'Social & direct', exact: true })
    const filters = page.locator('#allBtn')
    const drawer = page.getByRole('dialog', { name: 'All filters' })
    const socialRequest = discover({ source_type: 'social' })
    if (width === 390) {
      await expect(quick).toHaveCount(0)
      await filters.click()
      const social = drawer.getByRole('button', { name: 'Social & direct (free)', exact: true })
      await social.click()
      await expect(social).toHaveAttribute('aria-pressed', 'true')
    } else {
      await quick.click({ timeout: 5000 })
      await expect(quick).toHaveClass(/\bon\b/)
      await expect(quick).toHaveAttribute('aria-pressed', 'true')
      await filters.click()
    }
    await expect(page).toHaveURL(/source_type=social/)
    await socialRequest

    const portalRequest = discover({ source_type: 'portal' })
    await drawer.getByRole('button', { name: 'Portals (NoBroker, etc.)' }).click()
    await expect(page).toHaveURL(/source_type=portal/)
    await portalRequest

    const contactRequest = discover({ source_type: 'portal', has_contact: true })
    await drawer.getByText('Has contact number', { exact: true }).click()
    await expect(drawer.getByRole('checkbox', { name: 'Has contact number' })).toBeChecked()
    await expect(page).toHaveURL(/has_contact=true/)
    const contactResponse = await (await contactRequest).response()
    expect(contactResponse?.ok()).toBe(true)
    const horizontalOverflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    expect(await horizontalOverflow()).toBe(0)

    await drawer.getByRole('button', { name: 'Close filters' }).click()
    await expect(page.getByRole('button', { name: 'Remove Portals' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Remove Has contact no.' })).toBeVisible()
    if (width === 1440) await expect(quick).toHaveAttribute('aria-pressed', 'false')
    expect(await horizontalOverflow()).toBe(0)
    await expect(page.locator('body')).not.toContainText(/whatsapp/i)
    await expect(page.locator('.explore-page .skel-wave')).toHaveCount(0)
    expect(await page.locator('.explore-page').evaluate(root =>
      Array.from(root.querySelectorAll('*')).filter(element =>
        ['', '::before', '::after'].some(pseudo => getComputedStyle(element, pseudo).backgroundImage.includes('gradient(')),
      ).length,
    )).toBe(0)
  })
}

for (const width of [1440, 390]) {
  test('Explore Location selects multiple Pune localities at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto('/explore?pin=73.95,18.55')
    const location = page.locator('#officeBtn')
    await expect(location).toHaveText('Your office pin')
    await location.click()
    const picker = page.getByRole('dialog', { name: 'Location' })
    const search = picker.getByRole('searchbox')
    const bounds = (await picker.boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width)

    const baner = picker.getByRole('button', { name: 'Baner', exact: true })
    const wakad = picker.getByRole('button', { name: 'Wakad', exact: true })
    await baner.click()
    await expect(baner).toHaveAttribute('aria-pressed', 'true')
    await wakad.click()
    await expect(picker).toBeVisible()
    await expect(baner).toHaveAttribute('aria-pressed', 'true')
    await expect(wakad).toHaveAttribute('aria-pressed', 'true')
    await expect(location).toHaveText('Baner +1')
    await baner.click()
    await expect(baner).toHaveAttribute('aria-pressed', 'false')
    await baner.click()
    await expect(baner).toHaveAttribute('aria-pressed', 'true')

    await search.fill('  Near the station  ')
    await search.press('Enter')
    await expect(search).toHaveValue('')
    await expect(location).toHaveText('Wakad +2')
    await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('Wakad,Baner,Near the station')
    await picker.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(picker).toBeHidden()
    await page.getByRole('button', { name: 'Remove Baner', exact: true }).click()
    await expect(location).toHaveText('Wakad +1')
    await expect(page.getByLabel('Sort listings')).toHaveValue('near')
    await page.getByRole('button', { name: 'Remove Your office pin', exact: true }).click()
    await expect(page.getByLabel('Sort listings')).toHaveValue('recommended')
    await expect(location).toHaveText('Wakad +1')
    await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('Wakad,Near the station')

    await location.click()
    await picker.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(picker).toBeVisible()
    await expect(page).toHaveURL(/\/explore$/)
    await expect(location).toHaveText('Location')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  })
}

test('Explore category and furnishing selections update chips, drawer and URL', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/explore')
  const row = page.locator('.cmd-row')
  const filters = row.locator('.cmd-filters')
  const city = (await row.locator('.city-pill').boundingBox())!
  const bar = (await filters.boundingBox())!
  const rail = (await row.boundingBox())!
  expect(bar.x).toBeGreaterThan(city.x + city.width)
  expect(bar.x + bar.width).toBeCloseTo(rail.x + rail.width, 1)

  const all = filters.getByRole('button', { name: 'All', exact: true })
  const rooms = filters.getByRole('button', { name: 'Rooms', exact: true })
  const flats = filters.getByRole('button', { name: 'Full Flats', exact: true })
  const pgs = filters.getByRole('button', { name: 'PGs', exact: true })
  await rooms.click()
  await expect(rooms).toHaveAttribute('aria-pressed', 'true')
  await rooms.click()
  await expect(rooms).toHaveAttribute('aria-pressed', 'true')
  await flats.click()
  await expect.poll(() => new URL(page.url()).searchParams.get('category')).toBe('room,flat')

  const drawer = page.getByRole('dialog', { name: 'All filters' })
  const bhk = drawer.getByRole('heading', { name: 'BHK', exact: true })
  const sharing = drawer.getByRole('heading', { name: 'PG sharing', exact: true })
  await page.locator('#allBtn').click()
  await expect(bhk).toBeVisible()
  await expect(sharing).toBeHidden()
  const furnished = drawer.getByRole('button', { name: 'Furnished', exact: true })
  const unknown = drawer.getByRole('button', { name: 'Not stated', exact: true })
  await furnished.click()
  await expect(furnished).toHaveAttribute('aria-pressed', 'true')
  await unknown.click()
  await expect(unknown).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => new URL(page.url()).searchParams.get('furnishing')).toBe('furnished,unknown')
  await drawer.getByRole('button', { name: 'Close filters' }).click()
  const chips = page.locator('.chips')
  const clearAll = (await chips.getByRole('button', { name: 'Clear all' }).boundingBox())!
  expect(clearAll.x + clearAll.width).toBeCloseTo(rail.x + rail.width, 1)
  await page.getByRole('button', { name: 'Remove Furnishing: Not stated' }).click()
  await expect.poll(() => new URL(page.url()).searchParams.get('furnishing')).toBe('furnished')

  await pgs.click()
  await expect(all).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => new URL(page.url()).searchParams.get('category')).toBeNull()
  await pgs.click()
  await page.locator('#allBtn').click()
  await expect(bhk).toBeHidden()
  await expect(sharing).toBeVisible()
  await drawer.getByRole('button', { name: 'Close filters' }).click()
  await page.getByRole('button', { name: 'Remove PGs' }).click()
  await expect(all).toHaveAttribute('aria-pressed', 'true')
})

for (const width of [1440, 390]) {
  test('expands and collapses the Explore map at ' + width, async ({ page }) => {
    devEnv()
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto('/explore')
    await page.getByRole('button', { name: 'Show map' }).click()

    const map = page.locator('#mapcol')
    const expand = map.getByRole('button', { name: 'Expand map fullscreen' })
    const exit = map.getByRole('button', { name: 'Exit fullscreen map' })
    const drop = map.getByRole('button', { name: 'Drop office pin', exact: true })
    const reset = map.getByRole('button', { name: 'Reset map', exact: true })
    const canvas = await map.locator('.maplibregl-canvas').elementHandle()
    const canvasMatchesMapSize = () => canvas.evaluate(node =>
      node.clientWidth === node.closest('#map')!.clientWidth &&
      node.clientHeight === node.closest('#map')!.clientHeight
    )
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)

    await expect(map.locator('.map-tools')).toHaveCount(0)
    await drop.hover()
    await expect(drop.locator('.map-tip')).toBeVisible()
    expect(await overflow()).toBe(0)
    await drop.click()
    await expect(drop).toHaveAttribute('aria-pressed', 'true')
    await reset.click()
    await expect(drop).toHaveAttribute('aria-pressed', 'false')
    await expand.click()
    await expect(map).toHaveClass(/\bexpanded\b/)
    await expect(exit).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(canvasMatchesMapSize).toBe(true)
    await expect(page.locator('body')).not.toContainText(/whatsapp/i)
    expect(await overflow()).toBe(0)
    expect(await canvas.evaluate(node => node === document.querySelector('#mapcol .maplibregl-canvas'))).toBe(true)

    await exit.click()
    await expect(map).not.toHaveClass(/\bexpanded\b/)
    await expand.click()
    await map.getByRole('button', { name: 'Close fullscreen map' }).click()
    await expect(map).not.toHaveClass(/\bexpanded\b/)
    await expand.click()
    await page.keyboard.press('Escape')
    await expect(map).not.toHaveClass(/\bexpanded\b/)
    await expect(expand).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(canvasMatchesMapSize).toBe(true)
    expect(await canvas.evaluate(node => node === document.querySelector('#mapcol .maplibregl-canvas'))).toBe(true)
    expect(await overflow()).toBe(0)
  })
}
