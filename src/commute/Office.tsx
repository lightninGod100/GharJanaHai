import { createContext, useContext, useId, useState, type FormEvent, type ReactNode } from 'react'
import { isPoint, useHubs, type Destination, type Point } from './data'
import './commute.css'

const sessionKey = 'gharjanahai:office'
const OfficeContext = createContext<{ destination: Destination | null; setOffice: (destination: Destination | null) => void }>({
  destination: null, setOffice: () => undefined,
})

function initialOffice(): Destination | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(sessionKey) ?? 'null')
    if (value?.kind === 'hub' && typeof value.slug === 'string' && /^[a-z0-9-]+$/.test(value.slug)) {
      return { kind: 'hub', slug: value.slug }
    }
    if (value?.kind === 'custom' && isPoint(value.point)) return { kind: 'custom', point: value.point }
  } catch {
    return null
  }
  return null
}

export function OfficeProvider({ children }: { children: ReactNode }) {
  const [destination, setDestination] = useState<Destination | null>(initialOffice)
  function setOffice(next: Destination | null) {
    setDestination(next)
    try {
      if (next) sessionStorage.setItem(sessionKey, JSON.stringify(next))
      else sessionStorage.removeItem(sessionKey)
    } catch {
      // The in-memory setting still works when browser storage is unavailable.
    }
  }
  return <OfficeContext.Provider value={{ destination, setOffice }}>{children}</OfficeContext.Provider>
}

export const useOffice = () => useContext(OfficeContext)

export function OfficePicker({ placing, onPlace, onCancel, onConfirm }: {
  placing: boolean
  onPlace: () => void
  onCancel: () => void
  onConfirm: (point: Point) => void
}) {
  const { destination, setOffice } = useOffice()
  const hubs = useHubs()
  const fieldId = useId()
  const [formError, setFormError] = useState('')
  const value = destination?.kind === 'hub' ? destination.slug : destination?.kind === 'custom' ? 'custom' : ''

  function submitPin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const x = String(fields.get('office_longitude'))
    const y = String(fields.get('office_latitude'))
    const point = [Number(x), Number(y)]
    if (!x.trim() || !y.trim() || !isPoint(point)) {
      setFormError('Enter valid longitude and latitude.')
      return
    }
    setFormError('')
    onConfirm(point)
  }

  return <section className="office-panel" aria-label="Choose an office">
    <div className="office-controls">
      <div className="office-field"><label htmlFor={fieldId}>Office</label>
      <select id={fieldId} value={value} onChange={(event) => {
        onCancel()
        setOffice(event.target.value ? { kind: 'hub', slug: event.target.value } : null)
      }}>
        <option value="">No office selected</option>
        {hubs.data?.hubs.map((hub) => <option key={hub.slug} value={hub.slug}>{hub.name}</option>)}
        {destination?.kind === 'custom' && <option value="custom" disabled>Custom office pin</option>}
      </select></div>
      <button className="hunt-secondary" type="button" onClick={placing ? onCancel : onPlace}>
        {placing ? 'Cancel office pin' : 'Place custom office pin'}
      </button>
      {hubs.isError && <div role="status">Office presets unavailable.
        <button className="text-control" type="button" onClick={() => void hubs.refetch()}>Retry</button>
      </div>}
    </div>
    {placing && <>
      <p role="status">Click the map to place your office pin, or enter coordinates.</p>
      <form className="office-controls office-coordinates" onSubmit={submitPin}>
        <label>Office longitude<input required name="office_longitude" type="number" step="any" min="-180" max="180" /></label>
        <label>Office latitude<input required name="office_latitude" type="number" step="any" min="-90" max="90" /></label>
        <button className="hunt-primary" type="submit">Use coordinates</button>
      </form>
      {formError && <p role="alert">{formError}</p>}
    </>}
  </section>
}
