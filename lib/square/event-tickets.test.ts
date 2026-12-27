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

const db = vi.hoisted(() => {
  const state = {
    event: {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Community Picnic',
      fee_cents: 2500,
      payment_provider: 'square',
      attendance_max: 10 as number | null,
      rsvp_question_required: false,
    },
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

function matches(row: Record<string, unknown>, filters: [string, unknown][]) {
  return filters.every(([column, value]) => row[column] === value)
}

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from(table: string) {
      const filters: [string, unknown][] = []
      const api: Record<string, unknown> = {}
      const rowsFor = () => {
        if (table === 'events') return [db.event]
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
        if (table === 'square_event_checkouts') {
          const row = {
            id: CHECKOUT_ID,
            status: 'pending',
            ...payload,
          }
          db.checkouts.push(row)
        }
        if (table === 'event_attendees') db.attendees.push(payload)
        if (table === 'square_webhook_events') {
          db.processed.add(String(payload.event_id))
        }
        return {
          select: () => ({
            maybeSingle: async () => ({
              data: { id: CHECKOUT_ID, user_id: payload.user_id },
              error: null,
            }),
          }),
          then: (resolve: (value: { error: null }) => unknown) =>
            resolve({ error: null }),
        }
      }
      api.update = (payload: Record<string, unknown>) => {
        db.updates.push({ table, payload })
        const updateChain: Record<string, unknown> = {}
        updateChain.eq = (column: string, value: unknown) => {
          filters.push([column, value])
          return updateChain
        }
        updateChain.in = () => updateChain
        updateChain.select = () => ({
          then: undefined,
        })
        updateChain.then = (
          resolve: (value: { error: null; count: number; data: unknown[] }) => unknown
        ) => {
          for (const row of rowsFor()) {
            if (matches(row, filters)) Object.assign(row, payload)
          }
          return resolve({
            error: null,
            count: 1,
            data: rowsFor().filter((row) => matches(row, filters)),
          })
        }
        return updateChain
      }
      api.eq = (column: string, value: unknown) => {
        filters.push([column, value])
        return api
      }
      api.lte = () => api
      api.order = () => api
      api.limit = () => api
      api.in = () => api
      api.maybeSingle = async () => ({
        data: rowsFor().find((row) => matches(row, filters)) ?? null,
        error: null,
      })
      api.then = (
        resolve: (value: { data: Record<string, unknown>[]; error: null }) => unknown
      ) =>
        resolve({
          data: rowsFor().filter((row) => matches(row, filters)),
          error: null,
        })
      return api
    },
  }),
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
    db.event.payment_provider = 'square'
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
    squareFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        payment_link: {
          id: LINK_ID,
          order_id: ORDER_ID,
          url: 'https://square.link/u/test',
        },
      }),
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
})
