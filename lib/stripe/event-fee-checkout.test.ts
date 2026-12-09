import { describe, expect, it, vi, beforeEach } from 'vitest'
import type Stripe from 'stripe'
import type { ConfirmEventAdmissionResult } from '@/lib/event-ticket-admission'

const ticketMail = vi.hoisted(() => ({
  confirmEventAdmission: vi.fn(async (): Promise<ConfirmEventAdmissionResult> => ({
    ok: true,
    alreadyConfirmed: false,
    confirmationCode: 'AB23CD45',
    emailSent: true,
  })),
  retryEventTicketEmail: vi.fn(async () => ({ emailSent: false })),
}))

vi.mock('@/lib/event-ticket-admission', () => ({
  confirmEventAdmission: ticketMail.confirmEventAdmission,
  retryEventTicketEmail: ticketMail.retryEventTicketEmail,
}))

const webhookHarness = vi.hoisted(() => ({
  mark: vi.fn(async () => {}),
  event: null as Stripe.Event | null,
}))

vi.mock('server-only', () => ({}))

vi.mock('@/lib/stripe/verify-webhook-signature', () => ({
  constructVerifiedStripeEvent: () => webhookHarness.event,
}))

vi.mock('@/lib/stripe/webhook-idempotency', () => ({
  hasProcessedStripeEvent: async () => false,
  markStripeEventProcessed: (...args: unknown[]) => webhookHarness.mark(...args),
}))
import {
  EVENT_FEE_CHECKOUT_TYPE,
  buildEventFeeCheckoutSessionParams,
  isEventFeeCheckoutSession,
  markEventFeePaidFromCheckout,
} from '@/lib/stripe/event-fee-checkout'
import { POST } from '@/app/api/stripe/webhook/route'

vi.mock('@/lib/stripe/config', () => ({
  appBaseUrl: () => 'https://app.example.com',
  getStripe: () => ({}),
  isStripeConfigured: () => true,
}))

const upsertState = {
  existing: null as null | {
    status: string
    payment_status: string | null
    rsvp_answer?: string | null
  },
  goingCount: 0,
  attendanceMax: null as number | null,
  rpcCalls: [] as { fn: string; args: { p_event_id?: string } }[],
  pendingAnswer: null as string | null,
  pendingDeletes: 0,
  writeError: null as { message: string } | null,
  missingAnswerColumn: false,
  missingAnswerColumnOnWrite: false,
  zeroRows: false,
  updates: [] as unknown[],
  inserts: [] as unknown[],
  ledger: [] as unknown[],
  writeSelects: [] as string[],
  successfulWrites: 0,
  attendeeSelects: [] as string[],
}

function attendeeWriteResult(payload: Record<string, unknown>, cols: string) {
  if (
    (upsertState.missingAnswerColumn || upsertState.missingAnswerColumnOnWrite) &&
    (Object.prototype.hasOwnProperty.call(payload, 'rsvp_answer') ||
      cols.includes('rsvp_answer'))
  ) {
    return {
      error: {
        message: 'column rsvp_answer does not exist',
        code: '42703',
      },
      data: null,
    }
  }
  if (upsertState.writeError) {
    return { error: upsertState.writeError, data: null }
  }
  if (upsertState.zeroRows) {
    return { error: null, data: [] as { user_id?: string; rsvp_answer?: string | null }[] }
  }
  const rsvp_answer = Object.prototype.hasOwnProperty.call(payload, 'rsvp_answer')
    ? (payload.rsvp_answer as string | null | undefined) ?? null
    : upsertState.existing?.rsvp_answer ?? null
  upsertState.successfulWrites += 1
  return {
    error: null,
    data: cols.includes('rsvp_answer')
      ? [{ user_id: 'user_1', rsvp_answer }]
      : [{ user_id: 'user_1' }],
  }
}

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === 'event_rsvp_pending_answers') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: upsertState.pendingAnswer
                    ? { rsvp_answer: upsertState.pendingAnswer }
                    : null,
                  error: null,
                }),
              }),
            }),
          }),
          delete: () => ({
            eq: () => ({
              eq: async () => {
                upsertState.pendingDeletes += 1
                upsertState.pendingAnswer = null
                return { error: null }
              },
            }),
          }),
        }
      }
      if (table === 'event_attendees') {
        return {
          select: (cols: string, opts?: { count?: string; head?: boolean }) => {
            upsertState.attendeeSelects.push(cols)
            if (opts?.head) {
              return {
                eq: () => ({
                  eq: async () => ({
                    count: upsertState.goingCount,
                    error: null,
                  }),
                }),
              }
            }
            if (
              upsertState.missingAnswerColumn &&
              cols.includes('rsvp_answer')
            ) {
              return {
                eq: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: null,
                      error: {
                        message: 'column rsvp_answer does not exist',
                        code: '42703',
                      },
                    }),
                  }),
                }),
              }
            }
            return {
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: upsertState.existing }),
                }),
              }),
            }
          },
          update: (payload: Record<string, unknown>) => ({
            eq: () => ({
              eq: () => ({
                select: async (cols: string) => {
                  upsertState.updates.push(payload)
                  upsertState.writeSelects.push(cols)
                  return attendeeWriteResult(payload, cols)
                },
              }),
            }),
          }),
          insert: (payload: Record<string, unknown>) => ({
            select: async (cols: string) => {
              upsertState.inserts.push(payload)
              upsertState.writeSelects.push(cols)
              return attendeeWriteResult(payload, cols)
            },
          }),
        }
      }
      if (table === 'events') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { attendance_max: upsertState.attendanceMax },
              }),
            }),
          }),
        }
      }
      if (table === 'event_registration_ledger') {
        return {
          insert: async (payload: unknown) => {
            upsertState.ledger.push(payload)
            return { error: null }
          },
        }
      }
      return {}
    },
    rpc: async (fn: string, args: { p_event_id?: string }) => {
      upsertState.rpcCalls.push({ fn, args })
      if (fn === 'event_taken_seat_count') {
        return { data: upsertState.goingCount, error: null }
      }
      return { data: null, error: { message: 'unexpected rpc' } }
    },
  }),
}))

describe('buildEventFeeCheckoutSessionParams', () => {
  it('builds price_data Checkout with the event fee and event_fee metadata', () => {
    const params = buildEventFeeCheckoutSessionParams({
      eventId: 'evt_1',
      eventTitle: 'Rooftop Social',
      feeCents: 2500,
      userId: 'user_1',
      customerId: 'cus_1',
    })

    expect(params.mode).toBe('payment')
    expect(params.customer).toBe('cus_1')
    expect(params.success_url).toBe(
      'https://app.example.com/events/evt_1?checkout=success'
    )
    expect(params.cancel_url).toBe(
      'https://app.example.com/events/evt_1?checkout=cancel'
    )
    expect(params.line_items).toEqual([
      {
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: 2500,
          product_data: {
            name: 'Rooftop Social',
            description: 'Event registration fee',
          },
        },
      },
    ])
    expect(params.allow_promotion_codes).toBe(true)
    expect(params.metadata).toMatchObject({
      checkout_type: EVENT_FEE_CHECKOUT_TYPE,
      type: EVENT_FEE_CHECKOUT_TYPE,
      event_id: 'evt_1',
      user_id: 'user_1',
      member_id: 'user_1',
      fee_cents: '2500',
    })
  })

  it('uses the fee amount for each event', () => {
    const a = buildEventFeeCheckoutSessionParams({
      eventId: 'a',
      eventTitle: 'A',
      feeCents: 1500,
      userId: 'u',
      customerId: 'cus',
    })
    const b = buildEventFeeCheckoutSessionParams({
      eventId: 'b',
      eventTitle: 'B',
      feeCents: 4500,
      userId: 'u',
      customerId: 'cus',
    })

    expect(
      (a.line_items?.[0] as { price_data: { unit_amount: number } }).price_data
        .unit_amount
    ).toBe(1500)
    expect(
      (b.line_items?.[0] as { price_data: { unit_amount: number } }).price_data
        .unit_amount
    ).toBe(4500)
  })
})

describe('isEventFeeCheckoutSession', () => {
  it('detects type or checkout_type event_fee payment sessions', () => {
    expect(
      isEventFeeCheckoutSession({
        mode: 'payment',
        metadata: { type: 'event_fee' },
      })
    ).toBe(true)
    expect(
      isEventFeeCheckoutSession({
        mode: 'payment',
        metadata: { checkout_type: 'event_fee' },
      })
    ).toBe(true)
    expect(
      isEventFeeCheckoutSession({
        mode: 'payment',
        metadata: { checkout_type: 'event_sponsorship' },
      })
    ).toBe(false)
    expect(
      isEventFeeCheckoutSession({
        mode: 'subscription',
        metadata: { type: 'event_fee' },
      })
    ).toBe(false)
  })
})

describe('markEventFeePaidFromCheckout', () => {
  beforeEach(() => {
    ticketMail.confirmEventAdmission.mockClear()
    ticketMail.retryEventTicketEmail.mockClear()
    upsertState.existing = null
    upsertState.goingCount = 0
    upsertState.attendanceMax = null
    upsertState.rpcCalls = []
    upsertState.pendingAnswer = null
    upsertState.pendingDeletes = 0
    upsertState.writeError = null
    upsertState.missingAnswerColumn = false
    upsertState.missingAnswerColumnOnWrite = false
    upsertState.zeroRows = false
    upsertState.writeSelects = []
    upsertState.successfulWrites = 0
    upsertState.attendeeSelects = []
    upsertState.updates = []
    upsertState.inserts = []
    upsertState.ledger = []
  })

  it('blocks confirmation when taken seats, including guests, fill the event', async () => {
    upsertState.goingCount = 2
    upsertState.attendanceMax = 2

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        checkout_type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_intent: 'pi_test',
      payment_status: 'paid',
    })

    expect(result).toEqual({ error: 'This event is at capacity.' })
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()
    expect(ticketMail.retryEventTicketEmail).not.toHaveBeenCalled()
    expect(upsertState.rpcCalls).toEqual([
      { fn: 'event_taken_seat_count', args: { p_event_id: 'evt_1' } },
    ])
    expect(upsertState.inserts).toHaveLength(0)
    expect(upsertState.ledger).toHaveLength(0)
  })

  it('marks RSVP Going only after a paid event_fee checkout session', async () => {
    const result = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        checkout_type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        member_id: 'user_1',
        fee_cents: '2500',
      },
      payment_intent: 'pi_test',
      payment_status: 'paid',
    })

    expect(result).toEqual({ ok: true })
    expect(upsertState.inserts).toHaveLength(1)
    expect(upsertState.inserts[0]).toMatchObject({
      event_id: 'evt_1',
      user_id: 'user_1',
      status: 'going',
      registration_method: 'paid_per_event',
      payment_status: 'paid',
    })
    expect(upsertState.inserts[0]).not.toHaveProperty('rsvp_answer')
    expect(upsertState.writeSelects.every((cols) => !cols.includes('rsvp_answer'))).toBe(
      true
    )
    expect(upsertState.ledger[0]).toMatchObject({
      action: 'payment_complete',
      event_id: 'evt_1',
      user_id: 'user_1',
    })
    expect(JSON.stringify(upsertState.ledger[0])).not.toContain('rsvp_answer')
    expect(ticketMail.confirmEventAdmission).toHaveBeenCalledTimes(1)
    expect(ticketMail.confirmEventAdmission).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        registrationKind: 'event_attendee',
        admissionSource: 'paid',
        amountPaidCents: 2500,
        paymentStatus: 'paid',
      })
    )
    expect(ticketMail.retryEventTicketEmail).not.toHaveBeenCalled()
  })

  it('attaches a previously saved pending answer on first paid confirmation', async () => {
    upsertState.pendingAnswer = 'Driving'

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(result).toEqual({ ok: true })
    expect(upsertState.inserts[0]).toMatchObject({
      status: 'going',
      payment_status: 'paid',
      rsvp_answer: 'Driving',
    })
    expect(upsertState.pendingDeletes).toBe(1)
    expect(upsertState.pendingAnswer).toBeNull()
  })

  it('is idempotent on webhook retry and does not duplicate the attendee or answer', async () => {
    upsertState.existing = {
      status: 'going',
      payment_status: 'paid',
      rsvp_answer: 'Driving',
    }
    upsertState.pendingAnswer = 'Driving'

    const first = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })
    const second = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(first).toEqual({ ok: true })
    expect(second).toEqual({ ok: true })
    expect(upsertState.inserts).toHaveLength(0)
    expect(upsertState.updates).toHaveLength(0)
    expect(upsertState.ledger).toHaveLength(0)
    expect(upsertState.pendingDeletes).toBe(1)
  })

  it('attaches a leftover pending answer when Going is already paid without one', async () => {
    upsertState.existing = {
      status: 'going',
      payment_status: 'paid',
      rsvp_answer: null,
    }
    upsertState.pendingAnswer = 'Window seat'

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_retry',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(result).toEqual({ ok: true })
    expect(upsertState.updates).toEqual([{ rsvp_answer: 'Window seat' }])
    expect(upsertState.inserts).toHaveLength(0)
    expect(upsertState.pendingDeletes).toBe(1)
  })

  it('preserves a prior Maybe row by updating it to Going after payment', async () => {
    upsertState.existing = {
      status: 'maybe',
      payment_status: null,
      rsvp_answer: null,
    }
    upsertState.pendingAnswer = 'Driving'

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(result).toEqual({ ok: true })
    expect(upsertState.inserts).toHaveLength(0)
    expect(upsertState.updates[0]).toMatchObject({
      status: 'going',
      payment_status: 'paid',
      rsvp_answer: 'Driving',
    })
  })

  it('is a no-op when the member is already Going and paid', async () => {
    upsertState.existing = { status: 'going', payment_status: 'paid' }

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(result).toEqual({ ok: true })
    expect(upsertState.inserts).toHaveLength(0)
    expect(upsertState.updates).toHaveLength(0)
    expect(upsertState.ledger).toHaveLength(0)
  })

  it('does not overwrite a nonblank attendee answer during paid confirmation', async () => {
    upsertState.existing = {
      status: 'maybe',
      payment_status: null,
      rsvp_answer: 'Train',
    }
    upsertState.pendingAnswer = 'Driving'

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(result).toEqual({ ok: true })
    expect(upsertState.inserts).toHaveLength(0)
    expect(upsertState.updates[0]).toMatchObject({
      status: 'going',
      payment_status: 'paid',
    })
    expect(upsertState.updates[0]).not.toHaveProperty('rsvp_answer')
    expect(upsertState.pendingDeletes).toBe(1)
    expect(upsertState.pendingAnswer).toBeNull()
  })

  it('does not overwrite a nonblank answer on the already-paid retry path', async () => {
    upsertState.existing = {
      status: 'going',
      payment_status: 'paid',
      rsvp_answer: 'Train',
    }
    upsertState.pendingAnswer = 'Driving'

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_retry',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(result).toEqual({ ok: true })
    expect(upsertState.updates).toHaveLength(0)
    expect(upsertState.inserts).toHaveLength(0)
    expect(upsertState.pendingDeletes).toBe(1)
  })

  it('keeps pending when the Going answer write fails', async () => {
    upsertState.pendingAnswer = 'Driving'
    upsertState.writeError = { message: 'write failed' }

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(result).toEqual({ error: 'write failed' })
    expect(upsertState.pendingDeletes).toBe(0)
    expect(upsertState.pendingAnswer).toBe('Driving')
    expect(upsertState.ledger).toHaveLength(0)
  })

  it('retries a missing-column Going write without selecting rsvp_answer', async () => {
    upsertState.pendingAnswer = 'Driving'
    upsertState.missingAnswerColumnOnWrite = true

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(result).toEqual({ ok: true })
    expect(upsertState.inserts).toHaveLength(2)
    expect(upsertState.inserts[0]).toMatchObject({ rsvp_answer: 'Driving' })
    expect(upsertState.inserts[1]).not.toHaveProperty('rsvp_answer')
    expect(upsertState.inserts[1]).toMatchObject({
      status: 'going',
      payment_status: 'paid',
    })
    expect(upsertState.writeSelects[0]).toContain('rsvp_answer')
    expect(upsertState.writeSelects[1]).toBe('user_id')
    expect(upsertState.writeSelects[1]).not.toContain('rsvp_answer')
    expect(upsertState.successfulWrites).toBe(1)
    expect(upsertState.pendingDeletes).toBe(0)
    expect(upsertState.pendingAnswer).toBe('Driving')
  })

  it('keeps pending when a missing-column lookup fallback omits rsvp_answer', async () => {
    upsertState.pendingAnswer = 'Driving'
    upsertState.missingAnswerColumn = true

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(result).toEqual({ ok: true })
    expect(upsertState.attendeeSelects[0]).toBe(
      'status, payment_status, rsvp_answer'
    )
    expect(
      [...upsertState.attendeeSelects.slice(1), ...upsertState.writeSelects].some(
        (cols) => cols.includes('rsvp_answer')
      )
    ).toBe(false)
    expect(upsertState.inserts).toHaveLength(1)
    expect(upsertState.inserts[0]).not.toHaveProperty('rsvp_answer')
    expect(upsertState.inserts[0]).toMatchObject({
      status: 'going',
      payment_status: 'paid',
    })
    expect(upsertState.writeSelects).toEqual(['user_id'])
    expect(upsertState.successfulWrites).toBe(1)
    expect(upsertState.pendingDeletes).toBe(0)
    expect(upsertState.pendingAnswer).toBe('Driving')
    expect(upsertState.ledger).toHaveLength(1)
  })

  it('marks no-question paid Going on old schema without referencing rsvp_answer', async () => {
    upsertState.missingAnswerColumn = true

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(result).toEqual({ ok: true })
    expect(upsertState.successfulWrites).toBe(1)
    expect(upsertState.inserts).toHaveLength(1)
    expect(upsertState.inserts[0]).not.toHaveProperty('rsvp_answer')
    expect(upsertState.inserts[0]).toMatchObject({
      status: 'going',
      payment_status: 'paid',
    })
    expect(
      [...upsertState.attendeeSelects, ...upsertState.writeSelects].filter(
        (cols) => cols.includes('rsvp_answer')
      )
    ).toEqual(['status, payment_status, rsvp_answer'])
    expect(upsertState.writeSelects).toEqual(['user_id'])
    expect(upsertState.pendingDeletes).toBe(0)
    expect(upsertState.pendingAnswer).toBeNull()
  })

  it('does not query rsvp_answer after the attendee lookup fallback', async () => {
    upsertState.existing = {
      status: 'going',
      payment_status: 'paid',
      rsvp_answer: null,
    }
    upsertState.pendingAnswer = 'Driving'
    upsertState.missingAnswerColumn = true

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_retry',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(result).toEqual({ ok: true })
    expect(upsertState.attendeeSelects[0]).toContain('rsvp_answer')
    expect(
      upsertState.attendeeSelects.slice(1).some((cols) => cols.includes('rsvp_answer'))
    ).toBe(false)
    expect(upsertState.writeSelects).toEqual([])
    expect(upsertState.updates).toHaveLength(0)
    expect(upsertState.inserts).toHaveLength(0)
    expect(upsertState.pendingDeletes).toBe(0)
    expect(upsertState.pendingAnswer).toBe('Driving')
  })

  it('keeps pending when the attendee update matches zero rows', async () => {
    upsertState.existing = {
      status: 'maybe',
      payment_status: null,
      rsvp_answer: null,
    }
    upsertState.pendingAnswer = 'Driving'
    upsertState.zeroRows = true

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(result).toEqual({ error: 'Could not save event registration.' })
    expect(upsertState.pendingDeletes).toBe(0)
    expect(upsertState.pendingAnswer).toBe('Driving')
    expect(upsertState.ledger).toHaveLength(0)
  })

  it('keeps pending when already-paid attach fails to write the answer', async () => {
    upsertState.existing = {
      status: 'going',
      payment_status: 'paid',
      rsvp_answer: null,
    }
    upsertState.pendingAnswer = 'Driving'
    upsertState.writeError = { message: 'write failed' }

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_retry',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(result).toEqual({ ok: true })
    expect(upsertState.pendingDeletes).toBe(0)
    expect(upsertState.pendingAnswer).toBe('Driving')
  })

  it('rejects unpaid sessions', async () => {
    const result = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'unpaid',
    })

    expect(result).toEqual({ error: 'Checkout session is not paid.' })
    expect(upsertState.inserts).toHaveLength(0)
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()
    expect(ticketMail.retryEventTicketEmail).not.toHaveBeenCalled()
  })

  it('confirms one paid ticket and only retries delivery when the webhook is replayed', async () => {
    const session = {
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        checkout_type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_intent: 'pi_test',
      payment_status: 'paid' as const,
    }

    await markEventFeePaidFromCheckout(session)
    upsertState.existing = { status: 'going', payment_status: 'paid' }
    await markEventFeePaidFromCheckout(session)

    expect(ticketMail.confirmEventAdmission).toHaveBeenCalledTimes(2)
    expect(ticketMail.confirmEventAdmission).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({
        admissionSource: 'paid',
        amountPaidCents: 2500,
        paymentStatus: 'paid',
      })
    )
    expect(ticketMail.retryEventTicketEmail).not.toHaveBeenCalled()
  })

  it('does not send a ticket when checkout has no collected payment', async () => {
    const result = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'no_payment_required',
    })

    expect(result).toEqual({ ok: true })
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()
    expect(ticketMail.retryEventTicketEmail).not.toHaveBeenCalled()
  })

  it('throws after the paid write when confirmation fails', async () => {
    ticketMail.confirmEventAdmission.mockResolvedValueOnce({
      ok: false,
      error: 'confirm_failed',
    })

    await expect(
      markEventFeePaidFromCheckout({
        id: 'cs_test',
        amount_total: 3200,
        metadata: {
          type: 'event_fee',
          event_id: 'evt_1',
          user_id: 'user_1',
          fee_cents: '2500',
        },
        payment_status: 'paid',
      })
    ).rejects.toThrow('confirm_failed')

    expect(upsertState.inserts).toHaveLength(1)
    expect(upsertState.inserts[0]).toMatchObject({
      status: 'going',
      payment_status: 'paid',
    })
  })

  it('keeps the paid RSVP when the ticket email fails after confirmation', async () => {
    ticketMail.confirmEventAdmission.mockResolvedValueOnce({
      ok: true,
      alreadyConfirmed: false,
      confirmationCode: 'AB23CD45',
      emailSent: false,
    })

    await expect(
      markEventFeePaidFromCheckout({
        id: 'cs_test',
        amount_total: 3200,
        metadata: {
          type: 'event_fee',
          event_id: 'evt_1',
          user_id: 'user_1',
          fee_cents: '2500',
        },
        payment_status: 'paid',
      })
    ).resolves.toEqual({ ok: true })
  })

  it('charges the ticket from amount_total when the metadata fee differs', async () => {
    await markEventFeePaidFromCheckout({
      id: 'cs_test',
      amount_total: 3200,
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(ticketMail.confirmEventAdmission).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ amountPaidCents: 3200 })
    )
  })

  it('confirms a 100% discount and records zero instead of the list price', async () => {
    for (const paymentStatus of ['paid', 'no_payment_required'] as const) {
      upsertState.inserts = []
      upsertState.ledger = []
      upsertState.existing = null
      ticketMail.confirmEventAdmission.mockClear()

      const result = await markEventFeePaidFromCheckout({
        id: 'cs_test',
        amount_total: 0,
        total_details: { amount_discount: 2500 },
        metadata: {
          type: 'event_fee',
          event_id: 'evt_1',
          user_id: 'user_1',
          fee_cents: '2500',
        },
        payment_status: paymentStatus,
      })

      expect(result).toEqual({ ok: true })
      expect(upsertState.inserts).toHaveLength(1)
      expect(upsertState.inserts[0]).toMatchObject({
        status: 'going',
        payment_status: 'paid',
      })
      expect(upsertState.ledger[0]).toMatchObject({
        metadata: { fee_cents: '2500', amount_paid_cents: 0 },
      })
      expect(ticketMail.confirmEventAdmission).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          admissionSource: 'paid',
          amountPaidCents: 0,
          paymentStatus: 'paid',
        })
      )
    }
  })

  it('records a partial discount from amount_total, not the original fee', async () => {
    await markEventFeePaidFromCheckout({
      id: 'cs_test',
      amount_total: 1500,
      total_details: { amount_discount: 1000 },
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(ticketMail.confirmEventAdmission).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ amountPaidCents: 1500 })
    )
    expect(upsertState.ledger[0]).toMatchObject({
      metadata: { fee_cents: '2500', amount_paid_cents: 1500 },
    })
    expect(JSON.stringify(upsertState.ledger[0])).not.toContain('"amount_paid_cents":2500')
  })

  it('reads a missing total from the Checkout Session discount fields', async () => {
    const discounted = {
      amount_total: null,
      total_details: {
        amount_discount: 1000,
        amount_shipping: 0,
        amount_tax: 0,
      },
      discounts: [{ coupon: null, promotion_code: 'promo_partial' }],
    } satisfies Pick<
      Stripe.Checkout.Session,
      'amount_total' | 'total_details' | 'discounts'
    >

    await expect(
      markEventFeePaidFromCheckout({
        id: 'cs_test',
        ...discounted,
        metadata: {
          type: 'event_fee',
          event_id: 'evt_1',
          user_id: 'user_1',
          fee_cents: '2500',
        },
        payment_status: 'paid',
      })
    ).rejects.toThrow('confirm_failed')

    expect(upsertState.inserts).toHaveLength(0)
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()

    const undiscounted = {
      amount_total: null,
      total_details: {
        amount_discount: 0,
        amount_shipping: null,
        amount_tax: 0,
      },
      discounts: null,
    } satisfies Pick<
      Stripe.Checkout.Session,
      'amount_total' | 'total_details' | 'discounts'
    >

    await markEventFeePaidFromCheckout({
      id: 'cs_test',
      ...undiscounted,
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'paid',
    })

    expect(ticketMail.confirmEventAdmission).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ amountPaidCents: 2500 })
    )
  })

  it('does not use the original fee when a discount has no collected amount', async () => {
    await expect(
      markEventFeePaidFromCheckout({
        id: 'cs_test',
        total_details: { amount_discount: 1000 },
        metadata: {
          type: 'event_fee',
          event_id: 'evt_1',
          user_id: 'user_1',
          fee_cents: '2500',
        },
        payment_status: 'paid',
      })
    ).rejects.toThrow('confirm_failed')

    expect(upsertState.inserts).toHaveLength(0)
    expect(upsertState.ledger).toHaveLength(0)
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()
  })

  it('keeps a zero-total checkout off a full event', async () => {
    upsertState.goingCount = 2
    upsertState.attendanceMax = 2

    const result = await markEventFeePaidFromCheckout({
      id: 'cs_test',
      amount_total: 0,
      metadata: {
        type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'no_payment_required',
    })

    expect(result).toEqual({ error: 'This event is at capacity.' })
    expect(upsertState.inserts).toHaveLength(0)
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()
  })

  it('retries one zero-total ticket without a second registration', async () => {
    const session = {
      id: 'cs_test',
      amount_total: 0,
      metadata: {
        type: 'event_fee',
        checkout_type: 'event_fee',
        event_id: 'evt_1',
        user_id: 'user_1',
        fee_cents: '2500',
      },
      payment_status: 'no_payment_required' as const,
    }

    await markEventFeePaidFromCheckout(session)
    upsertState.existing = { status: 'going', payment_status: 'paid' }
    await markEventFeePaidFromCheckout(session)

    expect(upsertState.inserts).toHaveLength(1)
    expect(ticketMail.confirmEventAdmission).toHaveBeenCalledTimes(2)
    expect(ticketMail.confirmEventAdmission).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({ amountPaidCents: 0 })
    )
  })

  it('returns 500 and does not mark the Stripe event processed when confirmation fails', async () => {
    ticketMail.confirmEventAdmission.mockResolvedValueOnce({
      ok: false,
      error: 'confirm_failed',
    })
    webhookHarness.mark.mockClear()
    process.env.STRIPE_WEBHOOK_SECRET = 'test-webhook-secret'
    webhookHarness.event = {
      id: 'evt_member_fee',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test',
          mode: 'payment',
          payment_status: 'paid',
          amount_total: 3200,
          metadata: {
            type: 'event_fee',
            checkout_type: 'event_fee',
            event_id: 'evt_1',
            user_id: 'user_1',
            fee_cents: '2500',
          },
        },
      },
    } as Stripe.Event

    const response = await POST(
      new Request('https://example.com/api/stripe/webhook', {
        method: 'POST',
        headers: { 'stripe-signature': 't=1,v1=test' },
        body: '{}',
      })
    )

    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ error: 'confirm_failed' })
    expect(webhookHarness.mark).not.toHaveBeenCalled()
    expect(upsertState.inserts).toHaveLength(1)
    expect(upsertState.inserts[0]).toMatchObject({
      status: 'going',
      payment_status: 'paid',
    })
  })

  it('redelivers a paid member checkout after confirmation fails', async () => {
    ticketMail.confirmEventAdmission
      .mockResolvedValueOnce({ ok: false, error: 'confirm_failed' })
      .mockResolvedValueOnce({
        ok: true,
        alreadyConfirmed: false,
        confirmationCode: 'AB23CD45',
        emailSent: true,
      })
    webhookHarness.mark.mockClear()
    process.env.STRIPE_WEBHOOK_SECRET = 'test-webhook-secret'
    webhookHarness.event = {
      id: 'evt_member_retry',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test',
          mode: 'payment',
          payment_status: 'paid',
          amount_total: 1500,
          total_details: {
            amount_discount: 1000,
            amount_shipping: 0,
            amount_tax: 0,
          },
          discounts: [{ coupon: null, promotion_code: 'promo_partial' }],
          metadata: {
            type: 'event_fee',
            checkout_type: 'event_fee',
            event_id: 'evt_1',
            user_id: 'user_1',
            fee_cents: '2500',
          },
        },
      },
    } as unknown as Stripe.Event

    const request = () =>
      POST(
        new Request('https://example.com/api/stripe/webhook', {
          method: 'POST',
          headers: { 'stripe-signature': 't=1,v1=test' },
          body: '{}',
        })
      )

    const failed = await request()
    expect(failed.status).toBe(500)
    expect(webhookHarness.mark).not.toHaveBeenCalled()
    expect(upsertState.inserts).toHaveLength(1)

    upsertState.existing = { status: 'going', payment_status: 'paid' }
    const retried = await request()
    expect(retried.status).toBe(200)
    expect(webhookHarness.mark).toHaveBeenCalledTimes(1)
    expect(ticketMail.confirmEventAdmission).toHaveBeenCalledTimes(2)
    expect(ticketMail.confirmEventAdmission).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ amountPaidCents: 1500 })
    )
    expect(upsertState.inserts).toHaveLength(1)
  })
})
