import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const MIGRATION = join(
  process.cwd(),
  'supabase/migrations/20261218160000_revoke_member_verification_column_updates.sql'
)

const REVOKED_FROM_AUTHENTICATED = [
  'id',
  'created_at',
  'role',
  'verified_at',
  'application_reviewed_at',
  'application_submitted_at',
  'admin_review_notes',
  'approval_gates',
  'verification_state',
  'identity_verification_status',
  'identity_verification_session_id',
  'identity_verified_at',
  'identity_verification_last_error',
  'identity_verification_provider',
  'identity_verification_event_at',
  'membership_billing',
  'premium_verification',
  'verified_phone_e164',
  'phone_verified_at',
  'messaging_suspended_at',
  'messaging_suspended_by',
  'messaging_suspension_reason',
  'messaging_entitlement_lost_at',
  'messaging_entitlement_restored_at',
  'profile_pending_revision',
  'profile_revision_status',
  'profile_revision_submitted_at',
  'profile_revision_reviewed_at',
  'profile_revision_admin_notes',
  'profile_revision_history',
] as const

const LEFT_GRANTED = [
  'essential_email_acknowledged',
  'email_marketing_opt_in',
  'given_name',
  'family_name',
  'application_status',
  'locality_confirmation',
  'sms_marketing_opt_in',
]

describe('profiles verification column privileges', () => {
  const sql = readFileSync(MIGRATION, 'utf8')

  it('revokes authenticated UPDATE on every server-owned column and asserts it', () => {
    const revoke = sql.slice(sql.indexOf('revoke update ('), sql.indexOf(') on table'))
    const assertion = sql.slice(sql.indexOf('blocked text[] := array['))

    for (const column of REVOKED_FROM_AUTHENTICATED) {
      expect(revoke).toContain(column)
      expect(assertion).toContain(`'${column}'`)
    }

    expect(sql).toContain(
      "has_column_privilege('authenticated', 'public.profiles'::regclass, col, 'UPDATE')"
    )
    expect(sql).toContain('raise exception')
    expect(sql).toContain('from public, anon, authenticated')
    expect(sql).not.toContain('to authenticated')
  })

  it('does not revoke consent, legal name, application status, or locality', () => {
    const revoke = sql.slice(sql.indexOf('revoke update ('), sql.indexOf(') on table'))
    for (const column of LEFT_GRANTED) {
      expect(revoke).not.toContain(column)
    }
  })
})
