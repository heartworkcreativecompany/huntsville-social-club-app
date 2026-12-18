import { describe, expect, it, vi } from 'vitest'
import { diditCanonicalJson, diditSignatureHex } from '@/lib/identity/didit-signature'

vi.mock('server-only', () => ({}))

const state = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => state.createAdminClient(),
}))

import { POST } from '@/app/api/didit/webhook/route'

const SECRET = 'didit-webhook-secret'

function signedRequest(rawBody: string, signature: string) {
  return new Request('https://members.huntsvillesocialclub.com/api/didit/webhook', {
    method: 'POST',
    headers: {
      'X-Timestamp': String(Math.floor(Date.now() / 1000)),
      'X-Signature-V2': signature,
    },
    body: rawBody,
  })
}

describe('POST /api/didit/webhook', () => {
  it('returns 401 for a bad signature before touching the database', async () => {
    process.env.DIDIT_WEBHOOK_SECRET = SECRET
    state.createAdminClient.mockImplementation(() => {
      throw new Error('should not load the admin client')
    })
    const response = await POST(
      signedRequest('{"webhook_type":"status.updated"}', 'b'.repeat(64))
    )
    expect(response.status).toBe(401)
    expect(state.createAdminClient).not.toHaveBeenCalled()
  })

  it('returns 200 for a signed event that is not a session status update', async () => {
    process.env.DIDIT_WEBHOOK_SECRET = SECRET
    const rawBody = JSON.stringify({ webhook_type: 'data.updated', event_id: 'evt-data' })
    const signature = diditSignatureHex(SECRET, diditCanonicalJson(JSON.parse(rawBody)))
    state.createAdminClient.mockReturnValue({
      from() {
        throw new Error('should not query')
      },
    })
    const response = await POST(signedRequest(rawBody, signature))
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ ok: true, outcome: 'ignored' })
  })
})
