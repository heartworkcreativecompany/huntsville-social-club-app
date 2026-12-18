import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined }),
}))

const state = vi.hoisted(() => ({
  configured: true,
  start: vi.fn(),
  createClient: vi.fn(),
  admin: { id: 'service-role' },
}))

vi.mock('@/lib/stripe/config', () => ({
  isStripeIdentityConfigured: () => state.configured,
}))

vi.mock('@/lib/stripe/identity', () => ({
  startMemberIdentityVerification: (...args: unknown[]) => state.start(...args),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => state.createClient(),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => state.admin,
}))

import ApplicantVerificationProgress from '@/components/application/applicant-verification-progress'
import IdentityVerificationCard from '@/components/profile/identity-verification-card'
import { POST } from '@/app/api/stripe/identity/session/route'
import { accountIdentityVerificationCard } from '@/lib/account-identity-verification'
import { emptyApprovalGates } from '@/lib/membership-systems'
import {
  IDENTITY_UNAVAILABLE_NOTICE,
  showIdentityReturnConfirmingNotice,
} from '@/lib/identity/unavailable-notice'
import { isStripeIdentityEnabled } from '@/lib/stripe/identity-availability'

const ORIGINAL = process.env.STRIPE_IDENTITY_ENABLED
const DIDIT_ENV = [
  'DIDIT_IDENTITY_ENABLED',
  'DIDIT_API_KEY',
  'DIDIT_WORKFLOW_ID',
  'DIDIT_WEBHOOK_SECRET',
] as const
const ORIGINAL_DIDIT = Object.fromEntries(
  DIDIT_ENV.map((name) => [name, process.env[name]])
)

afterEach(() => {
  state.configured = true
  state.start.mockReset()
  state.createClient.mockReset()
  if (ORIGINAL === undefined) delete process.env.STRIPE_IDENTITY_ENABLED
  else process.env.STRIPE_IDENTITY_ENABLED = ORIGINAL
  for (const name of DIDIT_ENV) {
    const value = ORIGINAL_DIDIT[name]
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

function signedInClient() {
  return {
    auth: {
      getUser: async () => ({
        data: { user: { id: 'user-1', email: 'member@example.com' } },
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              application_status: 'submitted',
              identity_verification_status: 'not_started',
              identity_verification_session_id: null,
            },
          }),
        }),
      }),
    }),
  }
}

function cardHtml(input: {
  accepted: 'verified' | 'unverified'
  stripeStatus: string
  onlineIdentityProvider?: 'didit' | 'stripe' | null
  showIdentityReturnNotice?: boolean
}) {
  const card = accountIdentityVerificationCard({
    accepted: input.accepted,
    stripeStatus: input.stripeStatus,
  })
  return renderToStaticMarkup(
    createElement(IdentityVerificationCard, {
      card,
      onlineIdentityProvider: input.onlineIdentityProvider,
      showIdentityReturnNotice: input.showIdentityReturnNotice,
    })
  )
}

function applicantHtml(input: {
  identityVerificationStatus: string
  onlineIdentityProvider?: 'didit' | 'stripe' | null
  inPersonIdentityVerified?: boolean
  identityVerifiedAt?: string
  showIdentityReturnNotice?: boolean
}) {
  return renderToStaticMarkup(
    createElement(ApplicantVerificationProgress, {
      gates: emptyApprovalGates(),
      emailConfirmed: true,
      identityVerificationStatus: input.identityVerificationStatus,
      onlineIdentityProvider: input.onlineIdentityProvider,
      inPersonIdentityVerified: input.inPersonIdentityVerified,
      identityVerifiedAt: input.identityVerifiedAt,
      showIdentityReturnNotice: input.showIdentityReturnNotice,
    })
  )
}

describe('STRIPE_IDENTITY_ENABLED', () => {
  it('is off unless the value is exactly true', () => {
    delete process.env.STRIPE_IDENTITY_ENABLED
    expect(isStripeIdentityEnabled()).toBe(false)

    for (const value of ['', 'false', 'FALSE', 'TRUE', '1', ' true ', 'yes']) {
      process.env.STRIPE_IDENTITY_ENABLED = value
      expect(isStripeIdentityEnabled()).toBe(false)
    }

    process.env.STRIPE_IDENTITY_ENABLED = 'true'
    expect(isStripeIdentityEnabled()).toBe(true)
  })

  it('does not assign the flag in the example env or Vercel config', () => {
    const activeExample = readFileSync('.env.example', 'utf8')
      .split('\n')
      .filter(
        (line) =>
          !line.trim().startsWith('#') && line.includes('STRIPE_IDENTITY_ENABLED')
      )
    expect(activeExample).toEqual([])
    expect(readFileSync('vercel.json', 'utf8')).not.toContain(
      'STRIPE_IDENTITY_ENABLED'
    )
    const vercel = readFileSync('vercel.json', 'utf8')
    for (const name of [
      'DIDIT_API_KEY',
      'DIDIT_WORKFLOW_ID',
      'DIDIT_WEBHOOK_SECRET',
      'DIDIT_IDENTITY_ENABLED',
    ]) {
      const activeExample = readFileSync('.env.example', 'utf8')
        .split('\n')
        .filter((line) => !line.trim().startsWith('#') && line.includes(name))
      expect(activeExample).toEqual([])
      expect(vercel).not.toContain(name)
    }
  })
})

describe('identity surfaces when Stripe Identity is off', () => {
  it('replaces the profile Verify my identity button with the in-person notice', () => {
    const html = cardHtml({ accepted: 'unverified', stripeStatus: 'not_started' })
    expect(html).toContain(IDENTITY_UNAVAILABLE_NOTICE)
    expect(html).not.toContain('Verify my identity')
    expect(html).not.toContain('data-creates-session="true"')
  })

  it('hides retry on the profile card and keeps an already verified member unchanged', () => {
    const retry = cardHtml({
      accepted: 'unverified',
      stripeStatus: 'requires_input',
    })
    expect(retry).toContain(IDENTITY_UNAVAILABLE_NOTICE)
    expect(retry).not.toContain('>Retry verification<')
    expect(retry).toContain('Retry verification to continue.')

    const verified = cardHtml({ accepted: 'verified', stripeStatus: 'verified' })
    expect(verified).toContain('Identity verified')
    expect(verified).not.toContain(IDENTITY_UNAVAILABLE_NOTICE)
    expect(verified).not.toContain('Verify my identity')
  })

  it('replaces applicant session buttons with the notice and leaves phone verification', () => {
    const start = applicantHtml({ identityVerificationStatus: 'not_started' })
    expect(start).toContain(IDENTITY_UNAVAILABLE_NOTICE)
    expect(start).not.toContain('>Start verification<')
    expect(start).toContain('>Refresh status<')
    expect(start).toContain('>Start phone verification<')

    const retry = applicantHtml({ identityVerificationStatus: 'requires_input' })
    expect(retry).toContain(IDENTITY_UNAVAILABLE_NOTICE)
    expect(retry).not.toContain('>Retry verification<')

    const pending = applicantHtml({ identityVerificationStatus: 'processing' })
    expect(pending).toContain(IDENTITY_UNAVAILABLE_NOTICE)
    expect(pending).not.toContain('>Continue verification<')
    expect(pending).toContain('>Refresh status<')
  })

  it('keeps an in-person verified applicant on the verified state', () => {
    const html = applicantHtml({
      identityVerificationStatus: 'not_started',
      inPersonIdentityVerified: true,
      identityVerifiedAt: '2026-10-28T15:00:00.000Z',
    })
    expect(html).toContain('Verified')
    expect(html).not.toContain(IDENTITY_UNAVAILABLE_NOTICE)
    expect(html).not.toContain('>Start verification<')
  })

  it('returns 503 from the session route without creating a Stripe session', async () => {
    delete process.env.STRIPE_IDENTITY_ENABLED
    state.createClient.mockRejectedValue(new Error('should not load the member'))
    state.start.mockRejectedValue(new Error('should not create a session'))

    const response = await POST()
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({
      error: IDENTITY_UNAVAILABLE_NOTICE,
    })
    expect(state.createClient).not.toHaveBeenCalled()
    expect(state.start).not.toHaveBeenCalled()
  })

  it('returns 503 when Didit is the online provider and does not start Stripe', async () => {
    process.env.STRIPE_IDENTITY_ENABLED = 'true'
    process.env.DIDIT_IDENTITY_ENABLED = 'true'
    process.env.DIDIT_API_KEY = 'didit-key'
    process.env.DIDIT_WORKFLOW_ID = 'wf-1'
    process.env.DIDIT_WEBHOOK_SECRET = 'whsec'
    state.createClient.mockRejectedValue(new Error('should not load the member'))
    state.start.mockRejectedValue(new Error('should not create a session'))

    const response = await POST()
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({
      error: IDENTITY_UNAVAILABLE_NOTICE,
    })
    expect(state.createClient).not.toHaveBeenCalled()
    expect(state.start).not.toHaveBeenCalled()
  })
})

describe('identity surfaces when Stripe Identity is on', () => {
  it('keeps the profile and applicant session buttons', () => {
    process.env.STRIPE_IDENTITY_ENABLED = 'true'
    const profile = cardHtml({
      accepted: 'unverified',
      stripeStatus: 'not_started',
      onlineIdentityProvider: 'stripe',
    })
    expect(profile).toContain('Verify my identity')
    expect(profile).toContain('data-identity-provider="stripe"')
    expect(profile).toContain('data-creates-session="true"')
    expect(profile).not.toContain(IDENTITY_UNAVAILABLE_NOTICE)

    const applicant = applicantHtml({
      identityVerificationStatus: 'not_started',
      onlineIdentityProvider: 'stripe',
    })
    expect(applicant).toContain('>Start verification<')
    expect(applicant).toContain('data-identity-provider="stripe"')
    expect(applicant).toContain('>Refresh status<')
    expect(applicant).not.toContain(IDENTITY_UNAVAILABLE_NOTICE)
  })

  it('creates a session from the route and still reports missing Stripe config', async () => {
    process.env.STRIPE_IDENTITY_ENABLED = 'true'
    state.createClient.mockResolvedValue(signedInClient())
    state.start.mockResolvedValue({
      ok: true,
      sessionId: 'vs_123',
      url: 'https://verify.stripe.com/start/vs_123',
      status: 'requires_input',
    })

    const started = await POST()
    expect(started.status).toBe(200)
    await expect(started.json()).resolves.toMatchObject({
      sessionId: 'vs_123',
      url: 'https://verify.stripe.com/start/vs_123',
    })
    expect(state.start).toHaveBeenCalledOnce()
    expect(state.start).toHaveBeenCalledWith(
      expect.objectContaining({
        supabase: state.admin,
        userId: 'user-1',
      })
    )

    state.start.mockClear()
    state.configured = false
    const unconfigured = await POST()
    expect(unconfigured.status).toBe(503)
    await expect(unconfigured.json()).resolves.toEqual({
      error:
        'Identity verification is not configured. Set STRIPE_SECRET_KEY and NEXT_PUBLIC_APP_URL.',
    })
    expect(state.start).not.toHaveBeenCalled()
  })

  it('wires the flag from the server pages and leaves in-person admin and messaging alone', () => {
    const profile = readFileSync('app/(club)/profile/page.tsx', 'utf8')
    const status = readFileSync('app/(club)/application/status/page.tsx', 'utf8')
    const panel = readFileSync(
      'components/application/application-status-panel.tsx',
      'utf8'
    )
    const route = readFileSync('app/api/stripe/identity/session/route.ts', 'utf8')
    const admin = readFileSync(
      'components/admin/admin-in-person-identity-verification.tsx',
      'utf8'
    )
    const messaging = readFileSync('lib/require-messaging.ts', 'utf8')

    expect(profile).toContain('onlineIdentityProvider={onlineIdentityProvider()}')
    expect(profile).toContain('showIdentityReturnConfirmingNotice')
    expect(profile).toContain('accepted: identityStatus')
    expect(status).toContain("params.identity === 'return'")
    expect(status).toContain('showIdentityReturnConfirmingNotice')
    expect(status).toContain("accepted: inPersonIdentity ? 'verified' : 'unverified'")
    expect(status).toContain('onlineIdentityProvider={onlineIdentityProvider()}')
    expect(panel).toContain('onlineIdentityProvider={onlineIdentityProvider}')
    expect(route.indexOf("onlineIdentityProvider() !== 'stripe'")).toBeLessThan(
      route.indexOf('startMemberIdentityVerification(')
    )
    expect(route.indexOf('if (!isStripeIdentityEnabled())')).toBeLessThan(
      route.indexOf('startMemberIdentityVerification(')
    )
    expect(admin).toContain('approveInPersonIdentityVerification')
    expect(admin).not.toContain('isStripeIdentityEnabled')
    expect(messaging).toContain('IDENTITY_REQUIRED_BEFORE_MESSAGING')
    expect(messaging).not.toContain('STRIPE_IDENTITY_ENABLED')
    expect(messaging).not.toContain('DIDIT_IDENTITY_ENABLED')
  })

  it('shows the Didit button and confirming return copy', () => {
    const profile = cardHtml({
      accepted: 'unverified',
      stripeStatus: 'not_started',
      onlineIdentityProvider: 'didit',
      showIdentityReturnNotice: true,
    })
    expect(profile).toContain('Verify my identity')
    expect(profile).toContain('data-identity-provider="didit"')
    expect(profile).toContain('Thanks.')
    expect(profile).toContain('confirming your verification. This usually takes a minute.')
    expect(profile).not.toContain(IDENTITY_UNAVAILABLE_NOTICE)
    expect(readFileSync('components/profile/identity-verification-card.tsx', 'utf8')).toContain(
      "'/api/identity/session'"
    )

    const applicant = applicantHtml({
      identityVerificationStatus: 'not_started',
      onlineIdentityProvider: 'didit',
      showIdentityReturnNotice: true,
    })
    expect(applicant).toContain('>Start verification<')
    expect(applicant).toContain('Thanks.')
    expect(applicant).toContain('confirming your verification. This usually takes a minute.')
    expect(applicant).toContain('data-identity-provider="didit"')
    expect(applicant).toContain('our secure verification partner, Didit')
    expect(applicant).not.toContain(IDENTITY_UNAVAILABLE_NOTICE)
    expect(applicant).not.toContain('Stripe')
  })

  it('hides the confirming notice once verification is verified, needs input, or canceled', () => {
    const profilePage = readFileSync('app/(club)/profile/page.tsx', 'utf8')
    const statusPage = readFileSync('app/(club)/application/status/page.tsx', 'utf8')
    expect(profilePage).toContain('showIdentityReturnConfirmingNotice')
    expect(statusPage).toContain('showIdentityReturnConfirmingNotice')

    for (const identity of ['return', 'returned'] as const) {
      expect(
        showIdentityReturnConfirmingNotice({
          identity,
          status: 'pending',
          accepted: 'unverified',
        })
      ).toBe(true)
      expect(
        showIdentityReturnConfirmingNotice({
          identity,
          status: 'processing',
          accepted: 'unverified',
        })
      ).toBe(true)
      expect(
        showIdentityReturnConfirmingNotice({
          identity,
          status: 'pending',
          accepted: 'verified',
        })
      ).toBe(false)
      expect(
        showIdentityReturnConfirmingNotice({
          identity,
          status: 'processing',
          accepted: 'verified',
        })
      ).toBe(false)
      for (const status of ['verified', 'requires_input', 'canceled', 'not_started'] as const) {
        expect(showIdentityReturnConfirmingNotice({ identity, status })).toBe(false)
      }
    }

    const profileNotice = cardHtml({
      accepted: 'verified',
      stripeStatus: 'pending',
      onlineIdentityProvider: 'didit',
      showIdentityReturnNotice: showIdentityReturnConfirmingNotice({
        identity: 'returned',
        status: 'pending',
        accepted: 'verified',
      }),
    })
    expect(profileNotice).not.toContain('Thanks.')
    expect(profileNotice).toContain('Identity verified')

    const applicantNotice = applicantHtml({
      identityVerificationStatus: 'pending',
      inPersonIdentityVerified: true,
      onlineIdentityProvider: 'didit',
      showIdentityReturnNotice: showIdentityReturnConfirmingNotice({
        identity: 'return',
        status: 'pending',
        accepted: 'verified',
      }),
    })
    expect(applicantNotice).not.toContain('Thanks.')
    expect(applicantNotice).toContain('Verified')

    const finals = [
      { status: 'verified', accepted: 'verified' as const, profileLabel: 'Identity verified', applicantLabel: 'Verified' },
      { status: 'requires_input', accepted: 'unverified' as const, profileLabel: 'Needs retry', applicantLabel: 'Needs retry' },
      { status: 'canceled', accepted: 'unverified' as const, profileLabel: 'Canceled', applicantLabel: 'Canceled' },
    ]
    for (const finalStatus of finals) {
      const profileHtml = cardHtml({
        accepted: finalStatus.accepted,
        stripeStatus: finalStatus.status,
        onlineIdentityProvider: 'didit',
        showIdentityReturnNotice: showIdentityReturnConfirmingNotice({
          identity: 'returned',
          status: finalStatus.status,
        }),
      })
      expect(profileHtml).not.toContain('Thanks.')
      expect(profileHtml).toContain(finalStatus.profileLabel)

      const applicant = applicantHtml({
        identityVerificationStatus: finalStatus.status,
        onlineIdentityProvider: 'didit',
        showIdentityReturnNotice: showIdentityReturnConfirmingNotice({
          identity: 'return',
          status: finalStatus.status,
        }),
      })
      expect(applicant).not.toContain('Thanks.')
      expect(applicant).toContain(finalStatus.applicantLabel)
    }
  })
})
