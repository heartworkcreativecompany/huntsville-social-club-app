import { NextResponse } from 'next/server'
import { verifyDiditWebhook } from '@/lib/identity/didit-signature'
import { applyDiditWebhook } from '@/lib/identity/didit-webhook'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  const rawBody = await request.text()
  const secret = process.env.DIDIT_WEBHOOK_SECRET?.trim() ?? ''
  if (
    !verifyDiditWebhook({
      rawBody,
      headers: request.headers,
      secret,
    })
  ) {
    return NextResponse.json({ error: 'Invalid signature.' }, { status: 401 })
  }

  const admin = createAdminClient()
  if (!admin) {
    console.error('[didit] webhook_failed', 'admin_unconfigured')
    return NextResponse.json({ error: 'Unavailable.' }, { status: 500 })
  }

  let body: unknown
  try {
    body = JSON.parse(rawBody) as unknown
  } catch {
    return NextResponse.json({ ok: true, outcome: 'ignored' })
  }

  try {
    const outcome = await applyDiditWebhook(admin, body)
    return NextResponse.json({ ok: true, outcome })
  } catch {
    console.error('[didit] webhook_failed', 'apply')
    return NextResponse.json({ error: 'Could not record verification.' }, { status: 500 })
  }
}
