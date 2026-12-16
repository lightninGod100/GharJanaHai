import { useState } from 'react'
import type { Charge, ChargeType, RentBasis } from '../domain/costs'

type ChargeLine = { key: string; value: Charge }

const types: [ChargeType, string][] = [
  ['rent', 'Rent'], ['maintenance', 'Maintenance'], ['deposit', 'Deposit'], ['setup', 'One-time setup'], ['brokerage', 'Brokerage'],
]

export function ChargesEditor({ charges, onChange }: { charges: Charge[]; onChange: (charges: Charge[]) => void }) {
  const [lines, setLines] = useState<ChargeLine[]>(() =>
    charges.map((value) => ({ key: crypto.randomUUID(), value })))

  function update(next: ChargeLine[]) {
    setLines(next)
    onChange(next.map(({ value }) => value))
  }

  return <fieldset className="hunt-charge-editor">
    <legend>Costs</legend>
    {lines.map(({ key, value }, index) => {
      const edit = (patch: Partial<Charge>) => update(lines.map((line) =>
        line.key === key ? { ...line, value: { ...value, ...patch } } : line))
      return <fieldset className="hunt-charge-line charge-row" key={key}>
        <legend>Charge {index + 1}</legend>
        <label className="fld">Charge type<select value={value.type} onChange={(event) => {
          const type = event.target.value as ChargeType
          edit(type === 'rent'
            ? { type, due: 'monthly', multiplier_months: null, multiplier_basis: null }
            : { type })
        }}>
          {types.map(([type, label]) => <option key={type} value={type}>{label}</option>)}
        </select></label>
        <label className="fld">Payment timing<select disabled={value.type === 'rent'} value={value.due ?? ''}
          onChange={(event) => {
            const due = (event.target.value || null) as Charge['due']
            edit({ due, first_payment_at_signing: due === 'monthly' ? value.first_payment_at_signing : null })
          }}>
          <option value="">Unknown</option><option value="monthly">Monthly</option>
          <option value="signing">At signing</option><option value="later">Later</option>
        </select></label>
        <label className="fld">Charge state<select value={value.state} onChange={(event) => {
          const state = event.target.value as Charge['state']
          edit(state === 'amount' ? { state } : { state, amount_inr: null, multiplier_months: null, multiplier_basis: null })
        }}>
          <option value="unknown">Unknown</option><option value="amount">Amount</option>
          <option value="included">Included</option><option value="zero">Zero</option>
        </select></label>
        {value.state === 'amount' && <>
          <label className="fld">Amount (₹)<input type="number" min="0" max="999999999" step="1"
            required={value.multiplier_months === null} value={value.amount_inr ?? ''}
            onChange={(event) => edit({ amount_inr: event.target.value === '' ? null : event.target.valueAsNumber })} /></label>
          {value.type !== 'rent' && <>
            <label className="fld">Months of rent<input type="number" min="0.001" max="99999.999" step="0.001"
              value={value.multiplier_months ?? ''} onChange={(event) => {
                const multiplier_months = event.target.value === '' ? null : event.target.valueAsNumber
                edit(multiplier_months === null ? { multiplier_months, multiplier_basis: null } : { multiplier_months })
              }} /></label>
            {value.multiplier_months !== null && <label className="fld">Multiplier basis<select value={value.multiplier_basis ?? ''}
              onChange={(event) => edit({ multiplier_basis: (event.target.value || null) as RentBasis | null })}>
              <option value="">Unknown</option><option value="bed">Bed</option>
              <option value="room">Room</option><option value="flat">Whole flat</option>
            </select></label>}
          </>}
        </>}
        {value.due === 'monthly' && <label className="fld">First payment at signing<select
          value={value.first_payment_at_signing === null ? '' : String(value.first_payment_at_signing)}
          onChange={(event) => edit({ first_payment_at_signing: event.target.value === '' ? null : event.target.value === 'true' })}>
          <option value="">Unknown</option><option value="true">Yes</option><option value="false">No</option>
        </select></label>}
        <button className="hunt-secondary btn line sm" type="button" onClick={() => update(lines.filter((line) => line.key !== key))}>Remove charge {index + 1}</button>
      </fieldset>
    })}
    <button className="hunt-secondary btn line sm" type="button" disabled={lines.length >= 32} onClick={() => update([
      ...lines, { key: crypto.randomUUID(), value: {
        type: 'maintenance', state: 'unknown', due: null, amount_inr: null, multiplier_months: null,
        multiplier_basis: null, first_payment_at_signing: null,
      } },
    ])}>Add charge</button>
  </fieldset>
}
