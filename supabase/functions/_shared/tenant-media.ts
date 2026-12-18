import { bearer, clients, cors, isRecord, json, payload, uuidPattern, type ImportSettings } from './import-gateway.ts'
import { compressedImage } from './extract-provider.ts'
import { moderateImage } from './photo-guard.ts'

const maxRequestBytes=820_000
const bucket='tenant-listing-photos'
const suffix=/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/(?:thumb|detail)-[0-9a-f]{64}\.(?:jpg|webp)$/i

function isKey(id:string,value:unknown):value is string {
  return typeof value==='string' && suffix.test(value) && value.startsWith(id+'/')
}

async function sha(bytes:ArrayBuffer) {
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),part=>part.toString(16).padStart(2,'0')).join('')
}

export function createTenantMedia(config:ImportSettings) {
  const api=clients(config)
  const backend=config.backendFetch ?? fetch
  const endpoint=`${config.url}/storage/v1/object/${bucket}`
  const headers={
    apikey:config.serviceKey,
    ...(!config.serviceKey.startsWith('sb_secret_') && {Authorization:`Bearer ${config.serviceKey}`}),
  }

  async function cleanup(listing:string,owner:string) {
    const claimed=await api.rpc('claim_room_photo_cleanup',{p_listing:listing,p_owner:owner})
    if (!isRecord(claimed) || typeof claimed.lease!=='string' || !Array.isArray(claimed.batch)) return null
    const keys:unknown[]=claimed.batch.flat()
    if (!keys.length) return 0
    if (!keys.every(key=>isKey(listing,key))) throw Error('Unexpected cleanup object key')
    let removed=false
    try {
      const response=await backend(endpoint,{
        method:'DELETE',headers:{...headers,'Content-Type':'application/json'},
        body:JSON.stringify({prefixes:keys}),signal:AbortSignal.timeout(8_000),
      })
      removed=response.ok
    } finally {
      await api.rpc('finish_room_photo_cleanup',{
        p_listing:listing,p_owner:owner,p_lease:claimed.lease,p_success:removed,
      })
    }
    if (!removed) throw Error('Photo removal will need a retry.')
    return keys.length
  }

  async function upload(input:FormData,actor:string,jwt:string) {
    const listing=input.get('listing_id')
    const position=input.get('position') ?? '0'
    if (typeof position!=='string' || !/^[0-3]$/.test(position))
      return json({error:'Invalid photo position.'},400)
    const thumb=input.get('thumbnail')
    const detail=input.get('detail')
    if (typeof listing!=='string' || !uuidPattern.test(listing) || input.get('consent')!=='true' ||
      !(thumb instanceof File) || !(detail instanceof File) || thumb.type!==detail.type ||
      (thumb.type!=='image/jpeg' && thumb.type!=='image/webp') || (detail.type!=='image/jpeg' && detail.type!=='image/webp') ||
      thumb.size>400000 || detail.size>400000)
      return json({error:'Choose two prepared images and confirm public permission.'},400)

    const t=await thumb.arrayBuffer(), d=await detail.arrayBuffer()
    if (!compressedImage(new Uint8Array(t),thumb.type,480) || !compressedImage(new Uint8Array(d),detail.type,1200))
      return json({error:'The generated image does not match the approved format or size.'},422)
    const moderation=await Promise.all([
      moderateImage(new Uint8Array(t),thumb.type,config.openAIKey ?? '',backend),
      moderateImage(new Uint8Array(d),detail.type,config.openAIKey ?? '',backend),
    ])
    if (moderation.some(result=>result.flaggedCategories.includes('moderation_unavailable')))
      return json({error:'Photo moderation unavailable'},503)
    if (moderation.some(result=>!result.safe))
      return json({error:'This photo did not pass safety checks and cannot be uploaded.'},422)
    const reservation=await api.rpc('reserve_room_photo',{
      p_listing:listing,p_thumbnail_hash:await sha(t),p_detail_hash:await sha(d),
      p_mime:thumb.type,p_consent:true,p_position:Number(position),
    },jwt)
    if (!isRecord(reservation) || typeof reservation.id!=='string' ||
      !isKey(listing,reservation.thumbnail_key) || !isKey(listing,reservation.detail_key))
      return json({error:'Listing unavailable for photos.'},404)
    if (reservation.state==='attached') return json({ok:true})
    if (reservation.acquired!==true) return json({error:'An upload is already in progress. Try again shortly.'},409)

    const variants=[[reservation.thumbnail_key,thumb],[reservation.detail_key,detail]] as const
    const outcomes=await Promise.allSettled(variants.map(([key,file])=>backend(`${endpoint}/${key}`,{
      method:'POST',headers:{...headers,'Content-Type':file.type,'Cache-Control':'max-age=300','x-upsert':'false'},
      body:file,signal:AbortSignal.timeout(10_000),
    })))
    if (!outcomes.every(result=>result.status==='fulfilled' && result.value.ok))
      return json({error:'Photo upload did not complete. Unfinished objects can be cleaned up on retry.'},502)

    const sealed=await api.rpc('seal_room_photo',{p_listing:listing,p_reservation:reservation.id,p_owner:actor,p_position:Number(position)})
    if (sealed!==true) return json({error:'Listing changed while the images were uploading.'},409)
    try { await cleanup(listing,actor) } catch { return json({ok:true,cleanup_pending:true}) }
    return json({ok:true})
  }

  return async(request:Request)=>{
    if(request.method==='OPTIONS') return new Response(null,{status:204,headers:cors})
    if(request.method!=='POST') return json({error:'Method not allowed.'},405)
    const jwt=bearer(request)
    if(!jwt) return json({error:'Sign in required.'},401)
    try {
      const actor=await api.actor(jwt)
      if (!actor) return json({error:'Sign in required.'},401)
      const bytes=Number(request.headers.get('content-length'))
      if (bytes>maxRequestBytes) return json({error:'Photo request too large.'},413)
      const multipart=request.headers.get('content-type')?.startsWith('multipart/form-data')
      if (multipart && !config.openAIKey) return json({error:'Photo moderation unavailable'},503)

      const reader=request.body?.getReader()
      const buffer=new Uint8Array(maxRequestBytes)
      let size=0
      if (reader) {
        for (;;) {
          const {done,value}=await reader.read()
          if (done) break
          if (size+value.byteLength>buffer.length) {
            await reader.cancel().catch(()=>{})
            return json({error:'Photo request too large.'},413)
          }
          buffer.set(value,size)
          size+=value.byteLength
        }
      }
      const bufferedRequest=new Request(request.url,{
        method:request.method,headers:request.headers,body:buffer.subarray(0,size),
      })
      if (multipart) return await upload(await bufferedRequest.formData(),actor,jwt)
      const input=await payload(bufferedRequest)
      if (!input || typeof input.listing_id!=='string' || !uuidPattern.test(input.listing_id) ||
        Object.keys(input).some(key=>key!=='listing_id'))
        return json({error:'Invalid cleanup request.'},400)
      const removed=await cleanup(input.listing_id,actor)
      return removed===null ? json({error:'Listing unavailable.'},404) : json({removed})
    } catch {
      return json({error:'Photo operation unavailable. Retry from My listings.'},503)
    }
  }
}
