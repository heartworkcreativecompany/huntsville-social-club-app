import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  EVENT_RSVP_COUNT_COLUMNS,
  countAttendeeRsvps,
  countAttendeeRsvpsByEvent,
  countViewerVisibleRsvps,
} from '@/lib/event-rsvp-counts'

function readRepoFile(path: string) {
  return readFileSync(resolve(process.cwd(), path), 'utf8')
}

describe('event rsvp counts', () => {
  it('shows a regular member the full confirmed count, not only their own RSVP', () => {
    const viewerRows = [{ event_id: 'event-1', status: 'going' }]
    const adminRows = [
      { event_id: 'event-1', status: 'going', payment_status: 'paid' },
      { event_id: 'event-1', status: 'going', payment_status: null },
      { event_id: 'event-1', status: 'going', payment_status: 'not_required' },
      { event_id: 'event-1', status: 'maybe', payment_status: null },
    ]

    expect(countViewerVisibleRsvps(viewerRows)['event-1'].going).toBe(1)
    expect(countAttendeeRsvpsByEvent(adminRows)['event-1']).toEqual({
      going: 3,
      maybe: 1,
      not_going: 0,
    })
    expect(Object.keys(countAttendeeRsvps(adminRows)).sort()).toEqual([
      'going',
      'maybe',
      'not_going',
    ])
  })

  it('does not count pending payment rows as going', () => {
    const counts = countAttendeeRsvps([
      { status: 'going', payment_status: 'pending' },
      { status: 'going', payment_status: 'paid' },
      { status: 'not_going', payment_status: null },
    ])

    expect(counts).toEqual({ going: 1, maybe: 0, not_going: 1 })
  })

  it('falls back to the rows the signed-in user can see', () => {
    const viewerRows = [
      { event_id: 'event-1', status: 'going' },
      { event_id: 'event-1', status: 'not_going' },
    ]

    expect(countViewerVisibleRsvps(viewerRows)['event-1']).toEqual({
      going: 1,
      maybe: 0,
      not_going: 1,
    })
  })

  it('loads counts without member ids and keeps the roster on the member query', () => {
    const list = readRepoFile('app/(club)/events/page.tsx')
    const detail = readRepoFile('app/(club)/events/[id]/page.tsx')
    const roster = readRepoFile('lib/event-paid-guest-roster.ts')

    expect(EVENT_RSVP_COUNT_COLUMNS).toBe('event_id, status, payment_status')
    expect(EVENT_RSVP_COUNT_COLUMNS).not.toMatch(/user_id|full_name|guest_name|email/)

    expect(list).toContain(".select('event_id, user_id, status')")
    expect(list).toContain('if (row.user_id === user.id)')
    expect(list).toContain('currentUserStatusByEvent[row.event_id] = row.status')
    expect(list).toContain('countAttendeeRsvpsByEvent(adminResult.data)')
    expect(list).toContain('countViewerVisibleRsvps(attendeeRows ?? [])')
    expect(list).toContain('select(EVENT_RSVP_COUNT_COLUMNS)')
    expect(list).not.toContain('user_id: row')

    expect(detail).toContain('countAttendeeRsvps(adminCountResult.data)')
    expect(detail).toContain('countAttendeeRsvps(attendeeRows ?? [])')
    expect(detail).toContain('select(EVENT_RSVP_COUNT_COLUMNS)')
    expect(detail).toContain(
      'const paidGuests = canExportAttendees\n    ? await loadPaidGuestRegistrations(supabase, event.id)\n    : []'
    )
    expect(detail).toContain(
      "rosterRows.filter((row) => isConfirmedGoingAttendee(row))"
    )
    expect(detail).toContain(
      'exportRows: AttendeeExportRow[] = (attendeeRows ?? []).map'
    )
    expect(roster).not.toContain("from '@/lib/supabase/admin'")
    expect(roster).not.toContain('createAdminClient')
  })
})
