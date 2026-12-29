import { ErrorState } from '../components/ui/ErrorState'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { cityConfigs, findCity } from '../cities'
import { useAuth } from '../auth/session'
import { Navbar } from '../components/Navbar'
import { Bone, LoadingStatus, Repeat } from '../components/Skeleton'
import { HomeDialog, useBuddyDialog } from '../home/People'
import { listSearchBuddiesPage, seekerModeLabels, type BuddyPageQuery, type BuddySort, type SeekerMode } from './data'
import { BuddyDirectoryCard, BuddyDirectoryCardSkeleton } from './BuddyDirectoryCard'
import './buddies-page.css'

const intentFilters = [
  ['', 'All'],
  ['team_up', seekerModeLabels.team_up],
  ['room_seeker', seekerModeLabels.room_seeker],
] as const

function Skyline() {
  return <svg className="buddies-sky" viewBox="0 0 250 125" aria-hidden="true">
    <circle fill="#ffce51" cx="166" cy="48" r="40"/>
    <g stroke="#302b22" strokeWidth="1.8" strokeLinejoin="round" fill="#fff">
      <path d="M3 117h242M30 117V60h49v57M22 60l33-29 31 29ZM78 117V37h60v80M73 37h70V27H73zM87 27V15h22v12M137 117V65h67v52M133 65l37-28 39 28Z"/>
      <path d="M41 117V85h19v32M153 117V88h16v29M95 117V94h25v23" fill="#f6f1e6"/>
      <path d="M92 48h12v13H92zM114 48h12v13h-12zM92 71h12v13H92zM114 71h12v13h-12zM178 76h13v16h-13zM45 68h14v10H45z" fill="#ffce51"/>
      <path d="M88 64h42M88 87h42M10 21q6-3 11 4 3-7 10-6M196 22q6-3 10 3 3-6 9-5" fill="none"/>
      <path fill="#95b59c" d="M18 108q-15-4-7-28 8-24 15 0t-8 28ZM222 103q-20-2-9-37t18 0q12 36-9 37Z"/>
      <path d="M222 117V75m-204 42V88"/>
    </g>
  </svg>
}

function useDebounced(value: string) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), 300)
    return () => window.clearTimeout(timer)
  }, [value])
  return settled
}

export default function BuddiesPage() {
  const [params, setParams] = useSearchParams()
  const latestParams = useRef(params)
  useLayoutEffect(() => { latestParams.current = params }, [params])
  const [sort, setSort] = useState<BuddySort>('newest')
  const selectedCity = findCity(params.get('city'))
  const city = selectedCity?.slug ?? 'all'
  const intent = params.get('mode')
  const mode: SeekerMode | undefined = intent === 'team_up' || intent === 'room_seeker' ? intent : undefined
  const areaInput = params.get('area') ?? ''
  const area = useDebounced(areaInput.trim().toLowerCase())
  const budget = useDebounced(params.get('max_budget') ?? '')
  const genderInput = params.get('gender')
  const gender = genderInput === 'female' || genderInput === 'male' ? genderInput : ''
  const budgetInput = params.get('max_budget') ?? ''
  // Stored budgets are PostgreSQL integers. A larger ceiling matches the same rows.
  const maxBudget = /^\d+$/.test(budget) ? Math.min(Number(budget), 2_147_483_647) : null
  const { user, ready } = useAuth()
  const buddies = useInfiniteQuery({
    queryKey: ['home', 'buddies', 'directory', city, mode, area, gender, maxBudget, sort, user?.id ?? 'public'],
    queryFn: ({ pageParam, signal }) => listSearchBuddiesPage({
      city, mode: mode ?? null, area, gender: gender || null, max_budget: maxBudget,
      sort, page_size: 24, cursor: pageParam,
    }, signal),
    initialPageParam: null as BuddyPageQuery['cursor'],
    getNextPageParam: page => page.next_cursor,
    enabled: ready,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
    gcTime: user ? 0 : 5 * 60_000,
  })
  const { dialog, setDialog, connect } = useBuddyDialog()
  const { fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = buddies
  const sentinel = useRef<HTMLDivElement>(null)
  const visible = buddies.data?.pages.flatMap(page => page.items) ?? []
  const total = buddies.data?.pages[0]?.total

  useEffect(() => {
    const target = sentinel.current
    if (!target || !hasNextPage || isFetching || isFetchNextPageError || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void fetchNextPage({ cancelRefetch: false })
    }, { rootMargin: '420px 0px' })
    observer.observe(target)
    return () => observer.disconnect()
  }, [fetchNextPage, hasNextPage, isFetching, isFetchNextPageError])

  function clearFilters() {
    latestParams.current = new URLSearchParams()
    setParams(latestParams.current)
    setSort('newest')
  }

  function filter(name: string, value: string, replace = false) {
    const next = new URLSearchParams(latestParams.current)
    if (value) next.set(name, value)
    else next.delete(name)
    latestParams.current = next
    setParams(next, { replace })
  }

  return <div className="buddies-page">
    <Navbar surface="app" />
    <main className="buddies-rail">
      <header className="buddies-heading">
        <div>
          <div className="buddies-live">Active searches across {cityConfigs.length} cities</div>
          <h1>House-hunt together</h1>
          <p>Find someone to look for a flat with, or meet people looking for a room.</p>
        </div>
        <Skyline />
        <Link className="buddies-primary" to="/post-search"><span aria-hidden="true">＋</span>Post your search</Link>
      </header>

      <section className="buddies-filters" aria-label="Filter searches">
        <div className="buddies-intents" role="group" aria-label="Search intent">
          {intentFilters.map(([value, label]) =>
            <button key={value} type="button" aria-pressed={(mode ?? '') === value}
              onClick={() => filter('mode', value)}>{label}</button>
          )}
        </div>
        <div className="buddies-fields">
          <select aria-label="City" value={city} onChange={event => filter('city', event.target.value === 'all' ? '' : event.target.value)}>
            <option value="all">All cities</option>
            {cityConfigs.map(({ slug, name }) => <option key={slug} value={slug}>{name}</option>)}
          </select>
          <input type="search" aria-label="Area" value={areaInput} placeholder="Search by area"
            onChange={event => filter('area', event.target.value, true)} />
          <select aria-label="Gender" value={gender} onChange={event => filter('gender', event.target.value)}>
            <option value="">Any gender</option><option value="female">Female</option><option value="male">Male</option>
          </select>
          <input type="number" aria-label="Max budget (₹)" inputMode="numeric" min={0} step={1} value={budgetInput}
            placeholder="Max budget ₹" onChange={event => filter('max_budget', event.target.value, true)} />
          <button className="buddies-clear" type="button" onClick={clearFilters}>Clear filters</button>
        </div>
      </section>

      <div className="buddies-summary">
        <strong role="status" aria-live="polite">
          {buddies.isPending ? <span className="skel-wave" aria-hidden="true"><Bone w="98px" /></span>
            : total !== undefined && (total + (total === 1 ? ' search' : ' searches') + (selectedCity ? ' in ' + selectedCity.name : ''))}
        </strong>
        <select aria-label="Sort results" value={sort} onChange={event => setSort(event.target.value as BuddySort)}>
          <option value="newest">Newest first</option>
          <option value="budget-asc">Budget low to high</option>
          <option value="budget-desc">Budget high to low</option>
        </select>
      </div>
      {buddies.isPending && <LoadingStatus>Loading searches…</LoadingStatus>}
      {buddies.isFetchingNextPage && <LoadingStatus>Loading more searches…</LoadingStatus>}
      <section className="buddies-results" aria-label="People looking for a flat or room"
        aria-busy={buddies.isPending || buddies.isFetchingNextPage || undefined}>
        {buddies.isPending ? <Repeat n={8}><BuddyDirectoryCardSkeleton /></Repeat>
          : buddies.isError && !buddies.data ? <div className="buddies-feedback">
            <ErrorState size="panel" kind="load" title="Searches could not be loaded."
              retryLabel="Try again" onRetry={() => void buddies.refetch()} retrying={buddies.isFetching} />
          </div>
          : visible.length ? visible.map(buddy => <BuddyDirectoryCard key={buddy.id} buddy={buddy} onConnect={connect} />)
          : <div className="buddies-empty">
            <h2>No matches yet</h2>
            <p>No searches match your filters.</p>
          </div>}
        {buddies.isFetchingNextPage && <Repeat n={4}><BuddyDirectoryCardSkeleton /></Repeat>}
        {isFetchNextPageError && <div className="buddies-feedback">
          <ErrorState size="inline" kind="load" title="More searches could not be loaded."
            retryLabel="Retry loading more searches" onRetry={() => void fetchNextPage({ cancelRefetch: false })} />
        </div>}
      </section>
      {hasNextPage && <div ref={sentinel} className="buddies-scroll-sentinel" aria-hidden="true" />}
    </main>
    {dialog && <HomeDialog state={dialog} close={() => setDialog(null)} />}
  </div>
}
