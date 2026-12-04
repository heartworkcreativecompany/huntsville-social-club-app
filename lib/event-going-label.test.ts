import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { memberGoingLabel } from '@/lib/event-display'
import {
  PAID_GUEST_COUNT_COLUMNS,
  loadPaidGuestCountsByEvent,
} from '@/lib/event-rsvp-counts'

function readRepoFile(path: string) {
  return readFileSync(resolve(process.cwd(), path), 'utf8')
}

describe('going label with paid guests', () => {
  it('covers every members and guests combination', () => {
    expect(memberGoingLabel(0, 0)).toBe('Be the first to RSVP')
    expect(memberGoingLabel(1, 0)).toBe('1 member going')
    expect(memberGoingLabel(2, 0)).toBe('2 members going')
    expect(memberGoingLabel(0, 1)).toBe('1 guest going')
    expect(memberGoingLabel(0, 3)).toBe('3 guests going')
    expect(memberGoingLabel(1, 1)).toBe('1 member and 1 guest going')
    expect(memberGoingLabel(2, 3)).toBe('2 members and 3 guests going')
  })

  it('falls back to the members-only label when the guest count fails', async () => {
    let calls = 0
    const admin = {
      from(table: string) {
        expect(table).toBe('guest_event_registrations')
        return {
          select(columns: string) {
            expect(columns).toBe('event_id')
            expect(columns).not.toMatch(/full_name|email/)
            return {
              in() {
                return {
                  eq(column: string, value: string) {
                    expect(column).toBe('status')
                    expect(value).toBe('paid')
                    return {
                      order(column: string) {
                        expect(column).toBe('id')
                        return {
                          range() {
                            calls += 1
                            if (calls === 1) {
                              return Promise.resolve({
                                data: Array.from({ length: 1000 }, () => ({
                                  event_id: 'event-1',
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
      },
    }

    const counts = await loadPaidGuestCountsByEvent(admin as never, ['event-1'])
    expect(counts).toBeNull()
    expect(calls).toBe(2)
    expect(memberGoingLabel(2, counts?.[ 'event-1' ] ?? 0)).toBe('2 members going')
    expect(PAID_GUEST_COUNT_COLUMNS).toBe('event_id')
  })

  it('uses the paid guest count on the list and event page only', () => {
    const list = readRepoFile('app/(club)/events/page.tsx')
    const detail = readRepoFile('app/(club)/events/[id]/page.tsx')
    const card = readRepoFile('components/events/event-rich-card.tsx')

    expect(list).toContain('loadPaidGuestCountsByEvent(admin, eventIds)')
    expect(detail).toContain('loadPaidGuestCountsByEvent(admin, [event.id])')
    expect(card).toContain('memberGoingLabel(counts.going, paidGuests ?? 0)')
    expect(detail).toContain(
      'memberGoingLabel(rsvpCounts.going, paidGuestCount ?? 0)'
    )
    expect(detail).toContain('loadPaidGuestRegistrations(supabase, event.id)')
    expect(detail).toContain('exportRows: AttendeeExportRow[] = (attendeeRows ?? []).map')
  })
})
