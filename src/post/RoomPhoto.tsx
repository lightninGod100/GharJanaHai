import { useEffect, useRef } from 'react'
import { compressSource } from '../import/compress'
import { photoOperation } from '../connect/data'

export async function uploadRoomPhoto(listingId:string,file:File,position?:number) {
  let [thumb,detail]=await Promise.all([
    compressSource(file,undefined,{maxEdge:480,targetSize:50_000}),
    compressSource(file,undefined,{maxEdge:1200,targetSize:200_000}),
  ])
  if(thumb.type!==detail.type) [thumb,detail]=await Promise.all([
    compressSource(file,undefined,{maxEdge:480,targetSize:50_000,jpegOnly:true}),
    compressSource(file,undefined,{maxEdge:1200,targetSize:200_000,jpegOnly:true}),
  ])
  const body=new FormData()
  body.set('listing_id',listingId)
  body.set('consent','true')
  if(position!==undefined) body.set('position',String(position))
  body.set('thumbnail',thumb,thumb.type==='image/webp'?'thumb.webp':'thumb.jpg')
  body.set('detail',detail,detail.type==='image/webp'?'detail.webp':'detail.jpg')
  return photoOperation(body)
}

export function RoomPhoto({file,consent,onFile,onConsent}:{file:File|null;consent:boolean;
  onFile:(file:File|null)=>void;onConsent:(value:boolean)=>void}) {
  const preview=useRef<HTMLImageElement>(null)
  const input=useRef<HTMLInputElement>(null)
  useEffect(()=>{
    if(!file || !preview.current) return
    const url=URL.createObjectURL(file)
    preview.current.src=url
    return ()=>URL.revokeObjectURL(url)
  },[file])
  function choose(next:File|null) {onFile(next);onConsent(false)}
  return <><div className="photo-row">
    <div className="photo-prev">{file ? <img ref={preview} alt="Room preview"/> : 'No photo yet'}</div>
    <input aria-label="Room photo" ref={input} type="file" accept="image/*"
      onChange={event=>{choose(event.target.files?.[0]??null);event.target.value=''}}/>
    <button type="button" className="btn line sm" onClick={()=>input.current?.click()}>Choose photo</button>
    {file && <button className="btn line sm" type="button" onClick={()=>{choose(null);if(input.current) input.current.value=''}}>Remove photo</button>}
  </div>{file && <label className="photo-consent"><input required type="checkbox" checked={consent} onChange={e=>onConsent(e.target.checked)}/>
    I have permission to publish this photo</label>}</>
}
