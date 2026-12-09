import { readFileSync } from 'node:fs'
import path from 'node:path'
import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * Disposable loopback database only. Applies the collected-amount migration
 * file after a minimal fixture. Does not connect to a hosted project.
 */

const DATABASE_NAME = 'hsc_event_promo_amount_test'
const MIGRATION_PATH = path.join(
  process.cwd(),
  'supabase/migrations/20261209120000_event_checkout_collected_amount.sql'
)

const EVENT_A = '11111111-1111-4111-8111-111111111111'
const EVENT_B = '22222222-2222-4222-8222-222222222222'
const MEMBER_A = '33333333-3333-4333-8333-333333333333'
const MEMBER_B = '44444444-4444-4444-8444-444444444444'
const MEMBER_C = '55555555-5555-4555-8555-555555555555'
const GUEST_PARTIAL = '66666666-6666-4666-8666-666666666666'
const GUEST_LEGACY = '77777777-7777-4777-8777-777777777777'
const GUEST_ZERO = '88888888-8888-4888-8888-888888888888'
const GUEST_NEGATIVE = '99999999-9999-4999-8999-999999999999'
const GUEST_RETRY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function assertTarget() {
  if (process.env.EVENT_PROMO_AMOUNT_DESTRUCTIVE_TEST !== '1') {
    throw new Error('EVENT_PROMO_AMOUNT_DESTRUCTIVE_TEST=1 is required.')
  }
  const raw = process.env.EVENT_PROMO_AMOUNT_DATABASE_URL?.trim() ?? ''
  if (!raw) {
    throw new Error('EVENT_PROMO_AMOUNT_DATABASE_URL must name the disposable database.')
  }
  const url = new URL(raw)
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname)) {
    throw new Error('Event promo SQL is limited to loopback.')
  }
  if (url.pathname !== `/${DATABASE_NAME}`) {
    throw new Error(`Event promo SQL is limited to ${DATABASE_NAME}.`)
  }
  return raw
}

const databaseUrl = assertTarget()
const maintenanceUrl = new URL(databaseUrl)
maintenanceUrl.pathname = '/postgres'

let db: Client

async function query(sql: string, values: unknown[] = []) {
  return db.query(sql, values)
}

async function asService<T>(fn: () => Promise<T>): Promise<T> {
  await query(`select set_config('request.jwt.claim.role', 'service_role', false)`)
  await query('set role service_role')
  try {
    return await fn()
  } finally {
    await query('reset role')
    await query(`select set_config('request.jwt.claim.role', '', false)`)
  }
}

async function confirm(input: {
  kind: 'event_attendee' | 'guest_event_registration'
  eventId: string
  userId: string | null
  registrationId: string | null
  amount: number | null
}) {
  return query(
    `select public.confirm_event_admission(
      $1, $2, $3, $4, 'paid', $5, 'paid', null
    ) as result`,
    [input.kind, input.eventId, input.userId, input.registrationId, input.amount]
  )
}

describe('collected event admission amounts', () => {
  beforeAll(async () => {
    const maintenance = new Client({ connectionString: maintenanceUrl.toString() })
    await maintenance.connect()
    try {
      const current = await maintenance.query('select current_database() as name')
      if (current.rows[0]?.name !== 'postgres') {
        throw new Error('Refusing to replace a database from a non-maintenance connection.')
      }
      await maintenance.query(
        `select pg_terminate_backend(pid)
         from pg_stat_activity
         where datname = $1 and pid <> pg_backend_pid()`,
        [DATABASE_NAME]
      )
      await maintenance.query(`drop database if exists ${DATABASE_NAME}`)
      await maintenance.query(`create database ${DATABASE_NAME}`)
    } finally {
      await maintenance.end()
    }

    db = new Client({ connectionString: databaseUrl })
    await db.connect()
    const connected = await query('select current_database() as name')
    if (connected.rows[0]?.name !== DATABASE_NAME) {
      throw new Error('Connected database is not the disposable event promo database.')
    }

    await query(`
      create schema if not exists auth;
      do $$ begin create role anon; exception when duplicate_object then null; end $$;
      do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
      do $$ begin create role service_role; exception when duplicate_object then null; end $$;
      create or replace function auth.role() returns text
      language sql stable as $$
        select nullif(current_setting('request.jwt.claim.role', true), '')
      $$;
      create table public.events (
        id uuid primary key,
        title text not null
      );
      create table public.event_attendees (
        id uuid primary key default gen_random_uuid(),
        event_id uuid not null references public.events (id),
        user_id uuid not null,
        status text not null,
        payment_status text,
        confirmation_code text,
        confirmed_at timestamptz,
        admission_source text,
        amount_paid_cents integer,
        unique (event_id, user_id),
        unique (confirmation_code),
        check (amount_paid_cents is null or amount_paid_cents >= 0)
      );
      create table public.guest_event_registrations (
        id uuid primary key,
        event_id uuid not null references public.events (id),
        status text not null,
        amount_cents integer not null check (amount_cents > 0),
        confirmation_code text,
        confirmed_at timestamptz,
        admission_source text,
        amount_paid_cents integer,
        unique (confirmation_code),
        check (amount_paid_cents is null or amount_paid_cents >= 0)
      );
      create table public.event_ticket_emails (
        id uuid primary key default gen_random_uuid(),
        registration_kind text not null,
        registration_id uuid not null,
        email_type text not null,
        status text not null,
        attempts integer not null,
        next_attempt_at timestamptz,
        credits_remaining integer,
        unique (registration_kind, registration_id, email_type)
      );
      create or replace function public.generate_event_confirmation_code()
      returns text
      language plpgsql
      set search_path = public
      as $$
      declare
        alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        code text := '';
        index integer;
      begin
        for index in 1..8 loop
          code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::integer, 1);
        end loop;
        return code;
      end;
      $$;
    `)

    const tablesBefore = await query(
      `select c.relname
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'
       order by 1`
    )
    await query(readFileSync(MIGRATION_PATH, 'utf8'))
    const tablesAfter = await query(
      `select c.relname
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'
       order by 1`
    )
    expect(tablesAfter.rows).toEqual(tablesBefore.rows)
    const counts = await query(`
      select
        (select count(*) from public.event_attendees) as attendees,
        (select count(*) from public.guest_event_registrations) as guests,
        (select count(*) from public.event_ticket_emails) as emails
    `)
    expect(counts.rows[0]).toMatchObject({ attendees: '0', guests: '0', emails: '0' })

    await query(
      `insert into public.events (id, title) values ($1, 'Rooftop'), ($2, 'Other')`,
      [EVENT_A, EVENT_B]
    )
    await query(
      `insert into public.event_attendees (event_id, user_id, status, payment_status)
       values ($1, $2, 'going', 'paid'), ($1, $3, 'going', 'paid'), ($1, $4, 'going', 'paid')`,
      [EVENT_A, MEMBER_A, MEMBER_B, MEMBER_C]
    )
    await query(
      `insert into public.guest_event_registrations (id, event_id, status, amount_cents)
       values
         ($1, $2, 'paid', 2500),
         ($3, $2, 'paid', 1800),
         ($4, $5, 'paid', 2500),
         ($6, $2, 'paid', 2500),
         ($7, $2, 'pending_payment', 2500)`,
      [GUEST_PARTIAL, EVENT_A, GUEST_LEGACY, GUEST_ZERO, EVENT_B, GUEST_NEGATIVE, GUEST_RETRY]
    )
  })

  afterAll(async () => {
    if (db) await db.end()
    const maintenance = new Client({ connectionString: maintenanceUrl.toString() })
    await maintenance.connect()
    try {
      const current = await maintenance.query('select current_database() as name')
      if (current.rows[0]?.name !== 'postgres') return
      await maintenance.query(
        `select pg_terminate_backend(pid)
         from pg_stat_activity
         where datname = $1 and pid <> pg_backend_pid()`,
        [DATABASE_NAME]
      )
      await maintenance.query(`drop database if exists ${DATABASE_NAME}`)
    } finally {
      await maintenance.end()
    }
  })

  it('keeps the function signature, security mode, search path, and grants', async () => {
    const meta = await query(`
      select
        pg_get_function_identity_arguments(p.oid) as args,
        p.prosecdef,
        p.proconfig,
        p.proacl::text as acl
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'confirm_event_admission'
    `)
    expect(meta.rows).toHaveLength(1)
    expect(meta.rows[0].args).toBe(
      'p_registration_kind text, p_event_id uuid, p_user_id uuid, p_registration_id uuid, p_admission_source text, p_amount_paid_cents integer, p_payment_status text, p_credits_remaining integer'
    )
    expect(meta.rows[0].prosecdef).toBe(true)
    expect(meta.rows[0].proconfig).toEqual(['search_path=public'])
    const acl = String(meta.rows[0].acl)
    expect(acl).toContain('service_role=X/')
    expect(acl).not.toMatch(/(^|\{|,)=X\//)

    await query(`select set_config('request.jwt.claim.role', 'authenticated', false)`)
    await query('set role authenticated')
    await expect(
      confirm({
        kind: 'event_attendee',
        eventId: EVENT_A,
        userId: MEMBER_A,
        registrationId: null,
        amount: 1500,
      })
    ).rejects.toMatchObject({ code: '42501' })
    await query('reset role')
  })

  it('stores partial, zero, and legacy guest amounts and rejects a negative amount', async () => {
    const partial = await asService(() =>
      confirm({
        kind: 'guest_event_registration',
        eventId: EVENT_A,
        userId: null,
        registrationId: GUEST_PARTIAL,
        amount: 1500,
      })
    )
    const legacy = await asService(() =>
      confirm({
        kind: 'guest_event_registration',
        eventId: EVENT_A,
        userId: null,
        registrationId: GUEST_LEGACY,
        amount: null,
      })
    )
    const zero = await asService(() =>
      confirm({
        kind: 'guest_event_registration',
        eventId: EVENT_B,
        userId: null,
        registrationId: GUEST_ZERO,
        amount: 0,
      })
    )
    await expect(
      asService(() =>
        confirm({
          kind: 'guest_event_registration',
          eventId: EVENT_A,
          userId: null,
          registrationId: GUEST_NEGATIVE,
          amount: -1,
        })
      )
    ).rejects.toMatchObject({ code: '22023' })

    const rows = await query(
      `select id, amount_cents, amount_paid_cents, confirmed_at is not null as confirmed
       from public.guest_event_registrations
       order by id`
    )
    const byId = new Map(rows.rows.map((row) => [row.id, row]))
    expect(byId.get(GUEST_PARTIAL)).toMatchObject({
      amount_cents: 2500,
      amount_paid_cents: 1500,
      confirmed: true,
    })
    expect(byId.get(GUEST_LEGACY)).toMatchObject({
      amount_cents: 1800,
      amount_paid_cents: 1800,
      confirmed: true,
    })
    expect(byId.get(GUEST_ZERO)).toMatchObject({
      amount_cents: 2500,
      amount_paid_cents: 0,
      confirmed: true,
    })
    expect(byId.get(GUEST_NEGATIVE)).toMatchObject({
      amount_cents: 2500,
      amount_paid_cents: null,
      confirmed: false,
    })
    expect(byId.get(GUEST_RETRY)).toMatchObject({
      amount_paid_cents: null,
      confirmed: false,
    })
    expect(partial.rows[0].result.ok).toBe(true)
    expect(legacy.rows[0].result.ok).toBe(true)
    expect(zero.rows[0].result.already_confirmed).toBe(false)
  })

  it('keeps the first guest amount and one ticket when the same confirmation is replayed', async () => {
    const again = await asService(() =>
      confirm({
        kind: 'guest_event_registration',
        eventId: EVENT_A,
        userId: null,
        registrationId: GUEST_PARTIAL,
        amount: 0,
      })
    )
    expect(again.rows[0].result).toMatchObject({
      ok: true,
      already_confirmed: true,
    })
    const row = await query(
      `select amount_paid_cents, confirmation_code
       from public.guest_event_registrations where id = $1`,
      [GUEST_PARTIAL]
    )
    const emails = await query(
      `select count(*)::int as n
       from public.event_ticket_emails
       where registration_kind = 'guest_event_registration' and registration_id = $1`,
      [GUEST_PARTIAL]
    )
    expect(row.rows[0].amount_paid_cents).toBe(1500)
    expect(emails.rows[0].n).toBe(1)
    expect(row.rows[0].confirmation_code).toBe(again.rows[0].result.confirmation_code)
  })

  it('keeps member amounts on the supplied value, including zero, and leaves another member unchanged', async () => {
    await expect(
      asService(() =>
        confirm({
          kind: 'event_attendee',
          eventId: EVENT_A,
          userId: MEMBER_A,
          registrationId: null,
          amount: null,
        })
      )
    ).rejects.toMatchObject({ code: '22023' })
    await expect(
      asService(() =>
        confirm({
          kind: 'event_attendee',
          eventId: EVENT_A,
          userId: MEMBER_A,
          registrationId: null,
          amount: -5,
        })
      )
    ).rejects.toMatchObject({ code: '22023' })

    await asService(() =>
      confirm({
        kind: 'event_attendee',
        eventId: EVENT_A,
        userId: MEMBER_A,
        registrationId: null,
        amount: 1500,
      })
    )
    const replay = await asService(() =>
      confirm({
        kind: 'event_attendee',
        eventId: EVENT_A,
        userId: MEMBER_A,
        registrationId: null,
        amount: 0,
      })
    )
    await asService(() =>
      confirm({
        kind: 'event_attendee',
        eventId: EVENT_A,
        userId: MEMBER_B,
        registrationId: null,
        amount: 0,
      })
    )

    const rows = await query(
      `select user_id, amount_paid_cents, confirmed_at is not null as confirmed
       from public.event_attendees order by user_id`
    )
    const byUser = new Map(rows.rows.map((row) => [row.user_id, row]))
    expect(byUser.get(MEMBER_A)).toMatchObject({
      amount_paid_cents: 1500,
      confirmed: true,
    })
    expect(byUser.get(MEMBER_B)).toMatchObject({
      amount_paid_cents: 0,
      confirmed: true,
    })
    expect(byUser.get(MEMBER_C)).toMatchObject({
      amount_paid_cents: null,
      confirmed: false,
    })
    expect(replay.rows[0].result.already_confirmed).toBe(true)
    const emails = await query(
      `select count(*)::int as n
       from public.event_ticket_emails emails
       join public.event_attendees attendees on attendees.id = emails.registration_id
       where attendees.user_id = $1`,
      [MEMBER_A]
    )
    expect(emails.rows[0].n).toBe(1)
  })

  it('confirms a paid guest exactly once after a failed confirmation', async () => {
    await query(
      `update public.guest_event_registrations set status = 'paid' where id = $1`,
      [GUEST_RETRY]
    )
    const wrongEvent = await asService(() =>
      confirm({
        kind: 'guest_event_registration',
        eventId: EVENT_B,
        userId: null,
        registrationId: GUEST_RETRY,
        amount: 900,
      })
    )
    expect(wrongEvent.rows[0].result).toEqual({
      ok: false,
      error: 'registration_not_found',
    })
    await expect(
      asService(() =>
        confirm({
          kind: 'guest_event_registration',
          eventId: EVENT_A,
          userId: null,
          registrationId: GUEST_RETRY,
          amount: -1,
        })
      )
    ).rejects.toMatchObject({ code: '22023' })

    const first = await asService(() =>
      confirm({
        kind: 'guest_event_registration',
        eventId: EVENT_A,
        userId: null,
        registrationId: GUEST_RETRY,
        amount: 900,
      })
    )
    const second = await asService(() =>
      confirm({
        kind: 'guest_event_registration',
        eventId: EVENT_A,
        userId: null,
        registrationId: GUEST_RETRY,
        amount: 0,
      })
    )
    const row = await query(
      `select status, amount_paid_cents, confirmation_code
       from public.guest_event_registrations where id = $1`,
      [GUEST_RETRY]
    )
    const emails = await query(
      `select count(*)::int as n from public.event_ticket_emails
       where registration_id = $1`,
      [GUEST_RETRY]
    )
    expect(first.rows[0].result).toMatchObject({ ok: true, already_confirmed: false })
    expect(second.rows[0].result).toMatchObject({
      ok: true,
      already_confirmed: true,
      confirmation_code: first.rows[0].result.confirmation_code,
    })
    expect(row.rows[0]).toMatchObject({ status: 'paid', amount_paid_cents: 900 })
    expect(emails.rows[0].n).toBe(1)
  })

  it('confirms a paid member exactly once after a failed confirmation', async () => {
    await expect(
      asService(() =>
        confirm({
          kind: 'event_attendee',
          eventId: EVENT_A,
          userId: MEMBER_C,
          registrationId: null,
          amount: -20,
        })
      )
    ).rejects.toMatchObject({ code: '22023' })

    const before = await query(
      `select amount_paid_cents, confirmed_at from public.event_attendees where user_id = $1`,
      [MEMBER_C]
    )
    expect(before.rows[0]).toMatchObject({
      amount_paid_cents: null,
      confirmed_at: null,
    })

    const first = await asService(() =>
      confirm({
        kind: 'event_attendee',
        eventId: EVENT_A,
        userId: MEMBER_C,
        registrationId: null,
        amount: 3200,
      })
    )
    const second = await asService(() =>
      confirm({
        kind: 'event_attendee',
        eventId: EVENT_A,
        userId: MEMBER_C,
        registrationId: null,
        amount: 100,
      })
    )
    const row = await query(
      `select amount_paid_cents from public.event_attendees where user_id = $1`,
      [MEMBER_C]
    )
    const emails = await query(
      `select count(*)::int as n
       from public.event_ticket_emails emails
       join public.event_attendees attendees on attendees.id = emails.registration_id
       where attendees.user_id = $1`,
      [MEMBER_C]
    )
    expect(first.rows[0].result.already_confirmed).toBe(false)
    expect(second.rows[0].result).toMatchObject({
      ok: true,
      already_confirmed: true,
      confirmation_code: first.rows[0].result.confirmation_code,
    })
    expect(row.rows[0].amount_paid_cents).toBe(3200)
    expect(emails.rows[0].n).toBe(1)
  })
})
