import { createHash,randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { auth,bucket,cleanObjects,rpc,sampleJPEG } from '../import/fixtures'
import { reviewedRoom } from '../connect/fixtures'
import { place } from '../commute/fixtures'

let hunter:Awaited<ReturnType<typeof auth>>
let reviewer:Awaited<ReturnType<typeof auth>>
let other:Awaited<ReturnType<typeof auth>>
const images:string[]=[]
const curatorImages:string[]=[]
const published:string[]=[]
const token=(account:typeof hunter)=>account.session.access_token
const specific='https://www.reddit.com/r/pune/comments/ab12/synthetic_listing/'
const confirmation=new Date().toISOString().slice(0,10)
const approved={kind:'source_url',url:specific,verified:true,access:'Open post',confirmed_on:confirmation}
const privateNote='S6 synthetic private-only note'
const pgFixture={kind:'place',id:'ef516c8e-7fa1-b291-20e1-e103a9d3014b'}
const generalLocality=createHash('md5').update('pune:default-locality').digest('hex')
const title=()=>`Synthetic S6 ${randomUUID()}`
const preview=(name=title())=>{
  const {contact, ...fields}=reviewedRoom().p_review
  void contact
  return {...fields,title:name,category:'room',rent_basis:'room'}
}
const detail=(id:string,kind='vacancy')=>rpc('listing_detail',{p_ref:{kind,id}})
const review=(id:string,decision:string,evidence:object,account=reviewer)=>
  rpc('review_share',{p_request:id,p_action:decision,p_evidence:evidence},token(account))

beforeAll(async()=>{
  ;[hunter,reviewer,other]=await Promise.all([auth('OWNER'),auth('CURATOR'),auth('OTHER')])
  expect((await rpc('list_hunt',{},token(hunter))).status,'real private tracker prerequisite').toBe(200)
  expect((await detail(place.id,'place')).data,'real catalog prerequisite').toMatchObject(place)
},30_000)
afterAll(async()=>{
  if (hunter) await cleanObjects(hunter.session.user.id,images)
  if (reviewer) await cleanObjects(reviewer.session.user.id,curatorImages)
  if (reviewer) for(const id of published) await rpc('curator_listing_action',{p_listing:id,p_action:'withdraw'},token(reviewer))
},30_000)

async function draft(kind:'paste'|'screenshot',account=reviewer) {
  const result=await rpc('save_import',{p_data:{create_key:randomUUID(),input_kind:kind,
    text:kind==='paste'?'Synthetic broker asks for an advance fee before a viewing.':''}},token(account))
  expect(result.status).toBe(200)
  return result.data.id as string
}

async function intake(id:string,fields:object) {
  const response=await rpc('submit_intake',{p_key:randomUUID(),p_draft:id,p_preview:fields},token(reviewer))
  expect(response.status,`submit_intake ${response.data?.code ?? 'success'}`).toBe(200)
  return response.data.id as string
}

it('S6-01 retains saved attributed PG identity while an approved vacancy replaces the place and later withdraws',async()=>{
  const before=await detail(pgFixture.id,'place')
  expect(before.data).toMatchObject(pgFixture)
  const saved=await rpc('save_listing',{p_ref:pgFixture},token(hunter))
  expect(saved.status).toBe(200)
  const fields={...preview(),category:'pg',rent_basis:'bed',property_id:pgFixture.id,
    locality_id:generalLocality,point:[74.06,18.71]}
  const id=await intake(await draft('paste'),fields)
  const publishedRoom=await review(id,'approve',approved)
  expect(publishedRoom.status).toBe(200)
  published.push(publishedRoom.data.listing_id)
  expect((await detail(pgFixture.id,'place')).data).toBeNull()
  expect((await detail(publishedRoom.data.listing_id)).data).toMatchObject({kind:'vacancy',category:'pg'})
  const withdrawn=await rpc('curator_listing_action',{p_listing:publishedRoom.data.listing_id,p_action:'withdraw'},token(reviewer))
  expect(withdrawn.status).toBe(200)
  expect((await detail(pgFixture.id,'place')).data).toMatchObject(pgFixture)
  expect((await rpc('get_hunt',{p_id:saved.data.id},token(hunter))).data.source_ref).toEqual(pgFixture)
})

it('S6-02 keeps intake provenance/duplicates private and rejects unusable or unverified contact paths',async()=>{
  const missing=await rpc('list_curation',{},token(hunter))
  expect([403,404]).toContain(missing.status)
  const pid=await intake(await draft('paste'),{...preview('Kharadi room'),source_url:specific})
  const screenshot=await draft('screenshot')
  const reservation=await rpc('reserve_attachment',{p_draft:screenshot,p_mime:'image/jpeg'},token(reviewer))
  expect(reservation.status).toBe(200)
  curatorImages.push(reservation.data.key)
  expect((await reviewer.client.storage.from(bucket).upload(reservation.data.key,sampleJPEG,{contentType:'image/jpeg'})).error).toBeNull()
  const image=await intake(screenshot,{...preview(),source_url:specific,broker_hint:true})
  const queue=await rpc('list_curation',{},token(reviewer))
  expect(queue.status).toBe(200)
  expect(queue.data.find((r:{id:string})=>r.id===pid)).toMatchObject({
    preview:{title:'Kharadi room'},flags:expect.arrayContaining(['broker','scam']),
    duplicates:expect.arrayContaining([expect.objectContaining({id:'10000000-0000-4000-8000-000000000001'})]),
  })
  expect(queue.data.find((r:{id:string})=>r.id===image)).toMatchObject({input_kind:'screenshot',state:'pending'})
  for(const entry of [
    {...approved,url:'https://www.facebook.com/groups/pune/'},
    {...approved,verified:false},
    {kind:'poster_permission',channel:'telegram',handle:'unverified',confirmed_on:confirmation},
  ]) expect((await review(pid,'approve',entry)).status).toBe(400)
  const released=await review(pid,'approve',approved)
  expect(released.status).toBe(200)
  published.push(released.data.listing_id)
  expect((await detail(released.data.listing_id)).data).toMatchObject({contact_kind:'source_url',source_url:specific})
  expect((await review(pid,'revoke',{})).status).toBe(200)
  expect((await detail(released.data.listing_id)).data).toBeNull()
},30_000)

it('S6-03 sharing is explicit, private media never becomes visible, and permissioned contact is gated',async()=>{
  const source=await draft('screenshot',hunter)
  const reservation=await rpc('reserve_attachment',{p_draft:source,p_mime:'image/jpeg'},token(hunter))
  expect(reservation.status).toBe(200)
  const key=reservation.data.key as string
  images.push(key)
  expect((await hunter.client.storage.from(bucket).upload(key,sampleJPEG,{contentType:'image/jpeg'})).error).toBeNull()
  const fields=preview()
  const saved=await rpc('finish_import',{p_draft:source,p_review:{
    title:fields.title,city:'Pune',category:'room',point:fields.point,rent_basis:'room',charges:fields.charges,
    status:'shortlisted',notes:privateNote,visit_date:null,
  }},token(hunter))
  expect(saved.status).toBe(200)
  const base={p_key:randomUUID(),p_lead:saved.data.id,p_preview:fields,p_consent:true,p_reviewer_contact:null}
  const denied=await rpc('submit_share',{...base,p_consent:false},token(hunter))
  expect(denied.status).toBe(400)
  const first=await rpc('submit_share',base,token(hunter))
  expect(first.status,`submit_share ${first.data?.code ?? 'success'}`).toBe(200)
  expect(first.data.state).toBe('private')
  const contact='s6-private-review-contact'
  const share={...base,p_key:randomUUID(),p_reviewer_contact:contact}
  const repeated=await Promise.all([rpc('submit_share',share,token(hunter)),rpc('submit_share',share,token(hunter))])
  for(const result of repeated) expect(result.status).toBe(200)
  expect(repeated[0]!.data).toEqual(repeated[1]!.data)
  const id=repeated[0]!.data.id
  expect(repeated[0]!.data.state).toBe('pending')
  expect((await rpc('authorize_attachment',{p_key:key},token(reviewer))).data).toBeNull()
  expect((await reviewer.client.storage.from(bucket).download(key)).error).toBeTruthy()
  expect((await reviewer.client.storage.from(bucket).createSignedUrl(key,60)).error).toBeTruthy()
  const queue=await rpc('list_curation',{},token(reviewer))
  const item=queue.data.find((r:{id:string})=>r.id===id)
  expect(item.reviewer_contact).toBe(contact)
  expect(JSON.stringify(item)).not.toContain(privateNote)
  expect(JSON.stringify(item)).not.toContain(key)
  const released=await review(id,'approve',{kind:'poster_permission',channel:'telegram',handle:contact,
    permission:'Synthetic documented poster permission',confirmed_on:confirmation})
  expect(released.status).toBe(200)
  published.push(released.data.listing_id)
  const result=await detail(released.data.listing_id)
  expect(result.data.contact_kind).toBe('poster_permission')
  expect(JSON.stringify(result.data)).not.toMatch(/private-only|private-review-contact|attachment_key/)
  expect([401,403]).toContain((await rpc('reveal_contact',{p_listing:released.data.listing_id})).status)
  expect((await rpc('reveal_contact',{p_listing:released.data.listing_id},token(other))).data)
    .toMatchObject({channel:'telegram',handle:contact})
  expect((await review(id,'revoke',{})).status).toBe(200)
  expect((await rpc('reveal_contact',{p_listing:released.data.listing_id},token(other))).status).toBe(404)
},40_000)

it('S6-04 bump does not extend expiry and claim cannot transfer ownership',async()=>{
  const request=await intake(await draft('paste'),preview())
  const approvedRoom=await review(request,'approve',{...approved,url:'https://www.reddit.com/r/pune/comments/ab13/synthetic_listing/'})
  expect(approvedRoom.status).toBe(200)
  const id=approvedRoom.data.listing_id
  published.push(id)
  const bump=await rpc('curator_listing_action',{p_listing:id,p_action:'bump'},token(reviewer))
  expect(bump.data.expires_at).toBe(approvedRoom.data.expires_at)
  expect(bump.data.bumped_at).not.toBeNull()
  const renewed=await rpc('curator_listing_action',{p_listing:id,p_action:'reconfirm'},token(reviewer))
  expect(Date.parse(renewed.data.expires_at)-Date.parse(renewed.data.last_confirmed_at)).toBe(30*86400000)
  for(const kind of ['claim','taken','remove']) {
    const report=await rpc('report_listing',{p_listing:id,p_kind:kind,p_reason:'Synthetic review request'},token(other))
    expect(report.status).toBe(200)
    expect([403,404]).toContain((await rpc('resolve_report',{p_report:report.data.id,p_action:'remove'},token(other))).status)
    const decision=await rpc('resolve_report',{p_report:report.data.id,p_action:kind==='remove'?'remove':'dismiss'},token(reviewer))
    expect(decision.status).toBe(200)
  }
  expect((await detail(id)).data).toBeNull()
})
