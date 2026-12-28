import { createContext, useCallback, useContext, useImperativeHandle, useLayoutEffect, useRef, useState,
  type FormEvent, type ReactNode, type Ref } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../auth/session'
import { displayName } from '../auth/displayName'
import { cities } from '../cities'
import { submitTestimonial } from '../testimonials'
import { ErrorState } from './ui/ErrorState'
import { RatingStar, ratingValues } from './ui/RatingStar'
import './TestimonialModal.css'

type OpenTestimonial = (focusOnClose?: HTMLElement | null) => void
const TestimonialContext = createContext<OpenTestimonial>(() => {})

export function useTestimonialModal() {
  return useContext(TestimonialContext)
}

export function TestimonialProvider({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation()
  const modal = useRef<{ open: OpenTestimonial }>(null)
  const open = useCallback<OpenTestimonial>(target => modal.current?.open(target), [])

  return <TestimonialContext.Provider value={open}>
    {children}
    <TestimonialModal key={pathname + search} ref={modal} />
  </TestimonialContext.Provider>
}

const cityChoices = [cities.pune, cities.bengaluru, cities.hyderabad, cities.mumbai, cities.delhi_ncr, cities.chennai]
const nameLimit = 80
const commentLimit = 500
const length = (value: string) => Array.from(value).length
type Rating = typeof ratingValues[number]
const emptyDraft = { name: '', city: '', comment: '', rating: 0 as Rating | 0 }
const ratingError = 'Select a rating from 1 to 5 stars.'
const SUBMIT_TIMEOUT_MS = 4000

function TestimonialModal({ ref }: { ref: Ref<{ open: OpenTestimonial }> }) {
  const { user } = useAuth()
  const dialog = useRef<HTMLDialogElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const backdropPress = useRef(false)
  const activeAttempt = useRef<{ timer: number } | null>(null)
  const [draft, setDraft] = useState(emptyDraft)
  const [hoveredRating, setHoveredRating] = useState<Rating | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  useImperativeHandle(ref, () => ({
    open(target) {
      if (!dialog.current || dialog.current.open) return
      returnFocus.current = target ?? null
      const name = displayName(user?.user_metadata)
      if (name) setDraft(previous => previous.name ? previous : {
        ...previous, name: Array.from(name).slice(0, nameLimit).join(''),
      })
      setError('')
      dialog.current.showModal()
    },
  }), [user])

  const clearAttempt = useCallback(() => {
    window.clearTimeout(activeAttempt.current?.timer)
    activeAttempt.current = null
  }, [])
  useLayoutEffect(() => clearAttempt, [clearAttempt])

  function close() {
    clearAttempt()
    setPending(false)
    dialog.current?.close()
    returnFocus.current?.focus()
    returnFocus.current = null
    setHoveredRating(null)
  }

  function edit(field: 'name' | 'city' | 'comment', value: string, limit?: number) {
    const next = limit === undefined ? value : Array.from(value).slice(0, limit).join('')
    setDraft(previous => ({ ...previous, [field]: next }))
    setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (activeAttempt.current) return

    const name = draft.name.trim()
    const comment = draft.comment.trim()
    if (length(name) < 2 || length(name) > nameLimit) {
      setError('Enter a name between 2 and 80 characters.')
      return
    }
    const { rating } = draft
    if (rating === 0) {
      setError(ratingError)
      return
    }
    if (length(comment) < 15 || length(comment) > commentLimit) {
      setError('Enter comments between 15 and 500 characters.')
      return
    }
    if (/https?:\/\/|www\./i.test(name + ' ' + comment)) {
      setError('Remove links from your testimonial before submitting.')
      return
    }

    const timer = window.setTimeout(() => {
      clearAttempt()
      setPending(false)
      setError('Please try again.')
    }, SUBMIT_TIMEOUT_MS)
    const attempt = { timer }
    activeAttempt.current = attempt
    setPending(true)
    setHoveredRating(null)
    setError('')
    try {
      await submitTestimonial(name, draft.city, comment, rating)
    } catch (cause) {
      if (activeAttempt.current !== attempt) return
      clearAttempt()
      setPending(false)
      setError(cause instanceof Error ? cause.message : 'Could not send your testimonial. Try again.')
      return
    }
    if (activeAttempt.current !== attempt) return
    setDraft(emptyDraft)
    close()
  }

  return <dialog ref={dialog} className="testimonial-dialog" aria-labelledby="testimonial-dialog-title"
    onCancel={event => { event.preventDefault(); close() }}
    onPointerDown={event => { backdropPress.current = event.target === event.currentTarget }}
    onClick={event => {
      if (backdropPress.current && event.target === event.currentTarget) close()
      backdropPress.current = false
    }}>
    <div className="testimonial-dialog-content">
      <h2 id="testimonial-dialog-title">User testimonial</h2>
      <button type="button" className="testimonial-dialog-close" aria-label="Close testimonial" onClick={close}>×</button>
      <form noValidate onSubmit={submit} aria-busy={pending || undefined}>
        <label>Name<input name="name" autoComplete="name" autoFocus required minLength={2}
          value={draft.name} disabled={pending} onChange={event => edit('name', event.target.value, nameLimit)} /></label>
        <label>City<select name="city" value={draft.city} disabled={pending} onChange={event => edit('city', event.target.value)}>
          <option value="">Select a city (optional)</option>
          {cityChoices.map(city => <option key={city.slug} value={city.name}>{city.name}</option>)}
          <option value="Other">Other / Not listed</option>
        </select></label>
        <div className="testimonial-dialog-rating" role="group" aria-labelledby="testimonial-rating-label">
          <span id="testimonial-rating-label">Rating</span>
          <div className="testimonial-dialog-stars" onPointerLeave={() => setHoveredRating(null)}>
            {ratingValues.map(value => <button key={value} type="button" aria-label={value === 1 ? '1 star' : `${value} stars`}
              aria-pressed={draft.rating === value} disabled={pending}
              onPointerEnter={event => {
                if (!pending && event.pointerType !== 'touch') setHoveredRating(value)
              }}
              onClick={() => {
                setDraft(previous => ({ ...previous, rating: value }))
                setError('')
              }}>
              <RatingStar filled={value <= (hoveredRating ?? draft.rating)} />
            </button>)}
          </div>
        </div>
        <div className="testimonial-dialog-comment">
          <label htmlFor="testimonial-comment">Comments</label>
          <textarea id="testimonial-comment" name="comment" required minLength={15}
            aria-describedby="testimonial-comment-count" rows={4} value={draft.comment} disabled={pending}
            onChange={event => edit('comment', event.target.value, commentLimit)} />
          <span className="testimonial-dialog-count" id="testimonial-comment-count">{length(draft.comment)} / {commentLimit}</span>
        </div>
        {error && <ErrorState size="inline" kind="inline" title={error} />}
        <div className="testimonial-dialog-actions">
          <button type="button" onClick={close}>Cancel</button>
          <button className="testimonial-dialog-primary" type="submit" disabled={pending} aria-busy={pending || undefined}>
            {pending ? <><span className="testimonial-dialog-spinner" aria-hidden="true" />Submitting…</> : 'Submit testimonial'}
          </button>
        </div>
      </form>
    </div>
  </dialog>
}
