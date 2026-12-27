import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import { appBaseUrl } from '@/lib/stripe/config'
import { MARKETING_HOST, marketingOrigin } from '@/lib/hostnames'
import { createAdminClient } from '@/lib/supabase/admin'
import { isMissingPaymentProviderColumnError } from '@/lib/event-payment-provider'
import {
  isSquareCheckoutConfigured,
  readSquareRuntimeConfig,
  shouldUseSquareEventCheckout,
} from '@/lib/square/config'
import { createSquarePaymentLink } from '@/lib/square/client'
import {
  deactivatePendingSquareCheckouts,
  deactivateSquarePaymentLinkIfPresent,
  expireEndedSquareGuestHolds,
  releaseSquareGuestCheckout,
} from '@/lib/square/guest-hold-expiry'

const CANONICAL_MARKETING_ORIGIN = 'https://huntsvillesocialclub.com'
const HOLD_MINUTES = 30
const CHECKOUT_START_ERROR = 'Could not start event fee checkout.'
export const CHECKOUT_OPENING_MESSAGE =
  'Checkout is opening, please try again.'
export const MEMBER_CHECKOUT_CLAIM_TIMEOUT_MS = 15_000

type AdminClient = SupabaseClient<Database>

type PendingMemberCheckout = {
  id: string
  status: string
  checkout_url: string | null
  expected_amount_cents: number
  created_at: string
  idempotency_key: string
}

function guestCheckoutOrigin(): string {
  const origin = marketingOrigin().replace(/\/$/, '')
  try {
    const host = new URL(origin).hostname
    if (host === MARKETING_HOST) return origin
  } catch {
    // NEXT_PUBLIC_MARKETING_URL is not the public marketing host.
  }
  return CANONICAL_MARKETING_ORIGIN
}

export async function loadEventPaymentProvider(
  admin: AdminClient,
  eventId: string
): Promise<{ paymentProvider: string; feeCents: number | null; title: string | null } | null> {
  const withProvider = await admin
    .from('events')
    .select('id, title, fee_cents, payment_provider')
    .eq('id', eventId)
    .maybeSingle()

  if (!withProvider.error && withProvider.data) {
    return {
      paymentProvider: withProvider.data.payment_provider ?? 'stripe',
      feeCents: withProvider.data.fee_cents,
      title: withProvider.data.title,
    }
  }

  if (
    withProvider.error &&
    !isMissingPaymentProviderColumnError(withProvider.error)
  ) {
    return null
  }

  const fallback = await admin
    .from('events')
    .select('id, title, fee_cents')
    .eq('id', eventId)
    .maybeSingle()
  if (fallback.error || !fallback.data) return null
  return {
    paymentProvider: 'stripe',
    feeCents: fallback.data.fee_cents,
    title: fallback.data.title,
  }
}

async function pendingMemberCheckout(
  admin: AdminClient,
  input: { userId: string; eventId: string }
): Promise<PendingMemberCheckout | null> {
  const { data } = await admin
    .from('square_event_checkouts')
    .select(
      'id, status, checkout_url, expected_amount_cents, created_at, idempotency_key'
    )
    .eq('buyer_kind', 'member')
    .eq('user_id', input.userId)
    .eq('event_id', input.eventId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return data
}

function claimIsFresh(createdAt: string): boolean {
  const created = Date.parse(createdAt)
  if (!Number.isFinite(created)) return true
  return Date.now() - created < MEMBER_CHECKOUT_CLAIM_TIMEOUT_MS
}

async function failTimedOutClaim(
  admin: AdminClient,
  checkoutId: string
): Promise<boolean> {
  const { data, error } = await admin
    .from('square_event_checkouts')
    .update({
      status: 'failed',
      updated_at: new Date().toISOString(),
    })
    .eq('id', checkoutId)
    .eq('status', 'pending')
    .is('checkout_url', null)
    .select('id')
    .maybeSingle()
  return !error && Boolean(data?.id)
}

async function markClaimFailed(
  admin: AdminClient,
  checkoutId: string
): Promise<void> {
  await admin
    .from('square_event_checkouts')
    .update({
      status: 'failed',
      updated_at: new Date().toISOString(),
    })
    .eq('id', checkoutId)
    .eq('status', 'pending')
}

export async function createMemberSquareEventCheckout(input: {
  eventId: string
  userId: string
  email: string | null
}): Promise<
  | { url: string; sessionId: string; provider: 'square' }
  | { error: string }
> {
  const admin = createAdminClient()
  if (!admin) return { error: CHECKOUT_START_ERROR }

  const event = await loadEventPaymentProvider(admin, input.eventId)
  if (!event) return { error: CHECKOUT_START_ERROR }
  if (!shouldUseSquareEventCheckout(event.paymentProvider)) {
    return { error: CHECKOUT_START_ERROR }
  }

  const feeCents = event.feeCents ?? 0
  if (!Number.isInteger(feeCents) || feeCents <= 0) {
    return { error: 'This event does not have a registration fee configured.' }
  }

  const pending = await pendingMemberCheckout(admin, {
    userId: input.userId,
    eventId: input.eventId,
  })
  if (
    pending?.checkout_url &&
    pending.expected_amount_cents === feeCents
  ) {
    return {
      url: pending.checkout_url,
      sessionId: pending.id,
      provider: 'square',
    }
  }

  if (pending?.checkout_url) {
    const deactivated = await deactivatePendingSquareCheckouts(admin, {
      eventId: input.eventId,
      userId: input.userId,
    })
    if (deactivated.error) return { error: CHECKOUT_START_ERROR }
  } else if (pending && !pending.checkout_url) {
    if (claimIsFresh(pending.created_at)) {
      return { error: CHECKOUT_OPENING_MESSAGE }
    }
    const replaced = await failTimedOutClaim(admin, pending.id)
    if (!replaced) {
      const current = await pendingMemberCheckout(admin, {
        userId: input.userId,
        eventId: input.eventId,
      })
      if (
        current?.checkout_url &&
        current.expected_amount_cents === feeCents
      ) {
        return {
          url: current.checkout_url,
          sessionId: current.id,
          provider: 'square',
        }
      }
      return { error: CHECKOUT_OPENING_MESSAGE }
    }
  }

  const config = readSquareRuntimeConfig()
  if (!config) return { error: CHECKOUT_START_ERROR }

  const idempotencyKey = randomUUID()
  const claimed = await admin
    .from('square_event_checkouts')
    .insert({
      square_order_id: null,
      square_payment_link_id: null,
      buyer_kind: 'member',
      event_id: input.eventId,
      user_id: input.userId,
      expected_amount_cents: feeCents,
      currency: 'USD',
      location_id: config.locationId,
      checkout_url: null,
      idempotency_key: idempotencyKey,
      status: 'pending',
    })
    .select('id')
    .maybeSingle()

  if (claimed.error || !claimed.data?.id) {
    const existing = await pendingMemberCheckout(admin, {
      userId: input.userId,
      eventId: input.eventId,
    })
    if (
      existing?.checkout_url &&
      existing.expected_amount_cents === feeCents
    ) {
      return {
        url: existing.checkout_url,
        sessionId: existing.id,
        provider: 'square',
      }
    }
    return { error: CHECKOUT_OPENING_MESSAGE }
  }

  const claimId = claimed.data.id
  const created = await createSquarePaymentLink({
    idempotencyKey,
    title: event.title?.trim() || 'Event registration',
    amountCents: feeCents,
    redirectUrl: `${appBaseUrl()}/events/${input.eventId}?checkout=success`,
    buyerEmail: input.email,
  })
  if ('error' in created) {
    await markClaimFailed(admin, claimId)
    return { error: CHECKOUT_START_ERROR }
  }

  const saved = await admin
    .from('square_event_checkouts')
    .update({
      square_order_id: created.orderId,
      square_payment_link_id: created.id,
      checkout_url: created.url,
      updated_at: new Date().toISOString(),
    })
    .eq('id', claimId)
    .eq('status', 'pending')
    .is('checkout_url', null)
    .select('id')
    .maybeSingle()

  if (saved.error || !saved.data?.id) {
    await deactivateSquarePaymentLinkIfPresent(created.id)
    return { error: CHECKOUT_START_ERROR }
  }

  return {
    url: created.url,
    sessionId: claimId,
    provider: 'square',
  }
}

export async function createGuestSquareEventCheckout(input: {
  eventId: string
  registrationId: string
  amountCents: number
  title: string
  email: string
}): Promise<{ url: string } | { error: 'error' }> {
  const admin = createAdminClient()
  if (!admin) return { error: 'error' }

  await expireEndedSquareGuestHolds(admin, input.eventId)

  const event = await loadEventPaymentProvider(admin, input.eventId)
  if (!event || !shouldUseSquareEventCheckout(event.paymentProvider)) {
    return { error: 'error' }
  }

  const amountCents = event.feeCents ?? 0
  if (
    !Number.isInteger(amountCents) ||
    amountCents <= 0 ||
    amountCents !== input.amountCents
  ) {
    await releaseSquareGuestCheckout(admin, input.registrationId)
    return { error: 'error' }
  }

  const config = readSquareRuntimeConfig()
  if (!config) return { error: 'error' }

  const origin = guestCheckoutOrigin()
  const created = await createSquarePaymentLink({
    idempotencyKey: input.registrationId,
    title: input.title.trim() || event.title?.trim() || 'Event registration',
    amountCents,
    redirectUrl: `${origin}/events/${input.eventId}?guest_checkout=success`,
    buyerEmail: input.email,
  })
  if ('error' in created) {
    return { error: 'error' }
  }

  const expiresAt = new Date(Date.now() + HOLD_MINUTES * 60 * 1000).toISOString()
  const inserted = await admin.from('square_event_checkouts').insert({
    square_order_id: created.orderId,
    square_payment_link_id: created.id,
    buyer_kind: 'guest',
    event_id: input.eventId,
    guest_registration_id: input.registrationId,
    expected_amount_cents: amountCents,
    currency: 'USD',
    location_id: config.locationId,
    checkout_url: created.url,
    idempotency_key: input.registrationId,
    status: 'pending',
    expires_at: expiresAt,
  })

  if (inserted.error) {
    await deactivateSquarePaymentLinkIfPresent(created.id)
    await releaseSquareGuestCheckout(admin, input.registrationId)
    return { error: 'error' }
  }

  return { url: created.url }
}

export async function startMemberEventTicketCheckout(input: {
  supabase: SupabaseClient<Database>
  eventId: string
  eventTitle: string
  feeCents: number
  userId: string
  email: string | null
}): Promise<
  | { url: string; sessionId: string; provider?: 'stripe' | 'square' }
  | { error: string }
> {
  if (isSquareCheckoutConfigured()) {
    const admin = createAdminClient()
    if (!admin) return { error: CHECKOUT_START_ERROR }

    const event = await loadEventPaymentProvider(admin, input.eventId)
    if (!event) return { error: CHECKOUT_START_ERROR }
    if (shouldUseSquareEventCheckout(event.paymentProvider)) {
      return createMemberSquareEventCheckout({
        eventId: input.eventId,
        userId: input.userId,
        email: input.email,
      })
    }
  }

  const { createEventFeeCheckoutSession } = await import(
    '@/lib/stripe/event-fee-checkout'
  )
  const stripeCheckout = await createEventFeeCheckoutSession(input)
  if ('error' in stripeCheckout) return stripeCheckout
  return { ...stripeCheckout, provider: 'stripe' as const }
}
