import { supabase } from '../supabase'
import type { HuntFields } from '../hunt/data'
import type { Charge } from '../domain/costs'

export type InputKind='paste'|'screenshot'|'board'
export type Review=Partial<HuntFields> & {
  locality?:string|null; society?:string|null; phone?:string|null; uncertainty?:string[]; supporting_snippets?:string[];
  location_candidates?:{name:string;city:string;precision:'approx_area';point:[number,number]}[];
  household?:Record<string,string|boolean|null>;
  charge_evidence?:{charge_index:number;excerpt:string}[];
}
export type Draft={id:string;input_kind:InputKind;text:string;review:Review;status:string;revision:number;attachment_key:string|null;saved_lead_id:string|null}
export type DraftListItem=Pick<Draft,'id'|'input_kind'|'status'> & {title:string|null;saved_lead_id?:string|null}
export const sourceNames={paste:'Paste listing',screenshot:'Screenshot',board:'Street-board photo'} as const

async function rpc<T>(name:string,args:Record<string,unknown>, signal?:AbortSignal):Promise<T> {
  if (!supabase) throw Error('Private imports are unavailable.')
  const request=supabase.rpc(name,args)
  const result=await (signal ? request.abortSignal(signal) : request)
  if (result.error) throw Error('Could not save or load this import. Try again.')
  return result.data as T
}

export const loadDraft=(id:string,signal?:AbortSignal)=>rpc<Draft|null>('get_import',{p_id:id},signal)
export const listDrafts=(signal?:AbortSignal)=>rpc<DraftListItem[]>('list_imports',{},signal)
export const deleteImportDraft=(id:string)=>rpc<{deleted:boolean;id:string}>('delete_import_draft',{p_draft:id})
export const saveDraft=async (data:Record<string,unknown>)=>{
  const draft=await rpc<Draft|null>('save_import',{p_data:data})
  if (!draft) throw Error('This draft is no longer editable.')
  return draft
}
export const finishDraft=async (draft:string,review:HuntFields) => {
  const result=await rpc<{id:string}|null>('finish_import',{p_draft:draft,p_review:review})
  if (!result) throw Error('The private lead could not be saved.')
  return result.id
}

export async function uploadSource(draft:string,blob:Blob) {
  if (!supabase) throw Error('Source upload unavailable.')
  const reservation=await rpc<{key:string;bucket:string}|null>('reserve_attachment',{p_draft:draft,p_mime:blob.type})
  if (!reservation) throw Error('Could not prepare private upload.')
  const {error}=await supabase.storage.from(reservation.bucket).upload(reservation.key,blob,{contentType:blob.type,upsert:false})
  if (error) throw Error('Source upload failed. Choose the image again, or enter the lead manually.')
  return reservation.key
}

export const deleteSource=(key:string)=>rpc<boolean>('delete_attachment',{p_key:key})
export async function downloadSource(key:string) {
  if (!supabase) throw Error('Source preview unavailable.')
  const response=await supabase.functions.invoke<Blob>('attachment',{body:{key}})
  if (response.error || !(response.data instanceof Blob)) throw Error('Source preview unavailable or expired.')
  return response.data
}

export async function extractDraft(draft:string,key:string) {
  if (!supabase) return 'disabled'
  const response=await supabase.functions.invoke<{status:string}>('extract',{
    body:{draft_id:draft,idempotency_key:key},
  })
  if (!response.error) return response.data?.status ?? 'disabled'
  const context=(response.error as {context?:unknown}).context
  if (context instanceof Response) {
    try {
      const value=await context.json()
      if (typeof value?.status==='string') return value.status
    } catch {
      return 'disabled'
    }
  }
  return 'disabled'
}

export function reviewCharges(value:unknown):Charge[] {
  return Array.isArray(value) ? value as Charge[] : []
}
