import { queryOptions, useQuery } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { r2PhotoURL } from '../../supabase/functions/_shared/ingested-photo-url'

export type ContactState='pending'|'accepted'|'declined'
export type ContactChannel='whatsapp'|'telegram'|'linkedin'|'instagram'
export type Handle={channel:ContactChannel;handle:string}
export type RoomRequest={id:string;state:ContactState;at:string;intro_note:string|null}
export type OwnedListing={id:string;title:string;state:string;is_live:boolean;expires_at:string;requests:RoomRequest[]}
type Photos={thumbnail_key:string;detail_key:string;gallery?:{thumbnail_key:string;detail_key:string;position?:number}[]}
type Locality={id:string;name:string;point:[number,number]|null}

async function call<T>(name:string,input:Record<string,unknown>,signal?:AbortSignal) {
  if(!supabase) throw Error('This service is unavailable.')
  const query=supabase.rpc(name,input)
  const response=await (signal ? query.abortSignal(signal) : query)
  if(response.error) {
    const message=response.status===429 ? 'Daily contact reveal limit reached. Try tomorrow.' :
      response.status===404 ? 'This listing or request is unavailable.' : 'Could not complete this action. Try again.'
    throw Error(message)
  }
  return response.data as T
}

export const loadTenantLocalities=(signal?:AbortSignal)=>call<Locality[]>('tenant_localities',{},signal)
export const publishRoom=(key:string,review:Record<string,unknown>)=>call<{id:string}>('publish_room',{p_key:key,p_review:review})
export const getContactState=(listing:string,signal?:AbortSignal)=>call<{is_owner:boolean;state:ContactState|null}|null>('contact_state',{p_listing:listing},signal)
export const requestContact=(listing:string,intro?:string)=>call<{id:string;state:ContactState}>(
  'request_contact',{p_listing:listing,...(intro !== undefined && {p_intro:intro})},
)
export const decideContact=(id:string,decision:'accepted'|'declined')=>call('decide_contact',{p_request:id,p_decision:decision})
export const revealContact=(listing:string)=>call<Handle>('reveal_contact',{p_listing:listing})
export const myListings=(signal?:AbortSignal)=>call<OwnedListing[]>('my_listings',{},signal)
export const deleteMyRoom=(id:string)=>call<{deleted:boolean;id:string}>('delete_my_room',{p_listing:id})
export const manageRoom=(id:string,action:'taken'|'unpublish'|'reconfirm'|'withdraw_contact')=>call('manage_room',{p_listing:id,p_action:action})
export const withdrawPhoto=(id:string)=>call('withdraw_room_photo',{p_listing:id})

async function photos(ids:string[],signal:AbortSignal) {
  const responses=await Promise.all(Array.from({length:Math.ceil(ids.length/250)},(_,index)=>
    call<Record<string,Photos>>('listing_photos',{p_ids:ids.slice(index*250,index*250+250)},signal),
  ))
  return Object.assign({},...responses) as Record<string,Photos>
}
export const photoOptions = (ids:string[]) => queryOptions({
  queryKey:['listing-photos',ids], queryFn:({signal})=>photos(ids,signal), enabled:ids.length>0, retry:false,
})
export function usePhotos(ids:string[], staleTime?:number) {
  return useQuery({...photoOptions(ids),staleTime})
}
export function photoURL(key:string) {
  return r2PhotoURL(key, import.meta.env.VITE_R2_PUBLIC_URL) ??
    supabase?.storage.from('tenant-listing-photos').getPublicUrl(key).data.publicUrl ?? ''
}
export async function photoOperation(body:FormData|{listing_id:string}) {
  if(!supabase) throw Error('Photo service is unavailable.')
  const response=await supabase.functions.invoke<{ok?:boolean;cleanup_pending?:boolean;removed?:number}>('tenant-media',{body})
  if(response.error) throw Error('Photo operation failed. You can retry from My listings.')
  return response.data
}
