import { randomUUID } from 'node:crypto'
import { auth, devRef, devURL, rpc } from '../import/fixtures'

export { auth, devRef, devURL, rpc }
export const location='30000000-0000-4000-8000-000000000001'
export const point=[74.06,18.71]
export const handle='s5-test-contact'
export const publicBucket='tenant-listing-photos'
export const cleanupEdge=`${devURL}/functions/v1`

export function reviewedRoom(key=randomUUID()) {
  return {
    p_key:key,p_review:{
      title:`Synthetic S5 ${key}`,locality_id:location,point,
      contact:{channel:'telegram',handle},precision:'approx_area',
      charges:[
        { type:'rent',state:'amount',amount_inr:12000,due:'monthly',multiplier_months:null,multiplier_basis:null,first_payment_at_signing:true },
        { type:'deposit',state:'amount',amount_inr:24000,due:'signing',multiplier_months:null,multiplier_basis:null,first_payment_at_signing:null },
      ],
    },
  }
}

export function jwt(user:Awaited<ReturnType<typeof auth>>) { return user.session.access_token }

export function approveRoomPost(id: string, curator: Awaited<ReturnType<typeof auth>>) {
  return rpc('curator_review_room_post', { p_id: id, p_decision: 'approve' }, jwt(curator))
}

export function media(token:string,id:string) {
  return fetch(`${cleanupEdge}/tenant-media`,{
    method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
    body:JSON.stringify({listing_id:id}),signal:AbortSignal.timeout(20_000),
  })
}
