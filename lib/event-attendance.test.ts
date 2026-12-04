import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { availabilityLabel } from '@/lib/event-display'
import {
  EVENT_AT_CAPACITY_MESSAGE,
  isEventAtCapacity,
  parseAttendanceMax,
  seatsCountedForAvailability,
} from '@/lib/event-attendance'

describe('event attendance capacity', () => {
  it('parses blank as unlimited', () => {
    expect(parseAttendanceMax('')).toEqual({ value: null })
    expect(parseAttendanceMax('  ')).toEqual({ value: null })
    expect(parseAttendanceMax(null)).toEqual({ value: null })
  })

  it('accepts positive whole numbers only', () => {
    expect(parseAttendanceMax('1')).toEqual({ value: 1 })
    expect(parseAttendanceMax('25')).toEqual({ value: 25 })
    expect(parseAttendanceMax('0')).toMatchObject({ error: expect.any(String) })
    expect(parseAttendanceMax('-3')).toMatchObject({ error: expect.any(String) })
    expect(parseAttendanceMax('1.5')).toMatchObject({ error: expect.any(String) })
    expect(parseAttendanceMax('abc')).toMatchObject({ error: expect.any(String) })
  })

  it('detects capacity from going seats only', () => {
    expect(isEventAtCapacity(4, 5)).toBe(false)
    expect(isEventAtCapacity(5, 5)).toBe(true)
    expect(isEventAtCapacity(10, null)).toBe(false)
    expect(EVENT_AT_CAPACITY_MESSAGE).toBe('This event is at capacity.')
  })

  it('counts paid guests in spots left and can mark an event full', () => {
    const membersGoing = 2
    const withThreePaidGuests = seatsCountedForAvailability(5, membersGoing)
    const withEightPaidGuests = seatsCountedForAvailability(10, membersGoing)

    expect(availabilityLabel(membersGoing, 10)).toBe('8 spots left')
    expect(availabilityLabel(withThreePaidGuests, 10)).toBe('5 spots left')
    expect(isEventAtCapacity(withThreePaidGuests, 10)).toBe(false)
    expect(availabilityLabel(withEightPaidGuests, 10)).toBe('Sold out')
    expect(isEventAtCapacity(withEightPaidGuests, 10)).toBe(true)
    expect(seatsCountedForAvailability(null, membersGoing)).toBe(membersGoing)
  })

  it('uses the full taken-seat count for spots on the list and detail pages', () => {
    const list = readFileSync(
      resolve(process.cwd(), 'app/(club)/events/page.tsx'),
      'utf8'
    )
    const detail = readFileSync(
      resolve(process.cwd(), 'app/(club)/events/[id]/page.tsx'),
      'utf8'
    )
    const card = readFileSync(
      resolve(process.cwd(), 'components/events/event-rich-card.tsx'),
      'utf8'
    )

    expect(list).toContain('loadEventTakenSeatCount')
    expect(list).toContain('Promise.all')
    expect(list).toContain('takenSeats:')
    expect(detail).toContain('loadEventTakenSeatCount(event.id)')
    expect(detail).toContain('seatsCountedForAvailability(')
    expect(detail).toContain('availabilityLabel(')
    expect(detail).toContain('isEventAtCapacity(seatsForAvailability, event.attendance_max)')
    expect(detail).toContain(
      'memberGoingLabel(rsvpCounts.going, paidGuestCount ?? 0)'
    )
    expect(card).toContain(
      'seatsCountedForAvailability(takenSeats, counts.going)'
    )
    expect(card).toContain('memberGoingLabel(counts.going, paidGuests ?? 0)')
    expect(card).not.toContain('availabilityLabel(counts.going, capacity)')
  })
})
