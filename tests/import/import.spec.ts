import { expect, test, type Page } from '@playwright/test'
import { auth, bucket, cleanObjects, devRef, devURL, rpc, testEdge } from './fixtures'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

const cleanupByPage=new WeakMap<Page,{owner:string;keys:string[]}>()
test.afterEach(async ({page})=>{
  const cleanup=cleanupByPage.get(page)
  if (cleanup) await cleanObjects(cleanup.owner,cleanup.keys)
})

async function start(page:Page) {
  const {session}=await auth('OWNER')
  const cleanup={owner:session.user.id,keys:[] as string[]}
  cleanupByPage.set(page,cleanup)
  page.on('response',response=>{
    const prefix=`${devURL}/storage/v1/object/${bucket}/`
    if (response.ok() && response.request().method()==='POST' && response.url().startsWith(prefix)) {
      cleanup.keys.push(decodeURIComponent(response.url().slice(prefix.length)))
    }
  })
  expect((await rpc('list_hunt',{},session.access_token)).status,'real private tracker prerequisite').toBe(200)
  await page.addInitScript(({key,session}) => { localStorage.setItem(key,JSON.stringify(session)) },
    {key:`sb-${devRef}-auth-token`,session})
  await page.route(new RegExp(`${devURL}/functions/v1/(extract|attachment)$`),async route => {
    if (route.request().method()==='OPTIONS') {
      await route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'POST,OPTIONS'}})
      return
    }
    const resource=new URL(route.request().url()).pathname.split('/').at(-1)
    const response=await route.fetch({url:`${testEdge}/${resource}`})
    await route.fulfill({response})
  })
  await page.goto('/import')
  await expect(page.getByRole('heading',{name:'AI Import'})).toBeVisible()
}

async function syntheticPhoto(page:Page) {
  const data=await page.evaluate(() => {
    const canvas=document.createElement('canvas')
    canvas.width=1300;canvas.height=600
    const context=canvas.getContext('2d')!
    context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height)
    context.fillStyle='#121212';context.font='66px sans-serif'
    context.fillText('Demo rent 12000 · 9876543210',90,290)
    const jpeg=atob(canvas.toDataURL('image/jpeg',.94).split(',')[1]!)
    const header=[0xff,0xe1,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0]
    return [255,216,...header,...Array.from(jpeg.slice(2),c=>c.charCodeAt(0))]
  })
  return Buffer.from(data)
}

test('S4-01 all input paths reach review; denied GPS and edited private pin survive reload',async ({page}) => {
  await start(page)
  const photo=await syntheticPhoto(page)
  for (const [type,label] of [['paste','Paste text'],['screenshot','Screenshot'],['board','To-Let photo']] as const) {
    await page.goto('/import')
    await page.getByRole('tab',{name:label}).click()
    if (type==='paste') await page.getByLabel('Raw listing text').fill('S4 synthetic room 12000 INR')
    else await page.getByLabel('Source image').setInputFiles({name:`synthetic-${type}.jpg`,mimeType:'image/jpeg',buffer:photo})
    if (type==='board') {
      await page.getByRole('button',{name:'Use current location'}).click()
      await expect(page.getByText(/location unavailable|location permission/i)).toBeVisible()
    }
    await page.getByRole('button',{name:'Extract with AI'}).click()
    await expect(page.getByLabel('Title',{exact:true})).toHaveValue('Synthetic extracted room')
    await page.getByLabel('Rent basis',{exact:true}).selectOption('room')
    await page.getByRole('button',{name:'Drop pin on map'}).click()
    await page.getByLabel('Pin longitude').fill('77.5946')
    await page.getByLabel('Pin latitude').fill('12.9716')
    await page.getByRole('button',{name:'Save draft',exact:true}).click()
    await expect(page.getByText('Draft saved',{exact:true})).toBeVisible()
    await page.reload()
    await page.getByRole('button',{name:'Drop pin on map'}).click()
    await expect(page.getByLabel('Pin longitude')).toHaveValue('77.5946')
    await expect(page.getByLabel('Rent basis',{exact:true})).toHaveValue('room')
  }
})

test('S4-02 confirmed extraction failure preserves original text and permits manual save',async ({page}) => {
  await start(page)
  await page.getByLabel('Raw listing text').fill('S4_PROVIDER_ERROR synthetic lead')
  await page.getByRole('button',{name:'Extract with AI'}).click()
  await expect(page.getByText(/continue manually/i)).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Raw listing text')).toHaveValue('S4_PROVIDER_ERROR synthetic lead')
  await page.getByLabel('Title',{exact:true}).fill('Synthetic recovered lead')
  await page.getByLabel('City',{exact:true}).fill('Pune')
  await page.getByRole('button',{name:'Save to My Hunt'}).click()
  await expect(page.getByRole('heading',{name:'Synthetic recovered lead'})).toBeVisible()
})

test('AI extraction locks immediately, shows progress and can retry after failure',async ({page}) => {
  await start(page)
  const attemptKeys: string[] = []
  let releaseFirst!: () => void
  const firstResponse = new Promise<void>(resolve => { releaseFirst = resolve })
  await page.route(`${devURL}/functions/v1/extract`, async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    attemptKeys.push(route.request().postDataJSON().idempotency_key)
    if (attemptKeys.length === 1) await firstResponse
    await route.fallback()
  })

  await page.getByLabel('Raw listing text').fill('S4_PROVIDER_ERROR synthetic lead')
  try {
    await page.getByRole('button',{name:'Extract with AI'}).evaluate(button => {
      button.dispatchEvent(new MouseEvent('click',{bubbles:true}))
      button.dispatchEvent(new MouseEvent('click',{bubbles:true}))
    })
    const busy = page.getByRole('button',{name:'Extracting with AI…'})
    await expect(busy).toBeDisabled()
    await expect(busy).toHaveAttribute('aria-busy','true')
    await expect(page.getByRole('progressbar',{name:'Extracting listing details with AI'})).toBeVisible()
    await expect.poll(() => attemptKeys.length).toBe(1)
  } finally {
    releaseFirst()
  }

  const action = page.locator('.n2-composer-action')
  await expect(action.getByRole('alert')).toContainText('Try again with AI')
  await expect(action.getByRole('progressbar')).toHaveCount(0)
  const retry = action.getByRole('button',{name:'Try again with AI'})
  await expect(retry).toBeEnabled()
  expect(attemptKeys).toHaveLength(1)
  await page.getByLabel('Raw listing text').fill('S4 synthetic room 12000 INR')
  await retry.click()
  await expect(page.getByLabel('Title',{exact:true})).toHaveValue('Synthetic extracted room')
  await expect(page.getByText('Details extracted — review and edit below.')).toBeVisible()
  await expect(action.getByRole('alert')).toHaveCount(0)
  expect(attemptKeys).toHaveLength(2)
  expect(attemptKeys[1]).not.toBe(attemptKeys[0])
})

test('S4-05 reorients EXIF pixels, removes metadata and falls back to JPEG',async ({page}) => {
  await page.addInitScript(() => {
    const toBlob=HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob=function (callback,type,quality) {
      if (type==='image/webp') callback(null)
      else toBlob.call(this,callback,type,quality)
    }
  })
  await start(page)
  const photo=await syntheticPhoto(page)
  await page.getByRole('tab',{name:'Screenshot'}).click()
  await page.getByLabel('Source image').setInputFiles({name:'rotated.jpg',mimeType:'image/jpeg',buffer:photo})
  await expect(page.getByRole('img',{name:'Compressed source preview'})).toBeVisible()
  const output=await page.getByRole('img',{name:'Compressed source preview'}).evaluate(async img => ({
    width:(img as HTMLImageElement).naturalWidth,height:(img as HTMLImageElement).naturalHeight,
    type:(await (await fetch((img as HTMLImageElement).src)).blob()).type,
    exif:(await (await fetch((img as HTMLImageElement).src)).text()).includes('Exif'),
  }))
  expect(output).toEqual({width:554,height:1200,type:'image/jpeg',exif:false})
})

test('canceling guest import sign-in returns to public discovery',async ({page})=>{
  await page.goto('/import')
  await page.getByRole('main').getByRole('link',{name:'Sign in',exact:true}).click()
  await page.getByRole('button',{name:'Cancel',exact:true}).click()
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('heading',{name:/Real homes.*Full cost upfront/})).toBeVisible()
})
