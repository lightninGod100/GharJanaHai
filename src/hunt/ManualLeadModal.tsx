import { ErrorBoundary } from '../components/ErrorBoundary'
import { ErrorState } from '../components/ui/ErrorState'
import { lazyMap } from '../components/lazyMap'
import { useLayoutEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { categories, formatMoney } from '../discover/catalog'
import { ImportCharges } from '../import/ImportCharges'
import { supabase } from '../supabase'
import { saveHunt, statuses, type HuntFields, type HuntItem } from './data'
import { chargeLabels, costDetails, CostValue } from './LeadCosts'
import './manual-lead-modal.css'

const HuntMap = lazyMap(() => import('./HuntMap'), <p role="status">Loading map…</p>)
const QUICK_CITIES = ['Pune', 'Mumbai', 'Bengaluru', 'Hyderabad', 'Delhi NCR', 'Chennai']

type ModalProps = {
  owner: string
  item?: HuntItem | null
  onClose: () => void
  onSaved: () => void
}

export function ManualLeadModal({ open, ...props }: ModalProps & { open: boolean }) {
  return open ? <ManualLeadSession key={props.item?.id ?? 'new'} {...props} /> : null
}

function ManualLeadSession({ owner, item, onClose, onSaved }: ModalProps) {
  const heading = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const cache = useQueryClient()
  const [createKey] = useState(() => crypto.randomUUID())
  const [title, setTitle] = useState(item?.title ?? '')
  const [city, setCity] = useState(item?.city ?? '')
  const [category, setCategory] = useState<HuntFields['category']>(item?.category ?? 'room')
  const [status, setStatus] = useState<HuntFields['status']>(item?.status ?? 'shortlisted')
  const [visitDate, setVisitDate] = useState(item?.visit_date ?? '')
  const [rentBasis, setRentBasis] = useState<HuntFields['rent_basis']>(item?.rent_basis ?? null)
  const [charges, setCharges] = useState<HuntFields['charges']>(item?.charges ?? [])
  const [placing, setPlacing] = useState(false)
  const [latitude, setLatitude] = useState(String(item?.point?.[1] ?? ''))
  const [longitude, setLongitude] = useState(String(item?.point?.[0] ?? ''))
  const [notes, setNotes] = useState(item?.notes ?? '')
  const [failure, setFailure] = useState('')

  useLayoutEffect(() => {
    const element = dialog.current!
    const previousFocus = document.activeElement
    const bodyStyle = document.body.style
    const overflow = bodyStyle.overflow
    element.showModal()
    titleInput.current?.focus()
    bodyStyle.overflow = 'hidden'
    return () => {
      element.close()
      bodyStyle.overflow = overflow
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true })
    }
  }, [])

  const x = Number(longitude)
  const y = Number(latitude)
  const point: HuntFields['point'] = longitude !== '' && latitude !== '' &&
    Number.isFinite(x) && x >= -180 && x <= 180 && Number.isFinite(y) && y >= -90 && y <= 90
    ? [x, y] : null
  const costs = costDetails({ charges, rent_basis: rentBasis })

  const mutation = useMutation({
    mutationFn: async (fields: HuntFields) => {
      await verifyOwner(owner)
      await saveHunt(item ? { ...fields, id: item.id } : { ...fields, create_key: createKey })
    },
    onSuccess: async () => {
      await verifyOwner(owner)
      await cache.invalidateQueries({ queryKey: ['hunt', owner] })
    },
  })
  const saving = mutation.isPending

  function setPoint([lng, lat]: [number, number]) {
    setLongitude(String(lng))
    setLatitude(String(lat))
  }

  function clearPin() {
    setLongitude('')
    setLatitude('')
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    mutation.reset()
    if (!title.trim() || !city.trim()) {
      setFailure('Enter a listing title and city.')
      return
    }
    if (!point && (longitude !== '' || latitude !== '')) {
      setFailure('Enter both valid coordinates or leave them empty.')
      return
    }
    if (charges.filter(charge => charge.type === 'rent').length > 1) {
      setFailure('Enter monthly rent once.')
      return
    }
    setFailure('')
    mutation.mutate({
      title: title.trim(), city: city.trim(), category, status, visit_date: visitDate || null,
      rent_basis: rentBasis, charges, point, notes,
    }, { onSuccess: onSaved })
  }

  return <dialog className="ml-astra" ref={dialog} aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); onClose() }}>
    <div className="scrim" onClick={onClose} aria-hidden="true" />
    <div className="sheet">
      <header className="modal-bar">
        <span>Private tracker</span><i aria-hidden="true">·</i>
        <h2 id={heading}>{item ? 'Edit manual listing' : 'Add manual listing'}</h2>
        <button className="close" type="button" aria-label="Close dialog" onClick={onClose}>×</button>
      </header>
      <form className="split" onSubmit={save}>
        <div className="fields">
          <section>
            <h3>Listing details</h3>
            <label>Listing title<input ref={titleInput} required maxLength={180} placeholder="e.g. Private room in Baner"
              value={title} onChange={e => setTitle(e.target.value)} /></label>
            <label>City<input required maxLength={120} value={city} onChange={e => setCity(e.target.value)} /></label>
            <div className="chips" role="group" aria-label="Quick cities">{QUICK_CITIES.map(quickCity =>
              <button type="button" key={quickCity} aria-pressed={quickCity === city} onClick={() => setCity(quickCity)}>{quickCity}</button>)}</div>
            <div className="pair">
              <label>Category<select value={category} onChange={e => setCategory(e.target.value as typeof category)}>
                {Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
              <label>Status<select value={status} onChange={e => setStatus(e.target.value as typeof status)}>
                {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
              <label>Visit date<input type="date" value={visitDate} onChange={e => setVisitDate(e.target.value)} /></label>
              <label>Rent basis<select value={rentBasis ?? ''} onChange={e => setRentBasis((e.target.value || null) as typeof rentBasis)}>
                <option value="">Unknown</option><option value="bed">Per bed</option>
                <option value="room">Per room</option><option value="flat">Whole flat</option>
              </select></label>
            </div>
          </section>
          <section><h3>Charges</h3><ImportCharges charges={charges} onChange={setCharges} /></section>
          <section><h3>Map pin</h3>
            <div className="pin-actions">
              <button type="button" aria-expanded={placing} onClick={() => setPlacing(!placing)}>
                {placing ? 'Close map' : 'Choose on map'}
              </button>
              <button type="button" disabled={!latitude && !longitude} onClick={clearPin}>Clear pin</button>
            </div>
            {placing && <ErrorBoundary variant="inline" message="Map couldn't load right now.">
              <HuntMap pins={point ? [{ id: 'lead', point, title: title || 'Listing location' }] : []} onPlace={setPoint} />
            </ErrorBoundary>}
            <div className="pair">
              <label>Latitude<input type="number" min="-90" max="90" step="any" value={latitude} onChange={e => setLatitude(e.target.value)} /></label>
              <label>Longitude<input type="number" min="-180" max="180" step="any" value={longitude} onChange={e => setLongitude(e.target.value)} /></label>
            </div>
          </section>
          <section><label>Private notes<textarea rows={4} maxLength={4000} value={notes} onChange={e => setNotes(e.target.value)} /></label></section>
        </div>
        <aside className="receipt">
          <div className="paper">
            <h3>Honest Cost Receipt</h3>
            <dl className="totals">
              <dt>All-in monthly</dt><dd className={costs.monthly.quoted ? '' : 'unknown'}><CostValue total={costs.monthly} fallback="Not quoted yet" />
                {costs.monthly.quoted && rentBasis && <small>/{rentBasis}</small>}</dd>
              <dt>Move-in cash</dt><dd className={costs.signing.quoted ? '' : 'unknown'}><CostValue total={costs.signing} fallback="Not quoted yet" /></dd>
            </dl>
            <dl className="items">{Object.entries(chargeLabels).map(([type, label]) => {
              const lines = costs.lines.filter(line => line.type === type)
              return <div key={type}><dt>{label}</dt><dd>{lines.length ? lines.map((line, index) =>
                <span key={index}>{line.state === 'included' ? 'Included' : line.amount === null ? <Fallback /> : formatMoney(line.amount)}</span>
              ) : <Fallback />}</dd></div>
            })}</dl>
          </div>
          <footer>
            {(failure || mutation.error) && <ErrorState size="inline" kind="inline" title={failure || mutation.error?.message} />}
            <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save listing'}</button>
            <button type="button" onClick={onClose}>Cancel</button>
          </footer>
        </aside>
      </form>
    </div>
  </dialog>
}

function Fallback() {
  return <em>Not quoted yet</em>
}

async function verifyOwner(owner: string) {
  const session = await supabase?.auth.getSession()
  if (session?.error || session?.data.session?.user.id !== owner) {
    throw new Error('Your session changed. Sign in again to save your listing.')
  }
}
