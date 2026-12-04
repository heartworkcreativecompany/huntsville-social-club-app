import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { memberGoingLabel } from '@/lib/event-display'
import {
  EVENT_RSVP_COUNT_COLUMNS,
  countAttendeeRsvps,
  countAttendeeRsvpsByEvent,
  countViewerVisibleRsvps,
  loadAllRsvpCountRows,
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

  it('counts 2,500 rows across every page', async () => {
    const ranges: Array<[number, number]> = []
    const pages = [1000, 1000, 500]
    const admin = {
      from(table: string) {
        expect(table).toBe('event_attendees')
        return {
          select(columns: string) {
            expect(columns).toBe(EVENT_RSVP_COUNT_COLUMNS)
            return {
              in(column: string, ids: string[]) {
                expect(column).toBe('event_id')
                expect(ids).toEqual(['event-1', 'event-2'])
                return {
                  order(column: string) {
                    expect(column).toBe('id')
                    return {
                      range(from: number, to: number) {
                        ranges.push([from, to])
                        const size = pages[ranges.length - 1] ?? 0
                        return Promise.resolve({
                          data: Array.from({ length: size }, (_, index) => ({
                            event_id:
                              (from + index) % 2 === 0 ? 'event-1' : 'event-2',
                            status: 'going',
                            payment_status: 'paid',
                          })),
                          error: null,
                        })
                      },
                    }
                  },
                }
              },
            }
          },
        }
      },
    }

    const rows = await loadAllRsvpCountRows(
      admin as never,
      ['event-1', 'event-2']
    )
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ])
    expect(rows).toHaveLength(2500)
    expect(countAttendeeRsvps(rows ?? []).going).toBe(2500)
    expect(countAttendeeRsvpsByEvent(rows ?? [])['event-1'].going).toBe(1250)
    expect(countAttendeeRsvpsByEvent(rows ?? [])['event-2'].going).toBe(1250)
  })

  it('returns null when a later page errors so the caller uses the fallback', async () => {
    let calls = 0
    const admin = {
      from() {
        return {
          select() {
            return {
              in() {
                return {
                  order() {
                    return {
                      range() {
                        calls += 1
                        if (calls === 1) {
                          return Promise.resolve({
                            data: Array.from({ length: 1000 }, () => ({
                              event_id: 'event-1',
                              status: 'going',
                              payment_status: 'paid',
                            })),
                            error: null,
                          })
                        }
                        return Promise.resolve({
                          data: null,
                          error: { message: 'page failed' },
                        })
                      },
                    }
                  },
                }
              },
            }
          },
        }
      },
    }

    const rows = await loadAllRsvpCountRows(admin as never, ['event-1'])
    expect(rows).toBeNull()
    expect(calls).toBe(2)

    const viewerRows = [{ event_id: 'event-1', status: 'going' }]
    const counts = rows
      ? countAttendeeRsvpsByEvent(rows)
      : countViewerVisibleRsvps(viewerRows)
    expect(counts['event-1'].going).toBe(1)
  })

  it('keeps a past event members-going count on the events list', async () => {
    const pastEventId = 'past-event'
    let requestedIds: string[] = []
    const admin = {
      from() {
        return {
          select() {
            return {
              in(_column: string, ids: string[]) {
                requestedIds = ids
                return {
                  order() {
                    return {
                      range() {
                        return Promise.resolve({
                          data: [
                            {
                              event_id: pastEventId,
                              status: 'going',
                              payment_status: 'paid',
                            },
                            {
                              event_id: pastEventId,
                              status: 'going',
                              payment_status: null,
                            },
                            {
                              event_id: pastEventId,
                              status: 'going',
                              payment_status: 'pending',
                            },
                          ],
                          error: null,
                        })
                      },
                    }
                  },
                }
              },
            }
          },
        }
      },
    }

    const eventIds = [pastEventId, 'upcoming-event']
    const rows = await loadAllRsvpCountRows(admin as never, eventIds)
    const counts = countAttendeeRsvpsByEvent(rows ?? [])

    expect(requestedIds).toEqual(eventIds)
    expect(counts[pastEventId].going).toBe(2)
    expect(memberGoingLabel(counts[pastEventId].going, 0)).toBe('2 members going')

    const list = readRepoFile('app/(club)/events/page.tsx')
    expect(list).toContain('loadAllRsvpCountRows(admin, eventIds)')
    expect(list).toContain('counts: rsvpCountsByEvent[event.id]')
    expect(list).not.toContain('isEventPast')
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
    expect(list).toContain('loadAllRsvpCountRows(admin, eventIds)')
    expect(list).not.toContain('isEventPast')
    expect(list).not.toContain('openEventIds')
    expect(list).toContain('countAttendeeRsvpsByEvent(countRows)')
    expect(list).toContain('countViewerVisibleRsvps(attendeeRows ?? [])')
    expect(list).not.toContain('user_id: row')

    expect(detail).toContain('loadAllRsvpCountRows(admin, [event.id])')
    expect(detail).toContain('countAttendeeRsvps(countRows)')
    expect(detail).toContain('countAttendeeRsvps(attendeeRows ?? [])')
    expect(readRepoFile('lib/event-rsvp-counts.ts')).toContain(
      'select(EVENT_RSVP_COUNT_COLUMNS)'
    )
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
