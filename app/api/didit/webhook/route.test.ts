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

  it('ignores a signed Didit console test event without querying the database', async () => {
    process.env.DIDIT_WEBHOOK_SECRET = SECRET
    const rawBody = JSON.stringify({
      webhook_type: 'status.updated',
      event_id: 'evt-console-test',
      session_id: 'sess-console-test',
      vendor_data: 'test-vendor-data-123',
      status: 'Approved',
    })
    const signature = diditSignatureHex(SECRET, diditCanonicalJson(JSON.parse(rawBody)))
    const from = vi.fn(() => {
      throw new Error('should not query')
    })
    state.createAdminClient.mockReturnValue({ from })

    const response = await POST(signedRequest(rawBody, signature))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ ok: true, outcome: 'ignored' })
    expect(from).not.toHaveBeenCalled()
  })

  it('ignores a signed test_webhook flag without writing', async () => {
    process.env.DIDIT_WEBHOOK_SECRET = SECRET
    const rawBody = JSON.stringify({
      webhook_type: 'status.updated',
      event_id: 'evt-test-flag',
      session_id: 'sess-test-flag',
      vendor_data: '11111111-1111-4111-8111-111111111111',
      status: 'Approved',
      metadata: { test_webhook: true },
    })
    const signature = diditSignatureHex(SECRET, diditCanonicalJson(JSON.parse(rawBody)))
    const from = vi.fn(() => {
      throw new Error('should not query')
    })
    state.createAdminClient.mockReturnValue({ from })

    const response = await POST(signedRequest(rawBody, signature))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ ok: true, outcome: 'ignored' })
    expect(from).not.toHaveBeenCalled()
  })

  it('returns 500 when a real member lookup fails so Didit retries', async () => {
    process.env.DIDIT_WEBHOOK_SECRET = SECRET
    const rawBody = JSON.stringify({
      webhook_type: 'status.updated',
      event_id: 'evt-db-error',
      session_id: 'sess-db-error',
      vendor_data: '11111111-1111-4111-8111-111111111111',
      status: 'Approved',
    })
    const signature = diditSignatureHex(SECRET, diditCanonicalJson(JSON.parse(rawBody)))
    state.createAdminClient.mockReturnValue({
      from(table: string) {
        if (table === 'didit_webhook_events') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          }
        }
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: null,
                  error: { message: 'connection failed' },
                }),
              }),
            }),
          }
        }
        throw new Error(`unexpected table ${table}`)
      },
    })

    const response = await POST(signedRequest(rawBody, signature))

    expect(response.status).toBe(500)
    await expect(response.json()).resolves.toEqual({
      error: 'Could not record verification.',
    })
  })
})
