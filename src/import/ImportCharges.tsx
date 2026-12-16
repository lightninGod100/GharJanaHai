import { useState } from 'react'
import type { Charge, ChargeType } from '../domain/costs'
import { chargeLabels } from '../hunt/LeadCosts'
import { ChargesEditor } from '../hunt/charges'

const types: ChargeType[] = ['rent','maintenance','deposit','setup','brokerage']

export function ImportCharges({charges,onChange}:{charges:Charge[];onChange:(value:Charge[])=>void}) {
  const [detailed,setDetailed] = useState(false)
  return <>
    {detailed ? <ChargesEditor charges={charges} onChange={onChange}/> : <div className="charges">
      {types.map(type => {
        const matches = charges.filter(charge => charge.type === type)
        const charge = matches[0]
        const complex = matches.length > 1 || charge?.multiplier_months != null
        function edit(patch:Partial<Charge>) {
          if (charge) onChange(charges.map(item => item === charge ? {...item,...patch} : item))
          else {
            const monthly = type === 'rent' || type === 'maintenance'
            onChange([...charges,{type,state:'unknown',amount_inr:null,due:monthly?'monthly':'signing',
              first_payment_at_signing:monthly ? true : null,multiplier_months:null,multiplier_basis:null,...patch}])
          }
        }
        return <div className="crow" key={type}>
          <label htmlFor={'amount-'+type}>{chargeLabels[type]}</label>
          {complex ? <button className="btn line sm" type="button" onClick={()=>setDetailed(true)}>Edit details</button> :
            <select aria-label={chargeLabels[type]+' state'} value={charge?.state ?? 'unknown'} disabled={!charge && charges.length>=32}
              onChange={event=>edit({state:event.target.value as Charge['state'],amount_inr:null})}>
              <option value="unknown">Not quoted yet</option><option value="amount">Quoted (₹)</option>
              <option value="included">Included</option><option value="zero">₹0</option>
            </select>}
          <input id={'amount-'+type} type="number" min="0" max="999999999" step="1" placeholder="₹"
            disabled={complex || charge?.state!=='amount'} value={complex ? '' : charge?.amount_inr ?? ''}
            onChange={event=>edit({amount_inr:event.target.value==='' ? null : event.target.valueAsNumber})}/>
        </div>
      })}
    </div>}
    <button type="button" className="text-action" aria-expanded={detailed} onClick={()=>setDetailed(!detailed)}>
      {detailed ? 'Show five charges' : 'Edit payment timing and charge details'}
    </button>
  </>
}
