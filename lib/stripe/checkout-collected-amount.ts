export type CheckoutCollectedAmount = {
  amount_total?: number | null
  total_details?: { amount_discount?: number | null } | null
  discounts?: ReadonlyArray<unknown> | null
}

export function checkoutSessionHasDiscount(
  session: CheckoutCollectedAmount
): boolean {
  const discount = session.total_details?.amount_discount
  if (typeof discount === 'number' && Number.isFinite(discount) && discount > 0) {
    return true
  }
  return Array.isArray(session.discounts) && session.discounts.length > 0
}

/**
 * Cents Stripe collected after discounts. Zero is a completed 100% discount.
 * A missing or invalid total returns null so callers do not substitute the
 * original fee.
 */
export function collectedCheckoutAmountCents(
  session: CheckoutCollectedAmount
): number | null {
  if (typeof session.amount_total !== 'number') return null
  if (!Number.isInteger(session.amount_total) || session.amount_total < 0) {
    return null
  }
  return session.amount_total
}

/**
 * A paid session collected money or a partial discount. A zero total with
 * no_payment_required is the 100% promotion case: Checkout completes without
 * a PaymentIntent. Unpaid sessions are not settled.
 */
export function checkoutSessionSettled(session: {
  payment_status?: string | null
  amount_total?: number | null
}): boolean {
  if (session.payment_status === 'paid') return true
  return (
    session.payment_status === 'no_payment_required' && session.amount_total === 0
  )
}
