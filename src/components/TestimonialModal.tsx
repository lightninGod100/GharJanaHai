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
const emptyDraft = { name: '', city: '', comment: '', rating: null as typeof ratingValues[number] | null }
const ratingError = 'Select a rating from 1 to 5 stars.'

function TestimonialModal({ ref }: { ref: Ref<{ open: OpenTestimonial }> }) {
  const { user } = useAuth()
  const dialog = useRef<HTMLDialogElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const backdropPress = useRef(false)
  const submitting = useRef(false)
  const done = useRef<HTMLButtonElement>(null)
  const [draft, setDraft] = useState(emptyDraft)
  const [hoveredRating, setHoveredRating] = useState<typeof draft.rating>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [success, setSuccess] = useState(false)

  useImperativeHandle(ref, () => ({
    open(target) {
      if (!dialog.current || dialog.current.open) return
      returnFocus.current = target ?? null
      const name = displayName(user?.user_metadata)
      if (name) setDraft(previous => previous.name ? previous : {
        ...previous, name: Array.from(name).slice(0, nameLimit).join(''),
      })
      setError('')
      setSuccess(false)
      dialog.current.showModal()
    },
  }), [user])

  useLayoutEffect(() => {
    if (success) done.current?.focus()
  }, [success])

  function close() {
    dialog.current?.close()
    returnFocus.current?.focus()
    returnFocus.current = null
    setHoveredRating(null)
    setSuccess(false)
  }

  function edit(field: 'name' | 'city' | 'comment', value: string, limit?: number) {
    const next = limit === undefined ? value : Array.from(value).slice(0, limit).join('')
    setDraft(previous => ({ ...previous, [field]: next }))
    setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return

    const name = draft.name.trim()
    const comment = draft.comment.trim()
    if (length(name) < 2 || length(name) > nameLimit) {
      setError('Enter a name between 2 and 80 characters.')
      return
    }
    const { rating } = draft
    if (rating === null || !ratingValues.includes(rating)) {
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

    submitting.current = true
    setPending(true)
    setHoveredRating(null)
    setError('')
    try {
      await submitTestimonial(name, draft.city, comment, rating)
      setDraft(emptyDraft)
      if (dialog.current?.open) setSuccess(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send your testimonial. Try again.')
    } finally {
      submitting.current = false
      setPending(false)
    }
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
      {success ? <>
        <p className="testimonial-dialog-success" role="status">Thank you for sharing your experience with GharJanaHai. We appreciate hearing how your house hunt went.</p>
        <div className="testimonial-dialog-actions">
          <button ref={done} type="button" className="testimonial-dialog-primary" onClick={close}>Done</button>
        </div>
      </> : <form noValidate onSubmit={submit} aria-busy={pending || undefined}>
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
              <RatingStar filled={value <= (hoveredRating ?? draft.rating ?? 0)} />
            </button>)}
          </div>
        </div>
        <div className="testimonial-dialog-comment">
          <label htmlFor="testimonial-comment">Comments</label>
          <textarea id="testimonial-comment" name="comment" required minLength={15}
            aria-describedby="testimonial-comment-count" rows={5} value={draft.comment} disabled={pending}
            onChange={event => edit('comment', event.target.value, commentLimit)} />
          <span className="testimonial-dialog-count" id="testimonial-comment-count">{length(draft.comment)} / {commentLimit}</span>
        </div>
        {error && <ErrorState size="inline" kind="inline" title={error} />}
        <div className="testimonial-dialog-actions">
          <button type="button" onClick={close}>Cancel</button>
          <button className="testimonial-dialog-primary" type="submit" disabled={pending}>
            {pending ? 'Sending…' : 'Submit testimonial'}
          </button>
        </div>
      </form>}
    </div>
  </dialog>
}
