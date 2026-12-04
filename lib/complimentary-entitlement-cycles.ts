import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import { complimentaryBenefitPackageForTier } from '@/lib/circle-benefit-packages'
import {
  deactivateActiveCycles,
  loadActiveEntitlementCycle,
  startEntitlementCycle,
} from '@/lib/membership-billing-cycles'
import {
  isActiveMembershipAccessOverride,
  type MembershipAccessOverrideTier,
} from '@/lib/membership-access-override'
import {
  currentlyEntitledBillingTier,
  parseMembershipBilling,
  type MembershipBilling,
} from '@/lib/membership-systems'

type AdminClient = SupabaseClient<Database>

export type ComplimentaryCycleStatus =
  | 'started'
  | 'kept'
  | 'skipped_paid'
  | 'ended'
  | 'none'
  | 'inactive'

type OverrideCycleInput = {
  userId: string
  tier: MembershipAccessOverrideTier
  startsAt: string
  expiresAt: string | null
  tierChanged?: boolean
  billing?: MembershipBilling
  now?: Date
}

export function hasActivePaidCircleSubscription(
  billing: MembershipBilling,
  now: Date = new Date()
): boolean {
  const entitled = currentlyEntitledBillingTier(billing, now)
  return entitled === 'inner_circle' || entitled === 'elite_circle'
}

export function addUtcMonths(from: Date, months: number): Date {
  const end = new Date(from.getTime())
  end.setUTCMonth(end.getUTCMonth() + months)
  return end
}

/** Monthly window that contains `now`, anchored to the override start. */
export function currentComplimentaryWindow(input: {
  startsAt: string
  expiresAt?: string | null
  now: Date
}): { periodStart: Date; periodEnd: Date } | null {
  const startsAt = new Date(input.startsAt)
  if (Number.isNaN(startsAt.getTime()) || startsAt.getTime() > input.now.getTime()) {
    return null
  }

  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null
  if (
    expiresAt &&
    (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= input.now.getTime())
  ) {
    return null
  }

  let periodStart = startsAt
  let periodEnd = addUtcMonths(periodStart, 1)
  while (
    periodEnd.getTime() <= input.now.getTime() &&
    (!expiresAt || periodEnd.getTime() < expiresAt.getTime())
  ) {
    periodStart = periodEnd
    periodEnd = addUtcMonths(periodStart, 1)
  }

  if (expiresAt && periodEnd.getTime() > expiresAt.getTime()) {
    periodEnd = expiresAt
  }
  if (periodEnd.getTime() <= periodStart.getTime()) return null
  if (periodStart.getTime() > input.now.getTime()) return null
  return { periodStart, periodEnd }
}

async function loadMembershipBilling(
  admin: AdminClient,
  userId: string
): Promise<MembershipBilling> {
  const { data, error } = await admin
    .from('profiles')
    .select('membership_billing')
    .eq('id', userId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return parseMembershipBilling(data?.membership_billing)
}

function windowStartingAt(
  periodStart: Date,
  expiresAt: string | null
): { periodStart: Date; periodEnd: Date } | null {
  let periodEnd = addUtcMonths(periodStart, 1)
  if (expiresAt) {
    const expires = new Date(expiresAt)
    if (Number.isNaN(expires.getTime()) || expires.getTime() <= periodStart.getTime()) {
      return null
    }
    if (expires.getTime() < periodEnd.getTime()) periodEnd = expires
  }
  if (periodEnd.getTime() <= periodStart.getTime()) return null
  return { periodStart, periodEnd }
}

/** Step month by month from an ended cycle until the window contains `now`. */
function renewalWindowContainingNow(input: {
  previousPeriodEnd: Date
  expiresAt: string | null
  now: Date
}): { periodStart: Date; periodEnd: Date } | null {
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null
  if (
    expiresAt &&
    (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= input.now.getTime())
  ) {
    return null
  }

  let periodStart = input.previousPeriodEnd
  if (Number.isNaN(periodStart.getTime())) return null
  let periodEnd = addUtcMonths(periodStart, 1)
  if (expiresAt && periodEnd.getTime() > expiresAt.getTime()) periodEnd = expiresAt

  while (
    periodEnd.getTime() <= input.now.getTime() &&
    (!expiresAt || periodEnd.getTime() < expiresAt.getTime())
  ) {
    const nextStart = periodEnd
    let nextEnd = addUtcMonths(nextStart, 1)
    if (expiresAt && nextEnd.getTime() > expiresAt.getTime()) nextEnd = expiresAt
    if (nextEnd.getTime() <= nextStart.getTime()) break
    periodStart = nextStart
    periodEnd = nextEnd
  }

  if (periodEnd.getTime() <= periodStart.getTime()) return null
  if (periodEnd.getTime() <= input.now.getTime()) return null
  if (periodStart.getTime() > input.now.getTime()) return null
  return { periodStart, periodEnd }
}

type CircleOverrideStamp = {
  tier: string
  starts_at: string
  expires_at: string | null
  revoked_at: string | null
}

function circleOverrideCanOwnCycle(row: CircleOverrideStamp, now: Date): boolean {
  if (row.tier !== 'inner_circle' && row.tier !== 'elite_circle') return false
  if (row.revoked_at) return true
  const startsAt = Date.parse(row.starts_at)
  if (Number.isNaN(startsAt)) return false
  const expiresAt = row.expires_at ? Date.parse(row.expires_at) : null
  if (expiresAt != null && !Number.isNaN(expiresAt) && expiresAt <= now.getTime()) {
    return true
  }
  return startsAt <= now.getTime()
}

/** Complimentary cycles are created at or after the override that granted them. */
export function activeCycleIsComplimentary(
  createdAt: string | null | undefined,
  overrides: CircleOverrideStamp[],
  now: Date
): boolean {
  const createdMs = createdAt ? Date.parse(createdAt) : Number.NaN
  if (Number.isNaN(createdMs)) return false
  return overrides.some((row) => {
    if (!circleOverrideCanOwnCycle(row, now)) return false
    const startsMs = Date.parse(row.starts_at)
    return !Number.isNaN(startsMs) && createdMs >= startsMs
  })
}

export async function endComplimentaryEntitlementCycle(
  admin: AdminClient,
  input: { userId: string; billing?: MembershipBilling; now?: Date }
): Promise<{ status: 'skipped_paid' | 'ended' | 'none' }> {
  const now = input.now ?? new Date()
  const billing = input.billing ?? (await loadMembershipBilling(admin, input.userId))
  if (hasActivePaidCircleSubscription(billing, now)) {
    return { status: 'skipped_paid' }
  }

  const { data: existing, error: cycleError } = await admin
    .from('membership_entitlement_cycles')
    .select('id, created_at')
    .eq('user_id', input.userId)
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (cycleError) throw new Error(cycleError.message)
  if (!existing) return { status: 'none' }

  const { data: overrides, error: overrideError } = await admin
    .from('membership_access_overrides')
    .select('tier, starts_at, expires_at, revoked_at')
    .eq('user_id', input.userId)
  if (overrideError) throw new Error(overrideError.message)
  if (!activeCycleIsComplimentary(existing.created_at, overrides ?? [], now)) {
    return { status: 'none' }
  }

  await deactivateActiveCycles(admin, input.userId)
  return { status: 'ended' }
}

export async function ensureComplimentaryEntitlementCycle(
  admin: AdminClient,
  input: OverrideCycleInput
): Promise<{ status: ComplimentaryCycleStatus; cycleId?: string }> {
  const now = input.now ?? new Date()
  const billing = input.billing ?? (await loadMembershipBilling(admin, input.userId))
  if (hasActivePaidCircleSubscription(billing, now)) {
    return { status: 'skipped_paid' }
  }

  const active = isActiveMembershipAccessOverride(
    {
      tier: input.tier,
      startsAt: input.startsAt,
      expiresAt: input.expiresAt,
      revokedAt: null,
    },
    now
  )
  if (!active) {
    const ended = await endComplimentaryEntitlementCycle(admin, {
      userId: input.userId,
      billing,
      now,
    })
    return { status: ended.status === 'ended' ? 'ended' : 'inactive' }
  }

  const existing = input.tierChanged
    ? null
    : await loadActiveEntitlementCycle(admin, input.userId)
  const periodEndMs = existing ? Date.parse(existing.period_end) : Number.NaN
  const periodStillOpen =
    existing != null && !Number.isNaN(periodEndMs) && periodEndMs > now.getTime()
  const tierChanged =
    input.tierChanged === true ||
    (existing != null && periodStillOpen && existing.product_tier !== input.tier)

  if (existing && periodStillOpen && existing.product_tier === input.tier) {
    return { status: 'kept', cycleId: existing.id }
  }

  const window = tierChanged
    ? windowStartingAt(now, input.expiresAt)
    : existing && !Number.isNaN(periodEndMs) && periodEndMs <= now.getTime()
      ? renewalWindowContainingNow({
          previousPeriodEnd: new Date(periodEndMs),
          expiresAt: input.expiresAt,
          now,
        })
      : currentComplimentaryWindow({
          startsAt: input.startsAt,
          expiresAt: input.expiresAt,
          now,
        })
  if (!window || window.periodEnd.getTime() <= now.getTime()) {
    return { status: 'inactive' }
  }

  const cycle = await startEntitlementCycle(admin, {
    userId: input.userId,
    productTier: input.tier,
    benefitPackage: complimentaryBenefitPackageForTier(input.tier),
    plan: 'monthly',
    periodStart: window.periodStart,
    periodEnd: window.periodEnd,
  })
  return { status: 'started', cycleId: cycle.id }
}

type OverrideRow = {
  id: string
  user_id: string
  tier: string
  starts_at: string
  expires_at: string | null
  revoked_at: string | null
}

async function loadOverrideRows(admin: AdminClient): Promise<OverrideRow[]> {
  const rows: OverrideRow[] = []
  let from = 0
  for (;;) {
    const { data, error } = await admin
      .from('membership_access_overrides')
      .select('id, user_id, tier, starts_at, expires_at, revoked_at')
      .order('id')
      .range(from, from + 999)
    if (error) throw new Error(error.message)
    const page = data ?? []
    rows.push(...page)
    if (page.length < 1000) return rows
    from += 1000
  }
}

async function loadBillingByUser(
  admin: AdminClient,
  userIds: string[]
): Promise<Map<string, MembershipBilling>> {
  const map = new Map<string, MembershipBilling>()
  for (let index = 0; index < userIds.length; index += 200) {
    const chunk = userIds.slice(index, index + 200)
    const { data, error } = await admin
      .from('profiles')
      .select('id, membership_billing')
      .in('id', chunk)
    if (error) throw new Error(error.message)
    for (const row of data ?? []) {
      map.set(row.id, parseMembershipBilling(row.membership_billing))
    }
  }
  return map
}

export async function syncComplimentaryEntitlementCycles(
  admin: AdminClient,
  now: Date = new Date()
): Promise<{
  started: number
  kept: number
  skippedPaid: number
  ended: number
  inactive: number
}> {
  const counts = {
    started: 0,
    kept: 0,
    skippedPaid: 0,
    ended: 0,
    inactive: 0,
  }
  const rows = await loadOverrideRows(admin)
  const byUser = new Map<string, OverrideRow[]>()
  for (const row of rows) {
    const list = byUser.get(row.user_id) ?? []
    list.push(row)
    byUser.set(row.user_id, list)
  }

  const billingByUser = await loadBillingByUser(admin, [...byUser.keys()])

  for (const [userId, userRows] of byUser) {
    const billing = billingByUser.get(userId)
    const active = userRows
      .filter(
        (row) =>
          (row.tier === 'inner_circle' || row.tier === 'elite_circle') &&
          isActiveMembershipAccessOverride(
            {
              tier: row.tier,
              startsAt: row.starts_at,
              expiresAt: row.expires_at,
              revokedAt: row.revoked_at,
            },
            now
          )
      )
      .sort(
        (left, right) =>
          Date.parse(right.starts_at) - Date.parse(left.starts_at)
      )

    if (active.length > 0) {
      const row = active[0]
      const result = await ensureComplimentaryEntitlementCycle(admin, {
        userId,
        tier: row.tier as MembershipAccessOverrideTier,
        startsAt: row.starts_at,
        expiresAt: row.expires_at,
        billing,
        now,
      })
      if (result.status === 'started') counts.started += 1
      else if (result.status === 'kept') counts.kept += 1
      else if (result.status === 'skipped_paid') counts.skippedPaid += 1
      else counts.inactive += 1
      continue
    }

    const ended = await endComplimentaryEntitlementCycle(admin, {
      userId,
      billing,
      now,
    })
    if (ended.status === 'ended') counts.ended += 1
    else if (ended.status === 'skipped_paid') counts.skippedPaid += 1
    else counts.inactive += 1
  }

  return counts
}
