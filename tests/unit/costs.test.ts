import { describe, expect, it } from 'vitest'
import { calculateCosts, type Charge } from '../../src/domain/costs'

const rent: Charge = { type: 'rent', state: 'amount', amount_inr: 12000, due: 'monthly', multiplier_months: null, multiplier_basis: null, first_payment_at_signing: true }
const maintenance: Charge = { ...rent, type: 'maintenance', state: 'included', amount_inr: null }
const deposit: Charge = { ...rent, type: 'deposit', amount_inr: null, due: 'signing', multiplier_months: 2, multiplier_basis: 'room', first_payment_at_signing: null }
const setup: Charge = { ...deposit, type: 'setup', due: 'later', state: 'zero', multiplier_months: null, multiplier_basis: null }
const brokerage: Charge = { ...setup, type: 'brokerage', due: 'signing' }

describe('move-in budget', () => {
  it('resolves a same-basis multiplier and counts included or zero charges once', () => {
    expect(calculateCosts([rent, maintenance, deposit, setup, brokerage], 'room')).toEqual({
      monthly: { amount: 12000, complete: true }, signing: { amount: 36000, complete: true },
    })
  })

  it('keeps cross-basis multipliers and unknown timing incomplete without counting later charges', () => {
    const splitDeposit: Charge = { ...deposit, amount_inr: 3000, multiplier_months: null, multiplier_basis: null }
    const later: Charge = { ...splitDeposit, amount_inr: 7000, due: 'later' }
    const unknownSetup: Charge = { ...setup, state: 'unknown', due: null }
    expect(calculateCosts([rent, maintenance, { ...deposit, multiplier_basis: 'flat' }, splitDeposit, later, unknownSetup, brokerage], 'room')).toEqual({
      monthly: { amount: 12000, complete: false }, signing: { amount: 15000, complete: false },
    })
  })
})
