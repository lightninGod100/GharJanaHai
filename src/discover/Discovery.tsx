import { resolveCity, type CityConfig } from '../cities'
import { formatListingTitle } from '../listingLayout'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { ErrorState } from '../components/ui/ErrorState'
import { SiteFooter } from '../components/SiteFooter'
import { lazyMap } from '../components/lazyMap'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/session'
import { useIsDev } from '../auth/useIsDev'
import { useOffice } from '../commute/Office'
import { useHubs, useCommutePages, isPoint, type Hub, type Point } from '../commute/data'
import { catalogKey, fetchCatalog, listingDetailOptions, platforms, type Platform, type Card, type CatalogSort, type Extent, type Pin } from './catalog'
import { ExploreControls, readFilters } from './ExploreControls'
import { maxLocationSelections, normalizeLocation as normalize, readCategories, readLocations, resolveLocationTerms } from './exploreSelections'
import { Bone, LoadingStatus, Repeat } from '../components/Skeleton'
import { ExploreCard, ExploreCardSkeleton, MiniCard } from './ExploreCard'
import { Icon } from './ExploreIcon'
import { useListingReviews } from './useListingReviews'
import { photoOptions } from '../connect/data'
import './discovery.css'
import './explore.css'
const ListingDetail = lazy(() => import('./ListingDetail').then(m => ({default: m.ListingDetail})))
const ListingReviewList = lazy(() => import('./ListingReview').then(m => ({default: m.ListingReviewList})))
const DiscoveryMap = lazyMap(() => import('./DiscoveryMap'), <div className="map-status">Loading map…</div>)
type ExploreSort = CatalogSort | 'near'
function findHub(hubs:Hub[], value:string) {
  const aliases:Record<string,string>={'baner it park':'baner-balewadi','cybercity magarpatta':'magarpatta-cybercity'}
  const term=normalize(value)
  return hubs.find(h=>normalize(h.name)===term||normalize(h.slug)===term||h.slug===aliases[term])
}
export function Discovery() {
  const [params]=useSearchParams()
  const city=resolveCity(params.get('city'))
  return <CityDiscovery key={city.slug} city={city}/>
}

function CityDiscovery({city}: {city:CityConfig}) {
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
  const categories=useMemo(()=>readCategories(params.get('category')),[params])
  const [sort,setSort]=useState<ExploreSort | ''>('')
  const [mapVisible,setMapVisible]=useState(false)
  const mapToggle=useRef<HTMLButtonElement>(null)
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
  const hubsQuery=useHubs(city.slug)
  const hubs=useMemo(()=>hubsQuery.data?.hubs??[],[hubsQuery.data])
  const hubText=params.get('hub')?.trim()??''
  const hub=hubText ? findHub(hubs,hubText) : undefined
  const resolvingHub=!!hubText&&hubsQuery.isPending
  const homeLocation=hub||resolvingHub?'':hubText
  const locationSelectionLimit=maxLocationSelections-Number(resolveLocationTerms([],homeLocation).length>0)
  const locations=useMemo(()=>readLocations(params.get('q'),locationSelectionLimit),[params,locationSelectionLimit])
  const locationTerms=useMemo(()=>resolveLocationTerms(locations,homeLocation),[locations,homeLocation])
  const pinParam=params.get('pin')
  const coords=useMemo(()=>pinParam?.split(',').map(Number),[pinParam])
  const dest=useMemo(()=>{
    const [west,south,east,north]=city.extent
    const inCity=([lng,lat]:Point)=>lng>=west&&lng<=east&&lat>=south&&lat<=north
    if(isPoint(coords))return {kind:'custom' as const,point:coords}
    if(hub)return {kind:'hub' as const,slug:hub.slug}
    if(hubText||pinParam)return null
    if(stored?.kind==='custom'&&inCity(stored.point))return stored
    if(stored?.kind==='hub'&&hubs.some(h=>h.slug===stored.slug))return stored
    return null
  },[city,coords,hub,hubs,hubText,pinParam,stored])
  const officeHub=hubs.find(h=>dest?.kind==='hub'&&h.slug===dest.slug)
  const point=dest?.kind==='custom'?dest.point:officeHub?.point
  const office=dest?.kind==='custom'?'Your office pin':officeHub?.name??''
  const activeSort=(sort==='near'&&!office?'':sort)||(office?'near':'recommended')
  const catalogSort=activeSort==='near'?'recommended':activeSort
  const rpcFilters=useMemo(()=>{
    const next={...filters}
    if(locationTerms.length)next.locations=locationTerms
    if(next.min_rent!==undefined||next.max_rent!==undefined)next.monthly_budget=true
    if(photoMode)delete next.has_photos
    if(platform)next.platform=platform
    if(photoMode)next.photo_mode=photoMode
    if(showTest)next.show_test=true
    return next
  },[filters,locationTerms,platform,photoMode,showTest])
  const result=useInfiniteQuery({
    enabled:ready&&!reviewing&&!resolvingHub,
    queryKey:['explore',city.slug,user?.id ?? null,isDev,categories,rpcFilters,catalogSort],
    queryFn:({pageParam,signal})=>fetchCatalog(city.extent,categories,rpcFilters,pageParam,signal,
      {sort:catalogSort,include_pins:false}),
    initialPageParam:null as Parameters<typeof fetchCatalog>[3],getNextPageParam:page=>page.next_cursor??undefined,staleTime:30000,retry:1,
  })
  const loaded=useMemo(()=>result.data?.pages.flatMap(p=>p.cards)??[],[result.data])
  const pinLocalities=useMemo(()=>new Map(loaded.map(c=>[c.id,normalize(c.locality)])),[loaded])
  const pinQuery=useQuery({
    enabled:ready&&!reviewing&&!resolvingHub&&mapVisible,
    queryKey:['explore-pins',city.slug,user?.id ?? null,isDev,categories,rpcFilters],
    queryFn:({signal})=>fetchCatalog(city.extent,categories,rpcFilters,null,signal,{include_pins:true,page_size:1}),
    staleTime:30000,retry:1,
  })
  const allPins=useMemo(()=>pinQuery.data?.pins??[],[pinQuery.data])
  const commute=useCommutePages(result.data?.pages??[],dest)
  const matching=useMemo(()=>area?loaded.filter(c=>
    c.point[0]>=area[0]&&c.point[0]<=area[2]&&c.point[1]>=area[1]&&c.point[1]<=area[3]
  ):loaded,[loaded,area])
  const pins=useMemo(()=>{
    if(!area)return allPins
    const ids=new Set(matching.map(c=>catalogKey(c)))
    return allPins.filter(p=>ids.has(catalogKey(p)))
  },[matching,area,allPins])
  const active=selected&&(pins.some(p=>catalogKey(p)===catalogKey(selected))||matching.some(c=>catalogKey(c)===catalogKey(selected)))?selected:null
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
  const needsAll=!!area||activeSort==='near'
  const pageCount=result.data?.pages.length??0
  const next=result.fetchNextPage
  useEffect(()=>{
    if(!reviewing&&pageCount<6&&result.hasNextPage&&!result.isFetching&&!result.isFetchNextPageError&&(needsAll||loaded.length<limit))void next()
  },[reviewing,pageCount,needsAll,limit,loaded.length,result.isFetching,result.hasNextPage,result.isFetchNextPageError,next])
  const ranked=useMemo(()=>{
    if(activeSort!=='near')return matching
    const distance=(c:Card)=>{
      const m=commute[catalogKey(c)]
      return m?.baseline?.car_seconds??(m?.straight_line_m!=null?1e8+m.straight_line_m:Infinity)
    }
    return [...matching].sort((a,b)=>distance(a)-distance(b))
  },[activeSort,matching,commute])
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
  function clearLocation(includeLocalities: boolean) {
    setOffice(null)
    update({hub:null,pin:null,...(includeLocalities && {q:null})})
    setSort('')
    setPlacing(false)
  }
  const setHub=useCallback((h:Hub)=>{
    setOffice({kind:'hub',slug:h.slug})
    update({hub:h.slug,pin:null})
    setSort('')
    setPlacing(false)
  },[setOffice,update])
  function clear(){setParams(params.has('city')?{city:city.slug}:{});setOffice(null);setArea(null);setSort('');setSelected(null);setLimit(24)}
  const showCardOnMap = useCallback((card: Card) => {
    setMapVisible(true)
    setSelected(card)
    setFocusKey(n => n + 1)
  }, [])
  function showMap(){setMapVisible(true)}
  const hideMap=useCallback(()=>{
    setMapVisible(false);setMapExpanded(false);setPlacing(false);setSelected(null);setArea(null);setHover(null)
    requestAnimationFrame(()=>mapToggle.current?.focus({preventScroll:true}))
  },[])
  function drop(){showMap();setPlacing(v=>!v)}
  const place=useCallback((point:Point)=>{
    setOffice({kind:'custom',point})
    update({hub:null,pin:point.join(',')})
    setPlacing(false)
    setSort('')
  },[setOffice,update])
  useEffect(()=>{
    const escape=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.key!=='Escape')return
      if(mapExpanded){setMapExpanded(false);return}
      if(placing){setPlacing(false);return}
      if(mapVisible&&matchMedia('(max-width:760px)').matches)hideMap()
    }
    window.addEventListener('keydown',escape);return ()=>window.removeEventListener('keydown',escape)
  },[hideMap,mapExpanded,mapVisible,placing])
  const [mobile,setMobile]=useState(()=>matchMedia('(max-width:760px)').matches)
  useEffect(()=>{const mq=matchMedia('(max-width:760px)');const change=()=>setMobile(mq.matches);mq.addEventListener('change',change);return()=>mq.removeEventListener('change',change)},[])
  const firstPage=result.data?.pages[0]
  const useServerTotals=!area&&typeof firstPage?.total_vacancies==='number'&&typeof firstPage?.total_places==='number'
  const totalVacancies=useServerTotals?firstPage.total_vacancies!:matching.filter(p=>p.kind!=='place').length
  const totalPlaces=useServerTotals?firstPage.total_places!:matching.filter(p=>p.kind==='place').length
  const searching = !matching.length && !result.isFetchNextPageError &&
    (result.isFetchingNextPage || (needsAll && pageCount < 6 && !!result.hasNextPage))
  const loadingListings = result.isPending || searching
  const initialFailed = result.isError && !firstPage
  const totalCount=totalVacancies+totalPlaces
  const mobileOverlay=mobile&&mapVisible&&!reviewing
  return <><div inert={!!open} className={'explore-page'+(mobileOverlay?' mmap':'')+(!mapVisible||reviewing?' nomap':'')}>
    {mapExpanded&&<div className="map-pop-scrim" aria-hidden="true" onClick={()=>setMapExpanded(false)}/>}
    <ExploreControls inert={mapExpanded} {...{city,categories,locations,locationSelectionLimit,filters,params,update,clear,hubs,office,mobile}} count={firstPage ? totalCount : undefined} onHub={setHub} onClearLocation={clearLocation} onPlace={()=>{showMap();setPlacing(true)}}>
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
            <button key={value} type="button" aria-pressed={(photoMode??(rpcFilters.has_photos?'with':''))===value}
              onClick={()=>update({photo_mode:value||null,has_photos:null})}>{label}</button>)}
        </div>
        <label><input type="checkbox" checked={showTest}
          onChange={event=>setShowTest(event.target.checked)}/>Show test data</label></>}
      </div></div>}
    </ExploreControls>
    {reviewing?<Suspense fallback={null}><ListingReviewList reviewQuery={reviewQuery} showTest={showTest} onShowTest={setShowTest}
      lock={reviewLock} busy={reviewBusy} onBusy={setReviewBusy}/></Suspense>:<main className={'ws'+(!mapVisible?' nomap':'')}>
    {mapVisible&&<aside id="mapcol" className={'mapcol'+(placing?' dropping':'')+(mapExpanded?' expanded':'')}
      role={mapExpanded?'dialog':undefined} aria-modal={mapExpanded||undefined} aria-label={city.name+' map'}>
      <ErrorBoundary variant="inline" message="Map couldn't load right now."><DiscoveryMap {...{city}} cards={pins} localities={pinLocalities} hubs={hubs} office={point} officeName={office}
        selected={active??undefined} hover={hover??cardHover} placing={placing} onHover={setHover} onSelect={setSelected}
        onHub={setHub} onPlace={place} onArea={setArea} resetKey={resetKey} focusKey={focusKey}/></ErrorBoundary>
      {pinQuery.isError && <div className="map-pin-error">
        <ErrorState size="inline" kind="load" icon="map" title="Pins could not load."
          onRetry={() => void pinQuery.refetch()} retrying={pinQuery.isFetching} />
      </div>}
      {mapExpanded?<button type="button" className="map-ico-btn map-close-btn" aria-label="Close fullscreen map" onClick={()=>setMapExpanded(false)}>&#215;
        <span className="map-tip" aria-hidden="true">Close fullscreen map</span>
      </button>:mobile&&<button type="button" className="ctl map-mobile-hide" onClick={hideMap}>
        <Icon name="map"/>Hide map
      </button>}
      <div className="drop-hint" hidden={!placing}>Click the map to set your office · Esc to cancel</div>
      <div className="legend" hidden={!!active}>{[['','Exact society'],['ap','Approx. area'],['pg','Directory PG'],['hub','IT hub']].map(([c,t])=><span key={t}><i className={'lg '+c}/>{t}</span>)}</div>
      {selectedCard?<MiniCard onOpen={openDetail} card={selectedCard} close={()=>setSelected(null)}/>:active&&
        <div className="mini"><div className="mph"/><div className="mb">
          <button className="x" aria-label="Close preview" onClick={()=>setSelected(null)}>&#215;</button>
          <strong className="mt">{formatListingTitle(active.title)}</strong>
          {pinDetail.isError ? <ErrorState size="inline" kind="load" title="Could not load preview."
            onRetry={() => void pinDetail.refetch()} retrying={pinDetail.isFetching} />
            : pinDetail.isPending ? <span role="status">Loading preview…</span>
            : <ErrorState size="inline" kind="missing" title="Listing unavailable." />}
        </div></div>}
      <div className="map-actions">
        <button type="button" className={'map-ico-btn'+(placing?' armed':'')} aria-label="Drop office pin" aria-pressed={placing} onClick={drop}>
          <Icon name="pin"/><span className="map-tip" aria-hidden="true">Drop office pin</span>
        </button>
        <button type="button" className="map-ico-btn" aria-label="Reset map" onClick={()=>{clearLocation(true);setArea(null);setResetKey(n=>n+1)}}>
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
    </aside>}<section className="feed" id="feed" aria-label="Listings" inert={mapExpanded||mobileOverlay}>
      <div className="rbar"><div><p className="eyebrow">{city.name} · all-in cost ledger</p><h1>{!firstPage?'Homes in '+city.name:totalCount+' homes in '+city.name}</h1>
      {!initialFailed && <p className="sum">{loadingListings ? <span className="skel-wave" aria-hidden="true"><Bone w="164px" /></span> :
        <><b>{totalVacancies}</b> vacancies · <b>{totalPlaces}</b> directory PGs</>}</p>}</div>
      <div className="rbar-ctl"><label className="sort">Sort<select aria-label="Sort listings" value={activeSort} onChange={e=>{setSort(e.target.value as ExploreSort);setLimit(24)}}>
        <option value="recommended">Recommended</option>
        <option value="fresh">Freshest first</option>
        <option value="monthly_asc">Lowest monthly</option><option value="monthly_desc">Highest monthly</option>
        <option value="signing_asc">Lowest move-in</option><option value="signing_desc">Highest move-in</option>
        {office&&<option value="near">Nearest office</option>}</select></label>
        {!mobileOverlay&&<button type="button" ref={mapToggle} className="ctl" aria-expanded={mapVisible}
          aria-controls={mapVisible?'mapcol':undefined} onClick={mapVisible?hideMap:showMap}>
          <Icon name="map"/>{mapVisible?'Hide map':'Show map'}
        </button>}</div></div>
      {office&&<p className="note">Commute to {office} · Locality drive estimates where available, otherwise straight-line distance.</p>}
      {area&&<button className="btn text" onClick={()=>setArea(null)}>Show all of {city.name}</button>}
      {loadingListings && !openId && <LoadingStatus>Loading {city.name} listings…</LoadingStatus>}
      <div aria-busy={loadingListings || undefined}>
        <div className="list" id="list">{shown.map((c,index)=><ExploreCard index={index} onOpen={openDetail} key={catalogKey(c)} card={c} isDev={isDev} selected={false} hovered={cardHover===c.id} onPrefetch={prefetchDetail}
          onHover={setCardHover} onMap={showCardOnMap} office={office} commute={commute[catalogKey(c)]}/>)}</div>
        {loadingListings && <div className="list"><Repeat n={8}><ExploreCardSkeleton office={office} /></Repeat></div>}
      </div>
      {initialFailed ? <ErrorState size="panel" kind="load" title="Listings couldn’t load."
        description="Your filters are still selected. Try again to load matching listings."
        onRetry={() => void result.refetch()} retrying={result.isFetching} />
        : !loadingListings && !matching.length && !result.isFetching && !result.isFetchNextPageError &&
          <div className="empty"><h3>No matching homes</h3><button className="btn line" onClick={clear}>Clear filters</button></div>}
      {hasMore&&<div ref={loadMoreRef} className="load-more" aria-live="polite">
        {result.isFetchingNextPage&&!loadingListings&&<p role="status">Loading more listings…</p>}
      </div>}
      {result.isFetchNextPageError && <ErrorState size="inline" kind="load" title="More listings couldn’t load."
        retryLabel="Try loading more" onRetry={() => void next({ cancelRefetch: false })} />}
      {office&&<p className="fine">Commute baselines powered by <a href="https://www.geoapify.com/">Geoapify</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a></p>}
    </section></main>}
    {!reviewing && result.isSuccess && !hasMore &&
      <div className="explore-footer" inert={mapExpanded || mobileOverlay}>
        <SiteFooter mode="editorial" theme="light" showBanner={false} />
      </div>}
  </div>{openId && <Suspense fallback={null}><ListingDetail key={openKind+':'+openId} kind={openKind} modalId={openId} initialCard={openCard} onClose={closeDetail}/></Suspense>}</>
}
