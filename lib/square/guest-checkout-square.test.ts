import { beforeEach, describe, expect, it, vi } from 'vitest'

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const REGISTRATION_ID = '22222222-2222-4222-8222-222222222222'

const state = vi.hoisted(() => ({
  released: false,
  stripeCreate: vi.fn(),
  squareCreate: vi.fn(),
}))

vi.mock('@/lib/stripe/config', () => ({
  getStripe: () => ({
    checkout: { sessions: { create: (...args: unknown[]) => state.stripeCreate(...args) } },
  }),
  isStripeConfigured: () => true,
}))

vi.mock('@/lib/square/config', () => ({
  shouldUseSquareEventCheckout: () => true,
}))

vi.mock('@/lib/square/event-ticket-checkout', () => ({
  createGuestSquareEventCheckout: (...args: unknown[]) => state.squareCreate(...args),
}))

vi.mock('@/lib/square/guest-hold-expiry', () => ({
  expireEndedSquareGuestHolds: async () => {},
  releaseSquareGuestCheckout: async () => {
    state.released = true
  },
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from(table: string) {
      if (table === 'events') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: EVENT_ID,
                  title: 'Community Picnic',
                  rsvp_question_required: false,
                  payment_provider: 'square',
                },
                error: null,
              }),
            }),
          }),
        }
      }
      if (table === 'guest_event_registrations') {
        return {
          update: () => ({
            eq: () => ({
              eq: async () => ({ error: null }),
            }),
          }),
        }
      }
      throw new Error(`unexpected table ${table}`)
    },
    rpc: async () => ({
      data: { code: 'ok', id: REGISTRATION_ID, amount_cents: 2500 },
      error: null,
    }),
  }),
}))

describe('guest Square checkout failure', () => {
  beforeEach(() => {
    state.released = false
    state.stripeCreate.mockReset()
    state.squareCreate.mockReset()
  })

  it('releases the guest hold and does not start Stripe when Square checkout fails', async () => {
    state.squareCreate.mockResolvedValue({ error: 'error' })
    const { startGuestEventCheckout } = await import('@/lib/guest-event-checkout')
    const result = await startGuestEventCheckout({
      eventId: EVENT_ID,
      fullName: 'Guest Name',
      email: 'guest@example.com',
    })
    expect(result).toEqual({ error: 'error' })
    expect(state.released).toBe(true)
    expect(state.stripeCreate).not.toHaveBeenCalled()
  })

  it('returns the Square payment link for a guest ticket', async () => {
    state.squareCreate.mockResolvedValue({ url: 'https://square.link/u/guest' })
    const { startGuestEventCheckout } = await import('@/lib/guest-event-checkout')
    const result = await startGuestEventCheckout({
      eventId: EVENT_ID,
      fullName: 'Guest Name',
      email: 'guest@example.com',
    })
    expect(result).toEqual({ url: 'https://square.link/u/guest' })
    expect(state.stripeCreate).not.toHaveBeenCalled()
  })
})
