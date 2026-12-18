import 'server-only'

/**
 * Kill switch for creating Stripe Identity VerificationSessions.
 * Unset, empty, and any value other than the exact string "true" are off.
 * In-person verification, messaging identity rules, and already-verified
 * members do not read this flag.
 */
export function isStripeIdentityEnabled(): boolean {
  return process.env.STRIPE_IDENTITY_ENABLED === 'true'
}
