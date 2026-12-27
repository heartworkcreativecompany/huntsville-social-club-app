export const EVENT_PAYMENT_PROVIDERS = ['stripe', 'square'] as const

export type EventPaymentProvider = (typeof EVENT_PAYMENT_PROVIDERS)[number]

export const TICKET_PAYMENTS_LABEL = 'Ticket payments'
export const TICKET_PAYMENTS_STRIPE_LABEL = 'Stripe'
export const TICKET_PAYMENTS_SQUARE_LABEL = 'Square (community events only)'
export const TICKET_PAYMENTS_HELP =
  'Do not choose Square for singles, speed dating, or matchmaking events.'

export function isEventPaymentProvider(
  value: unknown
): value is EventPaymentProvider {
  return value === 'stripe' || value === 'square'
}

export function normalizeEventPaymentProvider(
  value: unknown
): EventPaymentProvider {
  return value === 'square' ? 'square' : 'stripe'
}

export function parseAdminEventPaymentProvider(
  value: unknown
): { provider: EventPaymentProvider } | { error: string } {
  if (value == null || value === '') return { provider: 'stripe' }
  if (!isEventPaymentProvider(value)) {
    return { error: 'Choose Stripe or Square for ticket payments.' }
  }
  return { provider: value }
}

export function isMissingPaymentProviderColumnError(
  error: { message?: string; code?: string; details?: string; hint?: string } | null | undefined
): boolean {
  if (!error) return false
  const haystack = [error.message, error.details, error.hint]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return (
    haystack.includes('payment_provider') &&
    (haystack.includes('does not exist') ||
      haystack.includes('schema cache') ||
      haystack.includes('could not find'))
  )
}
