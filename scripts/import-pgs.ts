import {readFile,writeFile} from 'node:fs/promises'

type Point={lon:number;lat:number}
type Element={
  type:'node'|'way'|'relation';id:number;lon?:number;lat?:number;center?:Point;
  geometry?:Point[];nodes?:number[];tags?:Record<string,string>;
}

function coordinates(value:unknown):value is Point {
  if(typeof value!=='object'||value===null)return false
  const point=value as Point
  return Number.isFinite(point.lat)&&Number.isFinite(point.lon)
}

function centralPoint(points:Point[]):Point|undefined {
  if(!points.length)return undefined
  const bounds=points.reduce((box,p)=>({
    west:Math.min(box.west,p.lon),east:Math.max(box.east,p.lon),
    south:Math.min(box.south,p.lat),north:Math.max(box.north,p.lat),
  }),{west:180,east:-180,south:90,north:-90})
  return {lon:(bounds.west+bounds.east)/2,lat:(bounds.south+bounds.north)/2}
}

function importRows(elements:Element[]) {
  const nodes=new Map<number,Point>()
  for(const entry of elements) if(entry?.type==='node'&&coordinates(entry)) nodes.set(entry.id,entry)
  const rows=new Map<string,{type:Element['type'];id:number;name:string;lng:number;lat:number}>()
  for(const entry of elements) {
    if(!entry?.tags||!['node','way','relation'].includes(entry.type)||!Number.isSafeInteger(entry.id)||entry.id<=0) continue
    if(entry.tags.tourism!=='hostel'&&entry.tags.amenity!=='student_accommodation') continue
    if (/\b(closed|disused|abandoned)\b/i.test(entry.tags.operational_status??'')) continue
    const label=entry.tags['name:en']??entry.tags.name
    if(typeof label!=='string'||!label.trim()) continue
    const point=coordinates(entry)?entry:coordinates(entry.center)?entry.center:centralPoint(
      Array.isArray(entry.geometry)?entry.geometry.filter(coordinates):
        Array.isArray(entry.nodes)?entry.nodes.map(id=>nodes.get(id)).filter(coordinates):[],
    )
    if(!point||point.lon<73.59||point.lon>74.16||point.lat<18.35||point.lat>18.76) continue
    const clean=Array.from(label,character=>{
      const code=character.codePointAt(0) ?? 0
      return code<32||code===127?' ':character
    }).join('').trim()
    const name=Array.from(clean).slice(0,180).join('')
    if(!name) continue
    rows.set(`${entry.type}:${entry.id}`,{type:entry.type,id:entry.id,name,lng:point.lon,lat:point.lat})
  }
  return [...rows.values()]
}

async function main() {
  const [input,output]=process.argv.slice(2)
  if(!input||!output) throw Error('Usage: node --experimental-strip-types scripts/import-pgs.ts osm-file.json output.sql')
  const data:unknown=JSON.parse((await readFile(input,'utf8')).replace(/^\uFEFF/,''))
  if(typeof data!=='object'||data===null||!('elements' in data)||!Array.isArray(data.elements))
    throw Error('Expected an OpenStreetMap elements array.')
  const rows=importRows(data.elements)
  if(!rows.length||rows.length>2000)throw Error('Expected 1 to 2,000 named Pune hostel or student accommodation locations.')
  const payload=JSON.stringify(rows).replaceAll("'","''")
  await writeFile(output,`-- OpenStreetMap contributors, ODbL. Locations only; availability is unknown.\nselect private.import_pg_places('${payload}'::jsonb,false);\n`,{flag:'wx'})
  console.log(`Prepared ${rows.length} attributed accommodation locations. Review before applying to the verified project.`)
}
main().catch((error:unknown)=>{console.error(error instanceof Error?error.message:'Could not prepare PG places.');process.exitCode=1})
