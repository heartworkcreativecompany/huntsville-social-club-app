import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  checkoutSessionHasDiscount,
  checkoutSessionSettled,
  collectedCheckoutAmountCents,
} from '@/lib/stripe/checkout-collected-amount'

describe('collected checkout amount', () => {
  it('uses a partial discount total and a zero total', () => {
    expect(collectedCheckoutAmountCents({ amount_total: 1500 })).toBe(1500)
    expect(
      collectedCheckoutAmountCents({
        amount_total: 0,
        total_details: { amount_discount: 2500 },
      })
    ).toBe(0)
  })

  it('does not invent an amount from a discount that omitted amount_total', () => {
    const session = { total_details: { amount_discount: 1000 } }
    expect(checkoutSessionHasDiscount(session)).toBe(true)
    expect(collectedCheckoutAmountCents(session)).toBeNull()
    expect(collectedCheckoutAmountCents({ amount_total: 1.5 })).toBeNull()
    expect(collectedCheckoutAmountCents({ amount_total: -1 })).toBeNull()
  })

  it('treats only paid and completed zero-total sessions as settled', () => {
    expect(checkoutSessionSettled({ payment_status: 'paid', amount_total: 1500 })).toBe(
      true
    )
    expect(
      checkoutSessionSettled({
        payment_status: 'no_payment_required',
        amount_total: 0,
      })
    ).toBe(true)
    expect(
      checkoutSessionSettled({
        payment_status: 'no_payment_required',
        amount_total: 2500,
      })
    ).toBe(false)
    expect(checkoutSessionSettled({ payment_status: 'unpaid', amount_total: 0 })).toBe(
      false
    )
  })
})

describe('promotion codes stay on event tickets', () => {
  const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

  it('enables customer-entered codes only on the inline event ticket sessions', () => {
    const member = read('lib/stripe/event-fee-checkout.ts')
    const guest = read('lib/guest-event-checkout.ts')
    const sponsorship = read('app/(club)/events/sponsorship-actions.ts')
    const membership = read('app/(club)/membership/actions.ts')

    expect(member).toContain('allow_promotion_codes: true')
    expect(member).toContain('product_data:')
    expect(guest).toContain('allow_promotion_codes: true')
    expect(guest).toContain('product_data:')
    expect(sponsorship).not.toContain('allow_promotion_codes')
    expect(membership.match(/allow_promotion_codes: true/g)).toHaveLength(1)
  })
})
