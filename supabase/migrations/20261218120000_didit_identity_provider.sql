-- Didit online identity provider.
-- Adds the provider column, the event time used to ignore older Didit
-- webhooks, and a webhook idempotency table.
-- Does not change identity_verification_status values or the in-person table.
-- Does not store document images, selfies, or decision payloads.

alter table public.profiles
  add column if not exists identity_verification_provider text;

alter table public.profiles
  add column if not exists identity_verification_event_at timestamptz;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_identity_verification_provider_check'
  ) then
    alter table public.profiles
      add constraint profiles_identity_verification_provider_check
      check (
        identity_verification_provider is null
        or identity_verification_provider = any (array['stripe'::text, 'didit'::text])
      );
  end if;
end $$;

comment on column public.profiles.identity_verification_provider is
  'Online identity provider for identity_verification_session_id: stripe or didit. Null when no online session has been stored. In-person verification is a separate table.';

comment on column public.profiles.identity_verification_event_at is
  'Time of the online identity event last applied. A Didit webhook older than this value does not overwrite the profile.';

update public.profiles
set identity_verification_provider = 'stripe'
where identity_verification_session_id is not null
  and identity_verification_provider is null;

create table if not exists public.didit_webhook_events (
  event_key text primary key,
  received_at timestamptz not null default now()
);

comment on table public.didit_webhook_events is
  'Idempotency keys for Didit webhooks. No decision payload, documents, or personal data.';

alter table public.didit_webhook_events enable row level security;

revoke all on table public.didit_webhook_events from anon, authenticated;
grant all on table public.didit_webhook_events to service_role;
