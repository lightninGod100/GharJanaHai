import { useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { DevUnpublish } from './DevUnpublish'
import { formatCatalogDate } from './catalog'
import { resolveReport, type ListingReport } from '../curation/data'
import './dev-tools.css'

const reasons = {
  different_destination: 'Original link opens a different page',
  sale_candidate: 'Source page indicates a sale',
  removed_candidate: 'Source page indicates the listing is unavailable',
  nsfw_candidate: 'Possible explicit content',
  suspicious_content: 'Possible scam or inappropriate content',
  unusual_rent: 'Rent is outside the expected range',
  duplicate_source: 'Another live listing uses the same source link',
}

type Review = {
  listing_id: string; revision: string; title: string; reason: keyof typeof reasons
  source_url: string | null; final_url: string | null; checked_at: string
}

type UserReport = ListingReport & { created_at: string; listing_available: boolean }

export function useListingReviews(devUserId: string | undefined) {
  return useQuery({
    enabled: !!devUserId && !!supabase,
    queryKey: ['dev-listing-reviews', devUserId],
    staleTime: 30_000,
    refetchInterval: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const [automated, submitted] = await Promise.all([
        supabase!.rpc('dev_listing_review_queue').abortSignal(signal),
        supabase!.rpc('dev_listing_report_queue').abortSignal(signal),
      ])
      if (automated.error || submitted.error || !Array.isArray(automated.data) || !Array.isArray(submitted.data)) {
        throw new Error('Could not load listing reviews')
      }
      return { automated: automated.data as Review[], submitted: submitted.data as UserReport[] }
    },
  })
}

function UserReportCard({ report }: { report: UserReport }) {
  const cache = useQueryClient()
  const lock = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)

  async function dismiss() {
    if (lock.current) return
    lock.current = true
    setPending(true)
    setError(false)
    try {
      await resolveReport(report.id, 'dismiss')
      await cache.invalidateQueries({ queryKey: ['dev-listing-reviews'] })
    } catch {
      setError(true)
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  const kind = { claim: 'Ownership claim', taken: 'Reported as taken', remove: 'Removal requested' }[report.kind]
  return <article className="dev-review-card">
    <h3>{report.listing_available ? <a href={'/listing/' + report.listing_id} target="_blank" rel="noopener noreferrer">{report.title}</a> : report.title}</h3>
    <p>{kind} · <time dateTime={report.created_at}>{formatCatalogDate(report.created_at)}</time>{!report.listing_available && ' · Listing unavailable'}</p>
    {report.reason && <p className="dev-review-note">{report.reason}</p>}
    <div className="dev-review-actions">
      <button type="button" className="dev-button" disabled={pending} onClick={() => void dismiss()}>{pending ? 'Dismissing…' : 'Dismiss'}</button>
      {report.kind !== 'claim' && report.listing_available && <DevUnpublish id={report.listing_id} reportId={report.id} />}
    </div>
    {error && <p role="alert">Could not dismiss this submission. Try again.</p>}
  </article>
}

function ReviewCard({ review }: { review: Review }) {
  const cache = useQueryClient()
  const lock = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function keep() {
    if (!supabase || lock.current) return
    lock.current = true
    setPending(true)
    setError('')
    try {
      const { data, error } = await supabase.rpc('dev_keep_listing_review', {
        p_listing_id: review.listing_id, p_revision: review.revision,
      })
      if (error) throw error
      await cache.invalidateQueries({ queryKey: ['dev-listing-reviews'] })
      if (data !== true) setError('This review changed. Check the latest evidence.')
    } catch {
      setError('Could not keep the listing. Try again.')
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  return <article className="dev-review-card">
    <h3><a href={'/listing/' + review.listing_id} target="_blank" rel="noopener noreferrer">{review.title}</a></h3>
    <p>{reasons[review.reason] ?? 'Listing needs verification'} · <time dateTime={review.checked_at}>{formatCatalogDate(review.checked_at)}</time></p>
    <div className="dev-review-actions">
      {review.source_url && <a href={review.source_url} target="_blank" rel="noopener noreferrer">Open original</a>}
      {review.final_url && review.final_url !== review.source_url && <a href={review.final_url} target="_blank" rel="noopener noreferrer">Open destination</a>}
      <button type="button" className="dev-button" disabled={pending} onClick={() => void keep()}>{pending ? 'Saving…' : 'Keep listing'}</button>
      <DevUnpublish id={review.listing_id} />
    </div>
    {error && <p role="alert">{error}</p>}
  </article>
}

function ReviewSection({ id, title, count, empty, children }: { id: string; title: string; count: number; empty: string; children: ReactNode }) {
  return <section className="dev-review-section" aria-labelledby={id}>
    <h2 id={id}>{title}</h2><span className="dev-review-count" aria-label={`${count} pending`}>{count}</span>
    {count ? children : <p>{empty}</p>}
  </section>
}

export function ListingReviewList({ reviewQuery }: { reviewQuery: ReturnType<typeof useListingReviews> }) {
  const automated = reviewQuery.data?.automated ?? []
  const claims = reviewQuery.data?.submitted.filter(report => report.kind === 'claim') ?? []
  const reports = reviewQuery.data?.submitted.filter(report => report.kind !== 'claim') ?? []
  return <main className="dev-review-list">
    <h1>Listings to review</h1>
    {reviewQuery.isPending ? <p role="status">Loading reviews…</p> : reviewQuery.isError ?
      <p role="alert">Could not load reviews. <button type="button" className="dev-button" onClick={() => void reviewQuery.refetch()}>Try again</button></p> :
      <>
        <ReviewSection id="user-reports" title="User reports" count={reports.length} empty="No pending reports.">
          {reports.map(report => <UserReportCard key={report.id} report={report} />)}
        </ReviewSection>
        <ReviewSection id="listing-claims" title="Listing claims" count={claims.length} empty="No pending claims.">
          {claims.map(report => <UserReportCard key={report.id} report={report} />)}
        </ReviewSection>
        <ReviewSection id="automated-flags" title="Automated flags" count={automated.length} empty="No automated flags.">
          {automated.map(review => <ReviewCard key={review.revision} review={review} />)}
        </ReviewSection>
      </>}
  </main>
}
