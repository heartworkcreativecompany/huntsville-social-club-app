import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { squareWebhookSignature } from '@/lib/square/verify-webhook-signature'
import { setSquareFetchForTests } from '@/lib/square/client'
import {
  TICKET_PAYMENTS_HELP,
  TICKET_PAYMENTS_SQUARE_LABEL,
  parseAdminEventPaymentProvider,
} from '@/lib/event-payment-provider'
import { shouldUseSquareEventCheckout } from '@/lib/square/config'
import { guestCheckoutReturnMessage } from '@/lib/public-guest-rsvp'

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const REGISTRATION_ID = '33333333-3333-4333-8333-333333333333'
const CHECKOUT_ID = '44444444-4444-4444-8444-444444444444'
const ORDER_ID = 'order_square_1'
const PAYMENT_ID = 'pay_square_1'
const LINK_ID = 'plink_square_1'
const LOCATION_ID = 'LOC_TEST'
const WEBHOOK_URL = 'https://members.example.com/api/square/webhook'
const SIGNATURE_KEY = 'square-signature-key'
const squareFetch = vi.fn()

const ticketMail = vi.hoisted(() => ({
  confirmEventAdmission: vi.fn(async () => ({
    ok: true as const,
    alreadyConfirmed: false,
    confirmationCode: 'AB23CD45',
    emailSent: true,
  })),
}))

const seatState = vi.hoisted(() => ({
  taken: 1,
  max: 10 as number | null,
}))

const adminControl = vi.hoisted(() => ({
  available: true,
}))

const db = vi.hoisted(() => {
  const state = {
    event: {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Community Picnic',
      fee_cents: 2500,
      payment_provider: 'square',
      attendance_max: 10 as number | null,
      status: 'published',
      rsvp_question_required: false,
    },
    eventMissing: false,
    eventLookupError: null as { message: string } | null,
    checkoutQueryError: null as {
      message: string
      code?: string
    } | null,
    checkoutUpdateError: null as {
      message: string
      code?: string
    } | null,
    checkouts: [] as Record<string, unknown>[],
    attendees: [] as Record<string, unknown>[],
    guests: [] as Record<string, unknown>[],
    processed: new Set<string>(),
    inserts: [] as Record<string, unknown>[],
    updates: [] as { table: string; payload: Record<string, unknown> }[],
  }
  return state
})

vi.mock('@/lib/event-ticket-admission', () => ({
  confirmEventAdmission: ticketMail.confirmEventAdmission,
}))

vi.mock('@/lib/event-seat-count', () => ({
  loadEventTakenSeatCount: async () => seatState.taken,
}))

vi.mock('@/lib/event-rsvp-pending-answer', () => ({
  loadPendingRsvpAnswer: async () => null,
  deletePendingRsvpAnswer: async () => {},
}))

vi.mock('@/lib/membership-billing-cycles', () => ({
  appendRegistrationLedger: async () => {},
}))

vi.mock('@/lib/stripe/config', () => ({
  appBaseUrl: () => 'https://members.example.com',
  isStripeConfigured: () => true,
  getStripe: () => ({
    checkout: { sessions: { create: vi.fn() } },
  }),
}))

vi.mock('@/lib/stripe/event-fee-checkout', () => ({
  createEventFeeCheckoutSession: vi.fn(async () => ({
    url: 'https://checkout.stripe.com/c/pay/member',
    sessionId: 'cs_member',
  })),
}))

type Filter =
  | { op: 'eq'; column: string; value: unknown }
  | { op: 'lte'; column: string; value: unknown }
  | { op: 'in'; column: string; value: unknown[] }
  | { op: 'is'; column: string; value: unknown }

function matches(row: Record<string, unknown>, filters: Filter[]) {
  return filters.every((filter) => {
    const current = row[filter.column]
    if (filter.op === 'eq') return current === filter.value
    if (filter.op === 'lte') {
      return current != null && String(current) <= String(filter.value)
    }
    if (filter.op === 'in') return filter.value.includes(current)
    if (filter.value == null) return current == null
    return current === filter.value
  })
}

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => {
    if (!adminControl.available) return null
    return {
      from(table: string) {
        const filters: Filter[] = []
        const api: Record<string, unknown> = {}
        const rowsFor = () => {
          if (table === 'events') return db.eventMissing ? [] : [db.event]
          if (table === 'square_event_checkouts') return db.checkouts
          if (table === 'event_attendees') return db.attendees
          if (table === 'guest_event_registrations') return db.guests
          if (table === 'square_webhook_events') {
            return [...db.processed].map((event_id) => ({ event_id }))
          }
          return []
        }
        const chain = () => api
        api.select = () => chain()
        api.insert = (payload: Record<string, unknown>) => {
          db.inserts.push({ table, ...payload })
          let insertError: { message: string; code: string } | null = null
          let insertedId = CHECKOUT_ID
          if (table === 'square_event_checkouts') {
            const pendingMemberClash =
              payload.buyer_kind === 'member' &&
              db.checkouts.some(
                (row) =>
                  row.buyer_kind === 'member' &&
                  row.user_id === payload.user_id &&
                  row.event_id === payload.event_id &&
                  row.status === 'pending'
              )
            const keyClash = db.checkouts.some(
              (row) =>
                row.idempotency_key === payload.idempotency_key ||
                (payload.square_order_id != null &&
                  row.square_order_id === payload.square_order_id)
            )
            if (pendingMemberClash || keyClash) {
              insertError = { message: 'duplicate', code: '23505' }
            } else {
              insertedId =
                db.checkouts.length === 0
                  ? CHECKOUT_ID
                  : `55555555-5555-4555-8555-55555555555${db.checkouts.length}`
              db.checkouts.push({
                id: insertedId,
                status: 'pending',
                payment_link_deleted_at: null,
                created_at: new Date().toISOString(),
                checkout_url: null,
                ...payload,
              })
            }
          }
          if (table === 'event_attendees') db.attendees.push(payload)
          if (table === 'square_webhook_events') {
            db.processed.add(String(payload.event_id))
          }
          return {
            select: () => ({
              maybeSingle: async () =>
                insertError
                  ? { data: null, error: insertError }
                  : {
                      data: { id: insertedId, user_id: payload.user_id },
                      error: null,
                    },
            }),
            then: (
              resolve: (value: { error: { message: string } | null }) => unknown
            ) => resolve({ error: insertError }),
          }
        }
        api.update = (payload: Record<string, unknown>) => {
          db.updates.push({ table, payload })
          const updateChain: Record<string, unknown> = {}
          updateChain.eq = (column: string, value: unknown) => {
            filters.push({ op: 'eq', column, value })
            return updateChain
          }
          updateChain.in = (column: string, value: unknown[]) => {
            filters.push({ op: 'in', column, value })
            return updateChain
          }
          updateChain.is = (column: string, value: unknown) => {
            filters.push({ op: 'is', column, value })
            return updateChain
          }
          const applyUpdate = () => {
            if (table === 'square_event_checkouts' && db.checkoutUpdateError) {
              return {
                error: db.checkoutUpdateError,
                matched: [] as Record<string, unknown>[],
              }
            }
            const matched = rowsFor().filter((row) => matches(row, filters))
            for (const row of matched) Object.assign(row, payload)
            return { error: null, matched }
          }
          updateChain.select = () => ({
            maybeSingle: async () => {
              const result = applyUpdate()
              return { data: result.matched[0] ?? null, error: result.error }
            },
            then: undefined,
          })
          updateChain.then = (
            resolve: (value: {
              error: { message: string; code?: string } | null
              count: number
              data: unknown[]
            }) => unknown
          ) => {
            const result = applyUpdate()
            return resolve({
              error: result.error,
              count: result.matched.length,
              data: result.matched,
            })
          }
          return updateChain
        }
        api.eq = (column: string, value: unknown) => {
          filters.push({ op: 'eq', column, value })
          return api
        }
        api.lte = (column: string, value: unknown) => {
          filters.push({ op: 'lte', column, value })
          return api
        }
        api.order = () => api
        api.limit = () => api
        api.in = (column: string, value: unknown[]) => {
          filters.push({ op: 'in', column, value })
          return api
        }
        api.is = (column: string, value: unknown) => {
          filters.push({ op: 'is', column, value })
          return api
        }
        api.maybeSingle = async () => {
          if (table === 'events' && db.eventLookupError) {
            return { data: null, error: db.eventLookupError }
          }
          return {
            data: rowsFor().find((row) => matches(row, filters)) ?? null,
            error: null,
          }
        }
        api.then = (
          resolve: (value: {
            data: Record<string, unknown>[]
            error: { message: string; code?: string } | null
          }) => unknown
        ) =>
          resolve({
            data:
              table === 'square_event_checkouts' && db.checkoutQueryError
                ? []
                : rowsFor().filter((row) => matches(row, filters)),
            error:
              table === 'square_event_checkouts' ? db.checkoutQueryError : null,
          })
        return api
      },
    }
  },
}))

function enableSquare() {
  process.env.SQUARE_EVENTS_ENABLED = 'true'
  process.env.SQUARE_ENVIRONMENT = 'sandbox'
  process.env.SQUARE_ACCESS_TOKEN = 'sandbox-token'
  process.env.SQUARE_LOCATION_ID = LOCATION_ID
  process.env.SQUARE_WEBHOOK_SIGNATURE_KEY = SIGNATURE_KEY
  process.env.SQUARE_WEBHOOK_URL = WEBHOOK_URL
}

function disableSquare() {
  process.env.SQUARE_EVENTS_ENABLED = 'false'
  delete process.env.SQUARE_ENVIRONMENT
  delete process.env.SQUARE_ACCESS_TOKEN
  delete process.env.SQUARE_LOCATION_ID
  delete process.env.SQUARE_WEBHOOK_SIGNATURE_KEY
  delete process.env.SQUARE_WEBHOOK_URL
}

function paymentBody(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    event_id: 'evt_square_1',
    type: 'payment.updated',
    data: {
      object: {
        payment: {
          id: PAYMENT_ID,
          status: 'COMPLETED',
          order_id: ORDER_ID,
          location_id: LOCATION_ID,
          amount_money: { amount: 2500, currency: 'USD' },
          ...overrides,
        },
      },
    },
  })
}

describe('Square community event tickets', () => {
  beforeEach(() => {
    disableSquare()
    adminControl.available = true
    db.event.payment_provider = 'square'
    db.event.fee_cents = 2500
    db.event.status = 'published'
    db.eventMissing = false
    db.eventLookupError = null
    db.checkoutQueryError = null
    db.checkoutUpdateError = null
    db.checkouts = []
    db.attendees = []
    db.guests = []
    db.processed = new Set()
    db.inserts = []
    db.updates = []
    seatState.taken = 1
    seatState.max = 10
    ticketMail.confirmEventAdmission.mockClear()
    squareFetch.mockReset()
    squareFetch.mockImplementation(async (_url: string, init?: { method?: string }) => {
      if (init?.method === 'DELETE') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: LINK_ID }),
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          payment_link: {
            id: LINK_ID,
            order_id: ORDER_ID,
            url: 'https://square.link/u/test',
          },
        }),
      }
    })
    setSquareFetchForTests(squareFetch as unknown as typeof fetch)
  })

  afterEach(() => {
    disableSquare()
    setSquareFetchForTests(null)
  })

  it('keeps Stripe when the switch is off or the event is marked Stripe', async () => {
    const { startMemberEventTicketCheckout } = await import(
      '@/lib/square/event-ticket-checkout'
    )
    const { createEventFeeCheckoutSession } = await import(
      '@/lib/stripe/event-fee-checkout'
    )

    expect(shouldUseSquareEventCheckout('square')).toBe(false)

    const switchedOff = await startMemberEventTicketCheckout({
      supabase: {} as never,
      eventId: EVENT_ID,
      eventTitle: 'Community Picnic',
      feeCents: 2500,
      userId: USER_ID,
      email: 'member@example.com',
    })
    expect(switchedOff).toMatchObject({
      url: 'https://checkout.stripe.com/c/pay/member',
    })
    expect(createEventFeeCheckoutSession).toHaveBeenCalled()

    enableSquare()
    db.event.payment_provider = 'stripe'
    expect(shouldUseSquareEventCheckout('stripe')).toBe(false)
    const stripeEvent = await startMemberEventTicketCheckout({
      supabase: {} as never,
      eventId: EVENT_ID,
      eventTitle: 'Community Picnic',
      feeCents: 2500,
      userId: USER_ID,
      email: 'member@example.com',
    })
    expect(stripeEvent).toMatchObject({
      url: 'https://checkout.stripe.com/c/pay/member',
    })
  })

  it('creates a Square member checkout from the database price', async () => {
    enableSquare()
    const { startMemberEventTicketCheckout } = await import(
      '@/lib/square/event-ticket-checkout'
    )
    const result = await startMemberEventTicketCheckout({
      supabase: {} as never,
      eventId: EVENT_ID,
      eventTitle: 'Ignored browser title',
      feeCents: 1,
      userId: USER_ID,
      email: 'member@example.com',
    })
    expect(result).toMatchObject({
      url: 'https://square.link/u/test',
      provider: 'square',
    })
    const body = JSON.parse(String(squareFetch.mock.calls[0]?.[1]?.body))
    expect(body.order.line_items[0].base_price_money.amount).toBe(2500)
    expect(body.checkout_options.allow_tipping).toBe(false)
    expect(body.checkout_options.enable_coupon).toBe(false)
    expect(body.checkout_options.accepted_payment_methods).toMatchObject({
      apple_pay: true,
      google_pay: true,
      cash_app_pay: false,
      afterpay_clearpay: false,
      bank_account: false,
    })
    expect(body.checkout_options.redirect_url).toContain(`/events/${EVENT_ID}`)
  })

  it('reuses a member open checkout for the same event and price', async () => {
    enableSquare()
    db.checkouts.push({
      id: CHECKOUT_ID,
      buyer_kind: 'member',
      user_id: USER_ID,
      event_id: EVENT_ID,
      expected_amount_cents: 2500,
      status: 'pending',
      checkout_url: 'https://square.link/u/existing',
      square_payment_link_id: LINK_ID,
    })
    const { createMemberSquareEventCheckout } = await import(
      '@/lib/square/event-ticket-checkout'
    )
    const result = await createMemberSquareEventCheckout({
      eventId: EVENT_ID,
      userId: USER_ID,
      email: 'member@example.com',
    })
    expect(result).toMatchObject({ url: 'https://square.link/u/existing' })
    expect(squareFetch).not.toHaveBeenCalled()
  })

  it('issues member and guest tickets only after a matching COMPLETED payment', async () => {
    enableSquare()
    const { applySquarePaymentWebhook, parseSquareWebhookEvent } = await import(
      '@/lib/square/event-ticket-webhook'
    )
    db.checkouts.push({
      id: CHECKOUT_ID,
      square_order_id: ORDER_ID,
      square_payment_id: null,
      buyer_kind: 'member',
      event_id: EVENT_ID,
      user_id: USER_ID,
      guest_registration_id: null,
      expected_amount_cents: 2500,
      currency: 'USD',
      location_id: LOCATION_ID,
      status: 'pending',
    })
    const memberEvent = parseSquareWebhookEvent(JSON.parse(paymentBody()))
    expect(memberEvent).not.toBeNull()
    await applySquarePaymentWebhook(
      (await import('@/lib/supabase/admin')).createAdminClient() as never,
      memberEvent!
    )
    expect(ticketMail.confirmEventAdmission).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        registrationKind: 'event_attendee',
        userId: USER_ID,
        amountPaidCents: 2500,
      })
    )

    ticketMail.confirmEventAdmission.mockClear()
    db.checkouts[0] = {
      ...db.checkouts[0],
      buyer_kind: 'guest',
      user_id: null,
      guest_registration_id: REGISTRATION_ID,
      status: 'pending',
    }
    db.guests.push({
      id: REGISTRATION_ID,
      status: 'pending_payment',
      event_id: EVENT_ID,
    })
    await applySquarePaymentWebhook(
      (await import('@/lib/supabase/admin')).createAdminClient() as never,
      memberEvent!
    )
    expect(ticketMail.confirmEventAdmission).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        registrationKind: 'guest_event_registration',
        registrationId: REGISTRATION_ID,
      })
    )
  })

  it('does not issue a ticket for a wrong amount, unmatched order, or unpaid status', async () => {
    enableSquare()
    const { applySquarePaymentWebhook, parseSquareWebhookEvent } = await import(
      '@/lib/square/event-ticket-webhook'
    )
    const admin = (await import('@/lib/supabase/admin')).createAdminClient() as never
    db.checkouts.push({
      id: CHECKOUT_ID,
      square_order_id: ORDER_ID,
      buyer_kind: 'member',
      event_id: EVENT_ID,
      user_id: USER_ID,
      guest_registration_id: null,
      expected_amount_cents: 2500,
      currency: 'USD',
      location_id: LOCATION_ID,
      status: 'pending',
    })

    await applySquarePaymentWebhook(
      admin,
      parseSquareWebhookEvent(
        JSON.parse(paymentBody({ amount_money: { amount: 100, currency: 'USD' } }))
      )!
    )
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()
    expect(db.checkouts[0]?.status).toBe('needs_review')

    db.checkouts[0]!.status = 'pending'
    await applySquarePaymentWebhook(
      admin,
      parseSquareWebhookEvent(
        JSON.parse(paymentBody({ order_id: 'someone_elses_order' }))
      )!
    )
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()

    await applySquarePaymentWebhook(
      admin,
      parseSquareWebhookEvent(JSON.parse(paymentBody({ status: 'APPROVED' })))!
    )
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()
  })

  it('marks a late payment on a full event needs_review without issuing a ticket', async () => {
    enableSquare()
    seatState.taken = 10
    seatState.max = 10
    db.event.attendance_max = 10
    const { applySquarePaymentWebhook, parseSquareWebhookEvent } = await import(
      '@/lib/square/event-ticket-webhook'
    )
    db.checkouts.push({
      id: CHECKOUT_ID,
      square_order_id: ORDER_ID,
      buyer_kind: 'member',
      event_id: EVENT_ID,
      user_id: USER_ID,
      guest_registration_id: null,
      expected_amount_cents: 2500,
      currency: 'USD',
      location_id: LOCATION_ID,
      status: 'pending',
    })
    await applySquarePaymentWebhook(
      (await import('@/lib/supabase/admin')).createAdminClient() as never,
      parseSquareWebhookEvent(JSON.parse(paymentBody()))!
    )
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()
    expect(db.checkouts[0]?.status).toBe('needs_review')
  })

  it('rejects a bad signature and treats a duplicate webhook as already processed', async () => {
    enableSquare()
    const { POST } = await import('@/app/api/square/webhook/route')
    const raw = paymentBody()
    const bad = await POST(
      new Request(WEBHOOK_URL, {
        method: 'POST',
        headers: { 'x-square-hmacsha256-signature': 'nope' },
        body: raw,
      })
    )
    expect(bad.status).toBe(400)

    db.processed.add('evt_square_1')
    const signature = squareWebhookSignature({
      rawBody: raw,
      signatureKey: SIGNATURE_KEY,
      notificationUrl: WEBHOOK_URL,
    })
    const duplicate = await POST(
      new Request(WEBHOOK_URL, {
        method: 'POST',
        headers: { 'x-square-hmacsha256-signature': signature },
        body: raw,
      })
    )
    expect(duplicate.status).toBe(200)
    expect(await duplicate.json()).toMatchObject({ duplicate: true })
  })

  it('does not treat the unpaid redirect as proof of payment', () => {
    expect(guestCheckoutReturnMessage('success')).toContain('being confirmed')
    const memberPage = readFileSync(
      resolve(process.cwd(), 'app/(club)/events/[id]/page.tsx'),
      'utf8'
    )
    const guestPage = readFileSync(
      resolve(process.cwd(), 'app/(marketing)/public-events/[id]/page.tsx'),
      'utf8'
    )
    expect(memberPage).not.toContain('markEventFeePaidFromCheckout')
    expect(memberPage).not.toContain('applySquarePaymentWebhook')
    expect(guestPage).not.toContain('confirmEventAdmission')
    expect(guestPage).toContain('guestCheckoutReturnMessage')
  })

  it('lets only admins change the ticket payment provider', () => {
    expect(parseAdminEventPaymentProvider('square')).toEqual({ provider: 'square' })
    const sql = readFileSync(
      resolve(
        process.cwd(),
        'supabase/migrations/20261226220000_square_community_event_tickets.sql'
      ),
      'utf8'
    )
    const actions = readFileSync(
      resolve(process.cwd(), 'app/(club)/events/actions.ts'),
      'utf8'
    )
    const form = readFileSync(
      resolve(process.cwd(), 'app/(club)/events/event-form.tsx'),
      'utf8'
    )
    expect(sql).toContain("payment_provider in ('stripe', 'square')")
    expect(sql).toContain('Only admins can change the event ticket payment provider')
    expect(sql).toContain('enable row level security')
    expect(actions).toContain("Only admins can set ticket payments.")
    expect(form).toContain('TICKET_PAYMENTS_HELP')
    expect(form).toContain('TICKET_PAYMENTS_SQUARE_LABEL')
    expect(TICKET_PAYMENTS_HELP).toBe(
      'Do not choose Square for singles, speed dating, or matchmaking events.'
    )
    expect(TICKET_PAYMENTS_SQUARE_LABEL).toBe('Square (community events only)')
  })

  it('leaves Stripe tickets, sponsorships, and subscriptions on the Stripe webhook', () => {
    const stripeWebhook = readFileSync(
      resolve(process.cwd(), 'app/api/stripe/webhook/route.ts'),
      'utf8'
    )
    const sponsorship = readFileSync(
      resolve(process.cwd(), 'app/(club)/events/sponsorship-actions.ts'),
      'utf8'
    )
    expect(stripeWebhook).toContain("checkout_type === 'event_sponsorship'")
    expect(stripeWebhook).toContain("session.mode !== 'subscription'")
    expect(stripeWebhook).toContain('syncStripeSubscription')
    expect(stripeWebhook).not.toContain('square')
    expect(sponsorship).toContain('stripe')
    expect(readFileSync(resolve(process.cwd(), '.env.example'), 'utf8')).toContain(
      'SQUARE_EVENTS_ENABLED=false'
    )
  })

  it('gives each new member checkout its own key and never returns a completed URL', async () => {
    enableSquare()
    db.checkouts.push({
      id: CHECKOUT_ID,
      buyer_kind: 'member',
      user_id: USER_ID,
      event_id: EVENT_ID,
      expected_amount_cents: 2500,
      status: 'paid',
      checkout_url: 'https://square.link/u/completed',
      square_payment_link_id: LINK_ID,
      square_order_id: 'order_paid',
      idempotency_key: 'old-paid-key',
    })
    const { createMemberSquareEventCheckout } = await import(
      '@/lib/square/event-ticket-checkout'
    )
    const first = await createMemberSquareEventCheckout({
      eventId: EVENT_ID,
      userId: USER_ID,
      email: 'member@example.com',
    })
    expect(first).toMatchObject({ url: 'https://square.link/u/test' })
    expect(first).not.toMatchObject({ url: 'https://square.link/u/completed' })
    const firstKey = JSON.parse(String(squareFetch.mock.calls.find((call) => call[1]?.method === 'POST')?.[1]?.body))
      .idempotency_key
    expect(firstKey).not.toBe('old-paid-key')
    expect(firstKey).not.toBe(`member:${USER_ID}:${EVENT_ID}:2500`)

    db.checkouts = db.checkouts.map((row) =>
      row.status === 'pending' ? { ...row, status: 'needs_review' } : row
    )
    squareFetch.mockClear()
    squareFetch.mockImplementation(async (_url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'DELETE') {
        return { ok: true, status: 200, json: async () => ({ id: LINK_ID }) }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          payment_link: {
            id: 'plink_square_2',
            order_id: 'order_square_2',
            url: 'https://square.link/u/fresh',
          },
        }),
      }
    })
    const second = await createMemberSquareEventCheckout({
      eventId: EVENT_ID,
      userId: USER_ID,
      email: 'member@example.com',
    })
    expect(second).toMatchObject({ url: 'https://square.link/u/fresh' })
    const secondKey = JSON.parse(
      String(squareFetch.mock.calls.find((call) => call[1]?.method === 'POST')?.[1]?.body)
    ).idempotency_key
    expect(secondKey).not.toBe(firstKey)

    db.checkouts = []
    squareFetch.mockClear()
    squareFetch.mockImplementation(async (_url: string, init?: { method?: string }) => {
      if (init?.method === 'DELETE') {
        return { ok: true, status: 200, json: async () => ({ id: LINK_ID }) }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          payment_link: {
            id: LINK_ID,
            order_id: ORDER_ID,
            url: 'https://square.link/u/open',
          },
        }),
      }
    })
    const [left, right] = await Promise.all([
      createMemberSquareEventCheckout({
        eventId: EVENT_ID,
        userId: USER_ID,
        email: 'member@example.com',
      }),
      createMemberSquareEventCheckout({
        eventId: EVENT_ID,
        userId: USER_ID,
        email: 'member@example.com',
      }),
    ])
    for (const result of [left, right]) {
      if ('url' in result) {
        expect(result.url).toBe('https://square.link/u/open')
      } else {
        expect(result.error).toBe('Checkout is opening, please try again.')
      }
    }
    expect(
      [left, right].some(
        (result) => 'url' in result && result.url === 'https://square.link/u/open'
      )
    ).toBe(true)
    expect(db.checkouts.filter((row) => row.status === 'pending')).toHaveLength(1)
  })

  it('deactivates older member links after a fee change and reviews a superseded payment', async () => {
    enableSquare()
    db.checkouts.push({
      id: CHECKOUT_ID,
      square_order_id: ORDER_ID,
      square_payment_link_id: LINK_ID,
      buyer_kind: 'member',
      event_id: EVENT_ID,
      user_id: USER_ID,
      guest_registration_id: null,
      expected_amount_cents: 2500,
      currency: 'USD',
      location_id: LOCATION_ID,
      status: 'pending',
      checkout_url: 'https://square.link/u/old-fee',
      idempotency_key: 'old-fee-key',
      payment_link_deleted_at: null,
    })
    db.event.fee_cents = 3000
    const { createMemberSquareEventCheckout } = await import(
      '@/lib/square/event-ticket-checkout'
    )
    squareFetch.mockImplementation(async (_url: string, init?: { method?: string }) => {
      if (init?.method === 'DELETE') {
        return { ok: true, status: 200, json: async () => ({ id: LINK_ID }) }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          payment_link: {
            id: 'plink_square_fee',
            order_id: 'order_square_fee',
            url: 'https://square.link/u/new-fee',
          },
        }),
      }
    })
    const created = await createMemberSquareEventCheckout({
      eventId: EVENT_ID,
      userId: USER_ID,
      email: 'member@example.com',
    })
    expect(created).toMatchObject({ url: 'https://square.link/u/new-fee' })
    expect(db.checkouts[0]?.status).toBe('superseded')
    expect(
      squareFetch.mock.calls.some((call) => call[1]?.method === 'DELETE')
    ).toBe(true)

    const { applySquarePaymentWebhook, parseSquareWebhookEvent } = await import(
      '@/lib/square/event-ticket-webhook'
    )
    await applySquarePaymentWebhook(
      (await import('@/lib/supabase/admin')).createAdminClient() as never,
      parseSquareWebhookEvent(JSON.parse(paymentBody()))!
    )
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()
    expect(db.checkouts[0]?.status).toBe('needs_review')

    const actions = readFileSync(
      resolve(process.cwd(), 'app/(club)/events/actions.ts'),
      'utf8'
    )
    expect(actions).toContain('deactivatePendingSquareCheckouts')
    expect(actions).toContain('deactivateSquareCheckoutsAfterEventSave')
  })

  it('checks capacity after a guest hold expires even if status is still pending_payment', async () => {
    enableSquare()
    seatState.taken = 10
    db.event.attendance_max = 10
    const { applySquarePaymentWebhook, parseSquareWebhookEvent } = await import(
      '@/lib/square/event-ticket-webhook'
    )
    db.checkouts.push({
      id: CHECKOUT_ID,
      square_order_id: ORDER_ID,
      buyer_kind: 'guest',
      event_id: EVENT_ID,
      user_id: null,
      guest_registration_id: REGISTRATION_ID,
      expected_amount_cents: 2500,
      currency: 'USD',
      location_id: LOCATION_ID,
      status: 'pending',
    })
    db.guests.push({
      id: REGISTRATION_ID,
      status: 'pending_payment',
      event_id: EVENT_ID,
      expires_at: new Date(Date.now() - 60_000).toISOString(),
    })
    await applySquarePaymentWebhook(
      (await import('@/lib/supabase/admin')).createAdminClient() as never,
      parseSquareWebhookEvent(JSON.parse(paymentBody()))!
    )
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()
    expect(db.checkouts[0]?.status).toBe('needs_review')

    ticketMail.confirmEventAdmission.mockClear()
    db.checkouts[0]!.status = 'pending'
    db.guests[0] = {
      id: REGISTRATION_ID,
      status: 'pending_payment',
      event_id: EVENT_ID,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    }
    await applySquarePaymentWebhook(
      (await import('@/lib/supabase/admin')).createAdminClient() as never,
      parseSquareWebhookEvent(JSON.parse(paymentBody()))!
    )
    expect(ticketMail.confirmEventAdmission).toHaveBeenCalled()
  })

  it('does not fall back to Stripe when Square is enabled and provider lookup fails', async () => {
    enableSquare()
    const { startMemberEventTicketCheckout } = await import(
      '@/lib/square/event-ticket-checkout'
    )
    const { createEventFeeCheckoutSession } = await import(
      '@/lib/stripe/event-fee-checkout'
    )
    vi.mocked(createEventFeeCheckoutSession).mockClear()

    adminControl.available = false
    const missingAdmin = await startMemberEventTicketCheckout({
      supabase: {} as never,
      eventId: EVENT_ID,
      eventTitle: 'Community Picnic',
      feeCents: 2500,
      userId: USER_ID,
      email: 'member@example.com',
    })
    expect(missingAdmin).toEqual({ error: 'Could not start event fee checkout.' })
    expect(createEventFeeCheckoutSession).not.toHaveBeenCalled()

    adminControl.available = true
    db.eventLookupError = { message: 'connection failed' }
    const lookupFailed = await startMemberEventTicketCheckout({
      supabase: {} as never,
      eventId: EVENT_ID,
      eventTitle: 'Community Picnic',
      feeCents: 2500,
      userId: USER_ID,
      email: 'member@example.com',
    })
    expect(lookupFailed).toEqual({ error: 'Could not start event fee checkout.' })
    expect(createEventFeeCheckoutSession).not.toHaveBeenCalled()
  })

  it('still deletes outstanding Square links when the switch is off and retries failed deletes', async () => {
    enableSquare()
    process.env.SQUARE_EVENTS_ENABLED = 'false'
    db.checkouts.push({
      id: CHECKOUT_ID,
      buyer_kind: 'guest',
      event_id: EVENT_ID,
      guest_registration_id: REGISTRATION_ID,
      square_payment_link_id: LINK_ID,
      status: 'pending',
      expires_at: new Date(Date.now() - 60_000).toISOString(),
      payment_link_deleted_at: null,
    })
    db.guests.push({
      id: REGISTRATION_ID,
      status: 'pending_payment',
      event_id: EVENT_ID,
    })
    const { expireEndedSquareGuestHolds } = await import(
      '@/lib/square/guest-hold-expiry'
    )
    await expireEndedSquareGuestHolds(
      (await import('@/lib/supabase/admin')).createAdminClient() as never
    )
    expect(
      squareFetch.mock.calls.some((call) => call[1]?.method === 'DELETE')
    ).toBe(true)
    expect(db.checkouts[0]?.status).toBe('expired')

    db.checkouts[0] = {
      ...db.checkouts[0],
      status: 'pending',
      payment_link_deleted_at: null,
    }
    squareFetch.mockImplementation(async (_url: string, init?: { method?: string }) => {
      if (init?.method === 'DELETE') {
        return { ok: false, status: 500, json: async () => ({}) }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
    await expireEndedSquareGuestHolds(
      (await import('@/lib/supabase/admin')).createAdminClient() as never
    )
    expect(db.checkouts[0]?.status).toBe('pending')
  })

  it('keeps Square payment records when an event is deleted and still lists them for review', async () => {
    enableSquare()
    const sql = readFileSync(
      resolve(
        process.cwd(),
        'supabase/migrations/20261226220000_square_community_event_tickets.sql'
      ),
      'utf8'
    )
    expect(sql).toContain('references public.events (id) on delete set null')
    expect(sql).not.toContain('references public.events (id) on delete cascade')

    db.eventMissing = true
    db.checkouts.push({
      id: CHECKOUT_ID,
      square_order_id: ORDER_ID,
      buyer_kind: 'member',
      event_id: null,
      user_id: USER_ID,
      guest_registration_id: null,
      expected_amount_cents: 2500,
      currency: 'USD',
      location_id: LOCATION_ID,
      status: 'pending',
    })
    const { applySquarePaymentWebhook, parseSquareWebhookEvent } = await import(
      '@/lib/square/event-ticket-webhook'
    )
    await applySquarePaymentWebhook(
      (await import('@/lib/supabase/admin')).createAdminClient() as never,
      parseSquareWebhookEvent(JSON.parse(paymentBody()))!
    )
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()
    expect(db.checkouts[0]?.status).toBe('needs_review')

    const adminPage = readFileSync(
      resolve(process.cwd(), 'app/(club)/admin/events/page.tsx'),
      'utf8'
    )
    expect(adminPage).toContain("event?.title ?? 'Deleted event'")
  })

  it('claims a pending member row before calling Square and handles two simultaneous clicks', async () => {
    enableSquare()
    const { createMemberSquareEventCheckout, CHECKOUT_OPENING_MESSAGE } =
      await import('@/lib/square/event-ticket-checkout')
    const [left, right] = await Promise.all([
      createMemberSquareEventCheckout({
        eventId: EVENT_ID,
        userId: USER_ID,
        email: 'member@example.com',
      }),
      createMemberSquareEventCheckout({
        eventId: EVENT_ID,
        userId: USER_ID,
        email: 'member@example.com',
      }),
    ])
    const results = [left, right]
    expect(
      results.some((result) => 'url' in result && result.url === 'https://square.link/u/test')
    ).toBe(true)
    for (const result of results) {
      if ('url' in result) {
        expect(result.url).toBe('https://square.link/u/test')
      } else {
        expect(result.error).toBe(CHECKOUT_OPENING_MESSAGE)
      }
    }
    expect(db.checkouts.filter((row) => row.status === 'pending')).toHaveLength(1)
    expect(
      squareFetch.mock.calls.filter((call) => call[1]?.method === 'POST')
    ).toHaveLength(1)
    expect(db.checkouts[0]?.square_order_id).toBe(ORDER_ID)

    db.checkouts = [
      {
        id: CHECKOUT_ID,
        buyer_kind: 'member',
        user_id: USER_ID,
        event_id: EVENT_ID,
        expected_amount_cents: 2500,
        status: 'pending',
        checkout_url: null,
        created_at: new Date(Date.now() - 60_000).toISOString(),
        idempotency_key: 'stale-claim',
        square_order_id: null,
      },
    ]
    squareFetch.mockClear()
    const replaced = await createMemberSquareEventCheckout({
      eventId: EVENT_ID,
      userId: USER_ID,
      email: 'member@example.com',
    })
    expect(replaced).toMatchObject({ url: 'https://square.link/u/test' })
    expect(db.checkouts.some((row) => row.status === 'failed')).toBe(true)

    let releaseFetch: (() => void) | undefined
    const fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve
    })
    db.checkouts = []
    squareFetch.mockImplementation(async (_url: string, init?: { method?: string }) => {
      if (init?.method === 'DELETE') {
        return { ok: true, status: 200, json: async () => ({ id: LINK_ID }) }
      }
      await fetchGate
      return {
        ok: true,
        status: 200,
        json: async () => ({
          payment_link: {
            id: LINK_ID,
            order_id: ORDER_ID,
            url: 'https://square.link/u/late',
          },
        }),
      }
    })
    const slow = createMemberSquareEventCheckout({
      eventId: EVENT_ID,
      userId: USER_ID,
      email: 'member@example.com',
    })
    await vi.waitFor(() => {
      expect(db.checkouts.some((row) => row.status === 'pending')).toBe(true)
    })
    db.checkouts[0]!.status = 'failed'
    releaseFetch?.()
    await expect(slow).resolves.toEqual({
      error: 'Could not start event fee checkout.',
    })
    expect(
      squareFetch.mock.calls.some((call) => call[1]?.method === 'DELETE')
    ).toBe(true)
  })

  it('reuses a stored member checkout URL without looking the link up in Square', async () => {
    enableSquare()
    db.checkouts.push({
      id: CHECKOUT_ID,
      buyer_kind: 'member',
      user_id: USER_ID,
      event_id: EVENT_ID,
      expected_amount_cents: 2500,
      status: 'pending',
      checkout_url: 'https://square.link/u/stored',
      square_payment_link_id: LINK_ID,
      created_at: new Date().toISOString(),
    })
    const { createMemberSquareEventCheckout } = await import(
      '@/lib/square/event-ticket-checkout'
    )
    const result = await createMemberSquareEventCheckout({
      eventId: EVENT_ID,
      userId: USER_ID,
      email: 'member@example.com',
    })
    expect(result).toMatchObject({ url: 'https://square.link/u/stored' })
    expect(squareFetch).not.toHaveBeenCalled()
    const checkoutSource = readFileSync(
      resolve(process.cwd(), 'lib/square/event-ticket-checkout.ts'),
      'utf8'
    )
    expect(checkoutSource).not.toContain('retrieveSquarePaymentLink')
    expect(checkoutSource).not.toContain('existingOrder')
  })

  it('lets the webhook refuse a stale checkout and never overwrite superseded with paid', async () => {
    enableSquare()
    const { applySquarePaymentWebhook, parseSquareWebhookEvent } = await import(
      '@/lib/square/event-ticket-webhook'
    )
    const admin = (await import('@/lib/supabase/admin')).createAdminClient() as never
    db.checkouts.push({
      id: CHECKOUT_ID,
      square_order_id: ORDER_ID,
      buyer_kind: 'member',
      event_id: EVENT_ID,
      user_id: USER_ID,
      guest_registration_id: null,
      expected_amount_cents: 2500,
      currency: 'USD',
      location_id: LOCATION_ID,
      status: 'pending',
    })

    db.event.fee_cents = 3000
    await applySquarePaymentWebhook(
      admin,
      parseSquareWebhookEvent(JSON.parse(paymentBody()))!
    )
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()
    expect(db.checkouts[0]?.status).toBe('needs_review')

    db.event.fee_cents = 2500
    db.checkouts[0]!.status = 'superseded'
    await applySquarePaymentWebhook(
      admin,
      parseSquareWebhookEvent(JSON.parse(paymentBody()))!
    )
    expect(db.checkouts[0]?.status).toBe('needs_review')

    db.checkouts[0]!.status = 'paid'
    ticketMail.confirmEventAdmission.mockClear()
    await applySquarePaymentWebhook(
      admin,
      parseSquareWebhookEvent(JSON.parse(paymentBody()))!
    )
    expect(db.checkouts[0]?.status).toBe('paid')
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()

    db.checkouts[0]!.status = 'pending'
    db.event.payment_provider = 'stripe'
    await applySquarePaymentWebhook(
      admin,
      parseSquareWebhookEvent(JSON.parse(paymentBody()))!
    )
    expect(db.checkouts[0]?.status).toBe('needs_review')
    expect(ticketMail.confirmEventAdmission).not.toHaveBeenCalled()
  })

  it('deactivates Square checkouts immediately after the event fee, provider, or status is saved', () => {
    const actions = readFileSync(
      resolve(process.cwd(), 'app/(club)/events/actions.ts'),
      'utf8'
    )
    const expiry = readFileSync(
      resolve(process.cwd(), 'lib/square/guest-hold-expiry.ts'),
      'utf8'
    )
    const updateEvent = actions.slice(actions.indexOf('export async function updateEvent'))
    const saveIndex = updateEvent.indexOf('deactivateSquareCheckoutsAfterEventSave')
    const sponsorIndex = updateEvent.indexOf('replaceEventSponsors')
    expect(saveIndex).toBeGreaterThan(-1)
    expect(sponsorIndex).toBeGreaterThan(saveIndex)
    expect(actions).toContain('if (deactivated.error) return { error: deactivated.error }')
    expect(actions).toContain('Could not deactivate pending Square checkouts.')
    expect(expiry).toContain('Could not load pending Square checkouts.')
    expect(expiry).toContain('Could not deactivate a pending Square checkout.')
    const sql = readFileSync(
      resolve(
        process.cwd(),
        'supabase/migrations/20261226220000_square_community_event_tickets.sql'
      ),
      'utf8'
    )
    expect(sql).toContain('square_order_id text,')
    expect(sql).not.toContain('square_order_id text not null')
  })

  it('marks a checkout superseded before deleting its Square link', async () => {
    enableSquare()
    db.checkouts.push({
      id: CHECKOUT_ID,
      buyer_kind: 'member',
      user_id: USER_ID,
      event_id: EVENT_ID,
      status: 'pending',
      square_payment_link_id: LINK_ID,
      checkout_url: 'https://square.link/u/existing',
      payment_link_deleted_at: null,
    })
    squareFetch.mockImplementation(async (_url: string, init?: { method?: string }) => {
      if (init?.method === 'DELETE') {
        expect(db.checkouts[0]?.status).toBe('superseded')
        return { ok: false, status: 500, json: async () => ({}) }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
    const { deactivatePendingSquareCheckouts } = await import(
      '@/lib/square/guest-hold-expiry'
    )
    const admin = (await import('@/lib/supabase/admin')).createAdminClient() as never
    await expect(
      deactivatePendingSquareCheckouts(admin, { eventId: EVENT_ID })
    ).resolves.toEqual({})
    expect(db.checkouts[0]?.status).toBe('superseded')
    expect(db.checkouts[0]?.payment_link_deleted_at).toBeNull()

    db.checkouts[0]!.status = 'pending'
    db.checkoutUpdateError = { message: 'update failed' }
    squareFetch.mockClear()
    await expect(
      deactivatePendingSquareCheckouts(admin, { eventId: EVENT_ID })
    ).resolves.toEqual({
      error: 'Could not deactivate a pending Square checkout.',
    })
    expect(db.checkouts[0]?.status).toBe('pending')
    expect(squareFetch).not.toHaveBeenCalled()
  })

  it('treats a missing Square checkout table as nothing to deactivate', async () => {
    enableSquare()
    const { deactivatePendingSquareCheckouts } = await import(
      '@/lib/square/guest-hold-expiry'
    )
    const admin = (await import('@/lib/supabase/admin')).createAdminClient() as never

    db.checkoutQueryError = {
      code: 'PGRST205',
      message:
        "Could not find the table 'public.square_event_checkouts' in the schema cache",
    }
    await expect(
      deactivatePendingSquareCheckouts(admin, { eventId: EVENT_ID })
    ).resolves.toEqual({})

    db.checkoutQueryError = { message: 'connection failed' }
    await expect(
      deactivatePendingSquareCheckouts(admin, { eventId: EVENT_ID })
    ).resolves.toEqual({
      error: 'Could not load pending Square checkouts.',
    })
  })
})
