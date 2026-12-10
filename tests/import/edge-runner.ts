import { createAttachmentHandler, createExtractHandler } from '../../supabase/functions/_shared/import-handlers.ts'
import { createTenantMedia } from '../../supabase/functions/_shared/tenant-media.ts'

const url = 'https://cbrdkbgfgrricmimeaed.supabase.co'
if (Deno.env.get('VITE_SUPABASE_URL')?.replace(/\/$/,'') !== url) throw new Error('Verified Dev required')
const publishableKey=Deno.env.get('VITE_SUPABASE_PUBLISHABLE_KEY')
const serviceKey=Deno.env.get('S4_SERVICE_ROLE_KEY')
if (!publishableKey || !serviceKey) throw new Error('Missing isolated test keys')

const measures=new Map<string,{authorized:number;fetched:number}>()
function measured(key:string) {
  const data=measures.get(key) ?? {authorized:0,fetched:0}
  measures.set(key,data)
  return data
}

function controlledBackend() {
  let authorized: string | null = null
  return (async (input: Parameters<typeof fetch>[0],opts?:RequestInit) => {
    const requestUrl=String(input)
    if (!requestUrl.startsWith(url+'/')) throw new Error('Backend must target verified Dev')
    if (requestUrl.endsWith('/rpc/authorize_attachment')) {
      const response=await fetch(input,opts)
      if (response.ok) {
        const result=await response.clone().json()
        if (typeof result?.key==='string') {
          authorized=result.key
          measured(result.key).authorized++
        }
      }
      return response
    }
    if (requestUrl.includes('/storage/v1/object/authenticated/')) {
      const key=decodeURIComponent(requestUrl.split('/hunt-source-private/')[1] ?? '')
      if (key!==authorized) throw new Error('Attempted privileged fetch without canonical authorization')
      measured(key).fetched++
    }
    return fetch(input,opts)
  }) as typeof fetch
}

const providerFetch=(async (input:Parameters<typeof fetch>[0],opts?:RequestInit) => {
  if (input!=='https://api.openai.com/v1/responses' || typeof opts?.body!=='string') throw new Error('Unexpected provider request')
  const request=JSON.parse(opts.body)
  const content=request.input?.[0]?.content
  if (request.store!==false || request.model!=='gpt-4.1-mini' || request.text?.format?.strict!==true ||
    !Array.isArray(content) || opts.method!=='POST') throw new Error('Provider privacy contract failed')
  const image=content.find((part)=>part.type==='input_image')
  const text=String(content.find((part)=>part.type==='input_text')?.text ?? '')
  if (image && (!/^data:image\/(webp|jpeg);base64,/.test(image.image_url) ||
      atob(image.image_url.split(',')[1]).length>400000))
    throw new Error('Unexpected non-inline or oversized provider image')
  if (!text && !image) throw new Error('Expected source input')
  if (text.includes('S4_PROVIDER_ERROR')) return Response.json({error:'synthetic provider failure'},{status:503})
  if (text.includes('S4_PROVIDER_TIMEOUT')) throw new DOMException('Synthetic timeout','TimeoutError')
  if (text.includes('S4_DELAYED')) await new Promise((resolve)=>setTimeout(resolve,3500))
  const tenant=text.includes('Synthetic S5')
  const tenantCharges=tenant ? [
    {type:'rent',amount_inr:12000,state:'amount',due:'monthly',multiplier_months:null,multiplier_basis:null,first_payment_at_signing:true},
    {type:'deposit',amount_inr:24000,state:'amount',due:'signing',multiplier_months:null,multiplier_basis:null,first_payment_at_signing:null},
    {type:'setup',amount_inr:1000,state:'amount',due:'signing',multiplier_months:null,multiplier_basis:null,first_payment_at_signing:null},
  ] : []
  return Response.json({
    status:'completed',
    output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({
      title:'Synthetic extracted room',post_intent:'rent_offer',category:'room',city:'Pune',locality:'Kharadi',
      society:null,phone:'9876543210',rent_basis:tenant ? 'room' : 'flat',charges:tenantCharges,
      supporting_snippets:['Demo rent 12000'],uncertainty:[],charge_evidence:[],
      household:{diet:null,gender:null,furnishing:null,vibe:null,no_smoking:null,no_alcohol:null,attached_washroom:null},
    })}]}],
    usage:{input_tokens:80,output_tokens:60},
  })
}) as typeof fetch

Deno.serve({hostname:'127.0.0.1',port:4184}, (request) => {
  const path=new URL(request.url)
  const settings={url,publishableKey,serviceKey,openAIKey:'synthetic-only',providerFetch,backendFetch:controlledBackend()}
  if (path.pathname==='/health') return Response.json({ok:true})
  if (path.pathname==='/metrics') return Response.json(measured(path.searchParams.get('key') ?? ''))
  if (path.pathname==='/extract') return createExtractHandler(settings)(request)
  if (path.pathname==='/attachment') return createAttachmentHandler(settings)(request)
  if (path.pathname==='/tenant-media') return createTenantMedia(settings)(request)
  return new Response(null,{status:404})
})
