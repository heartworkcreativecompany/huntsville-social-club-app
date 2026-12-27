import { normalizeEventPaymentProvider } from '@/lib/event-payment-provider'

export const SQUARE_API_VERSION = '2026-12-16'

function readEnv(name: string): string | undefined {
  const value = process.env[name]
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

export function isSquareEventsEnabled(): boolean {
  return readEnv('SQUARE_EVENTS_ENABLED') === 'true'
}

export type SquareRuntimeConfig = {
  environment: 'sandbox' | 'production'
  accessToken: string
  locationId: string
  webhookSignatureKey: string
  webhookUrl: string
  apiBaseUrl: string
}

export function readSquareRuntimeConfig(): SquareRuntimeConfig | null {
  const environmentRaw = readEnv('SQUARE_ENVIRONMENT')?.toLowerCase()
  const environment =
    environmentRaw === 'production'
      ? 'production'
      : environmentRaw === 'sandbox'
        ? 'sandbox'
        : null
  const accessToken = readEnv('SQUARE_ACCESS_TOKEN')
  const locationId = readEnv('SQUARE_LOCATION_ID')
  const webhookSignatureKey = readEnv('SQUARE_WEBHOOK_SIGNATURE_KEY')
  const webhookUrl = readEnv('SQUARE_WEBHOOK_URL')

  if (
    !environment ||
    !accessToken ||
    !locationId ||
    !webhookSignatureKey ||
    !webhookUrl
  ) {
    return null
  }

  return {
    environment,
    accessToken,
    locationId,
    webhookSignatureKey,
    webhookUrl,
    apiBaseUrl:
      environment === 'production'
        ? 'https://connect.squareup.com'
        : 'https://connect.squareupsandbox.com',
  }
}

export function isSquareCheckoutConfigured(): boolean {
  return isSquareEventsEnabled() && readSquareRuntimeConfig() != null
}

export function shouldUseSquareEventCheckout(
  paymentProvider: unknown
): boolean {
  return (
    isSquareCheckoutConfigured() &&
    normalizeEventPaymentProvider(paymentProvider) === 'square'
  )
}
