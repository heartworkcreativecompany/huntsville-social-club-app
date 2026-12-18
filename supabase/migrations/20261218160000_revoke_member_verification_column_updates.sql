-- Members authenticate as the `authenticated` role. Table UPDATE on profiles
-- was already revoked; column UPDATE grants from
-- 20261007180000_signup_email_consent.sql still let a member set their own
-- verification, role, billing, and review columns through the Supabase API.
-- Identity and those other server-owned fields are written with the service
-- role. This does not change email-consent grants or given_name / family_name.

revoke update (
  id,
  created_at,
  role,
  verified_at,
  application_reviewed_at,
  application_submitted_at,
  admin_review_notes,
  approval_gates,
  verification_state,
  identity_verification_status,
  identity_verification_session_id,
  identity_verified_at,
  identity_verification_last_error,
  identity_verification_provider,
  identity_verification_event_at,
  membership_billing,
  premium_verification,
  verified_phone_e164,
  phone_verified_at,
  messaging_suspended_at,
  messaging_suspended_by,
  messaging_suspension_reason,
  messaging_entitlement_lost_at,
  messaging_entitlement_restored_at,
  profile_pending_revision,
  profile_revision_status,
  profile_revision_submitted_at,
  profile_revision_reviewed_at,
  profile_revision_admin_notes,
  profile_revision_history
) on table public.profiles from public, anon, authenticated;

do $assert_profile_column_update$
declare
  col text;
  blocked text[] := array[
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
    'profile_revision_history'
  ];
begin
  foreach col in array blocked loop
    if has_column_privilege('authenticated', 'public.profiles'::regclass, col, 'UPDATE') then
      raise exception 'authenticated can still update profiles.%', col;
    end if;
  end loop;
end
$assert_profile_column_update$;
