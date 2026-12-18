import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))

const state = vi.hoisted(() => ({
  callerId: 'admin-1',
  callerRole: 'admin' as string | null,
  target: { id: 'member-1' } as { id: string } | null,
  updated: [{ id: 'member-1' }] as { id: string }[],
  updates: 0,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: state.callerId ? { id: state.callerId } : null },
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: state.callerRole ? { role: state.callerRole } : null,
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
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: state.target, error: null }),
        }),
      }),
      update: () => ({
        eq: () => ({
          select: async () => {
            state.updates += 1
            return { data: state.updated, error: null }
          },
        }),
      }),
    }),
  }),
}))

import { updateMemberRole } from './actions'

describe('updateMemberRole', () => {
  beforeEach(() => {
    state.callerId = 'admin-1'
    state.callerRole = 'admin'
    state.target = { id: 'member-1' }
    state.updated = [{ id: 'member-1' }]
    state.updates = 0
  })

  it('refuses an admin changing their own role', async () => {
    await expect(updateMemberRole('admin-1', 'member')).resolves.toEqual({
      error: "You can't change your own role.",
    })
    expect(state.updates).toBe(0)
  })

  it('returns an error when the target profile does not exist', async () => {
    state.target = null
    await expect(updateMemberRole('member-1', 'host')).resolves.toEqual({
      error: 'Member not found.',
    })
    expect(state.updates).toBe(0)
  })

  it('returns an error when the update changes no rows', async () => {
    state.updated = []
    await expect(updateMemberRole('member-1', 'host')).resolves.toEqual({
      error: 'Member not found.',
    })
    expect(state.updates).toBe(1)
  })

  it('updates another member through the service role', async () => {
    await expect(updateMemberRole('member-1', 'host')).resolves.toEqual({
      success: true,
    })
    expect(state.updates).toBe(1)
  })
})
