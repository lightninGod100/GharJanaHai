import type { ReactNode } from 'react'
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { Navbar } from '../components/Navbar'
import { useQuery } from '@tanstack/react-query'
import type { Hub } from '../commute/data'
import { citySummaryOptions, type Filters, type Category, type Furnishing } from './catalog'
import { Icon } from './ExploreIcon'
import { Link } from 'react-router-dom'
import { findCity, type CityConfig } from '../cities'

import {
  categoryAvailability, categoryFilters, categoryLabels, furnishingLabels, joinSelections, locationLabel,
  maxLocationSelections, maxLocationTermLength, normalizeLocation, readFurnishing, readLocations, toggleCategory, toggleSelection,
} from './exploreSelections'

const groups = {
  bhk:['BHK','0|1 RK','1|1 BHK','2|2 BHK','3|3 BHK','4|4 BHK'],
  pg_sharing:['PG sharing','1|Private','2|2 sharing','3|3 sharing','4|4 sharing'],
  gender:['Who can apply','female|Women','male|Men','any|Everyone'],
  vibe:['Vibe','peaceful|Peaceful','balanced|Balanced','social|Social'],
}
const toggles = {veg_only:'Vegetarian only',no_smoking:'No smoking',no_alcohol:'No alcohol',attached_washroom:'Attached washroom'}
const sourceOptions = [
  { value: 'social', label: 'Social & direct (free)', chip: 'Social & direct' },
  { value: 'portal', label: 'Portals (NoBroker, etc.)', chip: 'Portals' },
] as const

function chipLabel(key: string, value: string) {
  if (key === 'bhk') return groups.bhk.slice(1).find(option => option.startsWith(value + '|'))?.split('|')[1]
  if (key === 'source_type') return sourceOptions.find(option => option.value === value)?.chip
  if (key === 'has_contact') return value === 'true' ? 'Has contact no.' : undefined
  if (key === 'has_photos') return value === 'true' ? 'Has photos' : undefined
  if (key === 'show_brokers') return value === 'false' ? 'No brokerage only' : undefined
  return key.replaceAll('_', ' ') + (value === 'true' ? '' : ' ' + value)
}

export function readFilters(params:URLSearchParams): Filters {
  const f: Filters = {}
  const furnishing = readFurnishing(params.get('furnishing'))
  if (furnishing.length) f.furnishing = furnishing.length === 1 ? furnishing[0] : furnishing
  const source = params.get('source_type')
  if (source === 'social' || source === 'portal') f.source_type = source
  if (params.get('has_contact') === 'true') f.has_contact = true
  if (params.get('has_photos') === 'true') f.has_photos = true
  if (params.get('show_brokers') === 'false') f.show_brokers = false
  for (const [key,choices] of Object.entries(groups)) {
    const v=params.get(key)
    if (choices.slice(1).some(o=>o.split('|')[0]===v)) Object.assign(f,{[key]:key==='bhk'||key==='pg_sharing'?Number(v):v})
  }
  for (const k of ['min_rent','max_rent']) if (/^\d{1,9}$/.test(params.get(k)??'')) Object.assign(f,{[k]:Number(params.get(k))})
  for (const k of Object.keys(toggles)) if (params.get(k)==='true') Object.assign(f,{[k]:true})
  const d=params.get('move_in_by')
  if (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d))) f.move_in_by=d
  return f
}
type Change = (values:Record<string,string | null>)=>void
type Props={city:CityConfig;children?:ReactNode;categories:Category[];locations:string[];locationSelectionLimit:number;filters:Filters;params:URLSearchParams;update:Change;clear:()=>void;hubs:Hub[];office:string;
  onHub:(hub:Hub)=>void;onClearLocation:(includeLocalities:boolean)=>void;onPlace:()=>void;count?:number;mobile:boolean;inert?:boolean}
export function ExploreControls({city:activeCity,categories,locations,locationSelectionLimit,filters,params,update,clear,hubs,office,onHub,onClearLocation,onPlace,count,mobile,inert,children}:Props) {
  const cities=useQuery(citySummaryOptions)
  const [locationInput,setLocationInput]=useState('')
  const [pop,setPop]=useState('')
  const [pos,setPos]=useState({left:12,top:60})
  const [min,setMin]=useState('')
  const [max,setMax]=useState('')
  const [error,setError]=useState('')
  const top=useRef<HTMLDivElement>(null)
  const trigger=useRef<HTMLElement|null>(null)
  const panel=useRef<HTMLDivElement>(null)
  function close(){setPop('');trigger.current?.focus({preventScroll:true})}
  useEffect(()=>{
    if(!top.current)return
    const el=top.current
    const observer=new ResizeObserver(()=>el.parentElement?.style.setProperty('--top',el.offsetHeight+'px'))
    observer.observe(el);return ()=>observer.disconnect()
  },[])
  useEffect(()=>{
    if (!pop) return
    panel.current?.querySelector<HTMLElement>('button,input,a')?.focus({preventScroll:true})
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape')close()
      if(e.key==='Tab' && pop==='filters'){
        const els=panel.current?.querySelectorAll<HTMLElement>('button,input,a')
        if(!els?.length)return
        if(e.shiftKey && document.activeElement===els[0]){e.preventDefault();els[els.length-1]?.focus()}
        else if(!e.shiftKey && document.activeElement===els[els.length-1]){e.preventDefault();els[0]?.focus()}
      }}
    const outside=(e:PointerEvent)=>{if(!panel.current?.contains(e.target as Node)&&!trigger.current?.contains(e.target as Node))setPop('')}
    document.addEventListener('keydown',key);document.addEventListener('pointerdown',outside)
    return ()=>{document.removeEventListener('keydown',key);document.removeEventListener('pointerdown',outside)}
  },[pop])
  function open(e:MouseEvent<HTMLButtonElement>,name:string){
    if(pop===name){close();return}
    if(name==='office')setLocationInput('')
    trigger.current=e.currentTarget
    const rect=e.currentTarget.getBoundingClientRect()
    setPos({left:Math.max(12,Math.min(rect.left,innerWidth-330-12)),top:rect.bottom+8})
    setMin(String(filters.min_rent??''));setMax(String(filters.max_rent??''));setError('');setPop(name)
  }
  const budget=filters.min_rent!==undefined||filters.max_rent!==undefined
  const strict=Object.keys(filters).filter(k=>k!=='min_rent'&&k!=='max_rent').length
  const badgeCount=strict+Number(mobile&&budget)
  const city=<button className="city-pill" aria-expanded={pop==='city'} onClick={e=>open(e,'city')}>
    <i className="dot"/>{activeCity.name}<span className="sep">·</span><span className="live">{cities.data?.find(c=>findCity(c.slug)?.slug===activeCity.slug)?.live_count??'…'} live</span><Icon name="chevron"/></button>
  const social = filters.source_type === 'social'
  const officeLabel = office || params.get('hub')?.trim() || (params.get('pin') ? 'Map pin' : '')
  const hasLocation = locations.length > 0 || !!officeLabel
  const locationTerm = locationInput.trim()
  const searchTerm = normalizeLocation(locationTerm)
  const locationLimitReached = locations.length >= locationSelectionLimit
  const canAddLocation = !locationLimitReached && searchTerm.length <= maxLocationTermLength
  const selectedLocationKeys = new Set(locations.map(normalizeLocation))
  const localityKeys = new Set(activeCity.localities.map(normalizeLocation))
  const customLocations = locations.filter(value => !localityKeys.has(normalizeLocation(value)))
  const matchingLocalities = activeCity.localities.filter(locality=>normalizeLocation(locality).includes(searchTerm))
  const matchingHubs = hubs.filter(h=>normalizeLocation(h.name).includes(searchTerm)||normalizeLocation(h.slug).includes(searchTerm))
  const availability = categoryAvailability(categories)
  const furnishing = typeof filters.furnishing === 'string' ? [filters.furnishing] : filters.furnishing ?? []
  function toggleLocation(value: string) {
    const selected = locations.find(term => normalizeLocation(term) === normalizeLocation(value))
    update({q:joinSelections(toggleSelection(locations,selected ?? value))})
  }
  function addLocation() {
    const next = readLocations(joinSelections([...locations, locationTerm]), locationSelectionLimit)
    if (next.length > locations.length) update({q:joinSelections(next)})
    setLocationInput('')
  }
  const chips = Array.from(params).flatMap(([key, value]) => {
    if (key === 'furnishing') return []
    if (!Object.hasOwn(filters, key) && key !== 'show_test' && key !== 'review') return []
    const label = chipLabel(key, value)
    return label === undefined ? [] : [{ key, label }]
  })
  const categoryControl=<div className="seg" role="group" aria-label="Category">
      <button aria-pressed={!categories.length} onClick={()=>params.has('category')&&update({category:null})}>All</button>
      {(Object.keys(categoryLabels) as Category[]).map(value=><button key={value} aria-pressed={categories.includes(value)} onClick={()=>{
        const next=toggleCategory(categories,value)
        if(next!==categories)update(categoryFilters(next))
      }}>{mobile&&value==='pg'?'PG':categoryLabels[value]}</button>)}</div>
  const locationControl=<button key="location" className={'ctl'+(hasLocation?' on':'')} id="officeBtn" aria-expanded={pop==='office'} onClick={e=>open(e,'office')}><Icon name="pin"/><span className="location-label">{locationLabel(locations,officeLabel)}</span><Icon name="chevron"/></button>
  const filtersControl=<button key="filters" className="ctl" id="allBtn" aria-expanded={pop==='filters'} onClick={e=>open(e,'filters')}><Icon name="filters"/>{mobile?'Filters':'All filters'}<b id="allBadge" className="badge" hidden={!badgeCount}>{badgeCount}</b></button>
  const budgetInDrawer=pop==='filters'
  function saveBudget(nextMin:string,nextMax:string) {
    update({min_rent:nextMin||null,max_rent:nextMax||null})
    if(!budgetInDrawer){close();return}
    setMin(nextMin);setMax(nextMax);setError('')
  }
  const budgetForm=<form className={budgetInDrawer?'fgroup budget-group':undefined} onSubmit={e=>{
    e.preventDefault()
    if(min&&max&&+min>+max){setError('Max should be higher than min.');return}
    saveBudget(min,max)
  }}>
    {budgetInDrawer?<h3>Monthly budget</h3>:<h4>Monthly budget</h4>}
    <p className="hint">Matches known monthly costs, including quoted maintenance. Homes with unquoted rent are hidden.</p><div className="fields">
    <label className="field">Min ₹<input type="number" min="0" max="999999999" placeholder="No min" value={min} onChange={e=>setMin(e.target.value)}/></label>
    <label className="field">Max ₹<input type="number" min="0" max="999999999" placeholder="No max" value={max} onChange={e=>setMax(e.target.value)}/></label></div>
    <div className="presets">{[12000,18000,25000].map(n=><button key={n} className="opt" type="button" onClick={()=>saveBudget('',String(n))}>Under ₹{n/1000}k</button>)}</div>
    <p className="err" role="alert">{error}</p><div className="pop-foot"><button type="button" className="btn text" onClick={()=>saveBudget('','')}>Clear</button><button className="btn dark">Apply budget</button></div>
  </form>
  return <><div className="top" ref={top} inert={inert}><Navbar surface="app" />
    <div className="cmd"><div className="cmd-row">{city}<div className="cmd-filters">
      {!mobile&&categoryControl}
      {!mobile&&<button className={'ctl'+(budget?' on':'')} id="budgetBtn" aria-expanded={pop==='budget'} onClick={e=>open(e,'budget')}><Icon name="budget"/>Budget<Icon name="chevron"/></button>}
      {locationControl}
      {!mobile&&<button className={'ctl'+(social?' on':'')} aria-pressed={social} onClick={()=>update({source_type:social?null:'social'})}>Social &amp; direct</button>}
      {filtersControl}
    </div>{mobile&&categoryControl}</div>
    <div className="chips" hidden={!chips.length&&!hasLocation&&!categories.length&&!furnishing.length}>
      {categories.map(value=><span className="chip" key={value}>{categoryLabels[value]}<button aria-label={'Remove '+categoryLabels[value]} onClick={()=>update(categoryFilters(toggleSelection(categories,value)))}>&#215;</button></span>)}
      {chips.map(({key,label})=><span className="chip" key={key}>{label}<button aria-label={'Remove '+(['bhk','source_type','has_contact','has_photos','show_brokers'].includes(key)?label:key)} onClick={()=>update({[key]:null})}>&#215;</button></span>)}
      {furnishing.map(value=>{
        const label=value==='unknown'?'Furnishing: Not stated':furnishingLabels[value]
        return <span className="chip" key={value}>{label}<button aria-label={'Remove '+label} onClick={()=>update({furnishing:joinSelections(toggleSelection(furnishing,value))})}>&#215;</button></span>
      })}
      {locations.map(value=><span className="chip" key={'q:'+value}><span className="location-label">{value}</span><button aria-label={'Remove '+value} onClick={()=>toggleLocation(value)}>&#215;</button></span>)}
      {officeLabel&&<span className="chip"><span className="location-label">{officeLabel}</span><button aria-label={'Remove '+officeLabel} onClick={()=>onClearLocation(false)}>&#215;</button></span>}
      <button className="clear" onClick={clear}>Clear all</button>
    </div>{children}</div></div>
    {pop==='filters'?<><div className="scrim open" onClick={close}/><div ref={panel} className="drawer open" inert={inert} role="dialog" aria-modal="true" aria-label="All filters">
      <div className="dr-head"><h2>All filters</h2><button className="xbtn" onClick={close} aria-label="Close filters">×</button></div><div className="dr-body">
      {mobile&&budgetForm}
      <section className="fgroup source-contact" aria-labelledby="listing-source-label">
        <h3 id="listing-source-label">Listing source</h3>
        <div className="opts" role="group" aria-labelledby="listing-source-label" aria-describedby="listing-source-hint">
          {sourceOptions.map(({value,label})=><button key={value} className="opt" aria-pressed={filters.source_type===value}
            onClick={()=>update({source_type:filters.source_type===value?null:value})}>{label}</button>)}
        </div>
        <p id="listing-source-hint">Social &amp; direct posts let you reach owners or flatmates without portal paywalls.</p>
        <label className="tgl">Has contact number
          <input type="checkbox" checked={filters.has_contact===true} aria-describedby="has-contact-hint"
            onChange={e=>update({has_contact:e.target.checked?'true':null})}/>
          <span className="track"/>
        </label>
        <p id="has-contact-hint">Only show listings with a contact number or direct intro.</p>
        <label className="tgl">Has photos
          <input type="checkbox" checked={filters.has_photos===true} aria-describedby="has-photos-hint"
            onChange={e=>update({has_photos:e.target.checked?'true':null,photo_mode:null})}/>
          <span className="track"/>
        </label>
        <p id="has-photos-hint">Only show listings with room or flat photos.</p>
      </section>
      <div className="fgroup">
        <label className="tgl">No brokerage only
          <input type="checkbox" checked={filters.show_brokers===false}
            onChange={e=>update({show_brokers:e.target.checked?'false':null})}/>
          <span className="track"/>
        </label>
      </div>
      {Object.entries(groups).filter(([k])=>!(k==='bhk'&&!availability.bhk||k==='pg_sharing'&&!availability.pg_sharing)).map(([k,[label,...opts]])=><div className="fgroup" key={k}><h3>{label}</h3><div className="opts">
      {opts.map(o=>{const [v,t]=o.split('|');return <button key={v} className="opt" aria-pressed={params.get(k)===v} onClick={()=>update({[k]:params.get(k)===v?null:v!})}>{t}</button>})}</div></div>)}
      <section className="fgroup furnishing-group" aria-labelledby="furnishing-label">
        <h3 id="furnishing-label">Furnishing</h3>
        <div className="opts" role="group" aria-labelledby="furnishing-label" aria-describedby="furnishing-hint">
          {(Object.keys(furnishingLabels) as Furnishing[]).map(value=><button key={value} className="opt" aria-pressed={furnishing.includes(value)}
            onClick={()=>update({furnishing:joinSelections(toggleSelection(furnishing,value))})}>{furnishingLabels[value]}</button>)}
        </div>
        <p id="furnishing-hint">Many social posts don't mention furnishing — include Not stated to keep them.</p>
      </section>
      <div className="fgroup"><h3>Move in by</h3><input className="date-in" aria-label="Move in by" type="date" value={filters.move_in_by??''} onChange={e=>update({move_in_by:e.target.value||null})}/></div>
      <div className="fgroup"><h3>House rules & comforts</h3>{Object.entries(toggles).map(([k,t])=><label className="tgl" key={k}>{t}<input type="checkbox" checked={params.get(k)==='true'} onChange={e=>update({[k]:e.target.checked?'true':null})}/><span className="track"/></label>)}</div>
      <div className="honest"><Icon name="info"/>Strict filters only show listings with confirmed details.</div></div>
      <div className="dr-foot"><button className="btn text" onClick={()=>{clear();setMin('');setMax('');setError('')}}>Clear all</button><span className="grow"/><button className="btn dark" onClick={close}>{count === undefined ? 'Show homes' : `Show ${count} homes`}</button></div></div></>:
      pop&&<><div className="pop-scrim show" onClick={close}/><div ref={panel} inert={inert} className={'pop'+(pop==='office'?' location-pop':pop==='city'?' city-pop':'')} role="dialog"
      aria-label={pop==='office'?'Location':pop} style={pop==='office'?{...pos,'--location-top':pos.top+'px'} as CSSProperties:pos}>
      {pop==='city'&&<><h4>Cities</h4>{cities.data?.map(c=><Link key={c.slug} className="city-row"
        to={c.public_enabled?'/explore?city='+(findCity(c.slug)?.slug ?? c.slug):'/#popular-cities'}
        state={c.public_enabled?undefined:{waitlistCity:c.name}}
        aria-current={findCity(c.slug)?.slug===activeCity.slug?'page':undefined} onClick={close}>
        <b>{c.name}</b><span className={c.public_enabled?'tag-live':'soon'}>{c.public_enabled?c.live_count+' live':'Join waitlist'}</span>
      </Link>)}</>}
      {pop==='office'&&<form onSubmit={e=>{e.preventDefault();if(searchTerm&&canAddLocation)addLocation()}}>
        <h4>Location</h4><p className="hint">Search a {activeCity.name} locality, IT hub, or drop a pin on the map.</p>
        <input className="location-search" type="search" aria-label={'Search '+activeCity.name+' locations'}
          placeholder={'Search '+activeCity.localities.slice(0,2).join(', ')+'…'} maxLength={maxLocationTermLength}
          value={locationInput} onChange={e=>setLocationInput(e.target.value)}/>
        {locationLimitReached&&<p className="hint">Select up to {maxLocationSelections} localities.</p>}
        <div className="location-options">
          {searchTerm&&<button className="hub-row" type="submit" disabled={!canAddLocation}>Search '{locationTerm}'</button>}
          {!!customLocations.length&&<div className="hub-group"><span>Selected searches</span>
            {customLocations.map(value=><button className="locality-row" type="button" key={value}
              aria-pressed="true" onClick={()=>toggleLocation(value)}>{value}</button>)}
          </div>}
          {matchingLocalities.length>0&&<div className="hub-group"><span>Popular {activeCity.name} localities</span>
            {matchingLocalities.map(locality=><button className="locality-row" type="button" key={locality}
              aria-pressed={selectedLocationKeys.has(normalizeLocation(locality))}
              disabled={locationLimitReached&&!selectedLocationKeys.has(normalizeLocation(locality))}
              onClick={()=>toggleLocation(locality)}>{locality}</button>)}
          </div>}
          {activeCity.hubGroups.map(group=>{
            const regionalHubs=matchingHubs.filter(h=>group.match
              ? group.match.test(h.slug)
              : !activeCity.hubGroups.some(other=>other.match?.test(h.slug)))
            return regionalHubs.length>0&&<div className="hub-group" key={group.label}><span>{group.label}</span>
              {regionalHubs.map(h=><button className="hub-row" type="button" key={h.slug} aria-pressed={office===h.name}
                onClick={()=>{onHub(h);close()}}>{h.name}<small>Commute estimates</small></button>)}
            </div>
          })}
        </div>
        <button className="pin-row" type="button" onClick={()=>{onPlace();close()}}><Icon name="pin"/>Drop custom pin on map</button>
        <div className="pop-foot">
          <button className="btn text" type="button" disabled={!hasLocation} onClick={()=>{onClearLocation(true);setLocationInput('')}}>Clear</button>
          <button className="btn dark" type="button" onClick={close}>Done</button>
        </div>
      </form>}
      {pop==='budget'&&budgetForm}</div></>}
  </>
}
