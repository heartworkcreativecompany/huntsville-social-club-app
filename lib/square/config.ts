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

export type SquareApiCredentials = {
  environment: 'sandbox' | 'production'
  accessToken: string
  apiBaseUrl: string
}

export type SquareRuntimeConfig = SquareApiCredentials & {
  locationId: string
  webhookSignatureKey: string
  webhookUrl: string
}

function readSquareEnvironment(): 'sandbox' | 'production' | null {
  const environmentRaw = readEnv('SQUARE_ENVIRONMENT')?.toLowerCase()
  if (environmentRaw === 'production') return 'production'
  if (environmentRaw === 'sandbox') return 'sandbox'
  return null
}

function squareApiBaseUrl(environment: 'sandbox' | 'production'): string {
  return environment === 'production'
    ? 'https://connect.squareup.com'
    : 'https://connect.squareupsandbox.com'
}

export function readSquareApiCredentials(): SquareApiCredentials | null {
  const environment = readSquareEnvironment()
  const accessToken = readEnv('SQUARE_ACCESS_TOKEN')
  if (!environment || !accessToken) return null
  return {
    environment,
    accessToken,
    apiBaseUrl: squareApiBaseUrl(environment),
  }
}

export function readSquareRuntimeConfig(): SquareRuntimeConfig | null {
  const credentials = readSquareApiCredentials()
  const locationId = readEnv('SQUARE_LOCATION_ID')
  const webhookSignatureKey = readEnv('SQUARE_WEBHOOK_SIGNATURE_KEY')
  const webhookUrl = readEnv('SQUARE_WEBHOOK_URL')

  if (!credentials || !locationId || !webhookSignatureKey || !webhookUrl) {
    return null
  }

  return {
    ...credentials,
    locationId,
    webhookSignatureKey,
    webhookUrl,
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
