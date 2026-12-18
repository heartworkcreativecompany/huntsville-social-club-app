import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { applyDiditWebhook, buildDiditProfilePatch } from '@/lib/identity/didit-webhook'
import {
  IDENTITY_FORBIDDEN_PROFILE_KEYS,
  IDENTITY_SAFE_PROFILE_KEYS,
} from '@/lib/stripe/identity-status'

type Profile = {
  id: string
  identity_verification_status: string
  identity_verification_session_id: string | null
  identity_verification_provider: string | null
  identity_verification_event_at: string | null
  approval_gates: Record<string, string>
  verification_state: Record<string, string>
  identity_verified_at?: string | null
  identity_verification_last_error?: string | null
  application_status: string
  role: string
  verified_at: string | null
  membership_billing: { tier: string }
  admin_review_notes: string
}

const PROFILE_ID = '11111111-1111-4111-8111-111111111111'

function profile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: PROFILE_ID,
    identity_verification_status: 'pending',
    identity_verification_session_id: 'sess-1',
    identity_verification_provider: 'didit',
    identity_verification_event_at: null,
    approval_gates: { identity_verified: 'pending_review' },
    verification_state: { id_verified: 'pending_review' },
    application_status: 'submitted',
    role: 'applicant',
    verified_at: null,
    membership_billing: { tier: 'member' },
    admin_review_notes: 'keep me',
    ...overrides,
  }
}

function memoryAdmin(input: { profile: Profile | null; inPerson?: boolean }) {
  const events = new Set<string>()
  const updates: Record<string, unknown>[] = []
  let failUpdate = false
  let profileError = false
  const state = {
    profile: input.profile,
    inPerson: input.inPerson ?? false,
    events,
    updates,
    failNextUpdate() {
      failUpdate = true
    },
    failNextProfileRead() {
      profileError = true
    },
  }

  const admin = {
    from(table: string) {
      if (table === 'didit_webhook_events') {
        return {
          select() {
            return {
              eq(_column: string, key: string) {
                return {
                  maybeSingle: async () => ({
                    data: events.has(key) ? { event_key: key } : null,
                    error: null,
                  }),
                }
              },
            }
          },
          insert(row: { event_key: string }) {
            if (events.has(row.event_key)) {
              return Promise.resolve({
                data: null,
                error: { code: '23505', message: 'duplicate' },
              })
            }
            events.add(row.event_key)
            return Promise.resolve({ data: null, error: null })
          },
          delete() {
            return {
              eq(_column: string, key: string) {
                events.delete(key)
                return Promise.resolve({ error: null })
              },
            }
          },
        }
      }

      if (table === 'profiles') {
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle: async () => {
                    if (profileError) {
                      profileError = false
                      return { data: null, error: { message: 'profile read failed' } }
                    }
                    return { data: state.profile, error: null }
                  },
                }
              },
            }
          },
          update(patch: Record<string, unknown>) {
            const filters: Array<{ op: 'eq' | 'neq' | 'or'; column: string; value: unknown }> = []
            const chain = {
              eq(column: string, value: unknown) {
                filters.push({ op: 'eq', column, value })
                return chain
              },
              neq(column: string, value: unknown) {
                filters.push({ op: 'neq', column, value })
                return chain
              },
              or(value: string) {
                filters.push({ op: 'or', column: 'identity_verification_event_at', value })
                return chain
              },
              select() {
                if (failUpdate) {
                  failUpdate = false
                  return Promise.resolve({ data: null, error: { message: 'boom' } })
                }
                const current = state.profile
                const matches =
                  current &&
                  filters.every((filter) => {
                    if (filter.op === 'or') return eventFilterAllows(current, String(filter.value))
                    const value = (current as Record<string, unknown>)[filter.column]
                    return filter.op === 'eq' ? value === filter.value : value !== filter.value
                  })
                if (!matches || !current) {
                  return Promise.resolve({ data: [], error: null })
                }
                Object.assign(current, patch)
                updates.push(patch)
                return Promise.resolve({ data: [{ id: current.id }], error: null })
              },
            }
            return chain
          },
        }
      }

      if (table === 'in_person_identity_verifications') {
        const chain = {
          eq() {
            return chain
          },
          is() {
            return chain
          },
          maybeSingle: async () => ({
            data: state.inPerson
              ? { status: 'verified', revoked_at: null, method: 'in_person' }
              : null,
            error: null,
          }),
        }
        return { select: () => chain }
      }

      throw new Error(`unexpected table ${table}`)
    },
  }

  return { admin, state }
}

function eventFilterAllows(profile: Profile, filter: string): boolean {
  const stored = profile.identity_verification_event_at
  if (stored == null) return filter.includes('is.null')
  const match = filter.match(/lte\."([^"]+)"/)
  if (!match?.[1]) return false
  return Date.parse(stored) <= Date.parse(match[1])
}

function event(overrides: Record<string, unknown> = {}) {
  return {
    webhook_type: 'status.updated',
    event_id: 'evt-1',
    session_id: 'sess-1',
    vendor_data: PROFILE_ID,
    status: 'Approved',
    created_at: Math.floor(Date.parse('2026-12-18T18:00:00.000Z') / 1000),
    decision: {
      document_number: 'SECRET-ID',
      selfie_url: 'https://cdn.example/selfie.jpg',
      date_of_birth: '1990-01-01',
      address: '1 Secret St',
    },
    ...overrides,
  }
}

describe('Didit webhook profile writes', () => {
  it('verifies a matching Didit session and leaves forbidden fields alone', async () => {
    const { admin, state } = memoryAdmin({ profile: profile() })
    await expect(applyDiditWebhook(admin as never, event())).resolves.toBe('handled')
    expect(state.profile?.identity_verification_status).toBe('verified')
    expect(state.profile?.identity_verification_provider).toBe('didit')
    expect(state.profile?.identity_verified_at).toEqual(expect.any(String))
    expect(state.profile?.approval_gates.identity_verified).toBe('approved')
    expect(state.profile?.application_status).toBe('submitted')
    expect(state.profile?.role).toBe('applicant')
    expect(state.profile?.verified_at).toBeNull()
    expect(state.profile?.membership_billing).toEqual({ tier: 'member' })
    expect(state.profile?.admin_review_notes).toBe('keep me')

    const patch = state.updates[0]
    expect(Object.keys(patch ?? {}).sort()).toEqual(
      [
        ...IDENTITY_SAFE_PROFILE_KEYS,
        'identity_verification_event_at',
        'identity_verification_provider',
      ].sort()
    )
    for (const key of IDENTITY_FORBIDDEN_PROFILE_KEYS) {
      expect(patch).not.toHaveProperty(key)
    }
    const stored = JSON.stringify(state.updates)
    expect(stored).not.toContain('SECRET-ID')
    expect(stored).not.toContain('selfie')
    expect(stored).not.toContain('1990-01-01')
    expect(stored).not.toContain('Secret St')
    expect(stored).not.toContain('decision')
  })

  it('stores a short retry reason for Declined and ignores a mismatched session', async () => {
    const declined = memoryAdmin({ profile: profile() })
    await expect(
      applyDiditWebhook(
        declined.admin as never,
        event({
          status: 'Declined',
          decision: {
            document_number: 'SECRET-ID',
            warnings: [{ risk: 'DOCUMENT_EXPIRED' }],
          },
        })
      )
    ).resolves.toBe('handled')
    expect(declined.state.profile?.identity_verification_status).toBe('requires_input')
    expect(declined.state.profile?.identity_verification_last_error).toContain('expired')
    expect(JSON.stringify(declined.state.updates)).not.toContain('SECRET-ID')

    const mismatch = memoryAdmin({ profile: profile() })
    await expect(
      applyDiditWebhook(
        mismatch.admin as never,
        event({ event_id: 'evt-mismatch', session_id: 'other-session', status: 'Declined' })
      )
    ).resolves.toBe('ignored')
    expect(mismatch.state.updates).toEqual([])
    expect(mismatch.state.profile?.identity_verification_status).toBe('pending')
  })

  it('ignores a session stored for a different provider', async () => {
    const { admin, state } = memoryAdmin({
      profile: profile({ identity_verification_provider: 'stripe' }),
    })
    await expect(applyDiditWebhook(admin as never, event({ status: 'Declined' }))).resolves.toBe(
      'ignored'
    )
    expect(state.updates).toEqual([])
    expect(state.profile?.identity_verification_status).toBe('pending')
    expect(state.profile?.identity_verification_provider).toBe('stripe')
  })

  it('treats a repeated event id as a duplicate and does not write again', async () => {
    const { admin, state } = memoryAdmin({ profile: profile() })
    await applyDiditWebhook(admin as never, event())
    await expect(applyDiditWebhook(admin as never, event())).resolves.toBe('duplicate')
    expect(state.updates).toHaveLength(1)
  })

  it('does not downgrade a verified member or an active in-person record', async () => {
    const verified = memoryAdmin({
      profile: profile({ identity_verification_status: 'verified' }),
    })
    await expect(
      applyDiditWebhook(verified.admin as never, event({ status: 'Declined' }))
    ).resolves.toBe('ignored')
    expect(verified.state.profile?.identity_verification_status).toBe('verified')
    expect(verified.state.updates).toEqual([])

    const inPerson = memoryAdmin({ profile: profile(), inPerson: true })
    await expect(
      applyDiditWebhook(
        inPerson.admin as never,
        event({ event_id: 'evt-in-person', status: 'Abandoned' })
      )
    ).resolves.toBe('ignored')
    expect(inPerson.state.profile?.identity_verification_status).toBe('pending')

    const refresh = memoryAdmin({
      profile: profile({ identity_verification_status: 'verified' }),
    })
    await expect(
      applyDiditWebhook(refresh.admin as never, event({ event_id: 'evt-refresh' }))
    ).resolves.toBe('handled')
    expect(refresh.state.profile?.identity_verification_status).toBe('verified')
  })

  it('does not record the key when the profile read fails, so Didit can retry', async () => {
    const { admin, state } = memoryAdmin({ profile: profile() })
    state.failNextProfileRead()
    await expect(applyDiditWebhook(admin as never, event())).rejects.toThrow(
      'Didit profile lookup failed'
    )
    expect(state.events.has('evt-1')).toBe(false)
    await expect(applyDiditWebhook(admin as never, event())).resolves.toBe('handled')
    expect(state.profile?.identity_verification_status).toBe('verified')
    expect(state.events.has('evt-1')).toBe(true)
  })

  it('retries a failed apply because the key is recorded only after the write', async () => {
    const { admin, state } = memoryAdmin({ profile: profile() })
    state.failNextUpdate()
    await expect(applyDiditWebhook(admin as never, event())).rejects.toThrow(
      'Didit profile update failed'
    )
    expect(state.events.has('evt-1')).toBe(false)
    expect(state.updates).toEqual([])
    await expect(applyDiditWebhook(admin as never, event())).resolves.toBe('handled')
    expect(state.profile?.identity_verification_status).toBe('verified')
    expect(state.events.has('evt-1')).toBe(true)
  })

  it('does not let an older Didit event overwrite a newer status', async () => {
    const newer = '2026-12-18T18:00:00.000Z'
    const { admin, state } = memoryAdmin({
      profile: profile({
        identity_verification_status: 'processing',
        identity_verification_event_at: newer,
      }),
    })
    await expect(
      applyDiditWebhook(
        admin as never,
        event({
          status: 'Declined',
          created_at: Math.floor(Date.parse('2026-12-18T17:00:00.000Z') / 1000),
        })
      )
    ).resolves.toBe('ignored')
    expect(state.profile?.identity_verification_status).toBe('processing')
    expect(state.profile?.identity_verification_event_at).toBe(newer)
    expect(state.updates).toEqual([])

    const fallback = memoryAdmin({
      profile: profile({
        identity_verification_status: 'processing',
        identity_verification_event_at: newer,
      }),
    })
    const timestampOnly = event({
      event_id: 'evt-timestamp',
      status: 'Abandoned',
      timestamp: Math.floor(Date.parse('2026-12-18T16:00:00.000Z') / 1000),
    })
    delete timestampOnly.created_at
    await expect(applyDiditWebhook(fallback.admin as never, timestampOnly)).resolves.toBe(
      'ignored'
    )
    expect(fallback.state.profile?.identity_verification_status).toBe('processing')
    expect(fallback.state.updates).toEqual([])
  })

  it('applies an event with no time and does not overwrite the stored event time', async () => {
    const stored = '2026-12-18T12:00:00.000Z'
    const { admin, state } = memoryAdmin({
      profile: profile({
        identity_verification_status: 'pending',
        identity_verification_event_at: stored,
      }),
    })
    const untimed = event({ status: 'In Review', event_id: 'evt-notime' })
    delete untimed.created_at

    await expect(applyDiditWebhook(admin as never, untimed)).resolves.toBe('handled')
    expect(state.profile?.identity_verification_status).toBe('processing')
    expect(state.profile?.identity_verification_event_at).toBe(stored)
    expect(state.updates[0]).not.toHaveProperty('identity_verification_event_at')

    await expect(
      applyDiditWebhook(
        admin as never,
        event({
          event_id: 'evt-later',
          status: 'Approved',
          created_at: Math.floor(Date.parse('2026-12-18T13:00:00.000Z') / 1000),
        })
      )
    ).resolves.toBe('handled')
    expect(state.profile?.identity_verification_status).toBe('verified')
    expect(state.profile?.identity_verification_event_at).toBe('2026-12-18T13:00:00.000Z')
  })

  it('ignores non-session events without recording them', async () => {
    const { admin, state } = memoryAdmin({ profile: profile() })
    await expect(
      applyDiditWebhook(admin as never, { webhook_type: 'data.updated', event_id: 'evt-data' })
    ).resolves.toBe('ignored')
    expect(state.events.size).toBe(0)
    expect(state.updates).toEqual([])
  })

  it('builds a patch from the safe identity columns plus the provider', () => {
    const patch = buildDiditProfilePatch({
      status: 'processing',
      sessionId: 'sess-1',
      existingGates: {},
      existingVerification: {},
      lastError: null,
      eventAt: '2026-12-18T18:00:00.000Z',
      now: '2026-12-18T18:00:00.000Z',
    })
    expect(patch.identity_verification_status).toBe('processing')
    expect(patch.identity_verification_provider).toBe('didit')
    expect(patch.approval_gates.identity_verified).toBe('pending_review')
    expect(patch.identity_verified_at).toBeNull()
    expect(patch.identity_verification_event_at).toBe('2026-12-18T18:00:00.000Z')
  })

  it('keeps the migration local: provider check, stripe backfill, and locked webhook table', () => {
    const sql = readFileSync(
      'supabase/migrations/20261218120000_didit_identity_provider.sql',
      'utf8'
    )
    expect(sql).toContain("array['stripe'::text, 'didit'::text]")
    expect(sql).toContain("identity_verification_provider = 'stripe'")
    expect(sql).toContain('identity_verification_session_id is not null')
    expect(sql).toContain('identity_verification_event_at timestamptz')
    expect(sql).toContain('create table if not exists public.didit_webhook_events')
    expect(sql).toContain('enable row level security')
    expect(sql).not.toContain('create policy')
    expect(sql).not.toContain('identity_verification_status_check')
  })
})
