import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Square signs notificationUrl + rawBody with HMAC-SHA256, then base64.
 * The notification URL must match the subscription URL exactly.
 */
export function squareWebhookSignature(input: {
  rawBody: string
  signatureKey: string
  notificationUrl: string
}): string {
  return createHmac('sha256', input.signatureKey)
    .update(input.notificationUrl + input.rawBody)
    .digest('base64')
}

export function verifySquareWebhookSignature(input: {
  rawBody: string
  signatureHeader: string | null | undefined
  signatureKey: string
  notificationUrl: string
}): boolean {
  if (!input.signatureHeader || !input.signatureKey || !input.notificationUrl) {
    return false
  }

  const expected = squareWebhookSignature({
    rawBody: input.rawBody,
    signatureKey: input.signatureKey,
    notificationUrl: input.notificationUrl,
  })

  const actual = Buffer.from(input.signatureHeader)
  const wanted = Buffer.from(expected)
  if (actual.length !== wanted.length) return false
  return timingSafeEqual(actual, wanted)
}
