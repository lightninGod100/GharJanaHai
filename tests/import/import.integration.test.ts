import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { auth, bucket, cleanObjects, edge, metric, reviewed, rpc, sampleJPEG, testService } from './fixtures'

let owner: Awaited<ReturnType<typeof auth>>
let other: Awaited<ReturnType<typeof auth>>
const objects:string[]=[]
beforeAll(async () => {
  ;[owner, other] = await Promise.all([auth('OWNER'),auth('OTHER')])
  expect(owner.session.user.id).not.toBe(other.session.user.id)
  const health = await rpc('list_hunt',{},owner.session.access_token)
  expect(health.status,'live owned tracker health prerequisite').toBe(200)
  expect(Array.isArray(health.data)).toBe(true)
},30_000)
afterAll(async () => { if (owner) await cleanObjects(owner.session.user.id,objects) })

async function draft(input_kind: 'paste'|'screenshot'|'board', text?:string, jwt=owner.session.access_token) {
  const value=await rpc('save_import',{p_data:{input_kind,...(text && {text}),create_key:randomUUID()}},jwt)
  expect(value.status,`save_import: ${value.data?.code ?? 'success'}`).toBe(200)
  expect(value.data.id).toEqual(expect.any(String))
  return value.data.id as string
}

it('S4-02 keeps the draft and permits manual save after confirmed provider failure and ambiguous timeout',async () => {
  for (const [text,status] of [['S4_PROVIDER_ERROR',502],['S4_PROVIDER_TIMEOUT',504]] as const) {
    const id=await draft('paste',text)
    const key=randomUUID()
    const local = await edge('extract',{draft_id:id,idempotency_key:key},owner.session.access_token)
    expect(local.status).toBe(status)
    const replay = await edge('extract',{draft_id:id,idempotency_key:key},owner.session.access_token)
    expect(replay.status).toBe(status)
    const stored=await rpc('get_import',{p_id:id},owner.session.access_token)
    expect(stored.status).toBe(200)
    expect(stored.data.text).toBe(text)
    const fromOther=await rpc('get_import',{p_id:id},other.session.access_token)
    expect(fromOther.data).toBeNull()
    const saved=await rpc('finish_import',{p_draft:id,p_review:{...reviewed,title:`Reviewed ${id}`}},owner.session.access_token)
    expect(saved.status).toBe(200)
    const read=await rpc('get_hunt',{p_id:saved.data.id},owner.session.access_token)
    expect(read.data).toMatchObject({ title:`Reviewed ${id}`, point:reviewed.point,source_ref:null })
  }
},55_000)

it('S4-03 serializes same-key extraction, rejects a foreign draft and keeps a newer manual edit',async () => {
  const id=await draft('paste','S4_DELAYED synthetic listing')
  const key=randomUUID()
  const forbidden=await edge('extract',{draft_id:id,idempotency_key:randomUUID()},other.session.access_token)
  expect(forbidden.status).toBe(404)
  const call=edge('extract',{draft_id:id,idempotency_key:key},owner.session.access_token)
  // The test broker only signals the arrival of an actual provider fetch.
  await expect.poll(async () => {
    const state=await rpc('get_import',{p_id:id},owner.session.access_token)
    return state.data.status
  }).toBe('dispatching')
  const replay=await edge('extract',{draft_id:id,idempotency_key:key},owner.session.access_token)
  expect([200,409]).toContain(replay.status)
  const update=await rpc('save_import',{p_data:{id,review:{...reviewed,title:'Newer manual title'}}},owner.session.access_token)
  expect(update.status).toBe(200)
  expect((await call).ok).toBe(true)
  const after=await rpc('get_import',{p_id:id},owner.session.access_token)
  expect(after.data.review.title).toBe('Newer manual title')
},35_000)

it('S4-04 denies raw object reads and permits only a live owner through canonical attachment handler',async () => {
  const id=await draft('screenshot')
  const r=await rpc('reserve_attachment',{p_draft:id,p_mime:'image/jpeg'},owner.session.access_token)
  expect(r.status).toBe(200)
  const key=r.data.key as string
  objects.push(key)
  const storage=owner.client.storage.from(bucket)
  const upload=await storage.upload(key,sampleJPEG,{contentType:'image/jpeg',upsert:false})
  expect(upload.error).toBeNull()
  expect((await storage.download(key)).error).toBeTruthy()
  expect((await storage.createSignedUrl(key,60)).error).toBeTruthy()
  expect((await other.client.storage.from(bucket).download(key)).error).toBeTruthy()
  const curator=await auth('CURATOR')
  const initialMetric=await metric(key)
  for (const jwt of [other.session.access_token,curator.session.access_token,undefined]) {
    const access=await edge('attachment',{key},jwt)
    expect([401,404]).toContain(access.status)
  }
  const live=await edge('attachment',{key},owner.session.access_token)
  expect(live.status).toBe(200)
  expect(live.headers.get('cache-control')).toContain('no-store')
  expect(new Uint8Array(await live.arrayBuffer())).toEqual(sampleJPEG)
  expect(await metric(key)).toEqual({authorized:initialMetric.authorized+1,fetched:initialMetric.fetched+1})
  expect((await rpc('delete_attachment',{p_key:key},owner.session.access_token)).status).toBe(200)
  expect((await edge('attachment',{key},owner.session.access_token)).status).toBe(404)
  expect(await metric(key)).toEqual({authorized:initialMetric.authorized+1,fetched:initialMetric.fetched+1})
},30_000)

it('S4-02 and S4-03 cap concurrent genuine reservations and preserve manual saving at the limit',async()=>{
  const quota=await auth('QUOTA')
  const actor=quota.session.user.id
  const jwt=quota.session.access_token
  const admin=testService()
  const reserved=await Promise.all(Array.from({length:12},async (_,index)=>{
    const id=await draft('paste',`Synthetic quota lead ${index}`,jwt)
    const key=randomUUID()
    const args={p_owner:actor,p_draft:id,p_key:key}
    const result=await admin.rpc('reserve_extract',args)
    expect(result.error?.code).toBeUndefined()
    expect(result.data.state).toBe('acquired')
    return {id,key,args:{...args,p_lease:result.data.lease}}
  }))
  try {
    const statuses=await Promise.all(reserved.map(async fixture=>{
      const dispatch=await admin.rpc('dispatch_extract',fixture.args)
      expect(dispatch.error?.code).toBeUndefined()
      return dispatch.data as string
    }))
    expect(statuses.filter(state=>state==='dispatching')).toHaveLength(10)
    expect(statuses.filter(state=>state==='capped')).toHaveLength(2)
    const hidden=reserved[statuses.indexOf('capped')]!
    expect((await edge('extract',{draft_id:hidden.id,idempotency_key:hidden.key},jwt)).status).toBe(429)
    const persisted=await rpc('get_import',{p_id:hidden.id},jwt)
    expect(persisted.data.text).toContain('Synthetic quota lead')
    const saved=await rpc('finish_import',{p_draft:hidden.id,p_review:reviewed},jwt)
    expect(saved.status).toBe(200)
    expect((await rpc('get_hunt',{p_id:saved.data.id},jwt)).data.title).toBe(reviewed.title)
  } finally {
    // Release only the artificial charges created by this test, without touching real provider attempts.
    await Promise.all(reserved.map(async fixture=>{
      const result=await admin.rpc('settle_extract',{...fixture.args,p_state:'confirmed_failure'})
      if (result.error) throw Error('Synthetic attempt cleanup failed')
    }))
  }
},45_000)

it('S4-05 bucket rejects invalid size, wrong MIME and unreserved writes then sends verified inline image',async () => {
  const id=await draft('board')
  const value=await rpc('reserve_attachment',{p_draft:id,p_mime:'image/jpeg'},owner.session.access_token)
  expect(value.status).toBe(200)
  const key=value.data.key as string
  objects.push(key)
  const storage=owner.client.storage.from(bucket)
  expect((await storage.upload(key,new Uint8Array(400_001),{contentType:'image/jpeg'})).error).toBeTruthy()
  expect((await storage.upload(key,new Uint8Array([1,2]),{contentType:'text/plain'})).error).toBeTruthy()
  expect((await storage.upload(key.replace(/[^/]+$/,`${randomUUID()}.jpg`),sampleJPEG,{contentType:'image/jpeg'})).error).toBeTruthy()
  expect((await storage.upload(key,sampleJPEG,{contentType:'image/jpeg'})).error).toBeNull()
  expect((await storage.upload(key,sampleJPEG,{contentType:'image/jpeg',upsert:true})).error).toBeTruthy()
  const result=await edge('extract',{draft_id:id,idempotency_key:randomUUID()},owner.session.access_token)
  expect(result.status).toBe(200)
  // Runner rejects calls unless the provider boundary uses strict JSON output, store:false and an inline image.
  expect((await result.json()).status).toBe('completed')
  const stored=await rpc('get_import',{p_id:id},owner.session.access_token)
  expect(stored.data.review).toMatchObject({phone:'9876543210',location_candidates:[{name:'Kharadi',precision:'approx_area'}]})

  const mismatch=await draft('screenshot')
  const mismatchRef=await rpc('reserve_attachment',{p_draft:mismatch,p_mime:'image/webp'},owner.session.access_token)
  expect(mismatchRef.status).toBe(200)
  objects.push(mismatchRef.data.key)
  expect((await storage.upload(mismatchRef.data.key,sampleJPEG,{contentType:'image/webp'})).error).toBeNull()
  const rejected=await edge('extract',{draft_id:mismatch,idempotency_key:randomUUID()},owner.session.access_token)
  expect(rejected.status).toBe(422)
  expect((await rejected.json()).status).toBe('preflight_failed')
},30_000)
