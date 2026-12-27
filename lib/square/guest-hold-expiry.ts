import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import { deleteSquarePaymentLink } from '@/lib/square/client'
import { isSquareCheckoutConfigured } from '@/lib/square/config'

type AdminClient = SupabaseClient<Database>

export async function deactivateSquarePaymentLinkIfPresent(
  paymentLinkId: string | null | undefined
): Promise<void> {
  if (!paymentLinkId || !isSquareCheckoutConfigured()) return
  try {
    await deleteSquarePaymentLink(paymentLinkId)
  } catch {
    // Hold expiry still proceeds. Do not log provider details.
  }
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
  if (error || !data?.length) return

  for (const row of data) {
    await deactivateSquarePaymentLinkIfPresent(row.square_payment_link_id)
    await admin
      .from('square_event_checkouts')
      .update({ status: 'expired', updated_at: now })
      .eq('id', row.id)
      .eq('status', 'pending')

    if (row.guest_registration_id) {
      await admin
        .from('guest_event_registrations')
        .update({ status: 'expired' })
        .eq('id', row.guest_registration_id)
        .eq('status', 'pending_payment')
    }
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

  if (data?.square_payment_link_id) {
    await deactivateSquarePaymentLinkIfPresent(data.square_payment_link_id)
  }

  if (data?.id) {
    await admin
      .from('square_event_checkouts')
      .update({
        status: 'failed',
        updated_at: new Date().toISOString(),
      })
      .eq('id', data.id)
      .eq('status', 'pending')
  }
}
