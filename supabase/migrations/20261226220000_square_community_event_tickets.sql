-- Square as an optional ticket processor for community events.
-- Default remains Stripe. Only admins may change events.payment_provider.
-- Square checkout rows and webhook IDs are service-role only.

alter table public.events
  add column if not exists payment_provider text not null default 'stripe';

alter table public.events
  drop constraint if exists events_payment_provider_check;

alter table public.events
  add constraint events_payment_provider_check
  check (payment_provider in ('stripe', 'square'));

comment on column public.events.payment_provider is
  'Ticket processor for this event. stripe is the default. square is for community events only.';

create or replace function public.events_enforce_payment_provider_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.payment_provider is distinct from 'stripe'
       and coalesce(auth.role(), '') is distinct from 'service_role'
       and not public.is_admin(auth.uid()) then
      raise exception 'Only admins can set the event ticket payment provider';
    end if;
  elsif tg_op = 'UPDATE' then
    if new.payment_provider is distinct from old.payment_provider
       and coalesce(auth.role(), '') is distinct from 'service_role'
       and not public.is_admin(auth.uid()) then
      raise exception 'Only admins can change the event ticket payment provider';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists events_enforce_payment_provider_admin on public.events;
create trigger events_enforce_payment_provider_admin
  before insert or update on public.events
  for each row
  execute function public.events_enforce_payment_provider_admin();

revoke all on function public.events_enforce_payment_provider_admin() from public;
revoke all on function public.events_enforce_payment_provider_admin() from anon;
revoke all on function public.events_enforce_payment_provider_admin() from authenticated;

create table if not exists public.square_event_checkouts (
  id uuid primary key default gen_random_uuid(),
  square_order_id text not null,
  square_payment_link_id text,
  square_payment_id text,
  buyer_kind text not null,
  event_id uuid references public.events (id) on delete set null,
  user_id uuid references public.profiles (id) on delete set null,
  guest_registration_id uuid references public.guest_event_registrations (id) on delete set null,
  expected_amount_cents integer not null,
  currency text not null default 'USD',
  location_id text not null,
  checkout_url text,
  idempotency_key text not null,
  status text not null default 'pending',
  expires_at timestamptz,
  paid_at timestamptz,
  payment_link_deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint square_event_checkouts_order_id_key unique (square_order_id),
  constraint square_event_checkouts_idempotency_key unique (idempotency_key),
  constraint square_event_checkouts_buyer_kind_check
    check (buyer_kind in ('member', 'guest')),
  constraint square_event_checkouts_buyer_ref_check
    check (
      (buyer_kind = 'member' and user_id is not null and guest_registration_id is null)
      or (buyer_kind = 'guest' and user_id is null)
    ),
  constraint square_event_checkouts_amount_positive
    check (expected_amount_cents > 0),
  constraint square_event_checkouts_status_check
    check (
      status = any (
        array[
          'pending'::text,
          'paid'::text,
          'expired'::text,
          'needs_review'::text,
          'failed'::text,
          'superseded'::text
        ]
      )
    )
);

create index if not exists square_event_checkouts_event_id_idx
  on public.square_event_checkouts (event_id);

create index if not exists square_event_checkouts_member_open_idx
  on public.square_event_checkouts (user_id, event_id, expected_amount_cents)
  where buyer_kind = 'member' and status = 'pending';

create unique index if not exists square_event_checkouts_one_pending_member_idx
  on public.square_event_checkouts (user_id, event_id)
  where buyer_kind = 'member' and status = 'pending' and user_id is not null and event_id is not null;

create index if not exists square_event_checkouts_needs_review_idx
  on public.square_event_checkouts (created_at desc)
  where status = 'needs_review';

create index if not exists square_event_checkouts_guest_pending_idx
  on public.square_event_checkouts (expires_at)
  where buyer_kind = 'guest' and status = 'pending';

comment on table public.square_event_checkouts is
  'Square-hosted ticket checkouts. Service role only. Square IDs stay out of Stripe columns.';

alter table public.square_event_checkouts enable row level security;

revoke all on table public.square_event_checkouts from public;
revoke all on table public.square_event_checkouts from anon;
revoke all on table public.square_event_checkouts from authenticated;
grant all on table public.square_event_checkouts to service_role;

create table if not exists public.square_webhook_events (
  event_id text primary key,
  event_type text not null,
  processed_at timestamptz not null default now()
);

create index if not exists square_webhook_events_processed_at_idx
  on public.square_webhook_events (processed_at desc);

comment on table public.square_webhook_events is
  'Processed Square webhook event IDs. Service role only.';

alter table public.square_webhook_events enable row level security;

revoke all on table public.square_webhook_events from public;
revoke all on table public.square_webhook_events from anon;
revoke all on table public.square_webhook_events from authenticated;
grant all on table public.square_webhook_events to service_role;
