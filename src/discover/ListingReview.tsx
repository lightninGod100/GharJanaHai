import { useEffect, useRef, useState, type RefObject } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { resolveReport, type ListingReport } from '../curation/data'
import { flagLabel, httpsUrl, postedLabel } from '../curation/presentation'
import { supabase } from '../supabase'
import { DevUnpublish } from './DevUnpublish'
import { platforms, type Platform } from './catalog'
import '../curation/curation.css'
import './dev-tools.css'

const automatedIssues: Record<string, [string, string]> = {
  different_destination: ['Different destination', 'The original link opens a different page.'],
  sale_candidate: ['Possible sale', 'The source page indicates the property is for sale.'],
  removed_candidate: ['Possibly unavailable', 'The source page indicates the listing is unavailable.'],
  nsfw_candidate: ['Possible explicit content', 'Screening found possible explicit content in the source.'],
  suspicious_content: ['Suspicious content', 'Screening found signs of a possible scam or inappropriate content.'],
  unusual_rent: ['Unusual rent', 'The listed rent is outside the expected range.'],
  duplicate_source: ['Duplicate source', 'Another live listing uses the same source link.'],
}

const reportIssues: Record<ListingReport['kind'], [string, string]> = {
  claim: ['Ownership claim', 'Someone reported that this is their listing.'],
  taken: ['Reported as taken', 'Someone reported that the property is no longer available.'],
  remove: ['Removal requested', 'Someone requested that this listing be removed.'],
}

const platformHosts = {
  facebook: ['facebook.com', 'fb.com', 'fb.watch'],
  reddit: ['reddit.com', 'redd.it'],
  telegram: ['t.me', 'telegram.me', 'telegram.org'],
  nobroker: ['nobroker.in'],
  magicbricks: ['magicbricks.com'],
  nextflat: ['nextflat.in'],
  channel: ['whatsapp.com', 'wa.me'],
  flatmate: ['flatmate.in'],
} satisfies Partial<Record<Platform, string[]>>

function sourcePlatform(source: string | null): Platform | undefined {
  if (!source) return undefined
  try {
    const host = new URL(source).hostname.replace(/\.$/, '')
    const match = (Object.keys(platformHosts) as (keyof typeof platformHosts)[]).find(platform =>
      platformHosts[platform].some(domain => host === domain || host.endsWith('.' + domain)),
    )
    return match ?? 'direct'
  } catch {
    return undefined
  }
}

type Review = {
  listing_id: string; revision: string; title: string; reason: string
  source_url: string | null; final_url: string | null; checked_at: string; is_test: boolean
}
type UserReport = ListingReport & { created_at: string; listing_available: boolean; is_test: boolean }
type Tab = 'automated' | 'submitted'
type Filters = { search: string; platform: string; issue: string }
type Entry = {
  key: string
  title: string
  listingId: string
  available: boolean
  isTest: boolean
  timestamp: string
  issue: string
  label: string
  explanation: string
  platform?: Platform
  source?: string
  destination?: string
  note?: string | null
  searchText: string
  action: { revision: string } | { reportId: string; kind: ListingReport['kind'] }
}

const emptyFilters: Filters = { search: '', platform: '', issue: '' }
const tabs: { id: Tab; label: string }[] = [
  { id: 'automated', label: 'Automated flags' },
  { id: 'submitted', label: 'User reports' },
]
const reviewKey = ['dev-listing-reviews']

function automatedEntry(review: Review): Entry {
  const [label, explanation] = automatedIssues[review.reason] ?? [flagLabel(review.reason), 'This listing needs verification.']
  return {
    key: review.listing_id + ':' + review.revision, title: review.title, listingId: review.listing_id,
    available: true, isTest: review.is_test, timestamp: review.checked_at, issue: review.reason, label, explanation,
    platform: sourcePlatform(review.source_url), source: httpsUrl(review.source_url), destination: httpsUrl(review.final_url),
    searchText: [review.title, review.source_url, review.final_url, review.reason, label, explanation].join(' ').toLowerCase(),
    action: { revision: review.revision },
  }
}

function reportEntry(report: UserReport): Entry {
  const [label, explanation] = reportIssues[report.kind]
  return {
    key: report.id, title: report.title, listingId: report.listing_id, available: report.listing_available,
    isTest: report.is_test,
    timestamp: report.created_at, issue: report.kind, label, explanation, note: report.reason,
    searchText: [report.title, report.reason, report.kind, label].join(' ').toLowerCase(),
    action: { reportId: report.id, kind: report.kind },
  }
}

export function useListingReviews(devUserId: string | undefined, showTest = false) {
  return useQuery({
    enabled: !!devUserId && !!supabase,
    queryKey: [...reviewKey, devUserId, showTest],
    staleTime: 30_000,
    refetchInterval: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const [automated, submitted] = await Promise.all([
        supabase!.rpc('dev_listing_review_queue', { p_include_test: showTest }).abortSignal(signal),
        supabase!.rpc('dev_listing_report_queue', { p_include_test: showTest }).abortSignal(signal),
      ])
      if (automated.error || submitted.error || !Array.isArray(automated.data) || !Array.isArray(submitted.data)) {
        throw new Error('Could not load listing reviews')
      }
      return { automated: automated.data as Review[], submitted: submitted.data as UserReport[] }
    },
  })
}

function PlatformBadge({ platform }: { platform?: Platform }) {
  return platform && <span className="curation-chip platform">{platforms[platform]}</span>
}

function ReviewRow({ entry, open }: { entry: Entry; open: (button: HTMLButtonElement) => void }) {
  return <article className="curation-row">
    <button type="button" className="curation-row-open dev-review-row" aria-haspopup="dialog"
      onClick={event => open(event.currentTarget)}>
      <span className="curation-row-heading"><strong>{entry.title}</strong><PlatformBadge platform={entry.platform}/></span>
      <span className="curation-chips">
        <span className="curation-chip issue">{entry.label}</span>
        {entry.isTest && <span className="curation-chip">Test</span>}
        {!entry.available && <span className="curation-chip dev-review-unavailable">Listing unavailable</span>}
      </span>
      <time className="curation-date curation-muted" dateTime={entry.timestamp}>{postedLabel(entry.timestamp)}</time>
    </button>
    {entry.source && <a className="curation-original" href={entry.source} target="_blank" rel="noopener noreferrer"
      aria-label={`Open original post for ${entry.title}`} onClick={event => event.stopPropagation()}>↗</a>}
  </article>
}

const timestampFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
})

function ListingReviewDialog({ entry, close, opener, fallbackFocus }: {
  entry: Entry
  close: () => void
  opener: HTMLButtonElement
  fallbackFocus: RefObject<HTMLHeadingElement | null>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const backdrop = useRef(false)
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    closeButton.current?.focus()
    return () => {
      element.close()
      if (opener.isConnected) opener.focus()
      else fallbackFocus.current?.focus()
    }
  }, [opener, fallbackFocus])

  function dismiss() {
    if (!lock.current) close()
  }

  return <dialog ref={dialog} className="curation-dialog dev-review-dialog" aria-labelledby="dev-review-dialog-title"
    onCancel={event => { event.preventDefault(); dismiss() }}
    onPointerDown={event => { backdrop.current = event.target === event.currentTarget }}
    onClick={event => {
      if (backdrop.current && event.target === event.currentTarget) dismiss()
      backdrop.current = false
    }}>
    <div className="curation-dialog-layout">
      <header className="curation-dialog-header">
        <div>
          <h2 id="dev-review-dialog-title">{entry.title}</h2>
          <div className="curation-chips">
            <PlatformBadge platform={entry.platform}/>
            <span className="curation-chip issue">{entry.label}</span>
            {!entry.available && <span className="curation-chip dev-review-unavailable">Listing unavailable</span>}
          </div>
          {entry.available && <a className="curation-context-link" href={'/listing/' + entry.listingId}
            target="_blank" rel="noopener noreferrer">Open live listing ↗</a>}
        </div>
        <button ref={closeButton} type="button" className="curation-dialog-close" aria-label="Close review"
          disabled={busy} onClick={dismiss}>×</button>
      </header>
      <ErrorBoundary variant="inline" message="Could not open this review.">
        <div className="curation-dialog-body dev-review-dialog-body">
          <section className="curation-detail-panel" aria-label="Review evidence">
            <p>{entry.explanation}</p>
            <dl className="curation-summary">
              <dt>{'revision' in entry.action ? 'Checked' : 'Reported'}</dt>
              <dd><time dateTime={entry.timestamp}>{Number.isFinite(Date.parse(entry.timestamp))
                ? timestampFormat.format(new Date(entry.timestamp)) + ' IST' : 'Date unknown'}</time></dd>
              {entry.source && <>
                <dt>Original source</dt>
                <dd><a href={entry.source} target="_blank" rel="noopener noreferrer">{entry.source}</a></dd>
              </>}
              {entry.destination && entry.destination !== entry.source && <>
                <dt>Final destination</dt>
                <dd><a className={entry.issue === 'different_destination' ? 'curation-issue-text' : undefined}
                  href={entry.destination} target="_blank" rel="noopener noreferrer">{entry.destination}</a></dd>
              </>}
            </dl>
            {entry.note && <><h3>Report note</h3><p className="dev-review-note">{entry.note}</p></>}
          </section>
        </div>
        <ReviewActions entry={entry} close={close} lock={lock} busy={busy} setBusy={setBusy}/>
      </ErrorBoundary>
    </div>
  </dialog>
}

function ReviewActions({ entry, close, lock, busy, setBusy }: {
  entry: Entry; close: () => void; lock: RefObject<boolean>; busy: boolean; setBusy: (busy: boolean) => void
}) {
  const cache = useQueryClient()
  const [error, setError] = useState('')
  const action = entry.action
  const automated = 'revision' in action

  async function resolve() {
    if (!supabase || lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      if ('revision' in action) {
        const { data, error } = await supabase.rpc('dev_keep_listing_review', {
          p_listing_id: entry.listingId, p_revision: action.revision,
        })
        if (error) throw error
        if (data !== true) {
          await cache.invalidateQueries({ queryKey: reviewKey })
          setError('This review changed. Close it and check the latest evidence.')
          return
        }
      } else {
        await resolveReport(action.reportId, 'dismiss')
      }
      await cache.invalidateQueries({ queryKey: reviewKey })
      close()
    } catch {
      setError(automated ? 'Could not keep the listing. Try again.' : 'Could not dismiss this report. Try again.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return <footer className="curation-dialog-footer">
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">Saving review…</p>}
    <div className="dev-review-actions">
      <button type="button" className="dev-review-secondary" disabled={busy} onClick={() => void resolve()}>
        {automated ? 'Keep listing' : 'Dismiss'}
      </button>
      {(automated || (action.kind !== 'claim' && entry.available)) && <DevUnpublish id={entry.listingId}
        reportId={automated ? undefined : action.reportId} reviewAction={{ lock, busy, setBusy }} onSuccess={close}/>}
    </div>
  </footer>
}

export function ListingReviewList({ reviewQuery, showTest, onShowTest }: {
  reviewQuery: ReturnType<typeof useListingReviews>
  showTest: boolean
  onShowTest: (enabled: boolean) => void
}) {
  const [tab, setTab] = useState<Tab>('automated')
  const [byTab, setByTab] = useState({ automated: emptyFilters, submitted: emptyFilters })
  const [selected, setSelected] = useState<{ entry: Entry; opener: HTMLButtonElement } | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const filters = byTab[tab]
  const automated = reviewQuery.data?.automated ?? []
  const submitted = reviewQuery.data?.submitted ?? []
  const entries = tab === 'automated' ? automated.map(automatedEntry) : submitted.map(reportEntry)
  const search = filters.search.trim().toLowerCase()
  const searchMatches = entries.filter(entry => entry.searchText.includes(search))
  const platformMatches = searchMatches.filter(entry => !filters.platform || entry.platform === filters.platform)
  const issues = new Map<string, { label: string; count: number }>()
  for (const entry of platformMatches) {
    issues.set(entry.issue, { label: entry.label, count: (issues.get(entry.issue)?.count ?? 0) + 1 })
  }
  const platformCounts = new Map<Platform, number>()
  if (tab === 'automated') {
    for (const entry of searchMatches) {
      if (entry.platform && (!filters.issue || entry.issue === filters.issue)) {
        platformCounts.set(entry.platform, (platformCounts.get(entry.platform) ?? 0) + 1)
      }
    }
  }
  const filtered = platformMatches.filter(entry => !filters.issue || entry.issue === filters.issue)
  const active = Boolean(filters.search || filters.platform || filters.issue || showTest)
  const counts = { automated: automated.length, submitted: submitted.length }
  const changeShowTest = (enabled: boolean) => {
    setSelected(null)
    onShowTest(enabled)
  }
  const clear = () => {
    setByTab(previous => ({ ...previous, [tab]: emptyFilters }))
    if (showTest) changeShowTest(false)
  }
  const change = (field: keyof Filters, value: string) =>
    setByTab(previous => ({ ...previous, [tab]: { ...previous[tab], [field]: value } }))

  return <main className="curation-shell dev-review-list">
    <header className="curation-header"><h1 ref={heading} tabIndex={-1}>Listings to review</h1></header>
    <div className="curation-toolbar">
      <div className="curation-tabs" role="group" aria-label="Review queues">
        {tabs.map(({ id, label }) => <button type="button" key={id} aria-pressed={tab === id}
          onClick={() => setTab(id)}>{label} ({counts[id]})</button>)}
      </div>
      <div className="curation-filters">
        <label>Search<input type="search" value={filters.search} onChange={event => change('search', event.target.value)}/></label>
        {tab === 'automated' && <label>Platform<select value={filters.platform}
          onChange={event => change('platform', event.target.value)}>
          <option value="">All platforms</option>
          {(Object.keys(platforms) as Platform[]).map(value => {
            const count = platformCounts.get(value) ?? 0
            if (count === 0 && value !== filters.platform) return null
            return <option key={value} value={value}>{platforms[value]} ({count})</option>
          })}
        </select></label>}
        <label>Issue<select value={filters.issue} onChange={event => change('issue', event.target.value)}>
          <option value="">All issues</option>
          {filters.issue && !issues.has(filters.issue) && <option value={filters.issue}>
            {(tab === 'automated' ? automatedIssues[filters.issue]?.[0] : reportIssues[filters.issue as ListingReport['kind']]?.[0])
              ?? flagLabel(filters.issue)} (0)
          </option>}
          {[...issues].sort((a, b) => a[1].label.localeCompare(b[1].label)).map(([value, { label, count }]) =>
            <option key={value} value={value}>{label} ({count})</option>)}
        </select></label>
        <label className="curation-check"><input type="checkbox" checked={showTest}
          onChange={event => changeShowTest(event.target.checked)}/>Show test data</label>
        {active && <button type="button" className="dev-review-secondary" onClick={clear}>Clear</button>}
        {reviewQuery.data && <span className="curation-count" role="status">Showing {filtered.length} of {entries.length}</span>}
      </div>
    </div>
    <section className="curation-results" aria-label={tabs.find(item => item.id === tab)?.label}>
      {reviewQuery.isPending ? <div className="curation-skeletons" role="status" aria-label="Loading reviews">
        {[0, 1, 2].map(row => <div className="curation-skeleton" key={row} aria-hidden="true"><span/><span/></div>)}
      </div> : reviewQuery.isError ? <div className="curation-error" role="alert">
        Could not load reviews. <button type="button" className="dev-review-secondary"
          disabled={reviewQuery.isFetching} onClick={() => void reviewQuery.refetch()}>Try again</button>
      </div> : filtered.length ? filtered.map(entry => <ReviewRow key={entry.key} entry={entry}
        open={opener => setSelected({ entry, opener })}/>) : <div className="curation-empty">
        <p>{active ? 'No reviews match' : tab === 'automated' ? 'No flagged listings' : 'No user reports'}</p>
        {active && <button type="button" className="dev-review-secondary" onClick={clear}>Clear</button>}
      </div>}
    </section>
    {selected && (showTest || !selected.entry.isTest) && <ListingReviewDialog entry={selected.entry} opener={selected.opener}
      close={() => setSelected(null)} fallbackFocus={heading}/>}
  </main>
}
