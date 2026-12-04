import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import { grantsForBenefitPackage } from '@/lib/circle-benefit-packages'
import {
  addUtcMonths,
  currentComplimentaryWindow,
  ensureComplimentaryEntitlementCycle,
  endComplimentaryEntitlementCycle,
  syncComplimentaryEntitlementCycles,
} from '@/lib/complimentary-entitlement-cycles'
import { revokeMembershipAccessOverride } from '@/lib/membership-access-override/admin'

type Cycle = {
  id: string
  user_id: string
  created_at?: string
  product_tier: 'inner_circle' | 'elite_circle'
  period_start: string
  period_end: string
  credits_granted: number
  credits_used: number
  guest_invites_granted: number
  guest_invites_used: number
  circle_social_credits_granted: number | null
  circle_social_credits_used: number
  is_active: boolean
}

type OverrideRow = {
  id: string
  user_id: string
  tier: 'inner_circle' | 'elite_circle'
  starts_at: string
  expires_at: string | null
  revoked_at: string | null
}

function seconds(iso: string) {
  return Math.floor(Date.parse(iso) / 1000)
}

function createHarness(input: {
  profiles: Record<string, { membership_billing: unknown }>
  overrides?: OverrideRow[]
}) {
  const cycles: Cycle[] = []
  let rpcCalls = 0
  let nextId = 0
  const client = {
    async rpc(name: string, args: Record<string, unknown>) {
      if (name !== 'replace_membership_entitlement_cycle') {
        return { data: null, error: { message: 'unknown rpc' } }
      }
      rpcCalls += 1
      const userId = String(args.p_user_id)
      const periodStart = String(args.p_period_start)
      const active = cycles.find((cycle) => cycle.user_id === userId && cycle.is_active)
      if (active && seconds(active.period_start) >= seconds(periodStart)) {
        return { data: active, error: null }
      }
      for (const cycle of cycles) {
        if (cycle.user_id === userId && cycle.is_active) cycle.is_active = false
      }
      const row: Cycle = {
        id: `cycle-${++nextId}`,
        user_id: userId,
        created_at: periodStart,
        product_tier: args.p_product_tier as Cycle['product_tier'],
        period_start: periodStart,
        period_end: String(args.p_period_end),
        credits_granted: Number(args.p_credits_granted),
        credits_used: 0,
        guest_invites_granted: Number(args.p_guest_invites_granted),
        guest_invites_used: 0,
        circle_social_credits_granted:
          args.p_circle_social_credits_granted == null
            ? null
            : Number(args.p_circle_social_credits_granted),
        circle_social_credits_used: 0,
        is_active: true,
      }
      cycles.push(row)
      return { data: row, error: null }
    },
    from(table: string) {
      const filters: Record<string, unknown> = {}
      const query = {
        select() {
          return query
        },
        eq(column: string, value: unknown) {
          filters[column] = value
          return query
        },
        in(column: string, value: unknown) {
          filters[column] = value
          return query
        },
        order() {
          return query
        },
        limit() {
          return query
        },
        range(from: number, to: number) {
          return Promise.resolve({
            data: (input.overrides ?? []).slice(from, to + 1),
            error: null,
          })
        },
        maybeSingle() {
          if (table === 'profiles') {
            return Promise.resolve({
              data: input.profiles[String(filters.id)] ?? null,
              error: null,
            })
          }
          const row = cycles.find(
            (cycle) => cycle.user_id === filters.user_id && cycle.is_active
          )
          return Promise.resolve({ data: row ?? null, error: null })
        },
        insert() {
          return query
        },
        update(patch: { is_active?: boolean; revoked_at?: string; revoked_by?: string }) {
          const writeFilters: Record<string, unknown> = {}
          const write = {
            eq(column: string, value: unknown) {
              writeFilters[column] = value
              return write
            },
            is(column: string, value: unknown) {
              writeFilters[column] = value
              return write
            },
            select() {
              return write
            },
            then(
              resolve: (value: { data: unknown; error: null }) => unknown,
              reject?: (reason: unknown) => unknown
            ) {
              if (table === 'membership_entitlement_cycles' && patch.is_active === false) {
                const userId = String(writeFilters.user_id ?? '')
                for (const cycle of cycles) {
                  if (cycle.user_id === userId && cycle.is_active) {
                    cycle.is_active = false
                  }
                }
                return Promise.resolve({ data: null, error: null }).then(resolve, reject)
              }
              if (table === 'membership_access_overrides') {
                const userId = String(writeFilters.user_id ?? '')
                const matched = (input.overrides ?? []).filter((row) => {
                  if (row.user_id !== userId) return false
                  if (writeFilters.revoked_at == null && row.revoked_at != null) return false
                  return true
                })
                if (patch.revoked_at) {
                  for (const row of matched) row.revoked_at = patch.revoked_at
                }
                return Promise.resolve({
                  data: matched.map((row) => ({
                    id: row.id,
                    tier: row.tier,
                    starts_at: row.starts_at,
                    expires_at: row.expires_at,
                    reason: null,
                  })),
                  error: null,
                }).then(resolve, reject)
              }
              return Promise.resolve({ data: null, error: null }).then(resolve, reject)
            },
          }
          return write
        },
        then(
          resolve: (value: { data: unknown; error: null }) => unknown,
          reject?: (reason: unknown) => unknown
        ) {
          if (table === 'profiles') {
            const ids = (filters.id as string[]) ?? []
            return Promise.resolve({
              data: ids
                .map((id) => ({ id, ...input.profiles[id] }))
                .filter((row) => row.membership_billing !== undefined),
              error: null,
            }).then(resolve, reject)
          }
          if (table === 'membership_access_overrides') {
            const userId = filters.user_id ? String(filters.user_id) : null
            return Promise.resolve({
              data: (input.overrides ?? []).filter(
                (row) => !userId || row.user_id === userId
              ),
              error: null,
            }).then(resolve, reject)
          }
          return Promise.resolve({ data: null, error: null }).then(resolve, reject)
        },
      }
      return query
    },
  }
  return {
    cycles,
    rpcCalls: () => rpcCalls,
    client: client as unknown as SupabaseClient<Database>,
  }
}

const NOW = new Date('2026-12-03T18:00:00.000Z')
const ELITE_START = '2026-09-15T15:44:21.292Z'

describe('complimentary entitlement cycles', () => {
  it('grant creates one elite_new cycle and a retry does not add another', async () => {
    const harness = createHarness({
      profiles: {
        'member-1': { membership_billing: { tier: 'member', subscription_status: 'cancelled' } },
      },
    })

    const first = await ensureComplimentaryEntitlementCycle(harness.client, {
      userId: 'member-1',
      tier: 'elite_circle',
      startsAt: ELITE_START,
      expiresAt: null,
      now: NOW,
    })
    const second = await ensureComplimentaryEntitlementCycle(harness.client, {
      userId: 'member-1',
      tier: 'elite_circle',
      startsAt: ELITE_START,
      expiresAt: null,
      now: NOW,
    })

    expect(grantsForBenefitPackage('elite_new')).toMatchObject({
      premiumCredits: 1,
      circleSocialCredits: 2,
      guestInvites: 0,
    })
    expect(first.status).toBe('started')
    expect(second.status).toBe('kept')
    expect(harness.cycles.filter((cycle) => cycle.is_active)).toHaveLength(1)
    expect(harness.cycles[0]).toMatchObject({
      product_tier: 'elite_circle',
      period_start: '2026-11-15T15:44:21.292Z',
      period_end: '2026-12-15T15:44:21.292Z',
      credits_granted: 1,
      guest_invites_granted: 0,
      circle_social_credits_granted: 2,
    })
    expect(harness.rpcCalls()).toBe(1)
  })

  it('creates an inner_new cycle with zero grants', async () => {
    const harness = createHarness({
      profiles: {
        'member-1': { membership_billing: { subscription_status: 'none' } },
      },
    })
    await ensureComplimentaryEntitlementCycle(harness.client, {
      userId: 'member-1',
      tier: 'inner_circle',
      startsAt: ELITE_START,
      expiresAt: null,
      now: NOW,
    })
    expect(harness.cycles[0]).toMatchObject({
      product_tier: 'inner_circle',
      credits_granted: 0,
      guest_invites_granted: 0,
      circle_social_credits_granted: 0,
    })
  })

  it('starts a new period when the complimentary tier changes', async () => {
    const harness = createHarness({
      profiles: {
        'member-1': { membership_billing: { subscription_status: 'none' } },
      },
    })
    await ensureComplimentaryEntitlementCycle(harness.client, {
      userId: 'member-1',
      tier: 'inner_circle',
      startsAt: ELITE_START,
      expiresAt: null,
      now: NOW,
    })
    const changed = await ensureComplimentaryEntitlementCycle(harness.client, {
      userId: 'member-1',
      tier: 'elite_circle',
      startsAt: ELITE_START,
      expiresAt: null,
      tierChanged: true,
      now: NOW,
    })

    const active = harness.cycles.filter((cycle) => cycle.is_active)
    expect(changed.status).toBe('started')
    expect(active).toHaveLength(1)
    expect(active[0]).toMatchObject({
      product_tier: 'elite_circle',
      period_start: NOW.toISOString(),
      credits_granted: 1,
      circle_social_credits_granted: 2,
      guest_invites_granted: 0,
    })
    expect(active[0]?.period_start).not.toBe('2026-11-15T15:44:21.292Z')
    expect(harness.cycles.filter((cycle) => !cycle.is_active)).toHaveLength(1)
  })

  it('renews after a tier-change period ends instead of keeping the ended cycle', async () => {
    const harness = createHarness({
      profiles: {
        'member-1': { membership_billing: { subscription_status: 'none' } },
      },
    })
    harness.cycles.push({
      id: 'tier-change-cycle',
      user_id: 'member-1',
      product_tier: 'elite_circle',
      period_start: '2026-02-01T00:00:00.000Z',
      period_end: '2026-03-01T00:00:00.000Z',
      credits_granted: 1,
      credits_used: 0,
      guest_invites_granted: 0,
      guest_invites_used: 0,
      circle_social_credits_granted: 2,
      circle_social_credits_used: 0,
      is_active: true,
    })

    const renewed = await ensureComplimentaryEntitlementCycle(harness.client, {
      userId: 'member-1',
      tier: 'elite_circle',
      startsAt: '2026-01-31T00:00:00.000Z',
      expiresAt: null,
      now: new Date('2026-03-01T00:00:00.000Z'),
    })

    const active = harness.cycles.filter((cycle) => cycle.is_active)
    expect(renewed.status).toBe('started')
    expect(active).toHaveLength(1)
    expect(active[0]).toMatchObject({
      period_start: '2026-03-01T00:00:00.000Z',
      period_end: '2026-04-01T00:00:00.000Z',
      credits_granted: 1,
      circle_social_credits_granted: 2,
      guest_invites_granted: 0,
    })
    expect(active[0]?.period_start).not.toBe('2026-01-31T00:00:00.000Z')
    expect(harness.cycles.find((cycle) => cycle.id === 'tier-change-cycle')?.is_active).toBe(
      false
    )
  })

  it('keeps a mid-month Elite cycle, including a used credit, until period_end', async () => {
    const startsAt = '2026-11-01T00:00:00.000Z'
    const changeAt = new Date('2026-11-15T12:00:00.000Z')
    const override = {
      id: 'override-1',
      user_id: 'member-1',
      tier: 'inner_circle' as 'inner_circle' | 'elite_circle',
      starts_at: startsAt,
      expires_at: null,
      revoked_at: null,
    }
    const harness = createHarness({
      profiles: {
        'member-1': { membership_billing: { subscription_status: 'none' } },
      },
      overrides: [override],
    })

    const granted = await syncComplimentaryEntitlementCycles(
      harness.client,
      new Date('2026-11-05T12:00:00.000Z')
    )
    expect(granted.started).toBe(1)
    expect(harness.cycles.find((cycle) => cycle.is_active)?.product_tier).toBe(
      'inner_circle'
    )

    override.tier = 'elite_circle'
    const changed = await ensureComplimentaryEntitlementCycle(harness.client, {
      userId: 'member-1',
      tier: 'elite_circle',
      startsAt,
      expiresAt: null,
      tierChanged: true,
      now: changeAt,
    })
    const elite = harness.cycles.find((cycle) => cycle.is_active)
    expect(changed.status).toBe('started')
    expect(elite?.product_tier).toBe('elite_circle')
    expect(elite?.period_end).toBe(addUtcMonths(changeAt, 1).toISOString())
    if (!elite) throw new Error('missing elite cycle')
    elite.credits_used = 1

    const periodEnd = new Date(elite.period_end)
    for (
      let day = new Date(changeAt);
      day.getTime() < periodEnd.getTime();
      day = new Date(day.getTime() + 24 * 60 * 60 * 1000)
    ) {
      const synced = await syncComplimentaryEntitlementCycles(harness.client, day)
      const active = harness.cycles.filter((cycle) => cycle.is_active)
      expect(synced).toMatchObject({ started: 0, kept: 1 })
      expect(active).toHaveLength(1)
      expect(active[0]?.id).toBe(elite.id)
      expect(active[0]?.credits_used).toBe(1)
    }

    const rolled = await syncComplimentaryEntitlementCycles(harness.client, periodEnd)
    const active = harness.cycles.filter((cycle) => cycle.is_active)
    expect(rolled).toMatchObject({ started: 1, kept: 0 })
    expect(active).toHaveLength(1)
    expect(active[0]?.id).not.toBe(elite.id)
    expect(active[0]).toMatchObject({
      period_start: periodEnd.toISOString(),
      period_end: addUtcMonths(periodEnd, 1).toISOString(),
      credits_granted: 1,
      credits_used: 0,
      circle_social_credits_granted: 2,
      guest_invites_granted: 0,
    })
    expect(harness.cycles.filter((cycle) => cycle.period_start === periodEnd.toISOString())).toHaveLength(1)

    const again = await syncComplimentaryEntitlementCycles(harness.client, periodEnd)
    expect(again).toMatchObject({ started: 0, kept: 1 })
    expect(harness.cycles.filter((cycle) => cycle.is_active)).toHaveLength(1)
  })

  it('ends the active cycle when complimentary access is revoked', async () => {
    const harness = createHarness({
      profiles: {
        'member-1': { membership_billing: { subscription_status: 'none' } },
      },
      overrides: [
        {
          id: 'override-1',
          user_id: 'member-1',
          tier: 'elite_circle',
          starts_at: ELITE_START,
          expires_at: null,
          revoked_at: null,
        },
      ],
    })
    await ensureComplimentaryEntitlementCycle(harness.client, {
      userId: 'member-1',
      tier: 'elite_circle',
      startsAt: ELITE_START,
      expiresAt: null,
      now: NOW,
    })
    const ended = await endComplimentaryEntitlementCycle(harness.client, {
      userId: 'member-1',
      now: NOW,
    })
    expect(ended.status).toBe('ended')
    expect(harness.cycles.every((cycle) => cycle.is_active === false)).toBe(true)
  })

  it('opens the current window, skips a paid Circle subscription, and ends an expired override', async () => {
    const harness = createHarness({
      profiles: {
        'comp-member': { membership_billing: { subscription_status: 'cancelled' } },
        'paid-member': {
          membership_billing: {
            tier: 'elite_circle',
            subscription_status: 'active',
          },
        },
        'expired-member': { membership_billing: { subscription_status: 'none' } },
      },
      overrides: [
        {
          id: 'override-comp',
          user_id: 'comp-member',
          tier: 'elite_circle',
          starts_at: ELITE_START,
          expires_at: null,
          revoked_at: null,
        },
        {
          id: 'override-paid',
          user_id: 'paid-member',
          tier: 'elite_circle',
          starts_at: ELITE_START,
          expires_at: null,
          revoked_at: null,
        },
        {
          id: 'override-expired',
          user_id: 'expired-member',
          tier: 'elite_circle',
          starts_at: '2026-01-01T00:00:00.000Z',
          expires_at: '2026-12-01T00:00:00.000Z',
          revoked_at: null,
        },
      ],
    })
    harness.cycles.push({
      id: 'paid-cycle',
      user_id: 'paid-member',
      product_tier: 'elite_circle',
      period_start: '2026-12-01T00:00:00.000Z',
      period_end: '2027-01-01T00:00:00.000Z',
      credits_granted: 2,
      credits_used: 0,
      guest_invites_granted: 1,
      guest_invites_used: 0,
      circle_social_credits_granted: null,
      circle_social_credits_used: 0,
      is_active: true,
    })
    harness.cycles.push({
      id: 'expired-cycle',
      user_id: 'expired-member',
      created_at: '2026-02-01T00:00:00.000Z',
      product_tier: 'elite_circle',
      period_start: '2026-11-01T00:00:00.000Z',
      period_end: '2026-12-01T00:00:00.000Z',
      credits_granted: 1,
      credits_used: 0,
      guest_invites_granted: 0,
      guest_invites_used: 0,
      circle_social_credits_granted: 2,
      circle_social_credits_used: 0,
      is_active: true,
    })

    const result = await syncComplimentaryEntitlementCycles(harness.client, NOW)

    expect(result).toMatchObject({ started: 1, skippedPaid: 1, ended: 1 })
    expect(
      harness.cycles.find((cycle) => cycle.user_id === 'comp-member')
    ).toMatchObject({
      is_active: true,
      period_start: '2026-11-15T15:44:21.292Z',
      credits_granted: 1,
      circle_social_credits_granted: 2,
      guest_invites_granted: 0,
    })
    expect(
      harness.cycles.find((cycle) => cycle.id === 'paid-cycle')
    ).toMatchObject({ is_active: true, credits_granted: 2 })
    expect(
      harness.cycles.find((cycle) => cycle.id === 'expired-cycle')?.is_active
    ).toBe(false)
    expect(currentComplimentaryWindow({
      startsAt: ELITE_START,
      expiresAt: null,
      now: NOW,
    })?.periodStart.toISOString()).toBe('2026-11-15T15:44:21.292Z')
  })

  it('gives admin and host override holders an elite_new cycle', async () => {
    const harness = createHarness({
      profiles: {
        'admin-1': { membership_billing: { tier: 'member', subscription_status: 'none' } },
        'host-1': { membership_billing: { tier: 'member', subscription_status: 'none' } },
      },
      overrides: [
        {
          id: 'override-admin',
          user_id: 'admin-1',
          tier: 'elite_circle',
          starts_at: '2026-08-23T22:41:53.930Z',
          expires_at: null,
          revoked_at: null,
        },
        {
          id: 'override-host',
          user_id: 'host-1',
          tier: 'elite_circle',
          starts_at: '2026-10-28T17:45:38.035Z',
          expires_at: null,
          revoked_at: null,
        },
      ],
    })

    const result = await syncComplimentaryEntitlementCycles(harness.client, NOW)
    expect(result.started).toBe(2)
    for (const userId of ['admin-1', 'host-1']) {
      expect(harness.cycles.find((cycle) => cycle.user_id === userId)).toMatchObject({
        is_active: true,
        product_tier: 'elite_circle',
        credits_granted: 1,
        circle_social_credits_granted: 2,
        guest_invites_granted: 0,
      })
    }
  })

  it('catches up to the window that contains today after a 75 day gap', async () => {
    const previousEnd = new Date('2026-01-01T00:00:00.000Z')
    const now = new Date(previousEnd.getTime() + 75 * 24 * 60 * 60 * 1000)
    const harness = createHarness({
      profiles: {
        'member-1': { membership_billing: { subscription_status: 'none' } },
      },
      overrides: [
        {
          id: 'override-1',
          user_id: 'member-1',
          tier: 'elite_circle',
          starts_at: '2025-12-01T00:00:00.000Z',
          expires_at: null,
          revoked_at: null,
        },
      ],
    })
    harness.cycles.push({
      id: 'old-month',
      user_id: 'member-1',
      created_at: '2025-12-01T00:00:00.000Z',
      product_tier: 'elite_circle',
      period_start: '2025-12-01T00:00:00.000Z',
      period_end: previousEnd.toISOString(),
      credits_granted: 1,
      credits_used: 0,
      guest_invites_granted: 0,
      guest_invites_used: 0,
      circle_social_credits_granted: 2,
      circle_social_credits_used: 0,
      is_active: true,
    })

    const result = await syncComplimentaryEntitlementCycles(harness.client, now)
    const active = harness.cycles.filter((cycle) => cycle.is_active)
    const created = harness.cycles.filter((cycle) => cycle.id !== 'old-month')

    expect(now.toISOString()).toBe('2026-03-17T00:00:00.000Z')
    expect(result).toMatchObject({ started: 1, kept: 0 })
    expect(created).toHaveLength(1)
    expect(active).toHaveLength(1)
    expect(active[0]).toMatchObject({
      period_start: '2026-03-01T00:00:00.000Z',
      period_end: '2026-04-01T00:00:00.000Z',
      credits_granted: 1,
      credits_used: 0,
    })
    expect(Date.parse(active[0]?.period_start ?? '')).toBeLessThanOrEqual(now.getTime())
    expect(Date.parse(active[0]?.period_end ?? '')).toBeGreaterThan(now.getTime())
    expect(harness.cycles.find((cycle) => cycle.id === 'old-month')?.is_active).toBe(false)
    expect(
      harness.cycles.some(
        (cycle) => cycle.is_active && Date.parse(cycle.period_end) <= now.getTime()
      )
    ).toBe(false)
  })

  it('caps a caught-up window at the override expiration', async () => {
    const now = new Date('2026-03-17T00:00:00.000Z')
    const harness = createHarness({
      profiles: {
        'member-1': { membership_billing: { subscription_status: 'none' } },
      },
      overrides: [
        {
          id: 'override-1',
          user_id: 'member-1',
          tier: 'elite_circle',
          starts_at: '2025-12-01T00:00:00.000Z',
          expires_at: '2026-03-20T00:00:00.000Z',
          revoked_at: null,
        },
      ],
    })
    harness.cycles.push({
      id: 'old-month',
      user_id: 'member-1',
      created_at: '2025-12-01T00:00:00.000Z',
      product_tier: 'elite_circle',
      period_start: '2025-12-01T00:00:00.000Z',
      period_end: '2026-01-01T00:00:00.000Z',
      credits_granted: 1,
      credits_used: 0,
      guest_invites_granted: 0,
      guest_invites_used: 0,
      circle_social_credits_granted: 2,
      circle_social_credits_used: 0,
      is_active: true,
    })

    await syncComplimentaryEntitlementCycles(harness.client, now)
    const active = harness.cycles.filter((cycle) => cycle.is_active)
    expect(active).toHaveLength(1)
    expect(active[0]).toMatchObject({
      period_start: '2026-03-01T00:00:00.000Z',
      period_end: '2026-03-20T00:00:00.000Z',
    })
    expect(Date.parse(active[0]?.period_end ?? '')).toBeGreaterThan(now.getTime())
  })

  it('leaves cancelled, past-due, and Connect cycles alone when revoke finds no override', async () => {
    const harness = createHarness({
      profiles: {
        cancelled: {
          membership_billing: { tier: 'elite_circle', subscription_status: 'cancelled' },
        },
        past_due: {
          membership_billing: { tier: 'elite_circle', subscription_status: 'past_due' },
        },
        connect: {
          membership_billing: { tier: 'connect', subscription_status: 'active' },
        },
      },
    })
    for (const userId of ['cancelled', 'past_due', 'connect'] as const) {
      harness.cycles.push({
        id: `${userId}-cycle`,
        user_id: userId,
        created_at: '2026-01-01T00:00:00.000Z',
        product_tier: 'elite_circle',
        period_start: '2026-03-01T00:00:00.000Z',
        period_end: '2026-04-01T00:00:00.000Z',
        credits_granted: 2,
        credits_used: 1,
        guest_invites_granted: 1,
        guest_invites_used: 0,
        circle_social_credits_granted: null,
        circle_social_credits_used: 0,
        is_active: true,
      })
      const result = await revokeMembershipAccessOverride(harness.client, {
        isAdmin: true,
        actorId: 'admin-1',
        memberId: userId,
      })
      expect(result).toEqual({ ok: true, revoked: false })
    }
    expect(harness.cycles.every((cycle) => cycle.is_active)).toBe(true)
    expect(harness.cycles.every((cycle) => cycle.credits_used === 1)).toBe(true)
  })

  it('keeps a cycle created before the complimentary override starts', async () => {
    const harness = createHarness({
      profiles: {
        'member-1': { membership_billing: { subscription_status: 'cancelled' } },
      },
      overrides: [
        {
          id: 'override-1',
          user_id: 'member-1',
          tier: 'elite_circle',
          starts_at: '2026-06-01T00:00:00.000Z',
          expires_at: null,
          revoked_at: null,
        },
      ],
    })
    harness.cycles.push({
      id: 'paid-before',
      user_id: 'member-1',
      created_at: '2026-01-15T00:00:00.000Z',
      product_tier: 'elite_circle',
      period_start: '2026-05-01T00:00:00.000Z',
      period_end: '2026-06-01T00:00:00.000Z',
      credits_granted: 2,
      credits_used: 1,
      guest_invites_granted: 1,
      guest_invites_used: 0,
      circle_social_credits_granted: null,
      circle_social_credits_used: 0,
      is_active: true,
    })

    const result = await revokeMembershipAccessOverride(harness.client, {
      isAdmin: true,
      actorId: 'admin-1',
      memberId: 'member-1',
    })
    expect(result).toEqual({ ok: true, revoked: true })
    expect(harness.cycles.find((cycle) => cycle.id === 'paid-before')).toMatchObject({
      is_active: true,
      credits_used: 1,
    })
  })

  it('does not end a pre-override cycle when the daily sync closes expired access', async () => {
    const harness = createHarness({
      profiles: {
        'expired-member': { membership_billing: { subscription_status: 'none' } },
      },
      overrides: [
        {
          id: 'override-expired',
          user_id: 'expired-member',
          tier: 'elite_circle',
          starts_at: '2026-06-01T00:00:00.000Z',
          expires_at: '2026-11-01T00:00:00.000Z',
          revoked_at: null,
        },
      ],
    })
    harness.cycles.push({
      id: 'paid-before',
      user_id: 'expired-member',
      created_at: '2026-01-15T00:00:00.000Z',
      product_tier: 'elite_circle',
      period_start: '2026-05-01T00:00:00.000Z',
      period_end: '2026-06-01T00:00:00.000Z',
      credits_granted: 2,
      credits_used: 0,
      guest_invites_granted: 1,
      guest_invites_used: 0,
      circle_social_credits_granted: null,
      circle_social_credits_used: 0,
      is_active: true,
    })

    const result = await syncComplimentaryEntitlementCycles(harness.client, NOW)
    expect(result.ended).toBe(0)
    expect(harness.cycles.find((cycle) => cycle.id === 'paid-before')?.is_active).toBe(true)
  })

  function openPaidCycle(id: string, userId: string, createdAt: string): Cycle {
    return {
      id,
      user_id: userId,
      created_at: createdAt,
      product_tier: 'elite_circle',
      period_start: '2026-03-01T00:00:00.000Z',
      period_end: '2026-04-01T00:00:00.000Z',
      credits_granted: 2,
      credits_used: 1,
      guest_invites_granted: 1,
      guest_invites_used: 0,
      circle_social_credits_granted: null,
      circle_social_credits_used: 0,
      is_active: true,
    }
  }

  it('keeps a paid cycle created after the override was revoked', async () => {
    const harness = createHarness({
      profiles: {
        cancelled: {
          membership_billing: { tier: 'elite_circle', subscription_status: 'cancelled' },
        },
        past_due: {
          membership_billing: { tier: 'inner_circle', subscription_status: 'past_due' },
        },
      },
      overrides: [
        {
          id: 'override-cancelled',
          user_id: 'cancelled',
          tier: 'elite_circle',
          starts_at: '2026-01-01T00:00:00.000Z',
          expires_at: '2026-12-31T00:00:00.000Z',
          revoked_at: '2026-02-01T00:00:00.000Z',
        },
        {
          id: 'override-past-due',
          user_id: 'past_due',
          tier: 'elite_circle',
          starts_at: '2026-01-01T00:00:00.000Z',
          expires_at: null,
          revoked_at: '2026-02-01T00:00:00.000Z',
        },
      ],
    })
    harness.cycles.push(
      openPaidCycle('cancelled-paid', 'cancelled', '2026-03-01T00:00:00.000Z'),
      openPaidCycle('past-due-paid', 'past_due', '2026-03-15T00:00:00.000Z')
    )

    const synced = await syncComplimentaryEntitlementCycles(harness.client, NOW)
    expect(synced.ended).toBe(0)
    expect(harness.cycles.every((cycle) => cycle.is_active && cycle.credits_used === 1)).toBe(
      true
    )

    for (const userId of ['cancelled', 'past_due']) {
      const result = await revokeMembershipAccessOverride(harness.client, {
        isAdmin: true,
        actorId: 'admin-1',
        memberId: userId,
      })
      expect(result).toEqual({ ok: true, revoked: false })
    }
    expect(harness.cycles.every((cycle) => cycle.is_active && cycle.credits_used === 1)).toBe(
      true
    )
  })

  it('keeps a paid cycle created after the override expired', async () => {
    const harness = createHarness({
      profiles: {
        cancelled: {
          membership_billing: { tier: 'elite_circle', subscription_status: 'cancelled' },
        },
        past_due: {
          membership_billing: { tier: 'inner_circle', subscription_status: 'past_due' },
        },
      },
      overrides: [
        {
          id: 'override-cancelled',
          user_id: 'cancelled',
          tier: 'elite_circle',
          starts_at: '2026-01-01T00:00:00.000Z',
          expires_at: '2026-02-01T00:00:00.000Z',
          revoked_at: null,
        },
        {
          id: 'override-past-due',
          user_id: 'past_due',
          tier: 'inner_circle',
          starts_at: '2026-01-01T00:00:00.000Z',
          expires_at: '2026-02-01T00:00:00.000Z',
          revoked_at: '2026-03-01T00:00:00.000Z',
        },
      ],
    })
    harness.cycles.push(
      openPaidCycle('cancelled-paid', 'cancelled', '2026-03-01T00:00:00.000Z'),
      openPaidCycle('past-due-paid', 'past_due', '2026-02-15T00:00:00.000Z')
    )

    const synced = await syncComplimentaryEntitlementCycles(harness.client, NOW)
    expect(synced.ended).toBe(0)
    expect(harness.cycles.every((cycle) => cycle.is_active)).toBe(true)

    for (const userId of ['cancelled', 'past_due']) {
      const result = await revokeMembershipAccessOverride(harness.client, {
        isAdmin: true,
        actorId: 'admin-1',
        memberId: userId,
      })
      expect(result.ok).toBe(true)
    }
    expect(harness.cycles.every((cycle) => cycle.is_active && cycle.credits_used === 1)).toBe(
      true
    )
  })

  it('does not treat a gap between two overrides as one window', async () => {
    const harness = createHarness({
      profiles: {
        'member-1': { membership_billing: { subscription_status: 'cancelled' } },
      },
      overrides: [
        {
          id: 'override-early',
          user_id: 'member-1',
          tier: 'elite_circle',
          starts_at: '2026-01-01T00:00:00.000Z',
          expires_at: null,
          revoked_at: '2026-02-01T00:00:00.000Z',
        },
        {
          id: 'override-later',
          user_id: 'member-1',
          tier: 'inner_circle',
          starts_at: '2026-08-01T00:00:00.000Z',
          expires_at: '2026-09-01T00:00:00.000Z',
          revoked_at: null,
        },
      ],
    })
    harness.cycles.push(openPaidCycle('between-overrides', 'member-1', '2026-04-01T00:00:00.000Z'))

    const synced = await syncComplimentaryEntitlementCycles(harness.client, NOW)
    expect(synced.ended).toBe(0)
    const result = await revokeMembershipAccessOverride(harness.client, {
      isAdmin: true,
      actorId: 'admin-1',
      memberId: 'member-1',
    })
    expect(result.ok).toBe(true)
    expect(harness.cycles.find((cycle) => cycle.id === 'between-overrides')?.is_active).toBe(
      true
    )
  })

  it('ends a cycle that was created while the override was active', async () => {
    const duringOverride = '2026-07-01T00:00:00.000Z'
    const revokeHarness = createHarness({
      profiles: {
        'member-1': { membership_billing: { subscription_status: 'none' } },
      },
      overrides: [
        {
          id: 'override-1',
          user_id: 'member-1',
          tier: 'elite_circle',
          starts_at: '2026-06-01T00:00:00.000Z',
          expires_at: null,
          revoked_at: null,
        },
      ],
    })
    revokeHarness.cycles.push(openPaidCycle('during-revoke', 'member-1', duringOverride))
    const revoked = await revokeMembershipAccessOverride(revokeHarness.client, {
      isAdmin: true,
      actorId: 'admin-1',
      memberId: 'member-1',
    })
    expect(revoked).toEqual({ ok: true, revoked: true })
    expect(revokeHarness.cycles.find((cycle) => cycle.id === 'during-revoke')?.is_active).toBe(
      false
    )

    const retryHarness = createHarness({
      profiles: {
        'member-1': { membership_billing: { subscription_status: 'cancelled' } },
      },
      overrides: [
        {
          id: 'override-1',
          user_id: 'member-1',
          tier: 'elite_circle',
          starts_at: '2026-06-01T00:00:00.000Z',
          expires_at: null,
          revoked_at: '2026-11-01T00:00:00.000Z',
        },
      ],
    })
    retryHarness.cycles.push(openPaidCycle('during-retry', 'member-1', duringOverride))
    const retried = await revokeMembershipAccessOverride(retryHarness.client, {
      isAdmin: true,
      actorId: 'admin-1',
      memberId: 'member-1',
    })
    expect(retried).toEqual({ ok: true, revoked: false })
    expect(retryHarness.cycles.find((cycle) => cycle.id === 'during-retry')?.is_active).toBe(
      false
    )

    const syncHarness = createHarness({
      profiles: {
        'member-1': { membership_billing: { subscription_status: 'past_due' } },
      },
      overrides: [
        {
          id: 'override-1',
          user_id: 'member-1',
          tier: 'elite_circle',
          starts_at: '2026-06-01T00:00:00.000Z',
          expires_at: '2026-11-01T00:00:00.000Z',
          revoked_at: null,
        },
      ],
    })
    syncHarness.cycles.push(openPaidCycle('during-sync', 'member-1', duringOverride))
    const synced = await syncComplimentaryEntitlementCycles(syncHarness.client, NOW)
    expect(synced.ended).toBe(1)
    expect(syncHarness.cycles.find((cycle) => cycle.id === 'during-sync')?.is_active).toBe(
      false
    )
  })

  it('ends a complimentary cycle when revoke is retried', async () => {
    const harness = createHarness({
      profiles: {
        'member-1': { membership_billing: { subscription_status: 'none' } },
      },
      overrides: [
        {
          id: 'override-1',
          user_id: 'member-1',
          tier: 'elite_circle',
          starts_at: '2026-06-01T00:00:00.000Z',
          expires_at: null,
          revoked_at: '2026-11-01T00:00:00.000Z',
        },
      ],
    })
    harness.cycles.push({
      id: 'comp-cycle',
      user_id: 'member-1',
      created_at: '2026-07-01T00:00:00.000Z',
      product_tier: 'elite_circle',
      period_start: '2026-11-01T00:00:00.000Z',
      period_end: '2026-12-01T00:00:00.000Z',
      credits_granted: 1,
      credits_used: 1,
      guest_invites_granted: 0,
      guest_invites_used: 0,
      circle_social_credits_granted: 2,
      circle_social_credits_used: 0,
      is_active: true,
    })

    const result = await revokeMembershipAccessOverride(harness.client, {
      isAdmin: true,
      actorId: 'admin-1',
      memberId: 'member-1',
    })
    expect(result).toEqual({ ok: true, revoked: false })
    expect(harness.cycles.find((cycle) => cycle.id === 'comp-cycle')?.is_active).toBe(false)
  })

  it('protects the daily cron with CRON_SECRET', () => {
    const route = readFileSync(
      resolve(process.cwd(), 'app/api/cron/complimentary-entitlement-cycles/route.ts'),
      'utf8'
    )
    const vercel = readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')
    expect(route).toContain('process.env.CRON_SECRET')
    expect(route).toContain('Bearer ${cronSecret}')
    expect(route).toContain('syncComplimentaryEntitlementCycles')
    expect(vercel).toContain('/api/cron/complimentary-entitlement-cycles')
    expect(vercel).toContain('0 12 * * *')
  })
})
