import { LoadingStatus } from '../components/Skeleton'
import { PendingRows } from './PendingRows'
import { formatListingTitle } from '../listingLayout'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, NavLink, useSearchParams } from 'react-router-dom'
import { cities, findCity, type CitySlug } from '../cities'
import { platforms, type Platform } from '../discover/catalog'
import { curatorQueryOptions, getTabCounts, tabCountsKey, curationKey, curatorBuddyPostsOptions, curatorRoomPostsOptions, curatorTestimonialsOptions, getIncompleteIngest, getQueue, isCurator, reportOptions, resolveReport, type IncompleteCursor, type QueueCursor, type QueueItem, type QueueSort, type QueueStatus } from './data'
import { categoryLabel, fetchedLabel, flagLabel, httpsUrl, postedLabel, rentLabel } from './presentation'
import { ReviewDialog } from './ReviewDialog'
import { CuratorTestimonials } from './Testimonials'
import { RoomPosts } from './RoomPosts'
import type { PostReviewFilters } from './PostReview'
import { BuddyPosts } from './BuddyPosts'
import './curation.css'
import { ErrorState } from '../components/ui/ErrorState'

export function CuratorOnly({owner,children}:{owner:string;children:ReactNode}) {
  const role=useQuery({queryKey:['hunt',owner,'curator-role'],queryFn:({signal})=>isCurator(signal),retry:false})
  if (role.isPending) return <p role="status">Checking curator access&#8230;</p>
  if (role.isError) return <ErrorState size="page" kind="load" title={<>Couldn't <em>verify access</em></>}
    description="Try again to check your curator access." onRetry={() => void role.refetch()} retrying={role.isFetching}
    secondary={{ label: 'Back to My Hunt', to: '/hunt' }} />
  if (role.data !== true) return <ErrorState size="page" kind="access" title={<><em>Curator access</em> required</>}
    description="This page is restricted to curators."
    primary={{ label: 'Back to My Hunt', to: '/hunt' }} secondary={{ label: 'Back to Explore', to: '/explore' }} />
  return <>{children}</>
}

export function CuratorNav({owner}:{owner:string}) {
  const role=useQuery({queryKey:['hunt',owner,'curator-role'],queryFn:({signal})=>isCurator(signal),retry:false})
  return role.data ? <NavLink className={({isActive})=>isActive ? 'nav-a active' : 'nav-a'} to="/curator">Curation</NavLink> : null
}

const tabs = {
  pending: 'Pending',
  needs_changes: 'Comments',
  approved: 'Approved',
  dismissed: 'Dismissed',
  expired: 'Expired',
  incomplete: 'Incomplete',
  reports: 'Reports',
  room_posts: 'Room posts',
  buddy_posts: 'Buddy posts',
  testimonials: 'Testimonials',
} as const
type Tab = keyof typeof tabs
const platformOrder: Platform[] = ['facebook', 'reddit', 'telegram', 'nobroker', 'magicbricks', 'nextflat', 'rentmeup', 'channel', 'flatmate', 'direct']

export function CuratorQueue({ owner }: { owner: string }) {
  const [params, setParams] = useSearchParams()
  const requested = params.get('status') ?? ''
  const tab = Object.hasOwn(tabs, requested) ? requested as Tab : 'pending'
  const postTab = tab === 'room_posts' || tab === 'buddy_posts'
  const submissionTab = postTab || tab === 'testimonials'
  const mainTab = tab !== 'incomplete' && tab !== 'reports' && !submissionTab
  const issueTab = mainTab || tab === 'incomplete'
  const status: QueueStatus = mainTab ? tab : 'pending'
  const q = params.get('q') ?? ''
  const selectedPlatform = params.get('platform') ?? ''
  const platform = Object.hasOwn(platforms, selectedPlatform) ? selectedPlatform as Platform : undefined
  const selectedCity = params.get('city')
  const city = findCity(selectedCity)?.slug
  const date = params.get('post_date') ?? ''
  const postFilters: PostReviewFilters = {
    city,
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '',
    sort: params.get('post_sort') === 'asc' ? 'asc' : 'desc',
  }
  const flag = params.get('flag') ?? ''
  const incompleteFlag = tab === 'incomplete' && flag ? flag : undefined
  const showTest = params.get('show_test') === '1'
  const sort: QueueSort = params.get('sort') === 'fetched_asc' ? 'fetched_asc' : 'fetched_desc'
  const [input, setInput] = useState({ urlValue: q, value: q })
  if (input.urlValue !== q) setInput({ urlValue: q, value: q })
  const search = input.urlValue === q ? input.value : q
  const [selection, setSelection] = useState<QueueItem | null>(null)
  const fallbackFocus = useRef<HTMLHeadingElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)
  const filters = { status, q: q || undefined, platform, city, flag: mainTab && flag ? flag : undefined, show_test: showTest || undefined, sort }
  const queue = useInfiniteQuery({
    queryKey: [...curationKey(owner), filters],
    initialPageParam: null as QueueCursor | null,
    queryFn: ({ pageParam, signal }) => getQueue(filters, pageParam, signal),
    getNextPageParam: page => page.next_cursor ?? undefined,
    ...curatorQueryOptions,
    enabled: mainTab,
  })
  const incomplete = useInfiniteQuery({
    queryKey: ['hunt', owner, 'incomplete-ingest', showTest, city, incompleteFlag, sort],
    initialPageParam: 0 as IncompleteCursor,
    queryFn: ({ pageParam, signal }) => getIncompleteIngest(showTest, city, incompleteFlag, sort, pageParam, signal),
    getNextPageParam: page => page.nextPage,
    ...curatorQueryOptions,
    enabled: tab === 'incomplete',
  })
  const incompleteFirst = incomplete.data?.pages[0]
  // Local Vite can preview against the previous schema. The cursor also signals the new RPC is installed.
  const [hasCounts, setHasCounts] = useState(!import.meta.env.DEV || import.meta.env.VITE_CURATOR_TAB_COUNTS === 'true')
  useEffect(() => {
    if (incompleteFirst && 'next_cursor' in incompleteFirst) setHasCounts(true)
  }, [incompleteFirst])
  const badges = useQuery({
    enabled: hasCounts,
    queryKey: [...tabCountsKey(owner), showTest, city],
    queryFn: ({ signal }) => getTabCounts(showTest, city, signal),
    ...curatorQueryOptions,
  })
  const reports = useQuery({ ...reportOptions(owner, showTest, city, sort), enabled: tab === 'reports' })
  const testimonials = useQuery({ ...curatorTestimonialsOptions(owner), enabled: tab === 'testimonials' })
  const roomPosts = useQuery({ ...curatorRoomPostsOptions(owner), enabled: tab === 'room_posts' })
  const buddyPosts = useQuery({ ...curatorBuddyPostsOptions(owner), enabled: tab === 'buddy_posts' })
  const { fetchNextPage, hasNextPage, isFetching, isFetchNextPageError, isFetchingNextPage } = mainTab ? queue : incomplete
  const incompleteItems = incomplete.data?.pages.flatMap(page => page.items) ?? []
  const first = queue.data?.pages[0]
  const items = queue.data?.pages.flatMap(page => page.items) ?? []
  const incompleteTotal = incompleteFirst?.available_cities.reduce(
    (total, entry) => total + (!city || entry.city === city ? entry.count : 0), 0,
  )
  const counts = {
    ...first?.counts,
    incomplete: incompleteTotal,
    reports: reports.data?.filtered_total,
    testimonials: testimonials.data?.length,
    room_posts: roomPosts.data?.filter(post => post.state === 'pending_review').length,
    buddy_posts: buddyPosts.data?.filter(post => post.state === 'pending_review').length,
    ...badges.data,
  }
  const activeFilters = !!(selectedCity || showTest || sort === 'fetched_asc' || (issueTab && flag) || (mainTab && (search || q || selectedPlatform)))
  const availableFlags = mainTab ? first?.available_flags : incompleteFirst?.available_flags
  const availablePlatforms = first?.available_platforms
  const platformCounts = new Map(availablePlatforms?.map(({ platform, count }) => [platform, count]))
  const availableCities = postTab ? undefined : mainTab ? first?.available_cities
    : tab === 'incomplete' ? incompleteFirst?.available_cities : reports.data?.available_cities
  const cityCounts = new Map(availableCities?.map(({ city, count }) => [city, count]))

  useEffect(() => {
    const nextQuery = search.trim()
    if (nextQuery === q) return
    const timeout = window.setTimeout(() => {
      const next = new URLSearchParams(params)
      if (nextQuery) next.set('q', nextQuery)
      else next.delete('q')
      setParams(next, { replace: true, preventScrollReset: true })
    }, 300)
    return () => window.clearTimeout(timeout)
  }, [params, q, search, setParams])

  useEffect(() => {
    if (!issueTab || !sentinel.current || !hasNextPage || isFetching || isFetchNextPageError) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void fetchNextPage({ cancelRefetch: false })
    }, { rootMargin: '400px' })
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [fetchNextPage, hasNextPage, isFetching, isFetchNextPageError, issueTab, mainTab])

  function update(values: Record<string, string>) {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    if (next.toString() !== params.toString()) setParams(next, { preventScrollReset: true })
  }

  function clear() {
    setInput({ urlValue: q, value: '' })
    if (selection?.is_test) setSelection(null)
    update({ q: '', platform: '', city: '', flag: '', show_test: '', sort: '' })
  }

  return <div className="curation-shell">
    <header className="curation-header">
      <h1 tabIndex={-1} ref={fallbackFocus}>Curation</h1>
      <Link className="hunt-primary" to="/curator/intake">Start source intake</Link>
    </header>
    <div className="curation-toolbar">
      <nav className="curation-tabs" aria-label="Curation status">
        {(Object.keys(tabs) as Tab[]).map(value => <button key={value} type="button"
          aria-pressed={tab === value} onClick={() => update({ status: value })}>
          {tabs[value]} <span className={['testimonials', 'room_posts', 'buddy_posts'].includes(value) ? 'curation-chip' : undefined}>{counts[value] ?? '\u2013'}</span>
        </button>)}
      </nav>
      {tab !== 'testimonials' && <div className={postTab ? 'curation-filters curation-post-filters' : 'curation-filters'}>
        {mainTab && <>
          <label>Search<input type="search" value={search} placeholder="Title, locality or URL"
            onChange={event => setInput({ urlValue: q, value: event.target.value })}/></label>
          <label>Platform<select aria-label="Platform" value={platform ?? ''} onChange={event => update({ platform: event.target.value })}>
            <option value="">All platforms</option>
            {platformOrder.map(value => {
              const count = platformCounts.get(value) ?? 0
              if (availablePlatforms && count === 0 && value !== platform) return null
              return <option key={value} value={value}>
                {availablePlatforms ? `${platforms[value]} (${count})` : platforms[value]}
              </option>
            })}
          </select></label>
        </>}
        <label>City<select value={city ?? ''} onChange={event => update({ city: event.target.value })}>
          <option value="">All cities</option>
          {Object.values(cities).map(({ slug, name }) => <option key={slug} value={slug}>
            {availableCities ? `${name} (${cityCounts.get(slug) ?? 0})` : name}
          </option>)}
        </select></label>
        {postTab ? <>
          <label>Date<input type="date" value={postFilters.date}
            onChange={event => update({ post_date: event.target.value })}/></label>
          {postFilters.date && <button className="hunt-secondary" type="button"
            onClick={() => update({ post_date: '' })}>Clear date</button>}
          <label>Sort by date<select value={postFilters.sort}
            onChange={event => update({ post_sort: event.target.value === 'asc' ? 'asc' : '' })}>
            <option value="desc">Newest first</option>
            <option value="asc">Oldest first</option>
          </select></label>
        </> : <>
          {issueTab && <label>Issue<select aria-label="Issue" value={flag} onChange={event => update({ flag: event.target.value })}>
            <option value="">All issues</option>
            {flag && !availableFlags?.some(issue => issue.flag === flag) && <option value={flag}>
              {flagLabel(flag)}{availableFlags ? ' (0)' : ''}
            </option>}
            {availableFlags?.map(issue => <option key={issue.flag} value={issue.flag}>{flagLabel(issue.flag)} ({issue.count})</option>)}
          </select></label>}
          <label>Sort<select aria-label="Sort" value={sort}
            onChange={event => update({ sort: event.target.value === 'fetched_asc' ? 'fetched_asc' : '' })}>
            <option value="fetched_desc">Newest fetched</option>
            <option value="fetched_asc">Oldest fetched</option>
          </select></label>
          <label className="curation-check"><input type="checkbox" checked={showTest}
            onChange={event => {
              if (!event.target.checked && selection?.is_test) setSelection(null)
              update({ show_test: event.target.checked ? '1' : '' })
            }}/>Show test data</label>
          {activeFilters && <button className="hunt-secondary" type="button" onClick={clear}>Clear</button>}
          {mainTab && first?.counts && <span className="curation-count" role="status">Showing {items.length} of {first.counts.filtered_total} listings</span>}
          {tab === 'incomplete' && incompleteFirst?.filtered_total != null && <span className="curation-count" role="status">Showing {incompleteItems.length} of {incompleteFirst.filtered_total} imports</span>}
        </>}
      </div>}
    </div>
    {(mainTab && queue.isPending || tab === 'incomplete' && incomplete.isPending) &&
      <LoadingStatus>Loading listings…</LoadingStatus>}
    {mainTab && <section className="curation-results" aria-label={tabs[tab]} aria-busy={queue.isPending || undefined}>
      {queue.isPending && <PendingRows count={6} />}
      {queue.isError && !isFetchNextPageError && <QueueError retry={() => void queue.refetch()} retrying={queue.isRefetching}/>}
      {queue.isSuccess && items.length === 0 && <EmptyQueue clear={activeFilters ? clear : undefined}/>}
      {items.map(item => <QueueRow key={item.id} item={item} open={() => setSelection(item)}/>)}
    </section>}
    {tab === 'incomplete' && <section className="curation-results" aria-label="Incomplete imports" aria-busy={incomplete.isPending || undefined}>
      {incomplete.isPending && <PendingRows count={6} />}
      {incomplete.isError && !isFetchNextPageError && <QueueError retry={() => void incomplete.refetch()} retrying={incomplete.isFetching}/>}
      {incomplete.isSuccess && incompleteItems.length === 0 && <EmptyQueue/>}
      {incompleteItems.map(item => {
        const url = httpsUrl(item.canonical_url)
        return <article className="curation-incomplete" key={item.id}>
          <header className="curation-incomplete-header">
            <strong>{item.source.replace(/whatsapp/gi, 'Channel')}</strong>
            <FetchedDate value={item.seen_at}/>
          </header>
          <div className="curation-chips">{item.is_test && <span className="curation-chip">Test</span>}{item.flags.map(flag => <span key={flag} className="curation-chip issue">{flagLabel(flag)}</span>)}</div>
          {item.excerpt && <p>{item.excerpt}</p>}
          {url && <a href={url} target="_blank" rel="noopener noreferrer">Open original &#8599;</a>}
        </article>
      })}
    </section>}
    {issueTab && <>
      {hasNextPage && <div ref={sentinel} className="curation-sentinel" aria-hidden="true"/>}
      {isFetchingNextPage && <PendingRows count={3} />}
      {isFetchNextPageError && <QueueError retry={() => void fetchNextPage()}/>}
    </>}
    {tab === 'reports' && <ListingReports owner={owner} showState includeTest={showTest} city={city} sort={sort}/>}
    {tab === 'room_posts' && <RoomPosts owner={owner} posts={roomPosts} filters={postFilters} />}
    {tab === 'buddy_posts' && <BuddyPosts owner={owner} posts={buddyPosts} filters={postFilters} />}
    {tab === 'testimonials' && <CuratorTestimonials owner={owner} reviews={testimonials} />}
    {selection && (showTest || !selection.is_test) && <ReviewDialog key={selection.id} owner={owner}
      item={items.find(item => item.id === selection.id) ?? selection}
      close={() => setSelection(null)} fallbackFocus={fallbackFocus}/>}
  </div>
}

function FetchedDate({ value }: { value?: string | null }) {
  const label = fetchedLabel(value)
  return <span className="curation-muted curation-date">{label === 'Fetch date unknown' ? label : `Fetched ${label}`}</span>
}

function QueueRow({ item, open }: { item: QueueItem; open: () => void }) {
  const rent = rentLabel(item.preview)
  const url = httpsUrl(item.canonical_url) ?? httpsUrl(item.preview.source_url)
  const flags = [...new Set(item.flags)].filter(flag => rent !== null || flag !== 'rent_unconfirmed')
  const expired = flags.includes('expired')
  const otherFlags = flags.filter(flag => flag !== 'expired')
  const location = [item.locality_name, item.city && cities[item.city]?.name].filter(Boolean).join(', ')
  return <article className="curation-row">
    <button type="button" className="curation-row-open" onClick={open} aria-label={`Review ${formatListingTitle(item.preview.title)}`}>
      <span className="curation-row-heading">
        <strong>{formatListingTitle(item.preview.title)}</strong>
        {location && <span className="curation-muted">{location}</span>}
        <span className="curation-chip">{categoryLabel[item.preview.category]}</span>
      </span>
      <span className="curation-rent">{rent ?? <span className="curation-chip issue">Rent missing</span>}</span>
      <span className="curation-chips">
        <span className="curation-chip platform">{platforms[item.platform]}</span>
        {item.is_test && <span className="curation-chip">Test</span>}
        {expired && <span className="curation-chip issue">{flagLabel('expired')}</span>}
        {otherFlags.slice(0, expired ? 2 : 3).map(flag => <span key={flag} className="curation-chip issue">{flagLabel(flag)}</span>)}
        {flags.length > 3 && <span className="curation-chip">+{flags.length - 3}</span>}
        {item.duplicates.length > 0 && <span className="curation-chip issue">Possible duplicate</span>}
      </span>
      <span className="curation-row-dates">
        <span className="curation-muted curation-date">{postedLabel(item.posted_at ?? item.preview.posted_on)}</span>
        <FetchedDate value={item.fetched_at ?? item.created_at}/>
      </span>
      {item.reason && <span className="curation-muted curation-row-comment">{item.reason}</span>}
    </button>
    {url && <a className="curation-original" href={url} target="_blank" rel="noopener noreferrer"
      onClick={event => event.stopPropagation()} aria-label={`Open original post for ${formatListingTitle(item.preview.title)}`}>&#8599;</a>}
  </article>
}

function EmptyQueue({ clear }: { clear?: () => void }) {
  return <div className="curation-empty">
    <p>{clear ? 'No listings match' : 'Queue is clear'}</p>
    {clear && <button className="hunt-secondary" type="button" onClick={clear}>Clear</button>}
  </div>
}

function QueueError({ retry, retrying }: { retry: () => void; retrying?: boolean }) {
  return <ErrorState size="panel" kind="load" title="Could not load this queue."
    onRetry={retry} retryLabel="Try again" retrying={retrying} />
}

export function ListingReports({ owner, showState = false, includeTest, city, sort }: {
  owner: string; showState?: boolean; includeTest?: boolean; city?: CitySlug; sort?: QueueSort
}) {
  const cache = useQueryClient()
  const options = reportOptions(owner, includeTest, city, sort)
  const reports = useQuery(options)
  const locked = useRef(false)
  const handle = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: 'dismiss' | 'taken' | 'remove' }) => {
      try {
        await resolveReport(id, action)
        await Promise.all([
          cache.invalidateQueries({ queryKey: ['hunt', owner, 'reports'] }),
          cache.invalidateQueries({ queryKey: ['dev-listing-reviews'] }),
          cache.invalidateQueries({ queryKey: curationKey(owner) }),
          cache.invalidateQueries({ queryKey: tabCountsKey(owner) }),
          cache.invalidateQueries({ queryKey: ['public-catalog'] }),
          cache.invalidateQueries({ queryKey: ['public-listing'] }),
          cache.invalidateQueries({ queryKey: ['hunt', owner, 'owned-listings'] }),
        ])
      } finally {
        locked.current = false
      }
    },
  })

  function act(id: string, action: 'dismiss' | 'taken' | 'remove') {
    if (locked.current) return
    locked.current = true
    handle.mutate({ id, action })
  }

  if (showState && reports.isPending) return <>
    <LoadingStatus>Loading listing reports…</LoadingStatus>
    <div className="curation-results" aria-busy="true"><PendingRows count={6} /></div>
  </>
  if (showState && reports.isError) return <QueueError retry={() => void reports.refetch()} retrying={reports.isFetching}/>
  if (!reports.data?.items.length) return showState ? <EmptyQueue/> : null

  return <section className="hunt-panel curation-card" aria-label="Listing reports">
    {!showState && <h2>Listing reports</h2>}
    <ul>{reports.data.items.map(report => <li key={report.id}>
      <strong>{formatListingTitle(report.title)} · {report.kind}</strong>
      {report.is_test && <span className="curation-chip">Test</span>}
      {report.created_at && <div className="curation-muted curation-date">{fetchedLabel(report.created_at)}</div>}
      {report.reason && <p>{report.reason}</p>}
      {report.kind === 'claim' && <p>A claim does not change the current owner.</p>}
      <div className="hunt-actions">
        <button className="hunt-secondary" disabled={handle.isPending} onClick={() => act(report.id, 'dismiss')}>Dismiss</button>
        {report.kind !== 'claim' && <>
          <button className="hunt-secondary" disabled={handle.isPending} onClick={() => act(report.id, 'taken')}>Confirm taken</button>
          <button className="hunt-secondary" disabled={handle.isPending} onClick={() => act(report.id, 'remove')}>Remove vacancy</button>
        </>}
      </div>
    </li>)}</ul>
    {handle.error && <ErrorState size="inline" kind="inline" title={handle.error.message} />}
  </section>
}
