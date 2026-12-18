import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const state = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  createDidit: vi.fn(),
  markPending: vi.fn(),
  lookupInPerson: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => state.createClient(),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => state.createAdminClient(),
}))

vi.mock('@/lib/identity/didit-session', () => ({
  createDiditVerificationSession: (...args: unknown[]) => state.createDidit(...args),
}))

vi.mock('@/lib/stripe/identity', () => ({
  markIdentitySessionPending: (...args: unknown[]) => state.markPending(...args),
}))

vi.mock('@/lib/identity-verification-access', () => ({
  lookupActiveInPersonIdentity: (...args: unknown[]) => state.lookupInPerson(...args),
}))

vi.mock('@/lib/site', () => ({
  appOrigin: () => 'https://members.huntsvillesocialclub.com',
}))

import { POST } from '@/app/api/identity/session/route'
import { IDENTITY_UNAVAILABLE_NOTICE } from '@/lib/identity/unavailable-notice'

const ENV_NAMES = [
  'DIDIT_IDENTITY_ENABLED',
  'DIDIT_API_KEY',
  'DIDIT_WORKFLOW_ID',
  'DIDIT_WEBHOOK_SECRET',
  'STRIPE_IDENTITY_ENABLED',
] as const

const ORIGINAL = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]))

afterEach(() => {
  state.createClient.mockReset()
  state.createAdminClient.mockReset()
  state.createDidit.mockReset()
  state.markPending.mockReset()
  state.lookupInPerson.mockReset()
  for (const name of ENV_NAMES) {
    const value = ORIGINAL[name]
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

function enableDidit() {
  process.env.DIDIT_IDENTITY_ENABLED = 'true'
  process.env.DIDIT_API_KEY = 'super-secret-key'
  process.env.DIDIT_WORKFLOW_ID = 'wf-1'
  process.env.DIDIT_WEBHOOK_SECRET = 'whsec'
  delete process.env.STRIPE_IDENTITY_ENABLED
}

function signedInClient(applicationStatus = 'submitted') {
  const update = vi.fn()
  return {
    update,
    auth: {
      getUser: async () => ({ data: { user: { id: 'user-1' } } }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              application_status: applicationStatus,
              identity_verification_status: 'not_started',
              identity_verification_session_id: null,
              identity_verification_provider: null,
            },
          }),
        }),
      }),
      update,
    }),
  }
}

describe('POST /api/identity/session', () => {
  it('returns 503 before auth when Didit is not the provider', async () => {
    delete process.env.DIDIT_IDENTITY_ENABLED
    process.env.STRIPE_IDENTITY_ENABLED = 'true'
    state.createClient.mockRejectedValue(new Error('should not load the member'))

    const response = await POST()
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({
      error: IDENTITY_UNAVAILABLE_NOTICE,
    })
    expect(state.createClient).not.toHaveBeenCalled()
    expect(state.createDidit).not.toHaveBeenCalled()
  })

  it('returns 401 for a signed-out request', async () => {
    enableDidit()
    state.createClient.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: null } }) },
    })

    const response = await POST()
    expect(response.status).toBe(401)
    expect(state.createDidit).not.toHaveBeenCalled()
    expect(state.markPending).not.toHaveBeenCalled()
  })

  it('saves the Didit session id and provider', async () => {
    enableDidit()
    const member = signedInClient()
    const admin = { from: () => ({}) }
    state.createClient.mockResolvedValue(member)
    state.createAdminClient.mockReturnValue(admin)
    state.lookupInPerson.mockResolvedValue({ ok: true, record: null })
    state.createDidit.mockResolvedValue({
      ok: true,
      sessionId: 'sess-1',
      url: 'https://verify.didit.me/session/sess-1',
    })
    state.markPending.mockResolvedValue({ ok: true })

    const response = await POST()
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      url: 'https://verify.didit.me/session/sess-1',
    })
    expect(state.createDidit).toHaveBeenCalledWith({
      profileId: 'user-1',
      callbackUrl:
        'https://members.huntsvillesocialclub.com/application/status?identity=returned',
    })
    expect(state.markPending).toHaveBeenCalledWith(
      admin,
      'user-1',
      'sess-1',
      null,
      'didit'
    )
    expect(member.update).not.toHaveBeenCalled()
  })

  it('returns a generic 502 when Didit fails and does not leak the key or body', async () => {
    enableDidit()
    state.createClient.mockResolvedValue(signedInClient())
    state.createAdminClient.mockReturnValue({ from: () => ({}) })
    state.lookupInPerson.mockResolvedValue({ ok: true, record: null })
    state.createDidit.mockResolvedValue({ ok: false, code: 'http_500' })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const response = await POST()
    expect(response.status).toBe(502)
    const body = await response.json()
    expect(body).toEqual({
      error: 'Could not start identity verification. Please try again.',
    })
    expect(JSON.stringify(body)).not.toContain('super-secret-key')
    expect(JSON.stringify(body)).not.toContain('http_500')
    expect(JSON.stringify(body)).not.toContain('passport')
    const logged = error.mock.calls.flat().map(String).join(' ')
    expect(logged).toContain('http_500')
    expect(logged).not.toContain('super-secret-key')
    expect(state.markPending).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it('sends approved members back to profile and everyone else to application status', async () => {
    enableDidit()
    state.createAdminClient.mockReturnValue({ from: () => ({}) })
    state.lookupInPerson.mockResolvedValue({ ok: true, record: null })
    state.createDidit.mockResolvedValue({
      ok: true,
      sessionId: 'sess-approved',
      url: 'https://verify.didit.me/session/sess-approved',
    })
    state.markPending.mockResolvedValue({ ok: true })
    state.createClient.mockResolvedValue(signedInClient('approved'))

    await POST()
    expect(state.createDidit).toHaveBeenCalledWith({
      profileId: 'user-1',
      callbackUrl: 'https://members.huntsvillesocialclub.com/profile?identity=returned',
    })

    state.createDidit.mockClear()
    state.createClient.mockResolvedValue(signedInClient('in_review'))
    await POST()
    expect(state.createDidit).toHaveBeenCalledWith({
      profileId: 'user-1',
      callbackUrl:
        'https://members.huntsvillesocialclub.com/application/status?identity=returned',
    })
  })
})
