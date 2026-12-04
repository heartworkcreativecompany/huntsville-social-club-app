import { NextResponse } from 'next/server'
import { syncComplimentaryEntitlementCycles } from '@/lib/complimentary-entitlement-cycles'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

function isAuthorized(request: Request): boolean {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) return false
  return request.headers.get('authorization') === `Bearer ${cronSecret}`
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = createAdminClient()
  if (!admin) {
    return NextResponse.json(
      { error: 'SUPABASE_SERVICE_ROLE_KEY is required for complimentary credits.' },
      { status: 500 }
    )
  }

  try {
    const result = await syncComplimentaryEntitlementCycles(admin)
    return NextResponse.json({ ok: true, ...result })
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Complimentary credit sync failed.',
      },
      { status: 500 }
    )
  }
}
