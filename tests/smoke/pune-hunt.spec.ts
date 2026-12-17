import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { room } from '../commute/fixtures'
import { hosted } from '../hunt/fixtures'
import { auth, bucket, cleanObjects, devRef, devURL, rpc, sampleJPEG } from '../import/fixtures'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

for (const [device, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['mobile', { width: 393, height: 852 }],
] as const) {
  test(`S7-03 Pune EON property hunt on ${device}`, async ({ page, browser }) => {
    test.setTimeout(90_000)
    await page.setViewportSize(viewport)
    const title = 'Synthetic S7 WhatsApp ' + randomUUID()
    const owner = await auth('OWNER')
    const other = await auth('OTHER')
    expect(owner.session.user.id).not.toBe(other.session.user.id)
    const jwt = owner.session.access_token
    const secondJwt = other.session.access_token
    const uploaded: string[] = []
    const objectPrefix = devURL + '/storage/v1/object/' + bucket + '/'
    page.on('response', (response) => {
      if (response.ok() && response.request().method() === 'POST' && response.url().startsWith(objectPrefix)) {
        uploaded.push(decodeURIComponent(response.url().slice(objectPrefix.length)))
      }
    })
    try {
      await page.goto('/')
      await page.getByLabel('Office', { exact: true }).selectOption({ label: 'EON IT Park' })
      await page.getByRole('button', { name: 'Flatmates / Rooms', exact: true }).click()
      await page.getByRole('checkbox', { name: 'No smoking', exact: true }).check()
      await page.getByRole('checkbox', { name: 'Attached washroom', exact: true }).check()
      await page.getByRole('link', { name: 'Kharadi room', exact: true }).click()
      const commute = page.getByRole('region', { name: 'Commute for Kharadi room' })
      await expect(commute).toContainText('Motorbike 11 min')
      await expect(commute).toContainText('Car 19 min')
      await expect(commute).toContainText('Peak estimate unavailable')
      await page.getByRole('button', { name: 'Save to My Hunt' }).click()
      await page.getByRole('button', { name: 'I want to find a place' }).click()
      await page.getByLabel('Email', { exact: true }).fill(owner.session.user.email!)
      await page.getByLabel('Password', { exact: true }).fill(hosted().credentials('OWNER').password)
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
      await expect(page).toHaveURL(new RegExp('/listing/' + room.id + '$'))
      await expect(page.getByRole('link', { name: 'Open saved lead' })).toBeVisible()

      await page.goto('/import')
      await page.getByRole('tab', { name: 'Screenshot' }).click()
      await page.getByLabel('Source image').setInputFiles({
        name: 'synthetic-social-media.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(sampleJPEG),
      })
      await expect(page.getByRole('img', { name: 'Compressed source preview' })).toBeVisible()
      await page.getByLabel('Title', { exact: true }).fill(title)
      await page.getByLabel('City', { exact: true }).fill('Pune')
      await page.getByLabel('Rent basis', { exact: true }).selectOption('flat')
      await page.getByRole('button', { name: 'Drop pin on map' }).click()
      await page.getByLabel('Pin longitude').fill('73.94')
      await page.getByLabel('Pin latitude').fill('18.55')
      await page.getByLabel('Private notes', { exact: true }).fill('S7 owner-only note')
      await page.getByRole('button', { name: 'Save draft', exact: true }).click()
      await expect(page.getByText('Draft saved', { exact: true })).toBeVisible()
      const draftId = new URL(page.url()).pathname.split('/').at(-1)!
      const draft = await rpc('get_import', { p_id: draftId }, jwt)
      expect(draft.status).toBe(200)
      const key = draft.data.attachment_key as string
      expect(uploaded).toContain(key)
      await page.reload()
      await expect(page.getByLabel('Rent basis', { exact: true })).toHaveValue('flat')
      await page.getByLabel('Rent basis', { exact: true }).selectOption('room')
      await page.getByRole('button', { name: 'Edit payment timing and charge details' }).click()
      await page.getByRole('button', { name: 'Add charge' }).click()
      const rent = page.getByRole('group', { name: 'Charge 1', exact: true })
      await rent.getByLabel('Charge type').selectOption('rent')
      await rent.getByLabel('Charge state').selectOption('amount')
      await rent.getByLabel('Amount (₹)').fill('10000')
      await rent.getByLabel('First payment at signing').selectOption('true')
      await page.getByRole('button', { name: 'Add charge' }).click()
      const deposit = page.getByRole('group', { name: 'Charge 2', exact: true })
      await deposit.getByLabel('Charge type').selectOption('deposit')
      await deposit.getByLabel('Payment timing').selectOption('signing')
      await deposit.getByLabel('Charge state').selectOption('amount')
      await deposit.getByLabel('Months of rent').fill('2')
      await deposit.getByLabel('Multiplier basis').selectOption('room')
      await page.getByRole('button', { name: 'Save to My Hunt', exact: true }).click()
      await expect(page.getByRole('heading', { name: title })).toBeVisible()
      const leadId = new URL(page.url()).pathname.split('/').at(-1)!
      expect((await rpc('get_hunt', { p_id: leadId }, jwt)).data).toMatchObject({
        id: leadId, rent_basis: 'room', notes: 'S7 owner-only note',
      })

      await page.getByRole('button', { name: 'Preview public share' }).click()
      const share = page.getByRole('region', { name: 'Public share preview' })
      await expect(share).not.toContainText('S7 owner-only note')
      await share.getByLabel('I consent to share the reviewed fields').check()
      await share.getByRole('button', { name: 'Submit for review' }).click()
      await expect(share.getByText(/keep.*private/i)).toBeVisible()
      expect((await rpc('share_status', { p_lead: leadId }, jwt)).data).toMatchObject({
        state: 'private', listing_id: null,
      })
      const catalog = await rpc('discover', { p_query: { extent: [73.9, 18.5, 73.98, 18.59] } })
      expect(catalog.status).toBe(200)
      expect(catalog.data.pins_truncated).toBe(false)
      expect(catalog.data.pins).not.toContainEqual(expect.objectContaining({ title }))

      await page.goto('/hunt')
      await page.getByRole('checkbox', { name: 'Select Kharadi room', exact: true }).check()
      await page.getByRole('checkbox', { name: 'Select ' + title, exact: true }).check()
      await page.getByRole('button', { name: 'Compare', exact: true }).click()
      const comparison = page.getByRole('region', { name: 'Cost comparison' })
      for (const [name, amount] of [['Kharadi room', '₹36,000'], [title, '₹30,000']] as const) {
        await expect(comparison.getByRole('article', { name, exact: true })
          .getByText('Cash due at signing', { exact: true }).locator('..')).toContainText(amount)
      }

      const second = await browser.newContext({ viewport })
      try {
        await second.addInitScript(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)), {
          key: 'sb-' + devRef + '-auth-token', session: other.session,
        })
        const secondPage = await second.newPage()
        await secondPage.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
        await secondPage.goto(new URL('/hunt', page.url()).href)
        await expect(secondPage.getByRole('heading', { name: 'My Hunt' })).toBeVisible()
        await expect(secondPage.getByRole('link', { name: title, exact: true })).toHaveCount(0)
        const forbidden = await rpc('get_hunt', { p_id: leadId }, secondJwt)
        expect(forbidden.status).toBe(200)
        expect(forbidden.data).toBeNull()
        for (const [token, expected] of [[jwt, 200], [secondJwt, 404]] as const) {
          const image = await fetch(devURL + '/functions/v1/attachment', {
            method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ key }),
          })
          expect(image.status).toBe(expected)
          if (expected === 200) expect(image.headers.get('Content-Type')).toMatch(/^image\/(jpeg|webp)/)
        }
      } finally {
        await second.close()
      }
    } finally {
      for (const key of uploaded) await rpc('delete_attachment', { p_key: key }, jwt)
      await cleanObjects(owner.session.user.id, uploaded)
    }
  })
}
