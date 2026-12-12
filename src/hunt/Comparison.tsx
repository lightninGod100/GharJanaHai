import { calculateCosts, chargeAmount, type ChargeType } from '../domain/costs'
import { formatMoney, formatRentBasis } from '../discover/catalog'
import type { HuntItem } from './data'

const chargeNames: Record<ChargeType, string> = {
  rent: 'Rent', maintenance: 'Maintenance', deposit: 'Deposit', setup: 'One-time setup', brokerage: 'Brokerage',
}
const timingNames = { signing: 'Due at signing', later: 'Due later', monthly: 'Monthly' }

export function Comparison({ items }: { items: HuntItem[] }) {
  return <section className="hunt-comparison" role="region" aria-labelledby="comparison-heading">
    <h2 id="comparison-heading">Cost comparison</h2>
    <div className="hunt-compare-grid">
      {items.map((item) => {
        const total = calculateCosts(item.charges, item.rent_basis)
        const rent = item.charges.find((charge) => charge.type === 'rent')
        const rentAmount = rent ? chargeAmount(rent, null, null) : null
        const monthlyUnknown = !total.monthly.complete && total.monthly.amount === 0 &&
          !item.charges.some((charge) => charge.due === 'monthly' &&
            chargeAmount(charge, rentAmount, item.rent_basis) !== null)
        const signingUnknown = !total.signing.complete && total.signing.amount === 0 &&
          !item.charges.some((charge) =>
            (charge.due === 'signing' || (charge.due === 'monthly' && charge.first_payment_at_signing === true)) &&
            chargeAmount(charge, rentAmount, item.rent_basis) !== null)
        return <article key={item.id} className="hunt-compare-card" aria-label={item.title}>
          <h3>{item.title}</h3>
          <p>{item.rent_basis ? `Rent per ${formatRentBasis(item.rent_basis)}` : 'Rent basis unknown'}</p>
          <dl className="cost-totals">
            <div><dt>Recurring monthly cost</dt><dd>{monthlyUnknown ? 'Unknown' : <>{formatMoney(total.monthly.amount)}
              {!total.monthly.complete && <small>Known subtotal</small>}</>}</dd></div>
            <div><dt>Cash due at signing</dt><dd>{signingUnknown ? 'Unknown' : <>{formatMoney(total.signing.amount)}
              {!total.signing.complete && <small>Known subtotal</small>}</>}</dd></div>
          </dl>
          <dl className="charge-breakdown">
            {(Object.keys(chargeNames) as ChargeType[]).flatMap((type) => {
              const amounts = item.charges.filter((charge) => charge.type === type)
              if (!amounts.length) return [<div key={type}><dt>{chargeNames[type]}</dt><dd>Unknown</dd></div>]
              return amounts.map((charge, index) => {
                const amount = chargeAmount(charge, rentAmount, item.rent_basis)
                return <div key={`${type}-${index}`}>
                  <dt>{chargeNames[type]} <small>{charge.due ? timingNames[charge.due] : 'Timing unknown'}</small></dt>
                  <dd>{charge.state === 'included' ? 'Included' : amount === null
                    ? charge.multiplier_months === null ? 'Unknown' : 'Rent basis unconfirmed'
                    : formatMoney(amount)}</dd>
                </div>
              })
            })}
          </dl>
        </article>
      })}
    </div>
  </section>
}
