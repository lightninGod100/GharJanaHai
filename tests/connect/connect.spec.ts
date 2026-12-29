import { expect, test, type Page } from '@playwright/test'
import { approveRoomPost, auth, devRef, devURL, handle, jwt, media, point, publicBucket, reviewedRoom, rpc } from './fixtures'
import { testEdge } from '../import/fixtures'
import { completeGoogleSignIn } from '../auth/complete-google-sign-in'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

async function seedSession(page:Page,role:'OWNER'|'OTHER'|'CURATOR') {
  const user=await auth(role)
  await page.addInitScript(({key,session})=>{
    if (!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify(session))
  },{key:`sb-${devRef}-auth-token`,session:user.session})
  return user
}

async function edgeRoute(page:Page,name:'extract'|'tenant-media',url:string) {
  await page.route(`${devURL}/functions/v1/${name}`,async route=>{
    if(route.request().method()==='OPTIONS') {
      await route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'POST,OPTIONS'}})
      return
    }
    const result=await route.fetch({url})
    await route.fulfill({response:result})
  })
}

test('S5-01 guest tenant intent resumes and reviewed paste submits a single zero-brokerage room',async ({page})=>{
  const tenant=await auth('OWNER')
  expect((await rpc('list_hunt',{},jwt(tenant))).status,'real tracker prerequisite').toBe(200)
  await edgeRoute(page,'extract',`${testEdge}/extract`)
  await page.goto('/post')
  await expect(page).toHaveURL('/choose')
  await expect(page.getByRole('dialog', { name: 'Log in or sign up' })).toBeVisible()
  await completeGoogleSignIn(page, tenant.session)
  await expect(page.getByRole('heading',{name:'Post a room',exact:true})).toBeVisible()
  const began=performance.now()
  const title=`Synthetic S5 browser ${Date.now()}`
  const chapters=page.getByRole('navigation',{name:'Listing chapters'})
  await chapters.getByRole('button',{name:/Autofill from text/}).click()
  await page.getByLabel('Listing text',{exact:true}).fill('Synthetic S5: room in Kharadi, rent 12000, deposit 24000.')
  await page.getByRole('button',{name:'Autofill',exact:true}).click()
  await expect(page.getByRole('status')).toHaveText(/Autofill ready/)
  await chapters.getByRole('button',{name:/Honest charges/}).click()
  await expect(page.getByLabel('Monthly rent (per room)',{exact:true})).toHaveValue('12000')
  await expect(page.getByLabel('Security deposit',{exact:true})).toHaveValue('24000')
  await expect(page.getByLabel('One-time setup',{exact:true})).toHaveValue('1000')
  await chapters.getByRole('button',{name:/Room & flat/}).click()
  await page.getByLabel('Title',{exact:true}).fill(title)
  await page.getByLabel('Locality',{exact:true}).selectOption({label:'Kharadi'})
  await chapters.getByRole('button',{name:/Location & pin/}).click()
  await page.getByText('Adjust coordinates manually').click()
  await page.getByLabel('Longitude',{exact:true}).fill(String(point[0]))
  await page.getByLabel('Latitude',{exact:true}).fill(String(point[1]))
  await chapters.getByRole('button',{name:/Private contact/}).click()
  await page.getByLabel('Private contact handle',{exact:true}).fill(handle)
  const response = page.waitForResponse('**/rest/v1/rpc/publish_room')
  await page.getByRole('button',{name:/^Submit room for review/}).click()
  const { id } = await (await response).json()
  try {
    console.log(`S5 authenticated reviewed-paste posting elapsed: ${Math.round(performance.now()-began)} ms`)
    await expect(page.getByText('Your room was submitted for review.', {exact: false})).toBeVisible()
    expect((await rpc('listing_detail',{p_ref:{kind:'vacancy',id}})).data).toBeNull()
    expect((await approveRoomPost(id, await auth('CURATOR'))).status).toBe(204)
    const snapshot=await rpc('listing_detail',{p_ref:{kind:'vacancy',id}})
    expect(snapshot.data).toMatchObject({contact_kind:'tenant_request',point})
    expect(snapshot.data.charges).toContainEqual(expect.objectContaining({type:'brokerage',state:'zero'}))
    const listings=await rpc('my_listings',{},jwt(tenant))
    expect(listings.data.filter((entry:{title:string})=>entry.title===title)).toHaveLength(1)
  } finally {
    await rpc('manage_room',{p_listing:id,p_action:'unpublish'},jwt(tenant))
  }
})

test('S5-02 guest request resumes and acceptance is usable only by the selected seeker',async ({browser,page})=>{
  const owner=await auth('OWNER')
  const fixture=reviewedRoom()
  const listing=await rpc('publish_room',fixture,jwt(owner))
  expect(listing.status,`publish_room ${listing.data?.code ?? 'success'}`).toBe(200)
  const id=listing.data.id
  const path=`/listing/${id}`
  const title=fixture.p_review.title
  const ownerContext=await browser.newContext()
  const secondContext=await browser.newContext()
  try {
    expect((await approveRoomPost(id, await auth('CURATOR'))).status).toBe(204)
    await page.goto(path)
    await page.getByRole('button',{name:'Request private intro',exact:true}).click()
    await completeGoogleSignIn(page, (await auth('OTHER')).session)
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await expect(page.getByText('Request pending',{exact:true})).toBeVisible()
    expect((await page.getByText(handle,{exact:true}).count())).toBe(0)

    const secondPage=await secondContext.newPage()
    await seedSession(secondPage,'CURATOR')
    await secondPage.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
    await secondPage.goto(path)
    await secondPage.getByRole('button',{name:'Request private intro',exact:true}).click()
    await expect(secondPage.getByText('Request pending',{exact:true})).toBeVisible()

    const inbox=await ownerContext.newPage()
    await seedSession(inbox,'OWNER')
    await inbox.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
    await inbox.goto('/requests')
    const group=inbox.getByRole('region',{name:`Requests for ${title}`})
    await expect(group.getByRole('button',{name:'Accept',exact:true})).toHaveCount(2)
    await group.getByRole('button',{name:'Accept',exact:true}).first().click()
    await expect(group.getByRole('button',{name:'Decline',exact:true})).toHaveCount(1)
    await group.getByRole('button',{name:'Decline',exact:true}).click()
    await expect(group).toContainText('Seeker 2 · Declined')
    await page.reload()
    await page.getByRole('button',{name:'Reveal contact',exact:true}).click()
    await expect(page.getByText(handle,{exact:true})).toBeVisible()
    await secondPage.reload()
    await expect(secondPage.getByText('Request declined',{exact:true})).toBeVisible()
    await expect(secondPage.getByRole('button',{name:'Reveal contact',exact:true})).toHaveCount(0)
  } finally {
    await Promise.all([ownerContext.close(),secondContext.close()])
    await rpc('manage_room',{p_listing:id,p_action:'unpublish'},jwt(owner))
  }
})

test('S5-04 explicitly authorizes compressed public thumbnails and removes them on withdrawal',async ({page})=>{
  const tenant=await seedSession(page,'OWNER')
  const fixture=reviewedRoom()
  const listing=await rpc('publish_room',fixture,jwt(tenant))
  expect(listing.status,`publish_room ${listing.data?.code ?? 'success'}`).toBe(200)
  const id=listing.data.id
  try {
    expect((await approveRoomPost(id, await auth('CURATOR'))).status).toBe(204)
    await page.goto('/requests')
    const room=page.getByRole('region',{name:`Manage ${fixture.p_review.title}`})
    const original=await page.evaluate(()=>{
      const canvas=document.createElement('canvas')
      canvas.width=1400;canvas.height=700
      const ctx=canvas.getContext('2d')!
      ctx.fillStyle='#d98455';ctx.fillRect(0,0,1400,700)
      return canvas.toDataURL('image/png').split(',')[1]!
    })
    await expect(room.getByRole('button',{name:'Upload public photo'})).toBeDisabled()
    await room.getByLabel('Room photo',{exact:true}).setInputFiles({name:'synthetic-public.png',mimeType:'image/png',buffer:Buffer.from(original,'base64')})
    await expect(room.getByRole('button',{name:'Upload public photo'})).toBeDisabled()
    await room.getByLabel('I have permission to publish this photo').check()
    await room.getByRole('button',{name:'Upload public photo'}).click()
    await expect(room.getByText('Public photo added',{exact:true})).toBeVisible()
    await page.goto(`/listing/${id}`)
    const image=page.getByRole('img',{name:'Public room photo'})
    await expect(image).toBeVisible()
    await expect.poll(()=>image.evaluate(i=>(i as HTMLImageElement).naturalWidth)).toBe(1200)
    const photos=await rpc('listing_photos',{p_ids:[id]})
    expect(photos.data[id]).toMatchObject({thumbnail_key:expect.any(String),detail_key:expect.any(String)})
    const url=tenant.client.storage.from(publicBucket).getPublicUrl(photos.data[id].thumbnail_key).data.publicUrl
    const thumbnail=await page.evaluate(async src=>{
      const img=new Image()
      img.src=src
      await img.decode()
      return img.naturalWidth
    },url)
    expect(thumbnail).toBe(480)
    await page.goto('/requests')
    await room.getByRole('button',{name:'Withdraw photo',exact:true}).click()
    await expect(room.getByText('Public photo withdrawn',{exact:true})).toBeVisible()
    await page.goto(`/listing/${id}`)
    await expect(image).toHaveCount(0)
  } finally {
    await rpc('manage_room',{p_listing:id,p_action:'unpublish'},jwt(tenant))
    await media(jwt(tenant),id)
  }
})
