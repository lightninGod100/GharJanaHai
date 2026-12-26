import { bearer, clients, cors, isRecord, json, keyPattern, payload, uuidPattern, type ImportSettings, type ObjectRef } from './import-gateway.ts'
import { compressedImage, extractProvider, validObjectSize } from './extract-provider.ts'

function outcome(state:string,result?:unknown) {
  const status:Record<string,number> = {
    completed:200, not_found:404, busy:409, reserved:409, dispatching:409, capped:429,
    ambiguous:504, confirmed_failure:502, unusable:422, preflight_failed:422, disabled:503,
  }
  return json({status:state,...(state==='completed' && {result})},status[state] ?? 503)
}

export function createAttachmentHandler(config:ImportSettings) {
  const db=clients(config)
  return async (request:Request) => {
    if (request.method==='OPTIONS') return new Response(null,{status:204,headers:cors})
    if (request.method!=='POST') return json({error:'Method not allowed'},405)
    const jwt=bearer(request)
    if (!jwt) return json({error:'Sign in required'},401)
    const input=await payload(request)
    if (!input || typeof input.key!=='string' || !keyPattern.test(input.key))
      return json({error:'Invalid attachment request'},400)
    try {
      if (!await db.actor(jwt)) return json({error:'Sign in required'},401)
      const ref=await db.authorize(input.key,jwt)
      if (!ref) return json({error:'Attachment unavailable'},404)
      const response=await db.object(ref)
      if (!response.ok || !validObjectSize(response)) return json({error:'Attachment unavailable'},404)
      return new Response(response.body,{headers:{...cors,'Content-Type':ref.mime,'X-Content-Type-Options':'nosniff'}})
    } catch {
      return json({error:'Could not retrieve attachment'},503)
    }
  }
}

export function createExtractHandler(config:ImportSettings) {
  const db=clients(config)
  return async (request:Request) => {
    if (request.method==='OPTIONS') return new Response(null,{status:204,headers:cors})
    if (request.method!=='POST') return json({error:'Method not allowed'},405)
    const jwt=bearer(request)
    if (!jwt) return json({error:'Sign in required'},401)
    const input=await payload(request)
    if (!input || typeof input.draft_id!=='string' || !uuidPattern.test(input.draft_id) ||
      typeof input.idempotency_key!=='string' || !uuidPattern.test(input.idempotency_key))
      return json({error:'Invalid import request'},400)

    try {
      const actor=await db.actor(jwt)
      if (!actor) return json({error:'Sign in required'},401)
      const args={p_owner:actor,p_draft:input.draft_id,p_key:input.idempotency_key}
      const reservation=await db.rpc('reserve_extract',args)
      if (!isRecord(reservation) || typeof reservation.state!=='string') return outcome('disabled')
      if (reservation.state!=='acquired') return outcome(reservation.state,reservation.result)
      if (typeof reservation.lease!=='string') return outcome('disabled')
      const claimed={...args,p_lease:reservation.lease}
      async function settle(state:string,result?:unknown,usage?:unknown) {
        const saved=await db.rpc('settle_extract',{...claimed,p_state:state,p_result:result ?? null,p_usage:usage ?? null})
        return outcome(typeof saved==='string' ? saved : 'disabled',result)
      }

      const text=typeof reservation.text==='string' ? reservation.text.trim() : ''
      let image:{bytes:Uint8Array;mime:ObjectRef['mime']}|undefined
      if (reservation.input_kind!=='paste') {
        if (typeof reservation.attachment_key!=='string' || !keyPattern.test(reservation.attachment_key))
          return await settle('preflight_failed')
        const ref=await db.authorize(reservation.attachment_key,jwt)
        if (!ref) return await settle('preflight_failed')
        const response=await db.object(ref)
        if (!response.ok || !validObjectSize(response)) return await settle('preflight_failed')
        const bytes=new Uint8Array(await response.arrayBuffer())
        if (!compressedImage(bytes,ref.mime)) return await settle('preflight_failed')
        image={bytes,mime:ref.mime}
      } else if (!text) return await settle('preflight_failed')

      if (!(image ? config.openAIKey : config.openCodeKey || config.openAIKey)) {
        await settle('preflight_failed')
        return outcome('disabled')
      }
      const dispatch=await db.rpc('dispatch_extract',claimed)
      if (dispatch!=='dispatching') return outcome(typeof dispatch==='string' ? dispatch : 'disabled')
      const result=await extractProvider(config,text,image)
      if (result.state==='completed') {
        let candidates:unknown=[]
        if (typeof result.result.locality==='string') {
          try {
            candidates=await db.rpc('import_place_candidates',{
              p_city:result.result.city,p_locality:result.result.locality,
            },jwt)
          } catch {
            // Leave the pin unset when the local place matcher is unavailable.
          }
        }
        return await settle(result.state,{...result.result,location_candidates:Array.isArray(candidates) ? candidates : []},result.usage)
      }
      return await settle(result.state,null,'usage' in result ? result.usage : null)
    } catch {
      return outcome('disabled')
    }
  }
}
