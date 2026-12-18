import 'server-only'

import type { OnlineIdentityProvider } from '@/lib/identity/unavailable-notice'
import { isStripeIdentityEnabled } from '@/lib/stripe/identity-availability'

function readEnv(name: string): string | undefined {
  const value = process.env[name]
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * Which hosted flow may start a new online identity session.
 * Didit wins only when its flag is exactly "true" and the API key,
 * workflow id, and webhook secret are all set. Otherwise Stripe is used
 * when its existing flag is exactly "true". Anything else stays off.
 */
export function onlineIdentityProvider(): OnlineIdentityProvider | null {
  if (
    process.env.DIDIT_IDENTITY_ENABLED === 'true' &&
    readEnv('DIDIT_API_KEY') &&
    readEnv('DIDIT_WORKFLOW_ID') &&
    readEnv('DIDIT_WEBHOOK_SECRET')
  ) {
    return 'didit'
  }

  if (isStripeIdentityEnabled()) return 'stripe'
  return null
}
