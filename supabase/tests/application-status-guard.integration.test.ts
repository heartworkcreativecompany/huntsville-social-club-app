import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Client } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

/**
 * Disposable loopback database only. Does not connect to the hosted project.
 * Excluded from `npm test` with the other *.integration.test.ts files.
 */

const DATABASE_NAME = 'hsc_application_status_guard_test'
const MEMBER = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

function assertTarget() {
  if (process.env.APPLICATION_STATUS_GUARD_DESTRUCTIVE_TEST !== '1') {
    throw new Error('APPLICATION_STATUS_GUARD_DESTRUCTIVE_TEST=1 is required.')
  }
  const raw = process.env.APPLICATION_STATUS_GUARD_DATABASE_URL?.trim() ?? ''
  if (!raw) {
    throw new Error('APPLICATION_STATUS_GUARD_DATABASE_URL must name the disposable database.')
  }
  const url = new URL(raw)
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname)) {
    throw new Error('Application status SQL is limited to loopback.')
  }
  if (url.pathname !== `/${DATABASE_NAME}`) {
    throw new Error(`Application status SQL is limited to ${DATABASE_NAME}.`)
  }
  return raw
}

const databaseUrl = assertTarget()
const db = new Client({ connectionString: databaseUrl })
const migration = readFileSync(
  resolve(
    process.cwd(),
    'supabase/migrations/20261218155000_allow_service_role_application_status.sql'
  ),
  'utf8'
)

async function resetRole() {
  await db.query('reset role')
  await db.query(`select set_config('request.jwt.claim.sub', '', false)`)
  await db.query(`select set_config('request.jwt.claim.role', '', false)`)
}

describe('application status guard trigger', () => {
  beforeAll(async () => {
    await db.connect()
    await db.query(`
      create schema if not exists auth;
      do $$ begin
        create role authenticated;
      exception when duplicate_object then null;
      end $$;
      do $$ begin
        create role service_role;
      exception when duplicate_object then null;
      end $$;
      create or replace function auth.uid() returns uuid
      language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create or replace function auth.role() returns text
      language sql stable as $$
        select nullif(current_setting('request.jwt.claim.role', true), '')
      $$;
      create or replace function public.is_admin(check_user_id uuid)
      returns boolean language sql stable as $$ select false $$;
      drop table if exists public.profiles;
      create table public.profiles (
        id uuid primary key,
        application_status text not null,
        application_submitted_at timestamptz,
        application_reviewed_at timestamptz,
        verified_at timestamptz
      );
      insert into public.profiles (id, application_status) values
        ('${MEMBER}', 'draft'),
        ('${OTHER}', 'draft');
      grant usage on schema public, auth to authenticated, service_role;
      grant execute on function auth.uid() to authenticated, service_role;
      grant execute on function auth.role() to authenticated, service_role;
      grant execute on function public.is_admin(uuid) to authenticated, service_role;
      grant select, update on public.profiles to authenticated, service_role;
    `)
    await db.query(migration)
    await db.query(`
      drop trigger if exists profiles_guard_application_status on public.profiles;
      create trigger profiles_guard_application_status
      before update on public.profiles
      for each row
      execute function public.guard_profile_application_status();
    `)
  })

  afterAll(async () => {
    await resetRole()
    await db.end()
  })

  beforeEach(async () => {
    await resetRole()
    await db.query(
      `update public.profiles
       set application_status = 'draft',
           application_submitted_at = null,
           application_reviewed_at = null,
           verified_at = null`
    )
  })

  it('lets the service role submit and still stamps submitted_at', async () => {
    await resetRole()
    await db.query(`select set_config('request.jwt.claim.role', 'service_role', false)`)
    await db.query('set role service_role')
    await db.query(
      `update public.profiles set application_status = 'submitted' where id = $1`,
      [MEMBER]
    )
    await resetRole()
    const row = await db.query(
      `select application_status, application_submitted_at from public.profiles where id = $1`,
      [MEMBER]
    )
    expect(row.rows[0].application_status).toBe('submitted')
    expect(row.rows[0].application_submitted_at).toBeTruthy()
  })

  it('still blocks a member from changing another member status', async () => {
    await resetRole()
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [MEMBER])
    await db.query(`select set_config('request.jwt.claim.role', 'authenticated', false)`)
    await db.query('set role authenticated')
    await expect(
      db.query(
        `update public.profiles set application_status = 'submitted' where id = $1`,
        [OTHER]
      )
    ).rejects.toThrow("Cannot change another member's application status")
    await resetRole()
  })

  it('still blocks a member from approving their own application', async () => {
    await resetRole()
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [OTHER])
    await db.query(`select set_config('request.jwt.claim.role', 'authenticated', false)`)
    await db.query('set role authenticated')
    await expect(
      db.query(
        `update public.profiles set application_status = 'approved' where id = $1`,
        [OTHER]
      )
    ).rejects.toThrow('Members may only save draft or submit applications')
    await resetRole()
  })

  it('stamps reviewed_at and verified_at when the service role approves', async () => {
    await resetRole()
    await db.query('set role service_role')
    await db.query(
      `update public.profiles
       set application_status = 'approved',
           application_reviewed_at = null,
           verified_at = null
       where id = $1`,
      [OTHER]
    )
    await resetRole()
    const row = await db.query(
      `select application_reviewed_at, verified_at from public.profiles where id = $1`,
      [OTHER]
    )
    expect(row.rows[0].application_reviewed_at).toBeTruthy()
    expect(row.rows[0].verified_at).toBeTruthy()
  })
})
