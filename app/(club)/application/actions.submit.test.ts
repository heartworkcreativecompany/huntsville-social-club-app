import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))

const state = vi.hoisted(() => ({
  memberUpdates: 0,
  filters: [] as Array<{ op: string; column: string; value: unknown }>,
  rows: [] as { id: string }[],
  continued: 0,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: 'user-1',
            email: 'member@example.com',
            email_confirmed_at: '2026-12-18T00:00:00.000Z',
          },
        },
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: {
              application_status: 'draft',
              full_name: 'Ada Lovelace',
              membership_intent: null,
              location_area: null,
              application_draft: null,
              connections_open_to: [],
              connection_intents: [],
            },
            error: null,
          }),
        }),
      }),
      update: () => {
        state.memberUpdates += 1
        throw new Error('member client must not submit')
      },
    }),
  }),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      update: () => {
        const query = {
          eq(column: string, value: unknown) {
            state.filters.push({ op: 'eq', column, value })
            return query
          },
          in(column: string, value: unknown) {
            state.filters.push({ op: 'in', column, value })
            return query
          },
          select: async () => ({ data: state.rows, error: null }),
        }
        return query
      },
    }),
  }),
}))

vi.mock('@/lib/application-validation', () => ({
  validateApplicationForSubmit: () => null,
}))
vi.mock('@/lib/application-draft-sync', () => ({
  mergeProfileIntoDraft: () => ({ profile: { displayName: 'Ada Lovelace' } }),
  profileColumnsFromDraft: () => ({
    full_name: 'Ada Lovelace',
    connection_intents: [],
  }),
}))
vi.mock('@/lib/load-signup-names', () => ({
  loadSignupNames: async () => ({}),
}))
vi.mock('@/lib/member-removal-db', () => ({
  removedApplicationBlock: async () => null,
}))
vi.mock('@/lib/membership-systems', () => ({
  initializeApprovalGatesForSubmit: () => ({}),
  localityFromDraft: () => ({ reviewStatus: 'pending_review' }),
  verificationStateFromGates: () => ({}),
}))
vi.mock('@/lib/compatibility/sync-server', () => ({
  runCompatibilityConnectionsLifecycle: async () => {
    state.continued += 1
  },
}))
vi.mock('@/lib/sync-auth-display-name', () => ({
  syncAuthDisplayNameBestEffort: async () => undefined,
}))
vi.mock('@/lib/analytics', () => ({ trackServerEvent: () => undefined }))
vi.mock('@/lib/capture-error', () => ({
  captureOperationalError: () => undefined,
}))

import { submitApplication } from './actions'

describe('submitApplication', () => {
  beforeEach(() => {
    state.memberUpdates = 0
    state.filters = []
    state.rows = []
    state.continued = 0
  })

  it('submits through the service role when the current status can be submitted', async () => {
    state.rows = [{ id: 'user-1' }]

    await expect(submitApplication()).resolves.toEqual({ success: true })
    expect(state.memberUpdates).toBe(0)
    expect(state.filters).toEqual([
      { op: 'eq', column: 'id', value: 'user-1' },
      { op: 'in', column: 'application_status', value: ['draft', 'needs_info'] },
    ])
    expect(state.continued).toBe(1)
  })

  it('rejects a compare-and-swap that matches no submittable row', async () => {
    state.rows = []

    await expect(submitApplication()).resolves.toEqual({
      error: 'This application cannot be submitted right now.',
    })
    expect(state.memberUpdates).toBe(0)
    expect(state.continued).toBe(0)
  })
})
