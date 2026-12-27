import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { expireEndedSquareGuestHolds } from '@/lib/square/guest-hold-expiry'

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
      { error: 'Admin client unavailable.' },
      { status: 500 }
    )
  }

  await expireEndedSquareGuestHolds(admin)
  return NextResponse.json({ ok: true })
}
