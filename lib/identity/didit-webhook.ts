import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database.types'
import { diditMemberRetryReason, mapDiditIdentityStatus } from '@/lib/identity/didit-status'
import { lookupActiveInPersonIdentity } from '@/lib/identity-verification-access'
import {
  gateStatusForIdentity,
  IDENTITY_FORBIDDEN_PROFILE_KEYS,
  IDENTITY_SAFE_PROFILE_KEYS,
  type IdentityProfilePatch,
  type IdentityVerificationStatus,
} from '@/lib/stripe/identity-status'
import {
  parseApprovalGates,
  parseVerificationState,
  verificationStateFromGates,
} from '@/lib/membership-systems'

type IdentityClient = SupabaseClient<Database>

export type DiditProfilePatch = IdentityProfilePatch & {
  identity_verification_provider: 'didit'
}

export type DiditWebhookOutcome = 'handled' | 'duplicate' | 'ignored'

type DiditProfileRow = {
  id: string
  identity_verification_status: string
  identity_verification_session_id: string | null
  identity_verification_provider: string | null
  approval_gates: unknown
  verification_state: unknown
}

export function buildDiditProfilePatch(input: {
  status: IdentityVerificationStatus
  sessionId: string
  existingGates: unknown
  existingVerification: unknown
  lastError: string | null
  now?: string
}): DiditProfilePatch {
  const now = input.now ?? new Date().toISOString()
  const gates = parseApprovalGates(input.existingGates)
  gates.identity_verified = gateStatusForIdentity(input.status)
  const verification_state = verificationStateFromGates(
    gates,
    parseVerificationState(input.existingVerification)
  )
  if (input.status === 'verified') {
    verification_state.id_verified = 'approved'
  } else if (input.status === 'requires_input') {
    verification_state.id_verified = 'needs_followup'
  } else if (input.status === 'processing' || input.status === 'pending') {
    verification_state.id_verified = 'pending_review'
  } else {
    verification_state.id_verified = 'incomplete'
  }

  const patch: DiditProfilePatch = {
    identity_verification_status: input.status,
    identity_verification_session_id: input.sessionId,
    identity_verified_at: input.status === 'verified' ? now : null,
    identity_verification_last_error:
      input.status === 'requires_input' ? input.lastError : null,
    approval_gates: gates,
    verification_state,
    updated_at: now,
    identity_verification_provider: 'didit',
  }

  for (const key of IDENTITY_FORBIDDEN_PROFILE_KEYS) {
    if (key in patch) {
      throw new Error(`Identity patch must not include ${key}`)
    }
  }

  const allowed = new Set<string>([
    ...IDENTITY_SAFE_PROFILE_KEYS,
    'identity_verification_provider',
  ])
  for (const key of Object.keys(patch)) {
    if (!allowed.has(key)) {
      throw new Error(`Identity patch must not include ${key}`)
    }
  }

  return patch
}

function sessionStatusEvent(body: unknown): {
  eventId: string
  sessionId: string
  vendorData: string
  status: string
} | null {
  if (!body || typeof body !== 'object') return null
  const record = body as Record<string, unknown>
  if (record.webhook_type !== 'status.updated') return null
  if (typeof record.event_id !== 'string' || record.event_id.length === 0) return null
  if (typeof record.session_id !== 'string' || record.session_id.length === 0) {
    return null
  }
  if (typeof record.vendor_data !== 'string' || record.vendor_data.length === 0) {
    return null
  }
  if (typeof record.status !== 'string' || record.status.length === 0) return null
  return {
    eventId: record.event_id,
    sessionId: record.session_id,
    vendorData: record.vendor_data,
    status: record.status,
  }
}

export function decideDiditProfileWrite(input: {
  diditStatus: string
  sessionId: string
  profile: DiditProfileRow | null
  inPersonVerified: boolean
  lastError: string | null
  now?: string
}): { kind: 'ignore' } | { kind: 'apply'; patch: DiditProfilePatch } {
  const mapped = mapDiditIdentityStatus(input.diditStatus)
  if (!mapped || !input.profile) return { kind: 'ignore' }
  if (input.profile.identity_verification_provider !== 'didit') return { kind: 'ignore' }
  if (input.profile.identity_verification_session_id !== input.sessionId) {
    return { kind: 'ignore' }
  }
  if (input.profile.id.length === 0) return { kind: 'ignore' }

  const alreadyVerified =
    input.profile.identity_verification_status === 'verified' || input.inPersonVerified
  if (alreadyVerified && mapped !== 'verified') return { kind: 'ignore' }

  return {
    kind: 'apply',
    patch: buildDiditProfilePatch({
      status: mapped,
      sessionId: input.sessionId,
      existingGates: input.profile.approval_gates,
      existingVerification: input.profile.verification_state,
      lastError: input.lastError,
      now: input.now,
    }),
  }
}

async function loadDiditProfile(
  admin: IdentityClient,
  profileId: string
): Promise<DiditProfileRow | null> {
  const { data, error } = await admin
    .from('profiles')
    .select(
      'id, identity_verification_status, identity_verification_session_id, identity_verification_provider, approval_gates, verification_state'
    )
    .eq('id', profileId)
    .maybeSingle()

  if (error || !data) return null
  return data
}

export async function applyDiditWebhook(
  admin: IdentityClient,
  body: unknown
): Promise<DiditWebhookOutcome> {
  const event = sessionStatusEvent(body)
  if (!event) return 'ignored'

  const inserted = await admin.from('didit_webhook_events').insert({
    event_key: event.eventId,
  })
  if (inserted.error) {
    if (inserted.error.code === '23505') return 'duplicate'
    throw new Error('Didit webhook event insert failed')
  }

  try {
    const profile = await loadDiditProfile(admin, event.vendorData)
    const inPerson = profile
      ? await lookupActiveInPersonIdentity(admin, profile.id)
      : { ok: true as const, record: null }
    if (!inPerson.ok) throw new Error('Didit in-person lookup failed')

    const decision = decideDiditProfileWrite({
      diditStatus: event.status,
      sessionId: event.sessionId,
      profile,
      inPersonVerified: Boolean(inPerson.record),
      lastError:
        mapDiditIdentityStatus(event.status) === 'requires_input'
          ? diditMemberRetryReason(body)
          : null,
    })
    if (decision.kind === 'ignore') return 'ignored'

    let query = admin
      .from('profiles')
      .update(decision.patch)
      .eq('id', event.vendorData)
      .eq('identity_verification_session_id', event.sessionId)
      .eq('identity_verification_provider', 'didit')
    if (decision.patch.identity_verification_status !== 'verified') {
      query = query.neq('identity_verification_status', 'verified')
    }
    const updated = await query.select('id')
    if (updated.error) throw new Error('Didit profile update failed')
    return 'handled'
  } catch (error) {
    await admin.from('didit_webhook_events').delete().eq('event_key', event.eventId)
    throw error
  }
}
