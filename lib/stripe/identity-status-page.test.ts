import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  emailConfirmedAt: null as string | null,
  syncEmail: vi.fn(async () => undefined),
  capture: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({
  default: ({ children }: { children?: ReactNode }) => children ?? null,
}))
vi.mock('next/navigation', () => ({
  redirect: () => {
    throw new Error('redirect')
  },
}))
vi.mock('@/components/application/application-status-panel', () => ({
  default: () => createElement('section', null, 'Application status'),
}))
vi.mock('@/lib/viewer', () => ({
  getViewer: async () => ({
    userId: 'applicant-1',
    email: 'applicant@example.com',
    authPhone: null,
    applicationStatus: 'submitted',
    profile: {
      identity_verification_status: 'processing',
      identity_verification_session_id: 'vs_current',
      approval_gates: {},
      application_submitted_at: null,
      verified_at: null,
      admin_review_notes: null,
      identity_verified_at: null,
      identity_verification_last_error: null,
      verified_phone_e164: null,
    },
  }),
}))
vi.mock('@/lib/load-profile', () => ({
  loadProfileForUser: async () => ({
    profile: {
      identity_verification_status: 'processing',
      approval_gates: {},
      application_submitted_at: null,
      verified_at: null,
      admin_review_notes: null,
      identity_verified_at: null,
      identity_verification_last_error: null,
      verified_phone_e164: null,
    },
    schemaReady: true,
  }),
}))
vi.mock('@/lib/approval-gate-sync', () => ({
  syncEmailApprovalGateForUser: (...args: unknown[]) => state.syncEmail(...args),
}))
vi.mock('@/lib/capture-error', () => ({
  captureOperationalError: (...args: unknown[]) => state.capture(...args),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table !== 'profiles') {
        const empty = {
          eq: () => empty,
          is: () => empty,
          maybeSingle: async () => ({ data: null, error: null }),
        }
        return { select: () => empty }
      }
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                identity_verification_status: 'processing',
                identity_verification_session_id: 'vs_current',
                identity_verification_provider: 'stripe',
              },
              error: null,
            }),
          }),
        }),
      }
    },
  }),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: 'applicant-1',
            email: 'applicant@example.com',
            email_confirmed_at: state.emailConfirmedAt,
          },
        },
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              identity_verification_status: 'processing',
              identity_verification_session_id: 'vs_current',
            },
            error: null,
          }),
        }),
      }),
    }),
  }),
}))
vi.mock('@/lib/stripe/config', () => ({
  getStripe: () => ({
    identity: {
      verificationSessions: {
        retrieve: async () => {
          throw new Error('stripe retrieve failed for vs_secret_session')
        },
      },
    },
  }),
  appBaseUrl: () => 'http://localhost:3000',
  isStripeIdentityConfigured: () => true,
}))

import ApplicationStatusPage from '@/app/(club)/application/status/page'

describe('application status page reconciliation', () => {
  beforeEach(() => {
    state.emailConfirmedAt = null
    state.syncEmail.mockReset()
    state.syncEmail.mockResolvedValue(undefined)
    state.capture.mockReset()
  })

  it('still renders when identity reconciliation fails', async () => {
    const page = await ApplicationStatusPage({
      searchParams: Promise.resolve({ identity: 'return' }),
    })
    const html = renderToStaticMarkup(page)

    expect(html).toContain('Application status')
    expect(html).not.toContain('vs_secret_session')
    expect(html).not.toContain('stripe retrieve failed')
  })

  it('still renders when the email gate sync throws', async () => {
    state.emailConfirmedAt = '2026-12-18T00:00:00.000Z'
    state.syncEmail.mockRejectedValue(new Error('gate sync failed for applicant@example.com'))

    const page = await ApplicationStatusPage({
      searchParams: Promise.resolve({}),
    })
    const html = renderToStaticMarkup(page)

    expect(html).toContain('Application status')
    expect(html).not.toContain('applicant@example.com')
    expect(html).not.toContain('gate sync failed')
    expect(state.capture).toHaveBeenCalledWith(
      'email_approval_gate_sync',
      'sync_failed'
    )
  })
})
