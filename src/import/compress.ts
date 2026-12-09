type Crop = { left: number; top: number; right: number; bottom: number }
type Encoded = Blob & { type: 'image/jpeg' | 'image/webp' }
const hardLimit=400_000

async function decode(file:Blob) {
  if (typeof createImageBitmap==='function') {
    try {
      const value=await createImageBitmap(file,{imageOrientation:'from-image'})
      return {value,width:value.width,height:value.height,close:()=>value.close()}
    } catch {
      // Older browsers may decode through an image element instead.
    }
  }
  const url=URL.createObjectURL(file)
  try {
    const value=new Image()
    await new Promise<void>((resolve,reject) => {
      value.onload=()=>resolve()
      value.onerror=()=>reject(new Error('Choose a supported source image.'))
      value.src=url
    })
    return {value,width:value.naturalWidth,height:value.naturalHeight,close:()=>URL.revokeObjectURL(url)}
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}

function encode(canvas:HTMLCanvasElement,type:Encoded['type'],quality:number) {
  return new Promise<Blob|null>((resolve)=>canvas.toBlob(resolve,type,quality))
}

export async function compressSource(file:Blob,crop:Crop={left:0,top:0,right:0,bottom:0},
  {maxEdge=1200,targetSize=250_000,jpegOnly=false}={},
):Promise<Encoded> {
  if (file.size>32_000_000) throw Error('Choose an image under 32 MB.')
  const image=await decode(file)
  try {
    const x=Math.round(crop.left/100*image.width),y=Math.round(crop.top/100*image.height)
    const width=image.width-x-Math.round(crop.right/100*image.width)
    const height=image.height-y-Math.round(crop.bottom/100*image.height)
    if (width<1 || height<1) throw Error('The crop needs a visible image area.')
    const canvas=document.createElement('canvas')
    const context=canvas.getContext('2d',{alpha:false})
    if (!context) throw Error('Image preparation is unavailable in this browser.')
    let scale=Math.min(1,maxEdge/Math.max(width,height))
    let output:Blob|null=null
    for (let i=0;i<6;i++) {
      canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale))
      context.fillStyle='#fff'
      context.fillRect(0,0,canvas.width,canvas.height)
      context.drawImage(image.value,x,y,width,height,0,0,canvas.width,canvas.height)
      const webp=jpegOnly ? null : await encode(canvas,'image/webp',i===0?.86:.77)
      output=webp?.type==='image/webp' ? webp : await encode(canvas,'image/jpeg',i===0?.88:.8)
      if (output && output.size<=targetSize) break
      scale*=.83
    }
    if (!output || output.size>hardLimit || (output.type!=='image/jpeg' && output.type!=='image/webp')) {
      throw Error('Choose a smaller crop or continue manually.')
    }
    return output as Encoded
  } finally {
    image.close()
  }
}
