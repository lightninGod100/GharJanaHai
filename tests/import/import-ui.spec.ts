import { expect, test, type Page } from '@playwright/test'
import { devEnv, devRef, sampleJPEG } from './fixtures'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

const id = '01000000-0000-4000-8000-000000000001'

const savedId = '01000000-0000-4000-8000-000000000002'

async function localSession(page: Page) {
  const user = { id, aud: 'authenticated', role: 'authenticated' }
  const exp = Math.floor(Date.now()/1000) + 3600
  const payload = Buffer.from(JSON.stringify({ sub: id, exp })).toString('base64url')
  await page.addInitScript(({key, session}) => localStorage.setItem(key, JSON.stringify(session)), {
    key: 'sb-' + devRef + '-auth-token',
    session: {access_token: 'eyJhbGciOiJIUzI1NiJ9.' + payload + '.bG9jYWw', refresh_token: 'local', expires_at: exp, expires_in: 3600, token_type: 'bearer', user},
  })
  const replies: Record<string,unknown> = {
    '/rest/v1/rpc/my_listings': [], '/rest/v1/rpc/list_hunt': [], '/rest/v1/rpc/list_imports': [], '/rest/v1/rpc/curation_role': true,
    '/auth/v1/user': user, '/rest/v1/rpc/tenant_localities': [], '/rest/v1/rpc/track_event': null,
    '/rest/v1/rpc/is_dev_user': false,
    '/rest/v1/rpc/get_import': {id, input_kind:'paste', status:'reviewed', revision:1, text:'Saved text',
      review:{title:'Saved room'}, attachment_key:null, saved_lead_id:null},
  }
  await page.route('**/*.supabase.co/**', async route => {
    const path = new URL(route.request().url()).pathname
    expect(Object.keys(replies)).toContain(path)
    if (path==='/rest/v1/rpc/get_import' && route.request().postDataJSON().p_id===savedId) {
      await route.fulfill({json:{id:savedId,input_kind:'paste',status:'saved',revision:2,text:'Original post',
        review:{title:'Saved lead'},attachment_key:null,saved_lead_id:id}})
    } else await route.fulfill({json:replies[path]})
  })
}

function monitor(page: Page) {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type()==='error') errors.push(m.text()) })
  return async () => {
    await expect(page.locator('body')).not.toContainText(/whatsapp/i)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    expect(errors).toEqual([])
  }
}

for (const width of [1440,390]) {
  test.describe('Import at '+width, () => {
    test.use({viewport:{width,height:width===390 ? 844 : 900}})
    test('private import, live costs and intake', async ({page}) => {
      await localSession(page)
      const clean = monitor(page)
      await page.goto('/import')
      const grid = page.locator('.import-desk .n2-desk')
      await expect(grid).toBeVisible()
      const columns = await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').map(parseFloat))
      expect(columns).toHaveLength(width===390 ? 1 : 2)
      if (width===1440) expect(columns[0]!).toBeGreaterThan(columns[1]!)
      await expect(page.locator('.import-desk')).toHaveCSS('background-color','rgb(255, 252, 247)')
      await expect(page.locator('.ghj-nav-root')).toHaveCount(1)
      await page.getByRole('button',{name:'Collapse source'}).click()
      await expect(page.getByLabel('Raw listing text')).toHaveCount(0)
      await page.getByRole('button',{name:'Expand source'}).click()
      await expect(page.getByLabel('Raw listing text')).toBeVisible()
      await expect(grid).toHaveCSS('font-family', /House/)
      expect(await page.evaluate(async () => (await document.fonts.load('15px House')).length)).toBeGreaterThan(0)
      await expect(page.getByRole('tab')).toHaveText(['Paste text','Screenshot','To-Let photo'])
      await page.getByRole('tab',{name:'Screenshot'}).click()
      await expect(page.locator('input[type=file]')).not.toHaveAttribute('capture')
      await page.getByRole('tab',{name:'To-Let photo'}).click()
      await expect(page.locator('input[type=file]')).toHaveAttribute('capture','environment')
      await page.getByRole('button',{name:'Use current location'}).click()
      await expect(page.getByText(/location permission denied|location unavailable/i)).toBeVisible()
      await page.getByLabel('Source image').setInputFiles({name:'board.jpg',mimeType:'image/jpeg',buffer:Buffer.from(sampleJPEG)})
      await expect(page.getByRole('img',{name:'Compressed source preview'})).toBeVisible()
      await page.getByRole('button',{name:'Crop image'}).click()
      await page.getByLabel('left',{exact:true}).fill('25')
      await page.getByRole('button',{name:'Apply crop'}).click()
      await expect.poll(()=>page.locator('.n2-preview-strip img').evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBe(12)
      await expect(page.getByRole('button',{name:'Extract with AI'})).toBeEnabled()
      await page.getByRole('button',{name:'Mumbai',exact:true}).click()
      await expect(page.getByLabel('City',{exact:true})).toHaveValue('Mumbai')
      const costs = page.locator('.n2-totals-stack')
      await expect(page.getByRole('complementary',{name:'Honest cost receipt and save actions'})).toBeVisible()
      await expect(costs.locator('.n2-total-num')).toHaveText(['Not quoted yet','Not quoted yet'])
      await page.getByLabel('Monthly rent state').selectOption('amount')
      await page.getByLabel('Monthly rent',{exact:true}).fill('12000')
      await expect(costs.locator('.known')).toHaveCount(2)
      for (const total of await costs.locator('.n2-total-num').all()) await expect(total).toContainText('₹12,000')
      await page.getByRole('button',{name:'Drop pin on map'}).click()
      await expect(page.getByLabel('Pin latitude')).toBeVisible()
      await expect(page.getByRole('region',{name:'Pin placement map'})).toBeVisible()
      await page.getByRole('button',{name:'Hide map'}).click()
      await expect(page.getByLabel('Pin latitude')).toHaveCount(0)
      await clean()
      await page.goto('/import/'+id)
      await expect(page.getByLabel('Title',{exact:true})).toHaveValue('Saved room')
      await page.goto('/import/'+savedId)
      await expect(page.getByLabel('Title',{exact:true})).toBeDisabled()
      await expect(page.getByRole('link',{name:'Open saved lead'})).toHaveAttribute('href','/hunt/'+id)
      await page.goto('/curator/intake/'+id)
      await expect(page.getByRole('heading',{name:'Import a listing'})).toBeVisible()
      await expect(page.getByRole('region',{name:'Curated vacancy preview'})).toBeVisible()
      await clean()
      await page.goto('/hunt')
      await expect(page.getByRole('heading',{name:'My Hunt',exact:true})).toBeVisible()
      await expect(page.locator('.import-desk')).toHaveCount(0)
      await clean()
    })
    test('public pages including a live listing', async ({page,request}) => {
      const clean = monitor(page)
      await page.route('**/*.supabase.co/**', async route => {
        const path = new URL(route.request().url()).pathname
        const reads = ['discover','city_summary','listing_detail','listing_photos','commute_context','tenant_localities','list_search_buddies','track_event']
        if (path.startsWith('/rest/v1/rpc/') && reads.includes(path.slice('/rest/v1/rpc/'.length)) ||
          route.request().method()==='GET' && path.startsWith('/storage/v1/object/public/')) {
          await route.continue()
        } else {
          await route.abort()
          throw new Error('Unexpected public request '+path)
        }
      })
      const {url, anonKey} = devEnv()
      const result = await request.post(url+'/rest/v1/rpc/discover',{headers:{apikey:anonKey},
        data:{p_query:{extent:[73.45,18.15,74.44,19.14],filters:{}}}})
      expect(result.ok()).toBeTruthy()
      const listing = (await result.json()).cards.find((c:{kind:string})=>c.kind==='vacancy')
      for (const [path, selector] of [['/','h1'],['/explore','#list .go'],['/listing/'+listing.id,'.fp-grid aside.rail']] as const) {
        await page.goto(path)
        await expect(page.locator(selector).first()).toBeVisible()
        await expect(page.locator('.import-desk')).toHaveCount(0)
        await clean()
      }
    })
  })
}

test('owner can delete recent drafts and delete a source-backed draft from its editor', async ({page}) => {
  await localSession(page)
  const drafts = [
    {id,input_kind:'paste',status:'reviewed',title:'Recent room'},
    {id:savedId,input_kind:'screenshot',status:'draft',title:'Room screenshot'},
  ]
  const sourceKey = 'fixture/screenshot.webp'
  await page.route('**/rpc/list_imports', route => route.fulfill({json:drafts}))
  await page.route('**/rpc/get_import', route => route.fulfill({json:{
    ...drafts.find(draft => draft.id === route.request().postDataJSON().p_id), review:{}, text:'',
    revision:1, attachment_key:sourceKey, saved_lead_id:null,
  }}))
  const deletedSources: string[] = []
  await page.route('**/rpc/delete_attachment', async route => {
    deletedSources.push(route.request().postDataJSON().p_key)
    await route.fulfill({status:500,json:{message:'Source service unavailable'}})
  })
  await page.route('**/rpc/delete_import_draft', async route => {
    const {p_draft} = route.request().postDataJSON()
    const index = drafts.findIndex(draft => draft.id === p_draft)
    expect(index).toBeGreaterThanOrEqual(0)
    drafts.splice(index, 1)
    await route.fulfill({json:{deleted:true,id:p_draft}})
  })
  await page.goto('/import')
  await expect(page.locator('.import-desk')).toHaveCSS('background-color','rgb(255, 255, 255)')
  await page.getByRole('button',{name:/Private import drafts/}).click()
  const recent = page.locator('.draft-chip').filter({hasText:'Recent room'})
  await recent.getByRole('button',{name:'Delete',exact:true}).click()
  await recent.getByRole('button',{name:'Cancel',exact:true}).click()
  await expect(recent).toBeVisible()
  await recent.getByRole('button',{name:'Delete',exact:true}).click()
  await recent.getByRole('button',{name:'Confirm delete'}).click()
  await expect(recent).toHaveCount(0)
  await page.locator('.draft-chip').filter({hasText:'Room screenshot'}).getByRole('link',{name:/Review/}).click()
  await expect(page).toHaveURL('/import/'+savedId)
  await page.getByRole('button',{name:'Delete draft',exact:true}).click()
  await page.getByRole('button',{name:'Confirm delete'}).click()
  await expect(page).toHaveURL('/import')
  await expect(page.getByRole('button',{name:/Private import drafts/})).toHaveCount(0)
  expect(deletedSources).toEqual([sourceKey])
})
