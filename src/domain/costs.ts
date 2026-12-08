export type RentBasis = 'bed' | 'room' | 'flat'
export type ChargeType = 'rent' | 'maintenance' | 'deposit' | 'setup' | 'brokerage'

export type Charge = {
  type: ChargeType
  amount_inr: number | null
  state: 'amount' | 'included' | 'zero' | 'unknown'
  due: 'signing' | 'later' | 'monthly' | null
  multiplier_months: number | null
  multiplier_basis: RentBasis | null
  first_payment_at_signing: boolean | null
}

export function chargeAmount(charge: Charge, rent: number | null, basis: RentBasis | null): number | null {
  if (charge.state === 'included' || charge.state === 'zero') return 0
  if (charge.state === 'unknown') return null
  if (charge.amount_inr !== null) return charge.amount_inr
  if (rent === null || !basis || charge.multiplier_basis !== basis || charge.multiplier_months === null) return null
  return Math.round(rent * charge.multiplier_months)
}

export function calculateCosts(charges: Charge[], basis: RentBasis | null) {
  const rent = charges.find((charge) => charge.type === 'rent')
  const confirmedRent = rent ? chargeAmount(rent, null, null) : null
  const haveRent = confirmedRent !== null && basis !== null
  const monthly = { amount: 0, complete: haveRent && charges.some((charge) => charge.type === 'maintenance') }
  const upfrontTypes: ChargeType[] = ['maintenance', 'deposit', 'setup', 'brokerage']
  const signing = { amount: 0, complete: haveRent && upfrontTypes.every((type) => charges.some((charge) => charge.type === type)) }

  for (const charge of charges) {
    const amount = chargeAmount(charge, confirmedRent, basis)
    if (charge.due === null && amount !== 0) {
      monthly.complete = false
      signing.complete = false
    }
    if (charge.due === 'monthly') {
      if (amount === null) monthly.complete = false
      else monthly.amount += amount
      if (amount !== 0 && charge.first_payment_at_signing === null) signing.complete = false
    }
    if (charge.due === 'signing' || (charge.due === 'monthly' && charge.first_payment_at_signing === true)) {
      if (amount === null) signing.complete = false
      else signing.amount += amount
    }
  }
  return { monthly, signing }
}
