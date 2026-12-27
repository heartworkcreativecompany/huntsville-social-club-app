import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import { appBaseUrl } from '@/lib/stripe/config'
import { MARKETING_HOST, marketingOrigin } from '@/lib/hostnames'
import { createAdminClient } from '@/lib/supabase/admin'
import { isMissingPaymentProviderColumnError } from '@/lib/event-payment-provider'
import {
  readSquareRuntimeConfig,
  shouldUseSquareEventCheckout,
} from '@/lib/square/config'
import {
  createSquarePaymentLink,
  retrieveSquarePaymentLink,
} from '@/lib/square/client'
import {
  expireEndedSquareGuestHolds,
  releaseSquareGuestCheckout,
} from '@/lib/square/guest-hold-expiry'

const CANONICAL_MARKETING_ORIGIN = 'https://huntsvillesocialclub.com'
const HOLD_MINUTES = 30

type AdminClient = SupabaseClient<Database>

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

async function reuseOpenMemberCheckout(
  admin: AdminClient,
  input: { userId: string; eventId: string; amountCents: number }
): Promise<{ url: string; checkoutId: string } | null> {
  const { data } = await admin
    .from('square_event_checkouts')
    .select('id, checkout_url, square_payment_link_id')
    .eq('buyer_kind', 'member')
    .eq('user_id', input.userId)
    .eq('event_id', input.eventId)
    .eq('expected_amount_cents', input.amountCents)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!data) return null
  if (data.checkout_url) {
    return { url: data.checkout_url, checkoutId: data.id }
  }
  if (!data.square_payment_link_id) return null
  const retrieved = await retrieveSquarePaymentLink(data.square_payment_link_id)
  if ('error' in retrieved) return null
  await admin
    .from('square_event_checkouts')
    .update({
      checkout_url: retrieved.url,
      updated_at: new Date().toISOString(),
    })
    .eq('id', data.id)
  return { url: retrieved.url, checkoutId: data.id }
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
  if (!admin) return { error: 'Could not start event fee checkout.' }

  const event = await loadEventPaymentProvider(admin, input.eventId)
  if (!event) return { error: 'Could not start event fee checkout.' }
  if (!shouldUseSquareEventCheckout(event.paymentProvider)) {
    return { error: 'Could not start event fee checkout.' }
  }

  const feeCents = event.feeCents ?? 0
  if (!Number.isInteger(feeCents) || feeCents <= 0) {
    return { error: 'This event does not have a registration fee configured.' }
  }

  const reused = await reuseOpenMemberCheckout(admin, {
    userId: input.userId,
    eventId: input.eventId,
    amountCents: feeCents,
  })
  if (reused) {
    return { url: reused.url, sessionId: reused.checkoutId, provider: 'square' }
  }

  const config = readSquareRuntimeConfig()
  if (!config) return { error: 'Could not start event fee checkout.' }

  const idempotencyKey = `member:${input.userId}:${input.eventId}:${feeCents}`
  const created = await createSquarePaymentLink({
    idempotencyKey,
    title: event.title?.trim() || 'Event registration',
    amountCents: feeCents,
    redirectUrl: `${appBaseUrl()}/events/${input.eventId}?checkout=success`,
    buyerEmail: input.email,
  })
  if ('error' in created) {
    return { error: 'Could not start event fee checkout.' }
  }

  const inserted = await admin
    .from('square_event_checkouts')
    .insert({
      square_order_id: created.orderId,
      square_payment_link_id: created.id,
      buyer_kind: 'member',
      event_id: input.eventId,
      user_id: input.userId,
      expected_amount_cents: feeCents,
      currency: 'USD',
      location_id: config.locationId,
      checkout_url: created.url,
      idempotency_key: idempotencyKey,
      status: 'pending',
    })
    .select('id')
    .maybeSingle()

  if (inserted.error || !inserted.data?.id) {
    const existing = await admin
      .from('square_event_checkouts')
      .select('id, checkout_url')
      .eq('square_order_id', created.orderId)
      .maybeSingle()
    if (existing.data?.checkout_url) {
      return {
        url: existing.data.checkout_url,
        sessionId: existing.data.id,
        provider: 'square',
      }
    }
    return { error: 'Could not start event fee checkout.' }
  }

  return {
    url: created.url,
    sessionId: inserted.data.id,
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
  const admin = createAdminClient()
  if (admin) {
    const event = await loadEventPaymentProvider(admin, input.eventId)
    if (event && shouldUseSquareEventCheckout(event.paymentProvider)) {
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
