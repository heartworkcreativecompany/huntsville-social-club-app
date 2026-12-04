import { isConfirmedGoingAttendee } from '@/lib/event-rsvp-going'
import { createAdminClient } from '@/lib/supabase/admin'

type AdminClient = NonNullable<ReturnType<typeof createAdminClient>>

export type RsvpCountRow = {
  event_id: string
  status: string | null
  payment_status: string | null
}

export type EventRsvpCount = {
  going: number
  maybe: number
  not_going: number
}

/** Columns safe to count on the server. No member ids or names. */
export const EVENT_RSVP_COUNT_COLUMNS = 'event_id, status, payment_status'

export function emptyEventRsvpCount(): EventRsvpCount {
  return { going: 0, maybe: 0, not_going: 0 }
}

function addStatus(
  counts: EventRsvpCount,
  row: {
    status?: string | null
    payment_status?: string | null
  },
  countPendingAsGoing: boolean
) {
  if (row.status === 'going') {
    if (countPendingAsGoing || isConfirmedGoingAttendee(row)) counts.going += 1
    return
  }
  if (row.status === 'maybe') counts.maybe += 1
  else if (row.status === 'not_going') counts.not_going += 1
}

/**
 * Confirmed RSVPs only. A going row with payment_status pending is not a taken seat.
 */
export function countAttendeeRsvps(
  rows: ReadonlyArray<{
    status?: string | null
    payment_status?: string | null
  }>
): EventRsvpCount {
  const counts = emptyEventRsvpCount()
  for (const row of rows) addStatus(counts, row, false)
  return counts
}

export function countAttendeeRsvpsByEvent(
  rows: ReadonlyArray<{
    event_id: string
    status?: string | null
    payment_status?: string | null
  }>
): Record<string, EventRsvpCount> {
  const byEvent: Record<string, EventRsvpCount> = {}
  for (const row of rows) {
    const counts = byEvent[row.event_id] ?? emptyEventRsvpCount()
    addStatus(counts, row, false)
    byEvent[row.event_id] = counts
  }
  return byEvent
}

/**
 * Read every matching attendee row. PostgREST stops a single select at 1000
 * rows, so this pages until a short page comes back. An error on any page
 * returns null and the caller keeps its existing fallback.
 */
export async function loadAllRsvpCountRows(
  admin: AdminClient,
  eventIds: string[]
): Promise<RsvpCountRow[] | null> {
  if (eventIds.length === 0) return []

  const rows: RsvpCountRow[] = []
  let from = 0

  for (;;) {
    const { data, error } = await admin
      .from('event_attendees')
      .select(EVENT_RSVP_COUNT_COLUMNS)
      .in('event_id', eventIds)
      .order('id')
      .range(from, from + 999)

    if (error) return null

    const page = data ?? []
    rows.push(...page)
    if (page.length < 1000) return rows
    from += 1000
  }
}

/** Paid guest rows only. No names or emails. */
export const PAID_GUEST_COUNT_COLUMNS = 'event_id'

/**
 * Count paid guests per event. Pages like loadAllRsvpCountRows. Null means
 * the count failed and the caller should use the members-only label.
 */
export async function loadPaidGuestCountsByEvent(
  admin: AdminClient,
  eventIds: string[]
): Promise<Record<string, number> | null> {
  if (eventIds.length === 0) return {}

  const counts: Record<string, number> = {}
  let from = 0

  for (;;) {
    const { data, error } = await admin
      .from('guest_event_registrations')
      .select(PAID_GUEST_COUNT_COLUMNS)
      .in('event_id', eventIds)
      .eq('status', 'paid')
      .order('id')
      .range(from, from + 999)

    if (error) return null

    const page = data ?? []
    for (const row of page) {
      counts[row.event_id] = (counts[row.event_id] ?? 0) + 1
    }
    if (page.length < 1000) return counts
    from += 1000
  }
}

/**
 * Previous list-page count, used only when the service-role client is unavailable.
 * Those rows have no payment_status, so every visible going RSVP is counted.
 */
export function countViewerVisibleRsvps(
  rows: ReadonlyArray<{
    event_id: string
    status?: string | null
  }>
): Record<string, EventRsvpCount> {
  const byEvent: Record<string, EventRsvpCount> = {}
  for (const row of rows) {
    const counts = byEvent[row.event_id] ?? emptyEventRsvpCount()
    addStatus(counts, row, true)
    byEvent[row.event_id] = counts
  }
  return byEvent
}
