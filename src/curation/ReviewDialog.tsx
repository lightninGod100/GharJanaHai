import { formatBhk, formatListingTitle } from '../listingLayout'
import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { ErrorState } from '../components/ui/ErrorState'
import { formatMoney, platforms } from '../discover/catalog'
import { tabCountsKey, claimShare, curationKey, decideShare, getCurationDetail, listingAction, type QueueItem } from './data'
import { categoryLabel, flagLabel, httpsUrl, postedLabel, rentLabel } from './presentation'

type Props = { owner: string; item: QueueItem; close: () => void; fallbackFocus: RefObject<HTMLHeadingElement | null> }
const statusLabel = { private: 'Private', pending: 'Pending', needs_changes: 'Comments', approved: 'Approved', dismissed: 'Dismissed', revoked: 'Revoked' }

export function ReviewDialog({ owner, item, close, fallbackFocus }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const pressStartedOnBackdrop = useRef(false)
  const locked = useRef(false)
  const [busy, setBusy] = useState(false)
  const original = httpsUrl(item.canonical_url) ?? httpsUrl(item.preview.source_url)
  const contextUrl = item.state === 'approved' ? (item.listing_id ? '/listing/' + item.listing_id : undefined) : original

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const opener = document.activeElement
    element.showModal()
    closeButton.current?.focus()
    return () => {
      element.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
      else fallbackFocus.current?.focus()
    }
  }, [fallbackFocus])

  function dismiss() {
    if (!locked.current) close()
  }

  return <dialog ref={dialog} className="curation-dialog" aria-labelledby="curation-dialog-title"
    onCancel={event => { event.preventDefault(); dismiss() }}
    onPointerDown={event => { pressStartedOnBackdrop.current = event.target === event.currentTarget }}
    onClick={event => {
      if (pressStartedOnBackdrop.current && event.target === event.currentTarget) dismiss()
      pressStartedOnBackdrop.current = false
    }}>
    <div className="curation-dialog-layout">
      <header className="curation-dialog-header">
        <div>
          <h2 id="curation-dialog-title">{formatListingTitle(item.preview.title)}</h2>
          <div className="curation-chips">
            <span className="curation-chip platform">{platforms[item.platform]}</span>
            <span className="curation-chip">{statusLabel[item.state]}</span>
          </div>
          {contextUrl && <a className="curation-context-link" href={contextUrl} target="_blank" rel="noopener noreferrer">
            {item.state === 'approved' ? 'Open published listing' : 'Open original post'} ↗
          </a>}
        </div>
        <button className="curation-dialog-close" ref={closeButton} type="button" aria-label="Close review"
          disabled={busy} onClick={dismiss}>×</button>
      </header>
      <ErrorBoundary variant="inline" message="Could not open this review.">
        <ReviewContents owner={owner} item={item} close={close} busy={busy} setBusy={setBusy} locked={locked}/>
      </ErrorBoundary>
    </div>
  </dialog>
}

function ReviewContents({ owner, item, close, busy, setBusy, locked }: Omit<Props, 'fallbackFocus'> & {
  busy: boolean; setBusy: (value: boolean) => void; locked: RefObject<boolean>
}) {
  const cache = useQueryClient()
  const detailKey = [...curationKey(owner), 'detail', item.id]
  const detail = useQuery({
    queryKey: detailKey, queryFn: ({ signal }) => getCurationDetail(item.id, signal), staleTime: 0, refetchOnWindowFocus: true, retry: false,
  })
  const original = httpsUrl(item.canonical_url) ?? httpsUrl(item.preview.source_url)
  const [kind, setKind] = useState<'source_url' | 'poster_permission'>(original ? 'source_url' : 'poster_permission')
  const [confirm, setConfirm] = useState<'changes' | 'revoke' | null>(null)
  const [reason, setReason] = useState(item.reason ?? '')
  const [error, setError] = useState('')
  const [claimed, setClaimed] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const prompt = useRef<HTMLTextAreaElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const canTriage = item.state === 'pending' || item.state === 'needs_changes'
  const preview = item.preview
  const contact = detail.data?.reviewer_contact
  const sourceLabel = detail.data?.source_label ?? item.source_label

  useEffect(() => {
    if (confirm === 'changes') prompt.current?.focus()
  }, [confirm])

  function cancelConfirmation() {
    setConfirm(null)
    toggle.current?.focus()
  }

  async function run(action: () => Promise<unknown>, claim = false) {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      const result = await action()
      if (claim && result !== true) throw new Error('This listing is no longer available to claim.')
      if (claim) setClaimed(true)
      await Promise.all([
        cache.invalidateQueries({ queryKey: curationKey(owner) }),
        cache.invalidateQueries({ queryKey: tabCountsKey(owner) }),
        ...(claim ? [] : [
          cache.invalidateQueries({ queryKey: ['public-catalog'] }),
          cache.invalidateQueries({ queryKey: ['public-listing'] }),
          cache.invalidateQueries({ queryKey: ['hunt', owner, 'incomplete-ingest'] }),
        ]),
      ])
      if (!claim) close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not complete this action.')
    } finally {
      locked.current = false
      setBusy(false)
    }
  }

  function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (confirm || item.state !== 'pending') return
    const data = new FormData(event.currentTarget)
    const text = (name: string) => String(data.get(name) ?? '').trim()
    const evidence = kind === 'source_url'
      ? { kind, url: text('url'), access: text('access'), verified: data.get('verified') === 'on' }
      : { kind, channel: text('channel'), handle: text('handle'), permission: text('permission') }
    void run(() => decideShare(item.id, 'approve', { ...evidence, confirmed_on: null }))
  }

  return <>
    <div className="curation-dialog-body">
      <section className="curation-detail-panel" aria-label="Listing summary">
        {item.reason && <section className="curation-saved-comment" aria-label="Saved comment">
          <h3>Saved comment</h3>
          <p>{item.reason}</p>
        </section>}
        <h3>Listing summary</h3>
        <dl className="curation-summary">
          <dt>Category</dt><dd>{categoryLabel[preview.category]}</dd>
          <dt>Locality</dt><dd>{item.locality_name ?? 'Unknown'}</dd>
          <dt>Rent</dt><dd>{rentLabel(preview) ?? <span className="curation-chip issue">Rent missing</span>}</dd>
          <dt>Layout</dt><dd>{preview.bhk == null ? 'Unknown' : formatBhk(preview.bhk)}</dd>
          <dt>PG sharing</dt><dd>{preview.pg_sharing ?? 'Unknown'}</dd>
          <dt>Gender</dt><dd>{preview.gender ? flagLabel(preview.gender) : 'Unknown'}</dd>
          <dt>Furnishing</dt><dd>{preview.furnishing ? flagLabel(preview.furnishing) : 'Unknown'}</dd>
          <dt>Posted</dt><dd className={!item.posted_at && !preview.posted_on ? 'curation-issue-text' : undefined}>
            {postedLabel(item.posted_at ?? preview.posted_on)}</dd>
          <dt>Broker</dt><dd className={preview.broker_hint || item.flags.includes('broker') ? 'curation-issue-text' : undefined}>
            {preview.broker_hint || item.flags.includes('broker') ? 'Indicated' : 'Unknown'}</dd>
        </dl>
        {preview.charges.some(charge => charge.type !== 'rent') && <ul className="curation-charges">
          {preview.charges.filter(charge => charge.type !== 'rent').map((charge, index) => <li key={index}>
            {flagLabel(charge.type)}{' · '}{charge.amount_inr !== null ? formatMoney(charge.amount_inr)
              : charge.multiplier_months !== null ? `${charge.multiplier_months}× rent` : flagLabel(charge.state)}
          </li>)}
        </ul>}
        {item.flags.length > 0 && <div className="curation-chips" aria-label="Review issues">
          {[...new Set(item.flags)].map(flag => <span className="curation-chip issue" key={flag}>{flagLabel(flag)}</span>)}
        </div>}
        {item.claimable && !claimed && <button type="button" className="hunt-secondary curation-claim"
          disabled={busy} onClick={() => void run(() => claimShare(item.id), true)}>Assign verification to me</button>}
        {item.state === 'pending' && <form className="hunt-form curation-verification" ref={form} onSubmit={approve}>
          <h3>Verification</h3>
          <fieldset disabled={busy}>
            <label>Verification method<select value={kind} onChange={event => setKind(event.target.value as typeof kind)}>
              <option value="source_url">Verified source post</option>
              <option value="poster_permission">Documented poster permission</option>
            </select></label>
            {kind === 'source_url' ? <>
              <label>Verified post URL<input name="url" type="url" required maxLength={512} defaultValue={original}/></label>
              <label>Source access label<input name="access" placeholder="Open post, group access required…" maxLength={120}/></label>
              <label className="curation-check"><input type="checkbox" name="verified" defaultChecked required/> I opened this specific post and verified a usable contact route</label>
            </> : <>
              <label>Contact channel<select name="channel" defaultValue="telegram">
                <option value="telegram">Telegram</option><option value="whatsapp">Channel</option>
                <option value="linkedin">LinkedIn</option><option value="instagram">Instagram</option>
              </select></label>
              <label>Poster-approved handle<input name="handle" maxLength={180} required/></label>
              <label>Permission evidence<input name="permission" maxLength={500} required/></label>
            </>}
          </fieldset>
        </form>}
      </section>
      <section className="curation-detail-panel" aria-label="Source material">
        <h3>Raw source text</h3>
        {sourceLabel && <p className="curation-muted">{sourceLabel}</p>}
        {detail.isPending ? <p role="status">Loading source text…</p> : detail.isError
          ? <ErrorState size="inline" kind="load" title="Could not load source text."
            onRetry={() => void detail.refetch()} retryLabel="Try again" retrying={detail.isFetching} />
          : detail.data?.raw_text ? <pre className="curation-raw" tabIndex={0}>{detail.data.raw_text}</pre>
            : <p className="curation-muted">Raw source text unavailable.</p>}
        {item.duplicates.length > 0 && <>
          <h3>Possible duplicates</h3>
          <ul>{item.duplicates.map(duplicate => <li key={duplicate.id}>
            <a href={`/listing/${duplicate.id}`} target="_blank" rel="noopener noreferrer">{formatListingTitle(duplicate.title)}</a>
          </li>)}</ul>
        </>}
        {contact && <p><strong>Reviewer-only contact</strong><br/>{contact}</p>}
      </section>
    </div>
    <footer className="curation-dialog-footer">
      {error && <ErrorState size="inline" kind="inline" title={error} />}
      {busy && <p role="status">Saving review…</p>}
      {canTriage && <div className="hunt-actions">
        {item.state === 'pending' && <button className="hunt-primary" type="button" disabled={busy || !!confirm}
          onClick={() => form.current?.requestSubmit()}>Approve</button>}
        <button className="hunt-secondary" type="button" disabled={busy} ref={toggle} aria-expanded={confirm === 'changes'}
          onClick={() => confirm ? cancelConfirmation() : setConfirm('changes')}>Add comment</button>
        <button className="hunt-secondary" type="button" disabled={busy}
          onClick={() => void run(() => decideShare(item.id, 'dismiss', {}))}>Dismiss</button>
      </div>}
      {confirm === 'changes' && <form className="hunt-form" onSubmit={event => {
        event.preventDefault()
        if (reason.trim()) void run(() => decideShare(item.id, 'needs_changes', { reason: reason.trim() }))
      }}>
        <label>Comment (shown to poster on user uploads; internal feedback note on scraped posts)<textarea ref={prompt} value={reason} required maxLength={500}
          disabled={busy} onChange={event => setReason(event.target.value)}/></label>
        <div className="hunt-actions">
          <button className="hunt-primary" disabled={busy || !reason.trim()}>Save comment</button>
          <button className="hunt-secondary" type="button" disabled={busy} onClick={cancelConfirmation}>Cancel</button>
        </div>
      </form>}
      {item.state === 'approved' && item.listing_id && <div className="hunt-actions">
        <button className="hunt-secondary" disabled={busy || !!confirm} onClick={() => void run(() => listingAction(item.listing_id!, 'bump'))}>Bump</button>
        <button className="hunt-secondary" disabled={busy || !!confirm} onClick={() => void run(() => listingAction(item.listing_id!, 'reconfirm'))}>Reconfirm</button>
        <button className="hunt-secondary" disabled={busy} ref={toggle} aria-expanded={confirm === 'revoke'}
          onClick={() => confirm ? cancelConfirmation() : setConfirm('revoke')}>Revoke</button>
      </div>}
      {confirm === 'revoke' && <div className="curation-revoke">
        <p>Revoking will hide the listing and remove its public contact route.</p>
        <div className="hunt-actions">
          <button className="hunt-secondary" disabled={busy} onClick={() => void run(() => decideShare(item.id, 'revoke', {}))}>Confirm revoke</button>
          <button className="hunt-secondary" disabled={busy} onClick={cancelConfirmation}>Cancel</button>
        </div>
      </div>}
    </footer>
  </>
}
