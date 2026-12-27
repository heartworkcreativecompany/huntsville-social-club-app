import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import {
  isEventAtCapacity,
} from '@/lib/event-attendance'
import { loadEventTakenSeatCount } from '@/lib/event-seat-count'
import { appendRegistrationLedger } from '@/lib/membership-billing-cycles'
import {
  deletePendingRsvpAnswer,
  loadPendingRsvpAnswer,
} from '@/lib/event-rsvp-pending-answer'
import { confirmEventAdmission } from '@/lib/event-ticket-admission'
import {
  EVENT_ATTENDEE_STATUS_SELECT,
  EVENT_ATTENDEE_STATUS_SELECT_WITH_ANSWER,
  goingPayloadWithPendingAnswer,
  isMissingRsvpAnswerColumnError,
  omitRsvpAnswerField,
  PAID_GOING_WRITE_SELECT,
  PAID_GOING_WRITE_SELECT_WITH_ANSWER,
  pendingRsvpAnswerMayBeDeleted,
  resolvePendingRsvpAnswerDisposition,
} from '@/lib/event-rsvp-question'
import { readSquareRuntimeConfig } from '@/lib/square/config'

type AdminClient = SupabaseClient<Database>

export type SquarePaymentSnapshot = {
  id: string
  status: string | null
  orderId: string | null
  locationId: string | null
  amountCents: number | null
  currency: string | null
}

export type SquareWebhookEvent = {
  eventId: string
  type: string
  payment: SquarePaymentSnapshot | null
}

type CheckoutRow = {
  id: string
  square_order_id: string | null
  square_payment_id: string | null
  buyer_kind: string
  event_id: string | null
  user_id: string | null
  guest_registration_id: string | null
  expected_amount_cents: number
  currency: string
  location_id: string
  status: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function moneyAmount(value: unknown): { amount: number | null; currency: string | null } {
  const record = asRecord(value)
  if (!record) return { amount: null, currency: null }
  const amount =
    typeof record.amount === 'number'
      ? record.amount
      : typeof record.amount === 'string' && /^\d+$/.test(record.amount)
        ? Number(record.amount)
        : null
  const currency = typeof record.currency === 'string' ? record.currency : null
  return { amount, currency }
}

export function parseSquareWebhookEvent(raw: unknown): SquareWebhookEvent | null {
  const body = asRecord(raw)
  if (!body) return null
  const eventId = typeof body.event_id === 'string' ? body.event_id : ''
  const type = typeof body.type === 'string' ? body.type : ''
  if (!eventId || !type) return null

  const data = asRecord(body.data)
  const object = asRecord(data?.object)
  const payment = asRecord(object?.payment)
  if (!payment) {
    return { eventId, type, payment: null }
  }

  const amount = moneyAmount(payment.amount_money)
  return {
    eventId,
    type,
    payment: {
      id: typeof payment.id === 'string' ? payment.id : '',
      status: typeof payment.status === 'string' ? payment.status : null,
      orderId: typeof payment.order_id === 'string' ? payment.order_id : null,
      locationId:
        typeof payment.location_id === 'string' ? payment.location_id : null,
      amountCents: amount.amount,
      currency: amount.currency,
    },
  }
}

function paymentMatchesCheckout(
  payment: SquarePaymentSnapshot,
  checkout: CheckoutRow,
  configuredLocationId: string
): boolean {
  return (
    payment.orderId === checkout.square_order_id &&
    payment.locationId === checkout.location_id &&
    payment.locationId === configuredLocationId &&
    payment.currency === checkout.currency &&
    payment.amountCents === checkout.expected_amount_cents
  )
}

async function markCheckout(
  admin: AdminClient,
  checkoutId: string,
  fromStatus: string,
  patch: Record<string, unknown>
): Promise<boolean> {
  const { data, error } = await admin
    .from('square_event_checkouts')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', checkoutId)
    .eq('status', fromStatus)
    .select('id')
    .maybeSingle()
  if (error) throw new Error('checkout_update_failed')
  return Boolean(data?.id)
}

async function loadCheckoutEvent(
  admin: AdminClient,
  eventId: string | null
): Promise<{
  attendance_max: number | null
  status: string
  payment_provider: string | null
  fee_cents: number | null
} | null> {
  if (!eventId) return null
  const { data, error } = await admin
    .from('events')
    .select('attendance_max, status, payment_provider, fee_cents')
    .eq('id', eventId)
    .maybeSingle()
  if (error) throw new Error('event_load_failed')
  return data
}

async function reloadCheckoutStatus(
  admin: AdminClient,
  checkoutId: string
): Promise<string | null> {
  const { data, error } = await admin
    .from('square_event_checkouts')
    .select('status')
    .eq('id', checkoutId)
    .maybeSingle()
  if (error) throw new Error('checkout_load_failed')
  return data?.status ?? null
}

async function eventIsFull(
  admin: AdminClient,
  eventId: string
): Promise<boolean> {
  const takenSeats = await loadEventTakenSeatCount(eventId)
  if (takenSeats == null) {
    throw new Error('Could not check event capacity.')
  }
  const event = await loadCheckoutEvent(admin, eventId)
  return isEventAtCapacity(takenSeats, event?.attendance_max)
}

function guestHoldHasEnded(row: {
  status: string
  expires_at: string | null
}): boolean {
  if (row.status === 'expired') return true
  if (row.status !== 'pending_payment' || !row.expires_at) return false
  return Date.parse(row.expires_at) <= Date.now()
}

async function confirmMemberSquareTicket(
  admin: AdminClient,
  checkout: CheckoutRow,
  payment: SquarePaymentSnapshot
): Promise<'issued' | 'needs_review'> {
  const eventId = checkout.event_id
  const userId = checkout.user_id
  if (!eventId) return 'needs_review'
  if (!userId) throw new Error('missing_member')

  const event = await loadCheckoutEvent(admin, eventId)
  if (!event || event.status === 'cancelled') return 'needs_review'

  const withAnswer = await admin
    .from('event_attendees')
    .select(EVENT_ATTENDEE_STATUS_SELECT_WITH_ANSWER)
    .eq('event_id', eventId)
    .eq('user_id', userId)
    .maybeSingle()

  let existing = withAnswer.data
  let answerColumnAvailable = !withAnswer.error
  if (withAnswer.error && isMissingRsvpAnswerColumnError(withAnswer.error)) {
    const fallback = await admin
      .from('event_attendees')
      .select(EVENT_ATTENDEE_STATUS_SELECT)
      .eq('event_id', eventId)
      .eq('user_id', userId)
      .maybeSingle()
    existing = fallback.data
      ? { ...fallback.data, rsvp_answer: null }
      : null
    answerColumnAvailable = false
  } else if (withAnswer.error) {
    throw new Error('attendee_load_failed')
  }

  const pendingAnswer = await loadPendingRsvpAnswer(admin, { eventId, userId })
  const disposition = resolvePendingRsvpAnswerDisposition({
    existingAnswer: answerColumnAvailable ? existing?.rsvp_answer : null,
    pendingAnswer,
  })

  const alreadyPaid =
    existing?.status === 'going' &&
    (existing.payment_status === 'paid' ||
      existing.payment_status === 'waived' ||
      existing.payment_status === 'not_required')

  if (!alreadyPaid && existing?.status !== 'going') {
    if (await eventIsFull(admin, eventId)) return 'needs_review'
  }

  if (!alreadyPaid) {
    const payload = goingPayloadWithPendingAnswer(
      {
        event_id: eventId,
        user_id: userId,
        status: 'going' as const,
        registration_method: 'paid_per_event',
        payment_status: 'paid',
        credit_consumed: false,
        credit_returned: false,
        registered_at: new Date().toISOString(),
        cancelled_at: null,
      },
      answerColumnAvailable ? pendingAnswer : null,
      answerColumnAvailable ? existing?.rsvp_answer : null
    )

    const includeAnswerSelect =
      answerColumnAvailable &&
      Object.prototype.hasOwnProperty.call(payload, 'rsvp_answer')

    const writeGoing = (nextPayload: typeof payload, withAnswerSelect: boolean) => {
      if (existing) {
        const updated = admin
          .from('event_attendees')
          .update(nextPayload as never)
          .eq('event_id', eventId)
          .eq('user_id', userId)
        return withAnswerSelect
          ? updated.select(PAID_GOING_WRITE_SELECT_WITH_ANSWER)
          : updated.select(PAID_GOING_WRITE_SELECT)
      }
      const inserted = admin.from('event_attendees').insert(nextPayload as never)
      return withAnswerSelect
        ? inserted.select(PAID_GOING_WRITE_SELECT_WITH_ANSWER)
        : inserted.select(PAID_GOING_WRITE_SELECT)
    }

    let writeResult = await writeGoing(payload, includeAnswerSelect)
    let omittedAnswerColumn = !answerColumnAvailable
    if (
      answerColumnAvailable &&
      writeResult.error &&
      isMissingRsvpAnswerColumnError(writeResult.error)
    ) {
      omittedAnswerColumn = true
      writeResult = await writeGoing(omitRsvpAnswerField(payload), false)
    }
    if (writeResult.error) throw new Error(writeResult.error.message)

    const writtenRows = writeResult.data ?? []
    const writtenAnswer = answerColumnAvailable
      ? typeof (writtenRows[0] as { rsvp_answer?: string | null } | undefined)
          ?.rsvp_answer === 'string'
        ? (writtenRows[0] as { rsvp_answer: string }).rsvp_answer
        : existing?.rsvp_answer ?? null
      : null

    if (
      pendingRsvpAnswerMayBeDeleted({
        disposition,
        writtenAnswer,
        omittedAnswerColumn,
        rowsAffected: writtenRows.length,
        writeError: writeResult.error,
      })
    ) {
      await deletePendingRsvpAnswer(admin, { eventId, userId })
    }

    await appendRegistrationLedger(admin, {
      userId,
      eventId,
      action: 'payment_complete',
      registrationMethod: 'paid_per_event',
      creditDelta: 0,
      metadata: {
        payment_status: 'paid',
        payment_provider: 'square',
        square_order_id: checkout.square_order_id,
        square_payment_id: payment.id,
        fee_cents: checkout.expected_amount_cents,
        amount_paid_cents: checkout.expected_amount_cents,
      },
    })
  } else if (disposition.kind === 'transfer' && answerColumnAvailable) {
    await admin
      .from('event_attendees')
      .update({ rsvp_answer: disposition.rsvp_answer })
      .eq('event_id', eventId)
      .eq('user_id', userId)
    await deletePendingRsvpAnswer(admin, { eventId, userId })
  } else if (disposition.kind === 'keep_existing') {
    await deletePendingRsvpAnswer(admin, { eventId, userId })
  }

  const confirmed = await confirmEventAdmission(admin, {
    registrationKind: 'event_attendee',
    eventId,
    userId,
    admissionSource: 'paid',
    amountPaidCents: checkout.expected_amount_cents,
    paymentStatus: 'paid',
    creditsRemaining: null,
  })
  if (!confirmed.ok) throw new Error('confirm_failed')
  return 'issued'
}

async function confirmGuestSquareTicket(
  admin: AdminClient,
  checkout: CheckoutRow
): Promise<'issued' | 'needs_review'> {
  const registrationId = checkout.guest_registration_id
  if (!checkout.event_id) return 'needs_review'
  if (!registrationId) return 'needs_review'

  const event = await loadCheckoutEvent(admin, checkout.event_id)
  if (!event || event.status === 'cancelled') return 'needs_review'

  const { data: row, error } = await admin
    .from('guest_event_registrations')
    .select('id, status, event_id, expires_at')
    .eq('id', registrationId)
    .maybeSingle()
  if (error) throw new Error('guest_load_failed')
  if (!row) return 'needs_review'
  if (row.event_id !== checkout.event_id) throw new Error('guest_event_mismatch')

  if (row.status === 'cancelled' || row.status === 'refunded') {
    return 'needs_review'
  }

  if (row.status !== 'paid') {
    if (row.status !== 'pending_payment' && row.status !== 'expired') {
      throw new Error('unexpected_guest_status')
    }

    if (
      guestHoldHasEnded(row) &&
      (await eventIsFull(admin, checkout.event_id))
    ) {
      return 'needs_review'
    }

    const { error: updateError, count } = await admin
      .from('guest_event_registrations')
      .update(
        {
          status: 'paid',
          paid_at: new Date().toISOString(),
        },
        { count: 'exact' }
      )
      .eq('id', row.id)
      .in('status', ['pending_payment', 'expired'])

    if (updateError || count !== 1) throw new Error('guest_update_failed')
  }

  const confirmed = await confirmEventAdmission(admin, {
    registrationKind: 'guest_event_registration',
    eventId: checkout.event_id,
    registrationId,
    admissionSource: 'paid',
    amountPaidCents: checkout.expected_amount_cents,
    creditsRemaining: null,
  })
  if (!confirmed.ok) throw new Error('confirm_failed')
  return 'issued'
}

export async function applySquarePaymentWebhook(
  admin: AdminClient,
  event: SquareWebhookEvent
): Promise<void> {
  if (event.type !== 'payment.created' && event.type !== 'payment.updated') {
    return
  }
  const payment = event.payment
  if (!payment?.orderId) return
  if (payment.status !== 'COMPLETED') return

  const config = readSquareRuntimeConfig()
  if (!config) throw new Error('Square is not configured.')

  const { data: checkout, error } = await admin
    .from('square_event_checkouts')
    .select(
      'id, square_order_id, square_payment_id, buyer_kind, event_id, user_id, guest_registration_id, expected_amount_cents, currency, location_id, status'
    )
    .eq('square_order_id', payment.orderId)
    .maybeSingle()

  if (error) throw new Error('checkout_load_failed')
  if (!checkout) return

  if (checkout.status === 'paid' || checkout.status === 'needs_review') {
    return
  }

  if (checkout.status !== 'pending') {
    await markCheckout(admin, checkout.id, checkout.status, {
      status: 'needs_review',
      square_payment_id: payment.id || checkout.square_payment_id,
    })
    return
  }

  const checkoutEvent = checkout.event_id
    ? await loadCheckoutEvent(admin, checkout.event_id)
    : null
  const currentFee = checkoutEvent?.fee_cents ?? null
  if (
    !checkout.event_id ||
    !payment.id ||
    !paymentMatchesCheckout(payment, checkout, config.locationId) ||
    !checkoutEvent ||
    checkoutEvent.status === 'cancelled' ||
    checkoutEvent.payment_provider !== 'square' ||
    currentFee == null ||
    payment.amountCents !== currentFee ||
    checkout.expected_amount_cents !== currentFee
  ) {
    await markCheckout(admin, checkout.id, 'pending', {
      status: 'needs_review',
      square_payment_id: payment.id || checkout.square_payment_id,
    })
    return
  }

  const latestStatus = await reloadCheckoutStatus(admin, checkout.id)
  if (latestStatus === 'paid' || latestStatus === 'needs_review') {
    return
  }
  if (latestStatus !== 'pending') {
    if (latestStatus) {
      await markCheckout(admin, checkout.id, latestStatus, {
        status: 'needs_review',
        square_payment_id: payment.id,
      })
    }
    return
  }

  const result =
    checkout.buyer_kind === 'guest'
      ? await confirmGuestSquareTicket(admin, checkout)
      : await confirmMemberSquareTicket(admin, checkout, payment)

  if (result === 'needs_review') {
    await markCheckout(admin, checkout.id, 'pending', {
      status: 'needs_review',
      square_payment_id: payment.id,
    })
    return
  }

  await markCheckout(admin, checkout.id, 'pending', {
    status: 'paid',
    square_payment_id: payment.id,
    paid_at: new Date().toISOString(),
  })
}
