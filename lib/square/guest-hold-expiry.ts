import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import { deleteSquarePaymentLink } from '@/lib/square/client'
import { readSquareApiCredentials } from '@/lib/square/config'

type AdminClient = SupabaseClient<Database>

export function isMissingSquareEventCheckoutsTableError(
  error: { message?: string; code?: string; details?: string; hint?: string } | null | undefined
): boolean {
  if (!error) return false
  if (error.code === '42P01' || error.code === 'PGRST205') {
    const haystack = [error.message, error.details, error.hint]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return haystack.includes('square_event_checkouts') || error.code === '42P01'
  }
  const haystack = [error.message, error.details, error.hint]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return (
    haystack.includes('square_event_checkouts') &&
    (haystack.includes('does not exist') ||
      haystack.includes('schema cache') ||
      haystack.includes('could not find'))
  )
}

export async function deactivateSquarePaymentLinkIfPresent(
  paymentLinkId: string | null | undefined
): Promise<boolean> {
  if (!paymentLinkId) return true
  if (!readSquareApiCredentials()) return false
  try {
    const result = await deleteSquarePaymentLink(paymentLinkId)
    return !('error' in result)
  } catch {
    return false
  }
}

async function markPaymentLinkDeleted(
  admin: AdminClient,
  checkoutId: string
): Promise<void> {
  await admin
    .from('square_event_checkouts')
    .update({
      payment_link_deleted_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', checkoutId)
}

export async function deactivatePendingSquareCheckouts(
  admin: AdminClient,
  input: {
    eventId: string
    userId?: string
    exceptCheckoutId?: string
  }
): Promise<{ error?: string }> {
  let query = admin
    .from('square_event_checkouts')
    .select('id, square_payment_link_id, guest_registration_id, buyer_kind')
    .eq('event_id', input.eventId)
    .eq('status', 'pending')

  if (input.userId) {
    query = query.eq('buyer_kind', 'member').eq('user_id', input.userId)
  }

  const { data, error } = await query
  if (error) {
    if (isMissingSquareEventCheckoutsTableError(error)) return {}
    return { error: 'Could not load pending Square checkouts.' }
  }
  if (!data?.length) return {}

  const now = new Date().toISOString()
  for (const row of data) {
    if (input.exceptCheckoutId && row.id === input.exceptCheckoutId) continue
    const { error: updateError } = await admin
      .from('square_event_checkouts')
      .update({
        status: 'superseded',
        updated_at: now,
      })
      .eq('id', row.id)
      .eq('status', 'pending')
    if (updateError) {
      if (isMissingSquareEventCheckoutsTableError(updateError)) return {}
      return { error: 'Could not deactivate a pending Square checkout.' }
    }

    const deleted = await deactivateSquarePaymentLinkIfPresent(
      row.square_payment_link_id
    )
    if (deleted && row.square_payment_link_id) {
      await markPaymentLinkDeleted(admin, row.id)
    }

    if (row.guest_registration_id) {
      const { error: guestError } = await admin
        .from('guest_event_registrations')
        .update({ status: 'expired' })
        .eq('id', row.guest_registration_id)
        .eq('status', 'pending_payment')
      if (guestError) {
        return { error: 'Could not release a pending guest hold.' }
      }
    }
  }

  return {}
}

export async function expireEndedSquareGuestHolds(
  admin: AdminClient,
  eventId?: string
): Promise<void> {
  const now = new Date().toISOString()
  let query = admin
    .from('square_event_checkouts')
    .select('id, square_payment_link_id, guest_registration_id')
    .eq('buyer_kind', 'guest')
    .eq('status', 'pending')
    .lte('expires_at', now)

  if (eventId) {
    query = query.eq('event_id', eventId)
  }

  const { data, error } = await query
  if (!error && data?.length) {
    for (const row of data) {
      if (row.guest_registration_id) {
        await admin
          .from('guest_event_registrations')
          .update({ status: 'expired' })
          .eq('id', row.guest_registration_id)
          .eq('status', 'pending_payment')
      }

      const deleted = await deactivateSquarePaymentLinkIfPresent(
        row.square_payment_link_id
      )
      if (!deleted) continue

      await admin
        .from('square_event_checkouts')
        .update({
          status: 'expired',
          payment_link_deleted_at: now,
          updated_at: now,
        })
        .eq('id', row.id)
        .eq('status', 'pending')
    }
  }

  await retryUndeletedSquarePaymentLinks(admin)
}

async function retryUndeletedSquarePaymentLinks(
  admin: AdminClient
): Promise<void> {
  const { data, error } = await admin
    .from('square_event_checkouts')
    .select('id, square_payment_link_id')
    .in('status', ['superseded', 'expired', 'failed'])
    .is('payment_link_deleted_at', null)

  if (error || !data?.length) return

  for (const row of data) {
    if (!row.square_payment_link_id) {
      await markPaymentLinkDeleted(admin, row.id)
      continue
    }
    const deleted = await deactivateSquarePaymentLinkIfPresent(
      row.square_payment_link_id
    )
    if (deleted) await markPaymentLinkDeleted(admin, row.id)
  }
}

export async function releaseSquareGuestCheckout(
  admin: AdminClient,
  registrationId: string
): Promise<void> {
  const { data } = await admin
    .from('square_event_checkouts')
    .select('id, square_payment_link_id')
    .eq('guest_registration_id', registrationId)
    .eq('status', 'pending')
    .maybeSingle()

  if (!data?.id) return

  const deleted = await deactivateSquarePaymentLinkIfPresent(
    data.square_payment_link_id
  )

  await admin
    .from('square_event_checkouts')
    .update({
      status: 'failed',
      updated_at: new Date().toISOString(),
      ...(deleted && data.square_payment_link_id
        ? { payment_link_deleted_at: new Date().toISOString() }
        : {}),
    })
    .eq('id', data.id)
    .eq('status', 'pending')
}
