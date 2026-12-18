import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const revalidatePath = vi.fn()
vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}))

const updates: Record<string, unknown>[] = []

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: 'admin-1' } } }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: {
              role: 'admin',
              approval_gates: { identity_verified: 'approved' },
              verification_state: { id_verified: 'approved' },
            },
            error: null,
          }),
        }),
      }),
    }),
  }),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      update: (patch: Record<string, unknown>) => {
        updates.push(patch)
        return {
          eq: async () => ({ error: null }),
        }
      },
    }),
  }),
}))

describe('resetIdentityVerification', () => {
  beforeEach(() => {
    updates.length = 0
    revalidatePath.mockReset()
  })

  it('clears the stored online identity event time', async () => {
    const { resetIdentityVerification } = await import('./membership-actions')
    await expect(resetIdentityVerification('applicant-1')).resolves.toEqual({
      success: true,
    })
    expect(updates[0]).toMatchObject({
      identity_verification_status: 'not_started',
      identity_verification_session_id: null,
      identity_verification_provider: null,
      identity_verification_event_at: null,
    })
  })
})
