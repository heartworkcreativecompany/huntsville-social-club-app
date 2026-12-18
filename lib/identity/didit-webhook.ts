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
  identity_verification_event_at?: string
}

const DIDIT_PATCH_KEYS = new Set<string>([
  ...IDENTITY_SAFE_PROFILE_KEYS,
  'identity_verification_provider',
  'identity_verification_event_at',
])

export type DiditWebhookOutcome = 'handled' | 'duplicate' | 'ignored'

type DiditProfileRow = {
  id: string
  identity_verification_status: string
  identity_verification_session_id: string | null
  identity_verification_provider: string | null
  identity_verification_event_at: string | null
  approval_gates: unknown
  verification_state: unknown
}

export function buildDiditProfilePatch(input: {
  status: IdentityVerificationStatus
  sessionId: string
  existingGates: unknown
  existingVerification: unknown
  lastError: string | null
  eventAt: string | null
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
  if (input.eventAt) {
    patch.identity_verification_event_at = input.eventAt
  }

  for (const key of IDENTITY_FORBIDDEN_PROFILE_KEYS) {
    if (key in patch) {
      throw new Error(`Identity patch must not include ${key}`)
    }
  }

  for (const key of Object.keys(patch)) {
    if (!DIDIT_PATCH_KEYS.has(key)) {
      throw new Error(`Identity patch must not include ${key}`)
    }
  }

  return patch
}

/** Unix seconds on created_at, otherwise the same shape on timestamp. */
export function diditEventTimeIso(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const record = body as Record<string, unknown>
  return unixSecondsToIso(record.created_at) ?? unixSecondsToIso(record.timestamp)
}

function unixSecondsToIso(value: unknown): string | null {
  const seconds =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value)
        ? Number(value)
        : null
  if (seconds == null || !Number.isFinite(seconds)) return null
  const iso = new Date(seconds * 1000).toISOString()
  return Number.isNaN(Date.parse(iso)) ? null : iso
}

function eventIsOlderThan(stored: string | null, eventAt: string | null): boolean {
  if (!stored || !eventAt) return false
  return Date.parse(stored) > Date.parse(eventAt)
}

const PROFILE_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isDiditTestWebhook(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false
  const metadata = (body as Record<string, unknown>).metadata
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false
  return (metadata as Record<string, unknown>).test_webhook === true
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
  if (typeof record.vendor_data !== 'string' || !PROFILE_UUID.test(record.vendor_data)) {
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
  eventAt: string | null
  now?: string
}): { kind: 'ignore' } | { kind: 'apply'; patch: DiditProfilePatch } {
  const mapped = mapDiditIdentityStatus(input.diditStatus)
  if (!mapped || !input.profile) return { kind: 'ignore' }
  if (input.profile.identity_verification_provider !== 'didit') return { kind: 'ignore' }
  if (input.profile.identity_verification_session_id !== input.sessionId) {
    return { kind: 'ignore' }
  }
  if (input.profile.id.length === 0) return { kind: 'ignore' }
  if (eventIsOlderThan(input.profile.identity_verification_event_at, input.eventAt)) {
    return { kind: 'ignore' }
  }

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
      eventAt: input.eventAt,
      now: input.now,
    }),
  }
}

async function loadDiditProfile(
  admin: IdentityClient,
  profileId: string
): Promise<
  | { ok: true; profile: DiditProfileRow | null }
  | { ok: false }
> {
  const { data, error } = await admin
    .from('profiles')
    .select(
      'id, identity_verification_status, identity_verification_session_id, identity_verification_provider, identity_verification_event_at, approval_gates, verification_state'
    )
    .eq('id', profileId)
    .maybeSingle()

  if (error) return { ok: false }
  return { ok: true, profile: data }
}

async function recordDiditEvent(
  admin: IdentityClient,
  eventId: string
): Promise<'recorded' | 'duplicate'> {
  const inserted = await admin.from('didit_webhook_events').insert({
    event_key: eventId,
  })
  if (!inserted.error) return 'recorded'
  if (inserted.error.code === '23505') return 'duplicate'
  throw new Error('Didit webhook event insert failed')
}

export async function applyDiditWebhook(
  admin: IdentityClient,
  body: unknown
): Promise<DiditWebhookOutcome> {
  if (isDiditTestWebhook(body)) return 'ignored'
  const event = sessionStatusEvent(body)
  if (!event) return 'ignored'

  const seen = await admin
    .from('didit_webhook_events')
    .select('event_key')
    .eq('event_key', event.eventId)
    .maybeSingle()
  if (seen.error) throw new Error('Didit webhook event lookup failed')
  if (seen.data) return 'duplicate'

  const loaded = await loadDiditProfile(admin, event.vendorData)
  if (!loaded.ok) throw new Error('Didit profile lookup failed')

  const inPerson = loaded.profile
    ? await lookupActiveInPersonIdentity(admin, loaded.profile.id)
    : { ok: true as const, record: null }
  if (!inPerson.ok) throw new Error('Didit in-person lookup failed')

  const eventAt = diditEventTimeIso(body)
  const decision = decideDiditProfileWrite({
    diditStatus: event.status,
    sessionId: event.sessionId,
    profile: loaded.profile,
    inPersonVerified: Boolean(inPerson.record),
    lastError:
      mapDiditIdentityStatus(event.status) === 'requires_input'
        ? diditMemberRetryReason(body)
        : null,
    eventAt,
  })
  if (decision.kind === 'ignore') {
    const recorded = await recordDiditEvent(admin, event.eventId)
    return recorded === 'duplicate' ? 'duplicate' : 'ignored'
  }

  let query = admin
    .from('profiles')
    .update(decision.patch)
    .eq('id', event.vendorData)
    .eq('identity_verification_session_id', event.sessionId)
    .eq('identity_verification_provider', 'didit')
  if (decision.patch.identity_verification_event_at) {
    query = query.or(
      `identity_verification_event_at.is.null,identity_verification_event_at.lte."${decision.patch.identity_verification_event_at}"`
    )
  }
  if (decision.patch.identity_verification_status !== 'verified') {
    query = query.neq('identity_verification_status', 'verified')
  }
  const updated = await query.select('id')
  if (updated.error) throw new Error('Didit profile update failed')

  const recorded = await recordDiditEvent(admin, event.eventId)
  if (recorded === 'duplicate') return 'duplicate'
  return updated.data && updated.data.length > 0 ? 'handled' : 'ignored'
}
