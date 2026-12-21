import { ErrorBoundary } from '../components/ErrorBoundary'
import { lazyMap } from '../components/lazyMap'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/session'
import { useIsDev } from '../auth/useIsDev'
import { useOffice } from '../commute/Office'
import { useHubs, useCommute, isPoint, type Hub, type Point } from '../commute/data'
import { catalogKey, fetchCatalog, listingDetailOptions, platforms, type Platform, type Card, type Category, type Extent, type Pin } from './catalog'
import { ExploreControls, normalizeLocation as normalize, readFilters } from './ExploreControls'
import { ExploreCard, MiniCard, ledger } from './ExploreCard'
import { Icon } from './ExploreIcon'
import { ListingDetail } from './ListingDetail'
import { ListingReviewList, useListingReviews } from './ListingReview'
import { photoOptions } from '../connect/data'
import './discovery.css'
import './explore.css'
const DiscoveryMap = lazyMap(() => import('./DiscoveryMap'), <div className="map-status">Loading map…</div>)
const pune: Extent = [73.45,18.15,74.44,19.14]
function freshness(card: Card) {
  const timestamp = Date.parse(card.posted_at ?? card.sort_at ?? '')
  return Number.isFinite(timestamp) ? timestamp : -Infinity
}
function findHub(hubs:Hub[], value:string) {
  const aliases:Record<string,string>={'baner it park':'baner-balewadi','cybercity magarpatta':'magarpatta-cybercity'}
  const term=normalize(value)
  return hubs.find(h=>normalize(h.name)===term||normalize(h.slug)===term||h.slug===aliases[term])
}
export function Discovery() {
  const [params,setParams]=useSearchParams()
  const { user, ready } = useAuth()
  const isDev = useIsDev()
  const reviewing = isDev && params.get('review') === '1'
  const reviewLock = useRef(false)
  const [reviewBusy, setReviewBusy] = useState(false)
  const showTest = isDev && params.get('show_test') === '1'
  const setShowTest = (enabled: boolean) => update({ show_test: enabled ? '1' : null, review: reviewing ? '1' : null, open: null })
  const reviewQuery = useListingReviews(isDev ? user?.id : undefined, showTest)
  const rawPlatform = params.get('platform')
  const platform = isDev && rawPlatform && Object.hasOwn(platforms, rawPlatform) ? rawPlatform as Platform : undefined
  const rawPhotoMode = params.get('photo_mode')
  const photoMode = isDev && (rawPhotoMode === 'with' || rawPhotoMode === 'without') ? rawPhotoMode : undefined
  const queryClient=useQueryClient()
  const prefetchDetail=useCallback((card:Pin)=>{
    void queryClient.prefetchQuery(listingDetailOptions(card.kind,card.id))
  },[queryClient])
  const location=useLocation()
  const navigate=useNavigate()
  const open=params.get('open')?.match(/^(vacancy|place):([a-f0-9-]+)$/i)
  const openKind=open?.[1]?.toLowerCase()==='place'?'place':'vacancy'
  const openId=open?.[2]
  const openDetail=useCallback((card:Pin)=>{
    const next=new URLSearchParams(params)
    next.set('open',catalogKey(card))
    setParams(next,{state:{fromExplore:true},preventScrollReset:true})
  },[params,setParams])
  function closeDetail() {
    if(location.state?.fromExplore) { navigate(-1); return }
    const next=new URLSearchParams(params)
    next.delete('open')
    setParams(next,{replace:true,preventScrollReset:true})
  }
  const filters=useMemo(()=>readFilters(params),[params])
  const raw=params.get('category')
  const category:Category|null=raw==='room'||raw==='flat'||raw==='pg'?raw:null
  const [sort,setSort]=useState('')
  const [hidden,setHidden]=useState(false)
  const [mobileMap,setMobileMap]=useState(false)
  const [mapExpanded,setMapExpanded]=useState(false)
  const [placing,setPlacing]=useState(false)
  const [area,setArea]=useState<Extent|null>(null)
  const [resetKey,setResetKey]=useState(0)
  const [focusKey,setFocusKey]=useState(0)
  const [hover,setHover]=useState<string|null>(null)
  const [cardHover,setCardHover]=useState<string|null>(null)
  const [selected,setSelected]=useState<Pin|null>(null)
  const [limit,setLimit]=useState(24)
  const {destination:stored,setOffice}=useOffice()
  const hubsQuery=useHubs()
  const hubs=useMemo(()=>hubsQuery.data?.hubs??[],[hubsQuery.data])
  const hubText=params.get('hub')?.trim()??''
  const queryText=params.get('q')?.trim()??''
  const hub=findHub(hubs,hubText||queryText)
  const pinParam=params.get('pin')
  const coords=useMemo(()=>pinParam?.split(',').map(Number),[pinParam])
  const dest=useMemo(()=>isPoint(coords)?{kind:'custom' as const,point:coords}:hub?{kind:'hub' as const,slug:hub.slug}:
    hubText||queryText?null:stored,[coords,hub,hubText,queryText,stored])
  const officeHub=hubs.find(h=>dest?.kind==='hub'&&h.slug===dest.slug)
  const point=dest?.kind==='custom'?dest.point:officeHub?.point
  const office=dest?.kind==='custom'?'Your office pin':officeHub?.name??''
  const terms=useMemo(()=>[hubText,queryText].filter(t=>t&&!findHub(hubs,t)).map(normalize),[hubText,queryText,hubs])
  const activeSort=(sort==='near'&&!office?'':sort)||(office?'near':'recommended')
  // The discover RPC bounds base rent. Compare the known monthly ledger locally
  // so maintenance can qualify a home for the minimum or push it over the maximum.
  const rpcFilters=useMemo(()=>{
    const next={...filters}
    delete next.min_rent
    delete next.has_photos
    if(platform)next.platform=platform
    if(photoMode)next.photo_mode=photoMode
    if(showTest)next.show_test=true
    return next
  },[filters,platform,photoMode,showTest])
  const hasBudget=filters.min_rent!==undefined||filters.max_rent!==undefined
  const hasPhotos=!photoMode && filters.has_photos===true
  const result=useInfiniteQuery({
    enabled:ready&&!reviewing,
    queryKey:['explore',user?.id ?? null,isDev,category,rpcFilters], queryFn:({pageParam,signal})=>fetchCatalog(pune,category,rpcFilters,pageParam,signal),
    initialPageParam:null as Parameters<typeof fetchCatalog>[3],getNextPageParam:page=>page.next_cursor??undefined,staleTime:30000,retry:false,
  })
  const loaded=useMemo(()=>result.data?.pages.flatMap(p=>p.cards)??[],[result.data])
  const allPins=useMemo(()=>result.data?.pages[0]?.pins??[],[result.data])
  const commute=useCommute(loaded,dest,!!dest)
  const matching=useMemo(()=>loaded.filter(c=>{
    if(hasPhotos&&!c.thumbnail_key)return false
    if(hasBudget){
      const monthly=ledger(c).monthly
      if(monthly===null||monthly<(filters.min_rent??0)||monthly>(filters.max_rent??Infinity))return false
    }
    return terms.every(t=>normalize(c.locality+' '+c.title).includes(t))&&
    (!area||c.point[0]>=area[0]&&c.point[1]>=area[1]&&c.point[0]<=area[2]&&c.point[1]<=area[3])
  }),[loaded,hasPhotos,hasBudget,filters.min_rent,filters.max_rent,terms,area])
  const pins=useMemo(()=>{
    if(!hasBudget&&!hasPhotos&&!terms.length&&!area)return allPins
    const ids=new Set(matching.map(c=>catalogKey(c)))
    return allPins.filter(p=>ids.has(catalogKey(p)))
  },[matching,terms.length,area,allPins,hasBudget,hasPhotos])
  const active=selected&&pins.some(p=>p.id===selected.id&&p.kind===selected.kind)?selected:null
  const loadedSelection=useMemo(()=>loaded.find(c=>c.id===active?.id&&c.kind===active?.kind),[loaded,active])
  const pinDetail=useQuery({
    ...listingDetailOptions(active?.kind??'vacancy',active?.id),
    enabled:!!active&&!loadedSelection,
  })
  const selectedCard=loadedSelection??pinDetail.data
  useEffect(()=>{
    if(!active)return
    if(loadedSelection)prefetchDetail(active)
    if(active.kind==='vacancy')void queryClient.prefetchQuery({...photoOptions([active.id]),staleTime:60_000})
  },[active,loadedSelection,prefetchDetail,queryClient])
  const openCard=useMemo(()=>{
    if(!openId)return undefined
    if(selectedCard?.id===openId&&selectedCard.kind===openKind)return selectedCard
    return loaded.find(c=>c.id===openId&&c.kind===openKind)
  },[openId,openKind,selectedCard,loaded])
  const needsAll=hasBudget||hasPhotos||!!terms.length||!!area||activeSort!=='recommended'
  const pageCount=result.data?.pages.length??0
  const next=result.fetchNextPage
  useEffect(()=>{
    if(!reviewing&&pageCount<6&&result.hasNextPage&&!result.isFetching&&!result.isFetchNextPageError&&(needsAll||loaded.length<limit))void next()
  },[reviewing,pageCount,needsAll,limit,loaded.length,result.isFetching,result.hasNextPage,result.isFetchNextPageError,next])
  const ranked=useMemo(()=>activeSort==='recommended'?matching:[...matching].sort((a,b)=>{
    if(activeSort==='fresh')return freshness(b)-freshness(a)||0
    if(activeSort==='near'){
      const distance=(c:typeof a)=>{const m=commute.data?.[catalogKey(c)];return m?.baseline?.car_seconds??(m?.straight_line_m!=null?1e8+m.straight_line_m:Infinity)}
      return distance(a)-distance(b)
    }
    const field=activeSort.startsWith('monthly')?'monthly':'signing'
    const first=ledger(a)[field]
    const second=ledger(b)[field]
    return activeSort.endsWith('_desc')
      ? (second??-Infinity)-(first??-Infinity)||0
      : (first??Infinity)-(second??Infinity)||0
  }),[activeSort,matching,commute.data])
  const shown=useMemo(()=>ranked.slice(0,limit),[ranked,limit])
  const loadMoreRef=useRef<HTMLDivElement>(null)
  const hasMore=ranked.length>limit||!!result.hasNextPage
  const loadMore=useCallback(()=>{
    if(result.isFetchingNextPage||result.isFetchNextPageError)return
    setLimit(n=>n+24)
    if(result.hasNextPage&&loaded.length<limit+24)void next()
  },[result.isFetchingNextPage,result.isFetchNextPageError,result.hasNextPage,loaded.length,limit,next])
  useEffect(()=>{
    const el=loadMoreRef.current
    if(!el||!hasMore||typeof IntersectionObserver==='undefined')return
    const observer=new IntersectionObserver(
      entries=>{if(entries.some(entry=>entry.isIntersecting))loadMore()},
      {rootMargin:'420px 0px'},
    )
    observer.observe(el)
    return ()=>observer.disconnect()
  },[hasMore,loadMore])
  const update=useCallback((values:Record<string,string|null>)=>{
    const nextParams=new URLSearchParams(params)
    if(!Object.hasOwn(values,'review'))nextParams.delete('review')
    for(const [key,value] of Object.entries(values)) if(value===null)nextParams.delete(key);else nextParams.set(key,value)
    setParams(nextParams);setLimit(24);setSelected(null)
  },[params,setParams])
  function setLocation(q:string|null) {
    setOffice(null)
    update({q,hub:null,pin:null})
    setSort('')
    setPlacing(false)
  }
  const setHub=useCallback((h:Hub)=>{
    setOffice({kind:'hub',slug:h.slug})
    update({q:null,hub:h.slug,pin:null})
    setSort('')
    setPlacing(false)
  },[setOffice,update])
  function clear(){setParams(params.has('city')?{city:'pune'}:{});setOffice(null);setArea(null);setSort('');setSelected(null);setLimit(24)}
  function showMap(){setHidden(false);if(matchMedia('(max-width:760px)').matches)setMobileMap(true)}
  function drop(){showMap();setPlacing(v=>!v)}
  const place=useCallback((point:Point)=>{
    setOffice({kind:'custom',point})
    update({q:null,hub:null,pin:point.join(',')})
    setPlacing(false)
    setSort('')
  },[setOffice,update])
  useEffect(()=>{
    const escape=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.key!=='Escape')return
      if(mapExpanded){setMapExpanded(false);return}
      setPlacing(false);setMobileMap(false)
    }
    window.addEventListener('keydown',escape);return ()=>window.removeEventListener('keydown',escape)
  },[mapExpanded])
  const [mobile,setMobile]=useState(()=>matchMedia('(max-width:760px)').matches)
  useEffect(()=>{const mq=matchMedia('(max-width:760px)');const change=()=>setMobile(mq.matches);mq.addEventListener('change',change);return()=>mq.removeEventListener('change',change)},[])
  const places=pins.filter(p=>p.kind==='place').length
  return <><div inert={!!open} className={'explore-page'+(mobile&&mobileMap?' mmap':'')+(hidden?' nomap':'')}>
    {mapExpanded&&<div className="map-pop-scrim" aria-hidden="true" onClick={()=>setMapExpanded(false)}/>}
    <ExploreControls inert={mapExpanded} {...{category,filters,params,update,clear,hubs,office}} count={pins.length} onHub={setHub} onLocation={setLocation} onPlace={()=>{showMap();setPlacing(true)}}>
      {isDev&&<div className="dev-rail"><div className="dev-toolbar" role="group" aria-label="Dev filters">
        <span className="dev-badge">DEV</span>
        <button type="button" className="dev-button" aria-pressed={reviewing} disabled={reviewBusy} onClick={()=>{
          if (reviewLock.current) return
          setMapExpanded(false)
          update({review:reviewing?null:'1',open:null})
        }}>Needs review{reviewQuery.data ? ` (${reviewQuery.data.automated.length + reviewQuery.data.submitted.length})` : ''}</button>
        {!reviewing&&<><label>Platform <select value={platform??''} onChange={e=>update({platform:e.target.value||null})}>
          <option value="">All platforms</option>
          {Object.entries(platforms).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
        <div className="dev-photo-options" role="group" aria-label="Photos">
          {([['','All'],['with','Has photos'],['without','No photos']] as const).map(([value,label])=>
            <button key={value} type="button" aria-pressed={(photoMode??(hasPhotos?'with':''))===value}
              onClick={()=>update({photo_mode:value||null,has_photos:null})}>{label}</button>)}
        </div>
        <label><input type="checkbox" checked={showTest}
          onChange={event=>setShowTest(event.target.checked)}/>Show test data</label></>}
      </div></div>}
    </ExploreControls>
    {reviewing?<ListingReviewList reviewQuery={reviewQuery} showTest={showTest} onShowTest={setShowTest}
      lock={reviewLock} busy={reviewBusy} onBusy={setReviewBusy}/>:<><main className={'ws'+(hidden&&!mobile?' nomap':'')}>
    <aside id="mapcol" className={'mapcol'+(placing?' dropping':'')+(mapExpanded?' expanded':'')}
      role={mapExpanded?'dialog':undefined} aria-modal={mapExpanded||undefined} aria-label="Pune map">
      {(mapExpanded||(mobile?mobileMap:!hidden))&&<ErrorBoundary variant="inline" message="Map couldn't load right now."><DiscoveryMap cards={pins} hubs={hubs} office={point} officeName={office}
        selected={active??undefined} hover={hover??cardHover} placing={placing} onHover={setHover} onSelect={setSelected}
        onHub={setHub} onPlace={place} onArea={setArea} resetKey={resetKey} focusKey={focusKey}/></ErrorBoundary>}
      {mapExpanded?<button type="button" className="map-ico-btn map-close-btn" aria-label="Close fullscreen map" onClick={()=>setMapExpanded(false)}>&#215;
        <span className="map-tip" aria-hidden="true">Close fullscreen map</span>
      </button>:!mobile&&!hidden&&<button type="button" id="mapToggle" className="map-ico-btn map-hide-btn" aria-label="Hide map" onClick={()=>{setHidden(true);setPlacing(false)}}>
        <Icon name="map"/><span className="map-tip" aria-hidden="true">Hide map</span>
      </button>}
      <div className="drop-hint" hidden={!placing}>Click the map to set your office · Esc to cancel</div>
      <div className="legend" hidden={!!active}>{[['','Exact society'],['ap','Approx. area'],['pg','Directory PG'],['hub','IT hub']].map(([c,t])=><span key={t}><i className={'lg '+c}/>{t}</span>)}</div>
      {selectedCard?<MiniCard onOpen={openDetail} card={selectedCard} close={()=>setSelected(null)}/>:active&&
        <div className="mini"><div className="mph"/><div className="mb">
          <button className="x" aria-label="Close preview" onClick={()=>setSelected(null)}>&#215;</button>
          <strong className="mt">{active.title}</strong>
          <span role="status">{pinDetail.isError?'Could not load preview.':pinDetail.isPending?'Loading preview…':'Listing unavailable.'}</span>
          {pinDetail.isError&&<button className="act" onClick={()=>void pinDetail.refetch()}>Try again</button>}
        </div></div>}
      <div className="map-actions">
        <button type="button" className={'map-ico-btn'+(placing?' armed':'')} aria-label="Drop office pin" aria-pressed={placing} onClick={drop}>
          <Icon name="pin"/><span className="map-tip" aria-hidden="true">Drop office pin</span>
        </button>
        <button type="button" className="map-ico-btn" aria-label="Reset map" onClick={()=>{setLocation(null);setArea(null);setSelected(null);setPlacing(false);setResetKey(n=>n+1)}}>
          <Icon name="reset"/><span className="map-tip" aria-hidden="true">Reset map</span>
        </button>
        <button type="button" className="map-ico-btn" aria-label={mapExpanded?'Exit fullscreen map':'Expand map fullscreen'}
          aria-pressed={mapExpanded} onClick={()=>setMapExpanded(value=>!value)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={mapExpanded?'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5':'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5'}/>
          </svg>
          <span className="map-tip" aria-hidden="true">{mapExpanded?'Exit fullscreen map':'Fullscreen map'}</span>
        </button>
      </div>
    </aside><section className="feed" id="feed" aria-label="Listings" inert={mapExpanded}>
      <div className="rbar"><div><p className="eyebrow">Pune · all-in cost ledger</p><h1>{result.isPending?'Homes in Pune':pins.length+' homes in Pune'}</h1>
      <p className="sum"><b>{pins.length-places}</b> vacancies · <b>{places}</b> directory PGs</p></div>
      <div className="rbar-ctl"><label className="sort">Sort<select aria-label="Sort listings" value={activeSort} onChange={e=>setSort(e.target.value)}>
        <option value="recommended">Recommended</option>
        <option value="fresh">Freshest first</option>
        <option value="monthly">Lowest monthly</option><option value="monthly_desc">Highest monthly</option>
        <option value="signing">Lowest move-in</option><option value="signing_desc">Highest move-in</option>
        {office&&<option value="near">Nearest office</option>}</select></label>
        {hidden&&<button type="button" id="mapToggle" className="ctl" onClick={showMap}><Icon name="map"/>Show map</button>}</div></div>
      <p className="lede"><b>Compare monthly and move-in costs.</b> Each home shows the charges quoted so far and whether its pin marks the exact society or just the area.</p>
      {office&&<p className="note">Commute to {office} · Locality drive estimates where available, otherwise straight-line distance.</p>}
      {area&&<button className="btn text" onClick={()=>setArea(null)}>Show all of Pune</button>}
      <div className="list" id="list">{shown.map(c=><ExploreCard onOpen={openDetail} key={catalogKey(c)} card={c} isDev={isDev} selected={false} hovered={cardHover===c.id} onPrefetch={prefetchDetail}
        onHover={setCardHover} onMap={()=>{showMap();setSelected(c);setFocusKey(n=>n+1)}} office={office} commute={commute.data?.[catalogKey(c)]}/>)}</div>
      {result.isPending?<p role="status">Loading Pune listings…</p>:result.isError?<div role="alert">Listings could not load. <button className="btn line" onClick={()=>void(result.isFetchNextPageError?next():result.refetch())}>Try again</button></div>:
        !matching.length&&!result.isFetching&&<div className="empty"><h3>No matching homes</h3><button className="btn line" onClick={clear}>Clear filters</button></div>}
      {hasMore&&<div ref={loadMoreRef} className="load-more" aria-live="polite">
        {result.isFetchingNextPage&&<p role="status">Loading more listings…</p>}
        {result.isFetchNextPageError&&<button className="btn line" onClick={()=>void next()}>Try loading more</button>}
      </div>}
      {office&&<p className="fine">Commute baselines powered by <a href="https://www.geoapify.com/">Geoapify</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a></p>}
    </section></main><div className="dock" inert={mapExpanded}><button className="pill-dark" onClick={()=>{setMobileMap(v=>!v);setPlacing(false)}}><Icon name="map"/>{mobileMap?'List':'Show map'}</button></div></>}
  </div>{openId && <ListingDetail key={openKind+':'+openId} kind={openKind} modalId={openId} initialCard={openCard} onClose={closeDetail}/>}</>
}
