-- Service-role writes have a null auth.uid(). guard_profile_application_status
-- treated that as a non-admin editing another member and rejected application
-- submit and admin status updates. Skip those member checks for the service
-- role and for the database owner. Timestamp side effects still run for every
-- caller.
--
-- Other profiles triggers were checked and do not use this auth.uid() assumption:
-- profiles_bump_application_submission_version only copies or increments the
-- version, profiles_guard_email_consent keys off current_user = consent_writer,
-- set_profiles_updated_at sets updated_at, and events_release_deleted_profile_hosts
-- clears host rows on delete.

create or replace function public.guard_profile_application_status()
returns trigger
language plpgsql
as $function$
begin
  if old.application_status is distinct from new.application_status then
    if coalesce(auth.role(), '') is distinct from 'service_role'
      and current_user not in ('service_role', 'postgres') then
      if not public.is_admin(auth.uid()) then
        if auth.uid() is distinct from new.id then
          raise exception 'Cannot change another member''s application status';
        end if;

        if new.application_status not in ('draft', 'submitted') then
          raise exception 'Members may only save draft or submit applications';
        end if;

        if old.application_status = 'approved' then
          raise exception 'Approved membership cannot be changed by the member';
        end if;

        if old.application_status = 'rejected'
          and new.application_status <> 'draft' then
          raise exception 'Rejected applications must be revised as a draft first';
        end if;
      end if;
    end if;

    if new.application_status = 'submitted' then
      new.application_submitted_at = coalesce(new.application_submitted_at, now());
    end if;

    if new.application_status in ('approved', 'rejected', 'needs_info', 'in_review') then
      new.application_reviewed_at = coalesce(new.application_reviewed_at, now());
    end if;

    if new.application_status = 'approved' then
      new.verified_at = coalesce(new.verified_at, now());
    end if;
  end if;

  return new;
end;
$function$;
