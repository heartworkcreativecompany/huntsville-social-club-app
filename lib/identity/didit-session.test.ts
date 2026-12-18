import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createDiditVerificationSession,
  diditSessionRequestBody,
} from '@/lib/identity/didit-session'

const ORIGINAL_KEY = process.env.DIDIT_API_KEY
const ORIGINAL_WORKFLOW = process.env.DIDIT_WORKFLOW_ID

afterEach(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.DIDIT_API_KEY
  else process.env.DIDIT_API_KEY = ORIGINAL_KEY
  if (ORIGINAL_WORKFLOW === undefined) delete process.env.DIDIT_WORKFLOW_ID
  else process.env.DIDIT_WORKFLOW_ID = ORIGINAL_WORKFLOW
})

describe('createDiditVerificationSession', () => {
  it('sends only the profile id, workflow, and callback', () => {
    expect(
      diditSessionRequestBody({
        workflowId: 'wf-1',
        profileId: 'profile-1',
        callbackUrl: 'https://members.huntsvillesocialclub.com/profile?identity=returned',
      })
    ).toEqual({
      workflow_id: 'wf-1',
      vendor_data: 'profile-1',
      callback: 'https://members.huntsvillesocialclub.com/profile?identity=returned',
    })
  })

  it('returns the session Didit gives back, including an unfinished session it reused', async () => {
    process.env.DIDIT_API_KEY = 'super-secret-key'
    process.env.DIDIT_WORKFLOW_ID = 'wf-1'
    const calls: Array<{ url: string; init: RequestInit | undefined }> = []
    const result = await createDiditVerificationSession({
      profileId: 'profile-1',
      callbackUrl: 'https://members.huntsvillesocialclub.com/profile?identity=returned',
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), init })
        return new Response(
          JSON.stringify({
            session_id: 'existing-session',
            url: 'https://verify.didit.me/session/existing',
            session_token: 'do-not-store',
          }),
          { status: 201 }
        )
      },
    })

    expect(result).toEqual({
      ok: true,
      sessionId: 'existing-session',
      url: 'https://verify.didit.me/session/existing',
    })
    expect(JSON.stringify(result)).not.toContain('do-not-store')
    const body = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(['callback', 'vendor_data', 'workflow_id'])
    expect(body).not.toHaveProperty('email')
    expect(body).not.toHaveProperty('full_name')
    expect(body).not.toHaveProperty('phone')
    expect((calls[0]?.init?.headers as Record<string, string>)['x-api-key']).toBe(
      'super-secret-key'
    )
  })

  it('returns a short code and does not log the response body', async () => {
    process.env.DIDIT_API_KEY = 'super-secret-key'
    process.env.DIDIT_WORKFLOW_ID = 'wf-1'
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const result = await createDiditVerificationSession({
      profileId: 'profile-1',
      callbackUrl: 'https://members.example/profile?identity=returned',
      fetchImpl: async () =>
        new Response('passport image and super-secret-key', { status: 500 }),
    })
    expect(result).toEqual({ ok: false, code: 'http_500' })
    expect(JSON.stringify(result)).not.toContain('super-secret-key')
    expect(JSON.stringify(result)).not.toContain('passport')
    expect(error).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
    error.mockRestore()
    log.mockRestore()
  })
})
