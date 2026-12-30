import { useRef, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { LoadingStatus } from '../components/Skeleton'
import { ErrorState } from '../components/ui/ErrorState'
import { HOMEPAGE_TESTIMONIAL_LIMIT, homepageTestimonialsKey } from '../testimonials'
import { tabCountsKey, curatorTestimonialsOptions, updateTestimonial, type CuratorTestimonial, type TestimonialUpdate } from './data'

export function CuratorTestimonials({ owner, reviews }: {
  owner: string
  reviews: UseQueryResult<CuratorTestimonial[]>
}) {
  let homepageSlot = 0
  return <section className="curation-results" aria-label="Testimonials" aria-busy={reviews.isPending || undefined}>
    {reviews.isPending && <LoadingStatus>Loading testimonials…</LoadingStatus>}
    {reviews.isError && <ErrorState size="panel" kind="load" title="Could not load testimonials."
      onRetry={() => void reviews.refetch()} retrying={reviews.isFetching} />}
    {reviews.data?.length === 0 && <div className="curation-empty"><p>No testimonials have been submitted yet.</p></div>}
    {reviews.data?.map(review => <TestimonialReview key={review.id} owner={owner} review={review}
      slot={review.show_on_home && review.status === 'approved' ? ++homepageSlot : null} />)}
  </section>
}

function TestimonialReview({ owner, review, slot }: { owner: string; review: CuratorTestimonial; slot: number | null }) {
  const client = useQueryClient()
  const queryKey = curatorTestimonialsOptions(owner).queryKey
  const [tagDraft, setTagDraft] = useState<string | null>(null)
  const saving = useRef(false)
  const tag = tagDraft ?? review.curator_tag ?? ''
  const mutation = useMutation({
    mutationFn: (changes: TestimonialUpdate) => updateTestimonial(review.id, changes),
    async onSuccess(updated, changes) {
      await client.cancelQueries({ queryKey })
      client.setQueryData<CuratorTestimonial[]>(queryKey, current => current?.map(row => row.id === review.id ? {
        ...row, curator_tag: updated.curator_tag, show_on_home: updated.show_on_home,
        status: updated.status, reviewed_at: updated.reviewed_at,
      } : row))
      if (changes.p_curator_tag !== undefined) setTagDraft(null)
      void client.invalidateQueries({ queryKey })
      void client.invalidateQueries({ queryKey: tabCountsKey(owner) })
      void client.invalidateQueries({ queryKey: homepageTestimonialsKey })
    },
  })

  async function save(changes: TestimonialUpdate) {
    if (saving.current) return
    saving.current = true
    try {
      await mutation.mutateAsync(changes)
    } catch {
      // The inline error is rendered from the mutation result.
    } finally {
      saving.current = false
    }
  }

  const dismissed = review.status === 'dismissed'
  const status = dismissed ? 'Dismissed' : slot === null ? 'Hidden from homepage'
    : slot <= HOMEPAGE_TESTIMONIAL_LIMIT ? `Live on homepage · ${slot} of ${HOMEPAGE_TESTIMONIAL_LIMIT}`
      : `Beyond the first ${HOMEPAGE_TESTIMONIAL_LIMIT} homepage slots · ${slot} in order`

  function saveTag(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (tag.trim() !== (review.curator_tag ?? '')) void save({ p_curator_tag: tag.trim() })
  }

  return <article className="curation-testimonial curation-incomplete">
    <header className="curation-incomplete-header">
      <div><strong>{review.author_name}</strong>{review.city && <span className="curation-muted"> · {review.city}</span>}</div>
      <time className="curation-muted" dateTime={review.created_at}>{new Date(review.created_at).toLocaleDateString('en-IN', {
        day: 'numeric', month: 'short', year: 'numeric',
      })}</time>
    </header>
    <p className="curation-testimonial-comment">{review.comment}</p>
    <p className="curation-chips">
      <span className="curation-chip">{status}</span>
      <span className="curation-chip">{review.is_signed_in ? 'Signed-in user' : 'Guest'}</span>
      {review.rating != null && <span className="curation-chip"><span aria-hidden="true">★</span> {review.rating}/5</span>}
    </p>
    <div className="curation-testimonial-controls">
      <form className="curation-testimonial-tag" onSubmit={saveTag}>
        <label>Tag<input value={tag} maxLength={60} placeholder="Found a room in Baner"
          disabled={mutation.isPending} onChange={event => setTagDraft(event.target.value)} /></label>
        <button className="hunt-secondary" type="submit" disabled={mutation.isPending || tag.trim() === (review.curator_tag ?? '')}>Save tag</button>
      </form>
      <label className="curation-check"><input type="checkbox" checked={review.show_on_home}
        disabled={dismissed || mutation.isPending}
        onChange={event => void save({ p_show_on_home: event.target.checked })} />Show on Homepage</label>
      <button className="hunt-secondary" type="button" disabled={mutation.isPending}
        onClick={() => void save({ p_status: dismissed ? 'pending' : 'dismissed' })}>{dismissed ? 'Restore' : 'Dismiss'}</button>
    </div>
    {mutation.isError && <ErrorState size="inline" kind="inline" title={mutation.error.message} />}
  </article>
}
