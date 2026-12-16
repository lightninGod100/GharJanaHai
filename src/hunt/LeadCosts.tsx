import { calculateCosts, chargeAmount } from '../domain/costs'
import { formatMoney } from '../discover/catalog'
import { photoURL } from '../connect/data'
import type { HuntFields } from './data'

export type CostFields = Pick<HuntFields, 'charges' | 'rent_basis'>
export const chargeLabels = { rent: 'Monthly rent', maintenance: 'Maintenance', deposit: 'Deposit', setup: 'One-time setup', brokerage: 'Brokerage' }
export const timingLabels = { monthly: 'Monthly', signing: 'At signing', later: 'Due later' }

export function costDetails({charges, rent_basis}: CostFields) {
  const rent = charges.find(c => c.type === 'rent')
  const rentAmount = rent ? chargeAmount(rent, null, null) : null
  const lines = charges.map(c => ({...c, amount: chargeAmount(c, rentAmount, rent_basis)}))
  const totals = calculateCosts(charges, rent_basis)
  function detail(period: keyof typeof totals) {
    const total = totals[period]
    const included = lines.filter(c => period === 'monthly' ? c.due === 'monthly' :
      c.due === 'signing' || (c.due === 'monthly' && c.first_payment_at_signing))
    const quoted = total.complete || included.some(c => c.amount !== null)
    return { ...total, quoted, description: included.map(c => chargeLabels[c.type]).join(' + ') }
  }
  return { monthly: detail('monthly'), signing: detail('signing'), lines }
}

export function CostValue({total, fallback}: {total: ReturnType<typeof costDetails>['monthly']; fallback: string}) {
  if (!total.quoted) return <>{fallback}</>
  return <>{!total.complete && <span className="known">Known</span>} {formatMoney(total.amount)}</>
}

export function LeadLedger({fields, live=false}: {fields:CostFields;live?:boolean}) {
  const costs = costDetails(fields)
  return <div className={live ? 'live-box' : 'ledger'}>{(['monthly','signing'] as const).map(period =>
    <div key={period}><small>{period === 'monthly' ? 'All-in monthly' : 'Move-in cash'}</small>
      <b><CostValue total={costs[period]} fallback={period === 'monthly' ? 'Rent on inquiry' : 'Not quoted'}/>
        {!live && period === 'monthly' && costs.monthly.quoted && fields.rent_basis && <span className="per">/{fields.rent_basis}</span>}</b>
      {!live && <em className={costs[period].complete ? '' : 'warn'}>{costs[period].description || 'No amounts quoted'}</em>}
    </div>)}</div>
}

export function LeadImage({photo, caption}: {photo?:string;caption?:string}) {
  if (photo) return <img src={photoURL(photo)} alt="" loading="lazy"/>
  return <div className="no-photo"><svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 54V24l20-12 20 12v30M6 54h52M22 54V32h20v22M27 38h4v4h-4zM33 38h4v4h-4zM27 46h4v8h-4z"/>
  </svg>{caption && <span>{caption}</span>}</div>
}
