import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  resolve(
    process.cwd(),
    'supabase/migrations/20261218155000_allow_service_role_application_status.sql'
  ),
  'utf8'
)
const revokeMigration = readFileSync(
  resolve(
    process.cwd(),
    'supabase/migrations/20261218160000_revoke_member_verification_column_updates.sql'
  ),
  'utf8'
)
const consentMigration = readFileSync(
  resolve(
    process.cwd(),
    'supabase/migrations/20261007180000_signup_email_consent.sql'
  ),
  'utf8'
)
const versionMigration = readFileSync(
  resolve(
    process.cwd(),
    'supabase/migrations/20260901010000_add_application_submission_version_and_email_queue_state.sql'
  ),
  'utf8'
)

const guard = migration.match(
  /create or replace function public\.guard_profile_application_status\(\)[\s\S]*?\$function\$;/
)?.[0]

describe('service-role application status trigger', () => {
  it('skips member checks for the service role and still stamps review times', () => {
    expect(guard).toBeTruthy()
    expect(guard).toContain(
      "coalesce(auth.role(), '') is distinct from 'service_role'"
    )
    expect(guard).toContain("current_user not in ('service_role', 'postgres')")
    expect(guard).toContain(
      "Cannot change another member''s application status"
    )
    expect(guard).toContain('Members may only save draft or submit applications')
    expect(guard).toContain('Approved membership cannot be changed by the member')
    expect(guard).toContain('Rejected applications must be revised as a draft first')
    expect(guard).toContain(
      'new.application_submitted_at = coalesce(new.application_submitted_at, now())'
    )
    expect(guard).toContain(
      'new.application_reviewed_at = coalesce(new.application_reviewed_at, now())'
    )
    expect(guard).toContain('new.verified_at = coalesce(new.verified_at, now())')
  })

  it('leaves the consent guard and submission-version bump unchanged', () => {
    expect(migration).not.toContain(
      'create or replace function public.guard_profile_email_consent'
    )
    expect(migration).not.toContain(
      'create or replace function public.bump_application_submission_version'
    )
    expect(consentMigration).toContain(
      "current_user is distinct from 'consent_writer'"
    )
    expect(consentMigration).not.toContain('auth.uid() is distinct from new.id')
    expect(versionMigration).toContain(
      'new.application_submission_version := old.application_submission_version;'
    )
    expect(versionMigration).not.toContain('auth.uid()')
    expect(revokeMigration).toContain('revoke update (')
    expect(revokeMigration).not.toContain('guard_profile_application_status')
  })
})
