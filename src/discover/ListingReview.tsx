import { LoadingStatus } from '../components/Skeleton'
import { PendingRows } from '../curation/PendingRows'
import { formatListingTitle } from '../listingLayout'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { resolveReport, type ListingReport } from '../curation/data'
import { flagLabel, httpsUrl } from '../curation/presentation'
import { supabase } from '../supabase'
import { DevUnpublish } from './DevUnpublish'
import { refreshUnpublishedListings, unpublishListing } from './unpublishListing'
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
  rentmeup: ['rentmeup.in'],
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
const bulkActions = {
  keep: { label: 'Keep', progress: 'Keeping', result: 'kept', item: 'listing' },
  dismiss: { label: 'Dismiss', progress: 'Dismissing', result: 'dismissed', item: 'report' },
  unpublish: { label: 'Unpublish', progress: 'Unpublishing', result: 'unpublished', item: 'listing' },
}
type BulkAction = keyof typeof bulkActions

function canUnpublish(entry: Entry) {
  return 'revision' in entry.action || (entry.action.kind !== 'claim' && entry.available)
}

async function resolveEntry({ action, listingId }: Entry) {
  if ('reportId' in action) {
    await resolveReport(action.reportId, 'dismiss')
    return true
  }
  if (!supabase) throw new Error('Supabase is unavailable')
  const { data, error } = await supabase.rpc('dev_keep_listing_review', {
    p_listing_id: listingId, p_revision: action.revision,
  })
  if (error) throw error
  return data === true
}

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
    staleTime: 0,
    refetchOnWindowFocus: true,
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

const timestampFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
})

function ReviewRow({ entry, lock, disabled, onBusy }: {
  entry: Entry
  lock: RefObject<boolean>
  disabled: boolean
  onBusy: (busy: boolean) => void
}) {
  const cache = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const action = entry.action
  const automated = 'revision' in action
  function updateBusy(pending: boolean) {
    if (pending) setError('')
    setBusy(pending)
    onBusy(pending)
  }

  async function resolve() {
    if (!supabase || lock.current) return
    lock.current = true
    updateBusy(true)
    try {
      const resolved = await resolveEntry(entry)
      await cache.invalidateQueries({ queryKey: reviewKey })
      if (!resolved) setError('This review changed. Check the latest evidence.')
    } catch {
      setError(automated ? 'Could not keep the listing. Try again.' : 'Could not dismiss this report. Try again.')
    } finally {
      lock.current = false
      updateBusy(false)
    }
  }

  return <article className="curation-row dev-review-row">
    <div className="dev-review-evidence">
      <div className="curation-row-heading"><strong>{formatListingTitle(entry.title)}</strong></div>
      <div className="curation-chips">
        <PlatformBadge platform={entry.platform}/>
        <span className="curation-chip issue">{entry.label}</span>
        {entry.isTest && <span className="curation-chip">Test</span>}
        {!entry.available && <span className="curation-chip dev-review-unavailable">Listing unavailable</span>}
      </div>
      <p>{entry.explanation}</p>
      {entry.note && <p className="dev-review-note">{entry.note}</p>}
      <div className="dev-review-links">
        {entry.source && <a href={entry.source} target="_blank" rel="noopener noreferrer"
          aria-label={`Open original post for ${formatListingTitle(entry.title)}`}>Open original post ↗</a>}
        {entry.available && <a href={'/listing/' + entry.listingId} target="_blank" rel="noopener noreferrer">
          Open live listing ↗</a>}
      </div>
      {entry.destination && entry.destination !== entry.source && <p className="curation-muted">
        Final destination <a className={entry.issue === 'different_destination' ? 'curation-issue-text' : undefined}
          href={entry.destination} target="_blank" rel="noopener noreferrer">{entry.destination}</a>
      </p>}
    </div>
    <div className="dev-review-controls">
      <p className="curation-muted">
        <span>{automated ? 'Checked' : 'Reported'}</span>{' '}
        <time dateTime={entry.timestamp}>{Number.isFinite(Date.parse(entry.timestamp))
          ? timestampFormat.format(new Date(entry.timestamp)) + ' IST' : 'Date unknown'}</time>
      </p>
      <div className="dev-review-actions">
        <button type="button" className="dev-review-secondary" disabled={disabled} onClick={() => void resolve()}>
          {automated ? 'Keep listing' : 'Dismiss'}
        </button>
        {canUnpublish(entry) && <DevUnpublish id={entry.listingId}
          reportId={automated ? undefined : action.reportId}
          reviewAction={{ lock, disabled, setBusy: updateBusy }}/>}
      </div>
      {busy && <p className="curation-muted" role="status">Saving review…</p>}
      {error && <p className="dev-review-error" role="alert">{error}</p>}
    </div>
  </article>
}

export function ListingReviewList({ reviewQuery, showTest, onShowTest, lock, busy, onBusy }: {
  reviewQuery: ReturnType<typeof useListingReviews>
  showTest: boolean
  onShowTest: (enabled: boolean) => void
  lock: RefObject<boolean>
  busy: boolean
  onBusy: (busy: boolean) => void
}) {
  const cache = useQueryClient()
  const restoreBulkFocus = useRef<BulkAction | null>(null)
  const confirmButton = useRef<HTMLButtonElement>(null)
  const [confirmation, setConfirmation] = useState<{ action: BulkAction; entries: Entry[] } | null>(null)
  const [bulkRunning, setBulkRunning] = useState(false)
  const [bulkMessage, setBulkMessage] = useState({ text: '', failed: false })
  useEffect(() => {
    if (confirmation) confirmButton.current?.focus()
  }, [confirmation])
  const [tab, setTab] = useState<Tab>('automated')
  const [byTab, setByTab] = useState({ automated: emptyFilters, submitted: emptyFilters })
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
  const unpublishable = filtered.filter(canUnpublish)
  const primaryAction = tab === 'automated' ? 'keep' : 'dismiss'
  const filtersDisabled = !!confirmation || bulkRunning
  const actionsDisabled = filtersDisabled || busy || reviewQuery.isError
  const active = Boolean(filters.search || filters.platform || filters.issue || showTest)
  const counts = { automated: automated.length, submitted: submitted.length }
  const clear = () => {
    setByTab(previous => ({ ...previous, [tab]: emptyFilters }))
    if (showTest) onShowTest(false)
  }
  const change = (field: keyof Filters, value: string) =>
    setByTab(previous => ({ ...previous, [tab]: { ...previous[tab], [field]: value } }))

  function confirmBulk(action: BulkAction, targets: Entry[]) {
    if (lock.current || confirmation || !targets.length) return
    setBulkMessage({ text: '', failed: false })
    setConfirmation({ action, entries: targets })
  }

  async function runBulk() {
    if (lock.current || !confirmation) return
    const { action, entries: targets } = confirmation
    const current = action === 'unpublish' ? unpublishable : filtered
    const currentKeys = new Set(current.map(entry => entry.key))
    if (reviewQuery.isError || current.length !== targets.length || targets.some(entry => !currentKeys.has(entry.key))) {
      setConfirmation(null)
      setBulkMessage({ text: 'The visible reviews changed. Choose the bulk action again.', failed: true })
      return
    }

    lock.current = true
    onBusy(true)
    setBulkRunning(true)
    setConfirmation(null)
    const copy = bulkActions[action]
    const unpublished = new Set<string>()
    const queue = targets.values()
    let completed = 0
    let succeeded = 0
    let skipped = 0
    let failed = 0
    const progress = () => setBulkMessage({ text: `${copy.progress} ${completed} of ${targets.length}…`, failed: false })
    progress()

    async function worker() {
      for (const entry of queue) {
        try {
          if (action === 'unpublish') {
            await unpublishListing(entry.listingId, 'reportId' in entry.action ? entry.action.reportId : undefined)
            unpublished.add(entry.listingId)
            succeeded++
          } else if (await resolveEntry(entry)) {
            succeeded++
          } else {
            skipped++
          }
        } catch {
          failed++
        }
        completed++
        progress()
      }
    }

    try {
      await Promise.all(Array.from({ length: Math.min(4, targets.length) }, worker))
      if (unpublished.size) await refreshUnpublishedListings(cache, unpublished)
      await cache.invalidateQueries({ queryKey: reviewKey })
      const summary = [`${succeeded} ${copy.result}`]
      if (skipped) summary.push(`${skipped} skipped`)
      if (failed) summary.push(`${failed} failed`)
      setBulkMessage({ text: summary.join(', '), failed: failed > 0 })
    } finally {
      lock.current = false
      onBusy(false)
      setBulkRunning(false)
    }
  }

  return <main className="curation-shell dev-review-list">
    <header className="curation-header"><h1>Listings to review</h1></header>
    <div className="curation-toolbar">
      <div className="curation-tabs" role="group" aria-label="Review queues">
        {tabs.map(({ id, label }) => <button type="button" key={id} aria-pressed={tab === id}
          disabled={filtersDisabled} onClick={() => setTab(id)}>{label} <span>{counts[id]}</span></button>)}
      </div>
      <div className="curation-filters">
        <label>Search<input type="search" value={filters.search} disabled={filtersDisabled}
          onChange={event => change('search', event.target.value)}/></label>
        {tab === 'automated' && <label>Platform<select value={filters.platform} disabled={filtersDisabled}
          onChange={event => change('platform', event.target.value)}>
          <option value="">All platforms</option>
          {(Object.keys(platforms) as Platform[]).map(value => {
            const count = platformCounts.get(value) ?? 0
            if (count === 0 && value !== filters.platform) return null
            return <option key={value} value={value}>{platforms[value]} ({count})</option>
          })}
        </select></label>}
        <label>Issue<select value={filters.issue} disabled={filtersDisabled} onChange={event => change('issue', event.target.value)}>
          <option value="">All issues</option>
          {filters.issue && !issues.has(filters.issue) && <option value={filters.issue}>
            {(tab === 'automated' ? automatedIssues[filters.issue]?.[0] : reportIssues[filters.issue as ListingReport['kind']]?.[0])
              ?? flagLabel(filters.issue)} (0)
          </option>}
          {[...issues].sort((a, b) => a[1].label.localeCompare(b[1].label)).map(([value, { label, count }]) =>
            <option key={value} value={value}>{label} ({count})</option>)}
        </select></label>
        <label className="curation-check"><input type="checkbox" checked={showTest} disabled={filtersDisabled}
          onChange={event => onShowTest(event.target.checked)}/>Show test data</label>
        {active && <button type="button" className="dev-review-secondary" disabled={filtersDisabled} onClick={clear}>Clear</button>}
        {reviewQuery.data && <span className="curation-count" role="status">Showing {filtered.length} of {entries.length} listings</span>}
        <div className="dev-review-bulk" role="group" aria-label="Bulk review actions">
          {confirmation ? <>
            <span id="dev-review-bulk-confirm">
              {bulkActions[confirmation.action].label} {confirmation.entries.length}{' '}
              {bulkActions[confirmation.action].item}{confirmation.entries.length === 1 ? '' : 's'}?
            </span>
            <button type="button" ref={confirmButton} aria-describedby="dev-review-bulk-confirm"
              className={confirmation.action === 'unpublish' ? 'dev-button' : 'dev-review-secondary'}
              onClick={() => void runBulk()}>Confirm</button>
            <button type="button" className="dev-review-secondary" onClick={() => {
              restoreBulkFocus.current = confirmation.action
              setConfirmation(null)
            }}>Cancel</button>
          </> : <>
            <button type="button" className="dev-review-secondary" disabled={actionsDisabled || !filtered.length}
              ref={button => {
                if (button && restoreBulkFocus.current === primaryAction) {
                  restoreBulkFocus.current = null
                  button.focus()
                }
              }}
              onClick={() => confirmBulk(primaryAction, filtered)}>
              {bulkActions[primaryAction].label} all ({filtered.length})
            </button>
            <button type="button" className="dev-button" disabled={actionsDisabled || !unpublishable.length}
              ref={button => {
                if (button && restoreBulkFocus.current === 'unpublish') {
                  restoreBulkFocus.current = null
                  button.focus()
                }
              }}
              onClick={() => confirmBulk('unpublish', unpublishable)}>
              Unpublish all ({unpublishable.length})
            </button>
          </>}
          <span role={reviewQuery.isPending ? undefined : "status"}>{bulkMessage.failed ? '' : bulkMessage.text}</span>
          {bulkMessage.failed && <span className="dev-review-error" role="alert">{bulkMessage.text}</span>}
        </div>
      </div>
    </div>
    {reviewQuery.isPending && <LoadingStatus>Loading reviews…</LoadingStatus>}
    <section className="curation-results" aria-label={tabs.find(item => item.id === tab)?.label} aria-busy={reviewQuery.isPending || undefined}>
      {reviewQuery.isPending ? <PendingRows count={3} /> : reviewQuery.isError ? <div className="curation-error" role="alert">
        Could not load reviews. <button type="button" className="dev-review-secondary"
          disabled={reviewQuery.isFetching} onClick={() => void reviewQuery.refetch()}>Try again</button>
      </div> : filtered.length ? filtered.map(entry => <ErrorBoundary key={entry.key} variant="inline" message="Could not show this review.">
        <ReviewRow entry={entry} lock={lock} disabled={actionsDisabled} onBusy={onBusy}/>
      </ErrorBoundary>) : <div className="curation-empty">
        <p>{active ? 'No reviews match' : tab === 'automated' ? 'No flagged listings' : 'No user reports'}</p>
        {active && <button type="button" className="dev-review-secondary" disabled={filtersDisabled} onClick={clear}>Clear</button>}
      </div>}
    </section>
  </main>
}
