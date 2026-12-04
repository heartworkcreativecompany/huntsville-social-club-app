import { isConfirmedGoingAttendee } from '@/lib/event-rsvp-going'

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
