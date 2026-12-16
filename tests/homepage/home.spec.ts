import { expect, test } from '@playwright/test'
import { devEnv } from '../import/fixtures'

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`OpenHouse at ${viewport.width}px`, async ({ page, request }) => {
    const { url, anonKey } = devEnv()
    const response = await request.post(url + '/rest/v1/rpc/city_summary', { headers: { apikey: anonKey }, data: {} })
    expect(response.ok()).toBe(true)
    const cities = await response.json() as { slug: string; live_count: number }[]
    const count = cities.find(city => city.slug === 'pune')!.live_count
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
    await expect(page.locator('.home-page')).toBeVisible()
    expect(await page.locator('.home-page > :is(.mast,section,footer)').evaluateAll(nodes => nodes.map(n => n.id || n.className)))
      .toEqual(['top','popular-cities','explore','flatmates','buddies','import','host-broker','ed-foot'])
    await expect(page.getByText(count + ' live listings')).toBeVisible()
    await expect(page.locator('.mini-price').first()).toContainText('₹')
    await expect(page.locator('.price-line').first()).toContainText('₹')
    await expect(page.locator('.person-sheet .fact-pair')).toHaveCount(buddies.length)
    await expect(page.getByRole('button', { name: 'Connect', exact: true })).toHaveCount(buddies.filter(buddy => !buddy.source_url).length)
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
    await page.getByRole('button', {name:'More properties'}).click()
    await expect(page.locator('#carTrack')).not.toHaveCSS('transform','matrix(1, 0, 0, 1, 0, 0)')
    await page.getByRole('button', {name:'Previous properties'}).click()
    const female = page.locator('#fmPills button').filter({hasText:'Female'})
    const visibleRooms = Number((await female.innerText()).split(' ').pop())
    await female.click()
    await expect(page.locator('#fmGrid .room-sheet')).toHaveCount(Math.min(visibleRooms, 4))
    await page.locator('#fmPills button').filter({hasText:'All'}).click()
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
    await expect(page.locator('.ed-foot')).toContainText('owners or portals can request instant removal.')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    await expect(page.locator('body')).not.toContainText(/whatsapp/i)
    await page.locator('[data-popcity="Mumbai"]').click()
    await expect(page.getByRole('dialog')).toContainText('Mumbai')
    await page.keyboard.press('Escape')
    await page.getByRole('button',{name:'Post your search'}).click()
    await expect(page).toHaveURL(/\/choose$/)
    await page.goBack()
    await page.getByRole('button',{name:'Connect',exact:true}).first().click()
    await expect(page).toHaveURL(/\/choose$/)
    await page.goBack()
    await page.locator('#intent').selectOption('room')
    await page.locator('#near').fill('Baner')
    await page.locator('#budget').selectOption('15000')
    await page.getByRole('button', { name: 'Search', exact: false }).filter({hasText: /^Search/}).click()
    await expect(page).toHaveURL(/\/explore\?city=pune&category=room&hub=Baner&max_rent=15000/)
    expect(errors).toEqual([])
  })
}
