import { expect,test,type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { auth,devRef,rpc } from '../import/fixtures'
import { place } from '../commute/fixtures'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

async function session(page:Page,role:'OWNER'|'CURATOR') {
  const {session}=await auth(role)
  expect((await rpc('list_hunt',{},session.access_token)).status).toBe(200)
  await page.addInitScript(({key,session})=>{
    if(!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify(session))
  },{key:`sb-${devRef}-auth-token`,session})
  return session.access_token
}

test('S6-01 the saved PG place keeps its identity and shows availability unknown',async({page})=>{
  await session(page,'OWNER')
  await page.goto(`/place/${place.id}`)
  await expect(page.getByRole('heading',{name:'Baner PG place'})).toBeVisible()
  await expect(page.getByText('Availability unknown',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Save to My Hunt'}).click()
  await page.getByRole('link',{name:'Open saved lead'}).click()
  await expect(page.getByRole('link',{name:'Baner PG place',exact:true})).toHaveAttribute('href',`/place/${place.id}`)
})

test('S6-03 private snapshot consent opens an editable public preview, with no source until consent',async({page})=>{
  const jwt=await session(page,'OWNER')
  const title=`S6 browser ${randomUUID()}`
  const item=await rpc('save_hunt',{p_item:{title,category:'room',city:'Pune',point:[74.06,18.71],
    notes:'Never publish this private browser note',status:'shortlisted',rent_basis:'room',charges:[]}},jwt)
  expect(item.status).toBe(200)
  await page.goto(`/hunt/${item.data.id}`)
  await expect(page.getByRole('heading',{name:title})).toBeVisible()
  await page.getByRole('button',{name:'Preview public share'}).click()
  const share=page.getByRole('region',{name:'Public share preview'})
  await expect(share).not.toContainText('Never publish this private browser note')
  await expect(share.getByRole('button',{name:'Submit for review'})).toBeDisabled()
  await share.getByLabel('I consent to share the reviewed fields').check()
  await share.getByRole('button',{name:'Submit for review'}).click()
  await expect(share.getByText(/keep.*private/i)).toBeVisible()
})

test('S6-04 a visible vacancy exposes the three requested reporting actions',async({page})=>{
  await session(page,'OWNER')
  const id='10000000-0000-4000-8000-000000000001'
  await page.goto(`/listing/${id}`)
  await expect(page.getByRole('heading',{name:'Kharadi room'})).toBeVisible()
  await page.getByRole('button',{name:'Report listing'}).click()
  for(const label of ['Claim this listing','Mark taken','Remove listing']) {
    await expect(page.getByRole('option',{name:label,exact:true})).toHaveCount(1)
  }
})

test('S6-02 curator can open a separate intake screen',async({page})=>{
  await session(page,'CURATOR')
  await page.goto('/curator')
  await expect(page.getByRole('heading',{name:'Curation',exact:true})).toBeVisible()
  await expect(page.getByRole('link',{name:'Start source intake'})).toBeVisible()
})

for (const width of [1440, 390]) {
  test(`City filter persists across tabs and clears at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await session(page, 'CURATOR')
    await page.goto('/curator')
    const city = page.getByRole('combobox', { name: 'City' })
    const platform = page.getByRole('combobox', { name: 'Platform' })
    await expect(city).toBeVisible()
    await expect(platform.locator('..').locator('+ label select')).toHaveAccessibleName('City')
    await city.selectOption('pune')
    await expect(page).toHaveURL(/\bcity=pune\b/)
    await expect(page.getByRole('status').filter({ hasText: /^Showing/ })).toBeVisible()
    await page.getByRole('button', { name: /^Incomplete/ }).click()
    await expect(city).toHaveValue('pune')
    await page.locator('.curation-toolbar').getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(page).toHaveURL(/status=incomplete$/)
    await expect(city).toHaveValue('')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0)
  })
}
