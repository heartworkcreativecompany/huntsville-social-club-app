import {
  SQUARE_API_VERSION,
  readSquareApiCredentials,
  readSquareRuntimeConfig,
  type SquareApiCredentials,
} from '@/lib/square/config'

export type SquarePaymentLink = {
  id: string
  orderId: string
  url: string
}

export type SquareApiError = {
  error: string
}

type FetchLike = typeof fetch

let fetchImpl: FetchLike = fetch

export function setSquareFetchForTests(next: FetchLike | null) {
  fetchImpl = next ?? fetch
}

function headers(config: SquareApiCredentials): HeadersInit {
  return {
    Authorization: `Bearer ${config.accessToken}`,
    'Content-Type': 'application/json',
    'Square-Version': SQUARE_API_VERSION,
  }
}

async function squareRequest(
  config: SquareApiCredentials,
  path: string,
  init: RequestInit
): Promise<
  | { ok: true; json: Record<string, unknown>; status: number }
  | (SquareApiError & { status?: number })
> {
  try {
    const response = await fetchImpl(`${config.apiBaseUrl}${path}`, {
      ...init,
      headers: {
        ...headers(config),
        ...(init.headers ?? {}),
      },
    })
    const json = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >
    if (!response.ok) {
      return { error: 'square_request_failed', status: response.status }
    }
    return { ok: true, json, status: response.status }
  } catch {
    return { error: 'square_request_failed' }
  }
}

export function buildSquarePaymentLinkBody(input: {
  idempotencyKey: string
  locationId: string
  title: string
  amountCents: number
  redirectUrl: string
  buyerEmail?: string | null
}): Record<string, unknown> {
  return {
    idempotency_key: input.idempotencyKey,
    order: {
      location_id: input.locationId,
      line_items: [
        {
          name: input.title,
          quantity: '1',
          base_price_money: {
            amount: input.amountCents,
            currency: 'USD',
          },
        },
      ],
    },
    checkout_options: {
      redirect_url: input.redirectUrl,
      allow_tipping: false,
      enable_coupon: false,
      enable_loyalty: false,
      accepted_payment_methods: {
        apple_pay: true,
        google_pay: true,
        cash_app_pay: false,
        afterpay_clearpay: false,
        bank_account: false,
      },
    },
    ...(input.buyerEmail
      ? { pre_populated_data: { buyer_email: input.buyerEmail } }
      : {}),
  }
}

export async function createSquarePaymentLink(input: {
  idempotencyKey: string
  title: string
  amountCents: number
  redirectUrl: string
  buyerEmail?: string | null
}): Promise<SquarePaymentLink | SquareApiError> {
  const config = readSquareRuntimeConfig()
  if (!config) return { error: 'square_not_configured' }

  const result = await squareRequest(config, '/v2/online-checkout/payment-links', {
    method: 'POST',
    body: JSON.stringify(
      buildSquarePaymentLinkBody({
        ...input,
        locationId: config.locationId,
      })
    ),
  })
  if ('error' in result) return result

  const link = result.json.payment_link
  if (!link || typeof link !== 'object') return { error: 'square_request_failed' }
  const record = link as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id : ''
  const orderId = typeof record.order_id === 'string' ? record.order_id : ''
  const url =
    typeof record.url === 'string' && record.url
      ? record.url
      : typeof record.long_url === 'string'
        ? record.long_url
        : ''
  if (!id || !orderId || !url) return { error: 'square_request_failed' }
  return { id, orderId, url }
}

export async function retrieveSquarePaymentLink(
  paymentLinkId: string
): Promise<SquarePaymentLink | SquareApiError> {
  const config = readSquareApiCredentials()
  if (!config) return { error: 'square_not_configured' }

  const result = await squareRequest(
    config,
    `/v2/online-checkout/payment-links/${encodeURIComponent(paymentLinkId)}`,
    { method: 'GET' }
  )
  if ('error' in result) return result

  const link = result.json.payment_link
  if (!link || typeof link !== 'object') return { error: 'square_request_failed' }
  const record = link as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id : paymentLinkId
  const orderId = typeof record.order_id === 'string' ? record.order_id : ''
  const url =
    typeof record.url === 'string' && record.url
      ? record.url
      : typeof record.long_url === 'string'
        ? record.long_url
        : ''
  if (!id || !url) return { error: 'square_request_failed' }
  return { id, orderId, url }
}

/**
 * Square payment links do not expire on their own. DeletePaymentLink
 * deactivates the hosted page and cancels the unpaid order.
 */
export async function deleteSquarePaymentLink(
  paymentLinkId: string
): Promise<{ ok: true } | SquareApiError> {
  const config = readSquareApiCredentials()
  if (!config) return { error: 'square_not_configured' }
  if (!paymentLinkId) return { error: 'square_request_failed' }

  const result = await squareRequest(
    config,
    `/v2/online-checkout/payment-links/${encodeURIComponent(paymentLinkId)}`,
    { method: 'DELETE' }
  )
  if ('error' in result) {
    if (result.status === 404) return { ok: true }
    return { error: result.error }
  }
  return { ok: true }
}
