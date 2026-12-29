import { afterAll, beforeAll, expect, it } from 'vitest'
import { createHash, randomUUID } from 'node:crypto'
import { sampleJPEG } from '../import/fixtures'
import { approveRoomPost, auth, cleanupEdge, handle, jwt, media, publicBucket, reviewedRoom, rpc } from './fixtures'

let tenant:Awaited<ReturnType<typeof auth>>
let seeker:Awaited<ReturnType<typeof auth>>
let second:Awaited<ReturnType<typeof auth>>
const created=new Set<string>()

beforeAll(async()=>{
  ;[tenant,seeker,second]=await Promise.all([auth('OWNER'),auth('OTHER'),auth('CURATOR')])
  expect(new Set([tenant.session.user.id,seeker.session.user.id,second.session.user.id]).size).toBe(3)
  expect((await rpc('list_hunt',{},jwt(tenant))).status,'real hosted tracker prerequisite').toBe(200)
},30_000)

afterAll(async()=>{
  for (const id of created) await rpc('manage_room',{p_listing:id,p_action:'unpublish'},jwt(tenant))
},30_000)

async function publish(approve = true) {
  const contract=reviewedRoom()
  const pair=await Promise.all([rpc('publish_room',contract,jwt(tenant)),rpc('publish_room',contract,jwt(tenant))])
  for (const row of pair) {
    expect(row.status,`publish_room: ${row.data?.code ?? 'success'}`).toBe(200)
    if (row.data.id) created.add(row.data.id)
  }
  expect(pair[0]!.data).toEqual(pair[1]!.data)
  const id = pair[0]!.data.id as string
  if (approve) expect((await approveRoomPost(id, second)).status).toBe(204)
  return id
}

async function request(id:string,user:typeof seeker) {
  const r=await rpc('request_contact',{p_listing:id},jwt(user))
  expect(r.status).toBe(200)
  return r.data.id as string
}

async function decide(id:string,decision:'accepted'|'declined',user=tenant) {
  return rpc('decide_contact',{p_request:id,p_decision:decision},jwt(user))
}

it('S5-02 owner decides once and only the accepted seeker sees the private handle',async()=>{
  const id=await publish()
  const details=await rpc('listing_detail',{p_ref:{kind:'vacancy',id}})
  expect(details.status).toBe(200)
  expect(details.data).toMatchObject({contact_kind:'tenant_request',point:[74.06,18.71]})
  expect(details.data.charges).toContainEqual(expect.objectContaining({type:'brokerage',state:'zero'}))
  expect(JSON.stringify(details.data)).not.toContain(handle)
  const [joined,replayed]=await Promise.all([request(id,seeker),request(id,seeker)])
  expect(joined).toBe(replayed)
  const declined=await request(id,second)
  expect(declined).not.toBe(joined)
  expect([403,404]).toContain((await decide(joined,'accepted',second)).status)
  expect((await decide(joined,'accepted')).status).toBe(200)
  expect((await decide(declined,'declined')).status).toBe(200)
  expect(await request(id,second)).toBe(declined)
  for(const token of [undefined,jwt(second),jwt(tenant)]) {
    const forbidden=await rpc('reveal_contact',{p_listing:id},token)
    expect([401,403,404]).toContain(forbidden.status)
    expect(JSON.stringify(forbidden.data)).not.toContain(handle)
  }
  const revealed=await rpc('reveal_contact',{p_listing:id},jwt(seeker))
  expect(revealed.data).toMatchObject({channel:'telegram',handle})
},35_000)

it('S5-03 limits a seeker to ten unique paths, permits audited replay, and revokes on takedown',async()=>{
  const quota=await auth('QUOTA')
  const live=await Promise.all(Array.from({length:11},()=>publish()))
  await Promise.all(live.map(async id=>expect((await decide(await request(id,quota),'accepted')).status).toBe(200)))
  const reveal=(id:string)=>rpc('reveal_contact',{p_listing:id},jwt(quota))
  for(const id of live.slice(0,9)) expect((await reveal(id)).status).toBe(200)
  const [left,right]=await Promise.all(live.slice(9).map(reveal))
  expect([left!.status,right!.status].sort()).toEqual([200,429])
  const replay=await reveal(live[0]!)
  expect(replay.data).toMatchObject({channel:'telegram',handle})
  expect([403,404]).toContain((await rpc('manage_room',{p_listing:live[0],p_action:'taken'},jwt(quota))).status)
  const reconfirm=await rpc('manage_room',{p_listing:live[0],p_action:'reconfirm'},jwt(tenant))
  expect(reconfirm.status).toBe(200)
  const window=Date.parse(reconfirm.data.expires_at)-Date.parse(reconfirm.data.last_confirmed_at)
  expect(window).toBe(30*24*60*60*1000)
  expect((await rpc('manage_room',{p_listing:live[0],p_action:'taken'},jwt(tenant))).status).toBe(200)
  expect((await rpc('listing_detail',{p_ref:{kind:'vacancy',id:live[0]}})).data).toBeNull()
  expect([403,404]).toContain((await reveal(live[0]!)).status)
},80_000)

it('S5-04 publishes only consented photo variants and removes authorized keys after withdrawal',async()=>{
  const id=await publish(false)
  const hash=createHash('sha256').update(sampleJPEG).digest('hex')
  const args={p_listing:id,p_thumbnail_hash:hash,p_detail_hash:hash,p_mime:'image/jpeg'}
  const no=await rpc('reserve_room_photo',{...args,p_consent:false},jwt(tenant))
  expect([400,403]).toContain(no.status)
  const foreign=await rpc('reserve_room_photo',{...args,p_consent:true},jwt(seeker))
  expect([403,404]).toContain(foreign.status)
  const storage=tenant.client.storage.from(publicBucket)
  const direct=await storage.upload(`${id}/${randomUUID()}/thumb-${hash}.jpg`,sampleJPEG,{contentType:'image/jpeg',cacheControl:'300'})
  expect(direct.error).toBeTruthy()
  const forged=await fetch(`${cleanupEdge}/tenant-media`,{
    method:'POST',headers:{Authorization:`Bearer ${jwt(tenant)}`,'Content-Type':'application/json'},
    body:JSON.stringify({listing_id:id,private_attachment_key:'hunt-source-private/synthetic.jpg'}),
  })
  expect(forged.status).toBe(400)
  const body=new FormData()
  body.set('listing_id',id)
  body.set('consent','true')
  const image=new Blob([new Uint8Array(sampleJPEG).buffer],{type:'image/jpeg'})
  body.set('thumbnail',image,'thumbnail.jpg')
  body.set('detail',image,'detail.jpg')
  const upload=()=>fetch(`${cleanupEdge}/tenant-media`,{
    method:'POST',headers:{Authorization:`Bearer ${jwt(tenant)}`},body,
  })
  expect((await upload()).status).toBe(200)
  for (const position of [3,1,2]) {
    body.set('position',String(position))
    expect((await upload()).status).toBe(200)
  }
  body.set('position','4')
  expect((await upload()).status).toBe(400)
  expect((await rpc('listing_photos',{p_ids:[id]})).data).toEqual({})
  expect((await approveRoomPost(id, second)).status).toBe(204)
  const visible=await rpc('listing_photos',{p_ids:[id]})
  const photos=visible.data[id]
  expect(photos).toMatchObject({thumbnail_key:expect.stringContaining(hash),detail_key:expect.stringContaining(hash)})
  expect(photos.gallery.map((photo:{position:number})=>photo.position)).toEqual([0,1,2,3])
  expect(photos.gallery[0]).toMatchObject({thumbnail_key:photos.thumbnail_key,detail_key:photos.detail_key})
  const keys=photos.gallery.flatMap((photo:{thumbnail_key:string;detail_key:string})=>[photo.thumbnail_key,photo.detail_key])
  expect(new Set(keys).size).toBe(8)
  expect(JSON.stringify(photos)).not.toContain('hunt-source-private')
  const probe=storage.getPublicUrl(photos.detail_key).data.publicUrl
  const file=await fetch(probe,{cache:'no-store'})
  expect(file.status).toBe(200)
  expect(file.headers.get('cache-control')).toMatch(/max-age=300/)
  expect((await rpc('withdraw_room_photo',{p_listing:id},jwt(tenant))).status).toBe(200)
  expect((await rpc('listing_photos',{p_ids:[id]})).data[id]).toBeUndefined()
  const cleanup=await media(jwt(tenant),id)
  expect(cleanup.status).toBe(200)
  expect((await cleanup.json()).removed).toBe(8)
  for(const key of keys) {
    const fresh=storage.getPublicUrl(key).data.publicUrl
    expect((await fetch(`${fresh}?cleanup-check=${Date.now()}`,{cache:'no-store'})).ok).toBe(false)
  }
},80_000)
