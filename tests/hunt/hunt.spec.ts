import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { bedCharges, devRef, hosted, manualLead, place, room, roomCharges } from './fixtures'
import { findCard } from '../discover/find-card'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

test.use({ actionTimeout: 7_000 })

const run = `S2 ${randomUUID()}`

async function primeOwnerSession(page: Page) {
  const session = await hosted().signIn('OWNER')
  await page.addInitScript(({ key, session }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(session))
  }, { key: `sb-${devRef}-auth-token`, session })
  return session
}

test.beforeAll(async () => {
  const dev = hosted()
  const roomResponse = await dev.rpc('listing_detail', { p_ref: room })
  const placeResponse = await dev.rpc('listing_detail', { p_ref: place })
  expect(roomResponse.status, 'hosted catalog health prerequisite').toBe(200)
  expect(roomResponse.data, 'hosted vacancy prerequisite').toMatchObject(room)
  expect(placeResponse.status, 'hosted property health prerequisite').toBe(200)
  expect(placeResponse.data, 'hosted property prerequisite').toMatchObject(place)
  await dev.signIn('OWNER')
})

for (const fixture of [
  { reference: room, title: 'Kharadi room', path: 'listing' },
  { reference: place, title: 'Baner PG place', path: 'place' },
]) {
  test(`S2-01 ${fixture.path} save resumes after guest cancellation and real sign-in`, async ({ page }) => {
    const dev = hosted()
    const detailPath = `/${fixture.path}/${fixture.reference.id}`
    const card = page.locator('.lead').getByRole('button', { name: fixture.title, exact: true })
    const heading = page.getByRole('heading', { name: fixture.title, exact: true })
    const save = page.getByRole('button', { name: 'Save to My Hunt' })
    await page.goto('/')
    await (await findCard(page,fixture.title)).click()
    await expect(heading).toBeVisible()

    await save.click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(heading).toBeVisible()
    await page.getByRole('link', { name: /Back to listings/ }).click()
    await (await findCard(page,fixture.title)).click()
    await save.click()
    await page.getByRole('button', { name: /i.m looking|i want to find/i }).click()

    const credentials = dev.credentials('OWNER')
    await page.getByLabel('Email', { exact: true }).fill(credentials.email)
    await page.getByLabel('Password', { exact: true }).fill(credentials.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`${detailPath}$`))
    await expect(page.getByText('Saved to My Hunt', { exact: true })).toBeVisible()

    await page.goto('/hunt')
    await expect(page.getByRole('heading', { name: 'My Hunt' })).toBeVisible()
    await page.reload()
    await expect(card).toHaveCount(1)

    const session = await dev.signIn('OWNER')
    const list = await dev.rpc('list_hunt', {}, session.access_token)
    expect(list.status).toBe(200)
    expect(list.data.filter((lead: { source_ref: { kind: string; id: string } | null }) =>
      lead.source_ref?.kind === fixture.reference.kind && lead.source_ref.id === fixture.reference.id,
    )).toHaveLength(1)
  })
}

test('S2-02 manual lead saves with no pin and retains edits outside Pune after reload', async ({ page }) => {
  const title = `${run} manual`
  const dev = hosted()
  const session = await primeOwnerSession(page)
  let leadId: string | undefined
  try {
    await page.goto('/hunt')
    await expect(page.getByRole('heading', { name: 'My Hunt' })).toBeVisible()
    await page.getByRole('button', { name: '+ Add manual lead', exact: true }).click()
    await page.getByLabel('Listing title', { exact: true }).fill(title)
    await page.getByLabel('City', { exact: true }).fill('Bengaluru')
    const createResponse = page.waitForResponse('**/rest/v1/rpc/save_hunt')
    await page.getByRole('button', { name: 'Save lead' }).click()
    const created = await createResponse
    expect(created.ok()).toBe(true)
    leadId = (await created.json()).id
    await expect(page).toHaveURL(/\/hunt$/)
    await expect(page.getByRole('dialog', { name: 'Add manual lead' })).toHaveCount(0)
    const card = page.locator('#lead-' + leadId)
    await expect(card.getByText('No pin', { exact: true })).toBeVisible()
    await card.getByRole('button', { name: title, exact: true }).click()
    const editor = page.getByRole('dialog', { name: 'Edit manual lead' })

    await editor.getByLabel('Longitude').fill('77.5946')
    await editor.getByLabel('Latitude').fill('12.9716')
    await editor.getByLabel('Visit date', { exact: true }).fill('2099-01-15')
    await editor.getByLabel('Private notes', { exact: true }).fill(`${run} private note`)
    const updateResponse = page.waitForResponse('**/rest/v1/rpc/save_hunt')
    await page.getByRole('button', { name: 'Save lead' }).click()
    expect((await updateResponse).ok()).toBe(true)
    await expect(editor).toHaveCount(0)
    await page.goto('/hunt/' + leadId)
    await page.reload()
    await expect(page.getByLabel('City', { exact: true })).toHaveValue('Bengaluru')
    await expect(page.getByLabel('Pin longitude')).toHaveValue('77.5946')
    await expect(page.getByLabel('Pin latitude')).toHaveValue('12.9716')
    await expect(page.getByLabel('Visit date', { exact: true })).toHaveValue('2099-01-15')
    await expect(page.getByLabel('Notes', { exact: true })).toHaveValue(`${run} private note`)
    // An unshared lead has no public share record in the current editor.
    const share = await dev.rpc('share_status', { p_lead: leadId }, session.access_token)
    expect(share.status).toBe(200)
    expect(share.data).toBeNull()
  } finally {
    if (leadId) {
      const deleted = await dev.rpc('delete_hunt', { p_id: leadId }, session.access_token)
      expect(deleted.status).toBe(200)
    }
  }
})

test('S2-05 selected leads compare signed and recurring totals without erasing their cost bases', async ({ page }) => {
  const dev = hosted()
  const session = await primeOwnerSession(page)
  await page.goto('/hunt')
  await expect(page.getByRole('heading', { name: 'My Hunt' })).toBeVisible()

  const first = `${run} room costs`
  const second = `${run} bed costs`
  for (const p_item of [
    manualLead(first, { rent_basis: 'room', charges: roomCharges }),
    manualLead(second, { category: 'pg', rent_basis: 'bed', charges: bedCharges }),
  ]) {
    const response = await dev.rpc('save_hunt', { p_item }, session.access_token)
    expect(response.status, 'private comparison fixture RPC').toBe(200)
  }
  await page.reload()
  for (const title of [first, second]) {
    await page.getByRole('checkbox', { name: `Select ${title}` }).check()
  }
  await page.getByRole('button', { name: 'Compare' }).click()
  const comparison = page.getByRole('region', { name: 'Cost comparison' })
  const roomCard = comparison.getByRole('article', { name: first })
  const bedCard = comparison.getByRole('article', { name: second })
  await expect(roomCard).toContainText(/per room|\/ room/i)
  await expect(roomCard.getByText('Recurring monthly cost').locator('..')).toContainText('₹12,000')
  await expect(roomCard.getByText('Cash due at signing').locator('..')).toContainText('₹36,000')
  await expect(roomCard.getByText('Cash due at signing').locator('..')).not.toContainText(/known subtotal/i)
  await expect(bedCard).toContainText(/per bed|\/ bed/i)
  await expect(bedCard.getByText('Recurring monthly cost').locator('..')).toContainText('₹6,000')
  await expect(bedCard.getByText('Cash due at signing').locator('..')).toContainText('₹9,000')
  await expect(bedCard.getByText('Cash due at signing').locator('..')).toContainText(/known subtotal/i)
})

test('S2-02 a map click populates the private pin and coordinates remain editable if tiles fail', async ({ page }) => {
  await primeOwnerSession(page)
  const tiles = 'https://tiles.openfreemap.org/**'
  // Control only the external basemap. Account and catalog calls continue to use real Supabase.
  await page.route(tiles, (route) => route.fulfill({ json: { version: 8, sources: {}, layers: [] } }))
  await page.goto('/hunt/new')
  const open = page.getByRole('button', { name: 'Choose on map' })
  await open.click()
  const map = page.getByRole('region', { name: 'Pin placement map' })
  const canvas = map.locator('canvas.maplibregl-canvas')
  await expect(canvas).toBeVisible()
  await expect(map.getByText('Loading map…')).toHaveCount(0)
  await canvas.click({ position: { x: 120, y: 140 } })
  const longitude = page.getByLabel('Longitude', { exact: true })
  const latitude = page.getByLabel('Latitude', { exact: true })
  await expect(longitude).toHaveValue(/^-?\d+\.?\d*$/)
  await expect(latitude).toHaveValue(/^-?\d+\.?\d*$/)

  await page.getByRole('button', { name: 'Close map' }).click()
  await page.unroute(tiles)
  await page.route(tiles, (route) => route.abort())
  await open.click()
  await expect(map.getByText('Map unavailable. Enter coordinates below.')).toBeVisible()
  await longitude.fill('77.5946')
  await latitude.fill('12.9716')
  await expect(longitude).toHaveValue('77.5946')
  await expect(latitude).toHaveValue('12.9716')
})
