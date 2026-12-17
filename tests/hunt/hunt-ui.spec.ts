import { expect, test, type Page } from '@playwright/test'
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
      '/rest/v1/rpc/my_listings': [], '/rest/v1/rpc/curation_role': false, '/auth/v1/user': user }
    expect(Object.keys(replies)).toContain(endpoint)
    await route.fulfill({ json: replies[endpoint] })
  })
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
      await expect(page.locator('.state-card .btn.dark')).toHaveText('Sign in')
      await expect(page.locator('.state-card')).toHaveCSS('font-family', /House/)
      expect(await page.evaluate(async () => (await document.fonts.load('15px House')).length)).toBeGreaterThan(0)
      await clean()
    })
    test('authenticated list, comparison and editor', async ({page}) => {
      await localSession(page)
      const clean = monitor(page)
      await page.goto('/hunt')
      await expect(page.locator('.lead')).toHaveCount(2)
      await expect(page.locator('.draft-chip a')).toHaveAttribute('href','/import/'+owner)
      await page.getByRole('button',{name:'Show lead map'}).click()
      await expect(page.locator('.map-panel .lpin')).toHaveText('₹10,000', {timeout:15000})
      await page.getByRole('button',{name:'Hide lead map'}).click()
      const first = page.locator('.lead').first()
      await first.getByRole('button',{name:'Delete',exact:true}).click()
      await expect(first.getByRole('button',{name:'Confirm delete'})).toBeVisible()
      await first.getByRole('button',{name:'Cancel'}).click()
      await page.getByRole('button',{name:/^Contacted/}).click()
      await expect(page.locator('.lead')).toHaveCount(1)
      await page.getByRole('button',{name:/^All /}).click()
      await clean()
      for (const checkbox of await page.locator('.cmp-check input').all()) await checkbox.check()
      await page.getByRole('button',{name:'Compare (2)'}).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.locator('.lowest-badge')).toHaveCount(2)
      await expect(dialog.locator('.known')).toHaveCount(2)
      await clean()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await page.getByRole('link',{name:/Add manual lead/}).click()
      await expect(page.getByLabel('Title',{exact:true})).toBeVisible()
      await page.getByRole('button',{name:'Add charge'}).click()
      await expect(page.getByLabel('Charge type')).toBeVisible()
      await clean()
      await page.goto('/hunt/'+leads[0]!.id)
      await expect(page.getByLabel('Title',{exact:true})).toHaveValue('Garden room')
      await expect(page.getByRole('region',{name:'Public share preview'})).toBeVisible()
      await clean()
    })
    test('public route regressions', async ({page,request}) => {
      const clean = monitor(page)
      const { url, anonKey } = devEnv()
      const result = await request.post(url + '/rest/v1/rpc/discover', { headers: {apikey:anonKey},
        data:{p_query:{extent:[73.45,18.15,74.44,19.14],filters:{}}} })
      expect(result.ok()).toBeTruthy()
      const id = (await result.json()).cards.find((c:{kind:string})=>c.kind==='vacancy').id
      for (const [path, selector] of [['/','h1'],['/explore','#list .go'],['/listing/'+id,'.fp-grid .rail']] as const) {
        await page.goto(path)
        await expect(page.locator(selector).first()).toBeVisible()
        await expect(page.locator('.hunt-page-root')).toHaveCount(0)
        await clean()
      }
    })
  })
}
