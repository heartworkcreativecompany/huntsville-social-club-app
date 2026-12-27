import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { readSquareRuntimeConfig } from '@/lib/square/config'
import { verifySquareWebhookSignature } from '@/lib/square/verify-webhook-signature'
import {
  hasProcessedSquareEvent,
  markSquareEventProcessed,
} from '@/lib/square/webhook-idempotency'
import {
  applySquarePaymentWebhook,
  parseSquareWebhookEvent,
} from '@/lib/square/event-ticket-webhook'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  const config = readSquareRuntimeConfig()
  if (!config) {
    return NextResponse.json(
      { error: 'Square webhook not configured.' },
      { status: 503 }
    )
  }

  const signature = request.headers.get('x-square-hmacsha256-signature')
  if (!signature) {
    return NextResponse.json({ error: 'Missing signature.' }, { status: 400 })
  }

  const rawBody = await request.text()
  const valid = verifySquareWebhookSignature({
    rawBody,
    signatureHeader: signature,
    signatureKey: config.webhookSignatureKey,
    notificationUrl: config.webhookUrl,
  })
  if (!valid) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 400 })
  }

  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(rawBody) as unknown
  } catch {
    return NextResponse.json({ error: 'Invalid webhook body.' }, { status: 400 })
  }

  const event = parseSquareWebhookEvent(parsedJson)
  if (!event) {
    return NextResponse.json({ error: 'Invalid webhook event.' }, { status: 400 })
  }

  if (await hasProcessedSquareEvent(event.eventId)) {
    return NextResponse.json({ received: true, duplicate: true })
  }

  const admin = createAdminClient()
  if (!admin) {
    return NextResponse.json(
      { error: 'Admin client unavailable.' },
      { status: 500 }
    )
  }

  try {
    await applySquarePaymentWebhook(admin, event)
    await markSquareEventProcessed(event.eventId, event.type, admin)
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Webhook handler failed.'
    console.error('[square webhook]', event.type, message)
    return NextResponse.json({ error: message }, { status: 500 })
  }

  return NextResponse.json({ received: true })
}
