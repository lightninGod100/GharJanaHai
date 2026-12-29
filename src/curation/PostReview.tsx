import { useRef, type ReactNode } from 'react'
import { useMutation, useQueryClient, type QueryKey, type UseQueryResult } from '@tanstack/react-query'
import type { CitySlug } from '../cities'
import { ErrorState } from '../components/ui/ErrorState'
import { PendingRows } from './PendingRows'
import type { PostReviewDecision } from './data'

const submissionDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
})
const submissionTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short',
})

export type PostReviewFilters = { city?: CitySlug; date: string; sort: 'asc' | 'desc' }

export function PostReviewList<T extends { city_slug: string; created_at: string }>({ label, posts, filters, render }: {
  label: string
  posts: UseQueryResult<T[]>
  filters: PostReviewFilters
  render: (post: T) => ReactNode
}) {
  const { city, date, sort } = filters
  const direction = sort === 'asc' ? 1 : -1
  const matches = posts.data
    ?.filter(post => (!city || post.city_slug === city) &&
      (!date || submissionDate.format(new Date(post.created_at)) === date))
    .sort((a, b) => direction * (Date.parse(a.created_at) - Date.parse(b.created_at)))

  return <section className="curation-results" aria-label={label} aria-busy={posts.isPending || undefined}>
    {posts.isPending && <PendingRows count={3} />}
    {posts.isError && <ErrorState size="panel" kind="load" title={`Could not load ${label.toLowerCase()}.`}
      onRetry={() => void posts.refetch()} retrying={posts.isFetching} />}
    {posts.isSuccess && matches?.length === 0 && <div className="curation-empty" role="status">
      <p>{city || date ? 'No posts match these filters.' : ('No ' + label.toLowerCase() + ' have been submitted yet.')}</p>
    </div>}
    {matches?.map(render)}
  </section>
}

const decisionLabels: Record<PostReviewDecision, string> = {
  approve: 'Approve & publish', reject: 'Reject', publish: 'Publish', unpublish: 'Unpublish',
}

export function PostReviewCard({ title, location, createdAt, status, actions, queryKey, refreshKeys, review, children }: {
  title: string
  location: string
  createdAt: string
  status: string
  actions: readonly PostReviewDecision[]
  queryKey: QueryKey
  refreshKeys: QueryKey[]
  review: (decision: PostReviewDecision) => Promise<null>
  children: ReactNode
}) {
  const client = useQueryClient()
  const reviewing = useRef(false)
  const mutation = useMutation({
    mutationFn: review,
    onSuccess: () => Promise.all([
      client.invalidateQueries({ queryKey, exact: true }),
      ...refreshKeys.map(key => client.invalidateQueries({ queryKey: key })),
    ]),
    onError: () => client.invalidateQueries({ queryKey, exact: true }),
  })

  async function decide(decision: PostReviewDecision) {
    if (reviewing.current) return
    reviewing.current = true
    try {
      await mutation.mutateAsync(decision)
    } catch {
      // The card renders the error with the review controls.
    } finally {
      reviewing.current = false
    }
  }

  return <article className="curation-testimonial curation-incomplete">
    <header className="curation-incomplete-header">
      <div><strong>{title}</strong><span className="curation-muted"> · {location}</span></div>
      <time className="curation-muted" dateTime={createdAt}>Submitted {submissionTime.format(new Date(createdAt))}</time>
    </header>
    <div className="curation-chips"><span className={actions.includes('approve') ? 'curation-chip issue' : 'curation-chip'}>{status}</span></div>
    {children}
    {actions.length > 0 && <div className="curation-post-actions">
      {actions.map(action => <button key={action} type="button" disabled={mutation.isPending}
        className={action === 'approve' || action === 'publish' ? 'hunt-primary' : 'hunt-secondary'}
        onClick={() => void decide(action)}>{decisionLabels[action]}</button>)}
    </div>}
    {mutation.isError && <ErrorState size="inline" kind="inline" title={mutation.error.message} />}
  </article>
}
