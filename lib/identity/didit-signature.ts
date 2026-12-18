import { createHmac, timingSafeEqual } from 'node:crypto'

function shortenFloats(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shortenFloats)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        shortenFloats(entry),
      ])
    )
  }
  if (typeof value === 'number' && !Number.isInteger(value) && value % 1 === 0) {
    return Math.trunc(value)
  }
  return value
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value !== null && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((sorted, key) => {
        sorted[key] = sortKeys((value as Record<string, unknown>)[key])
        return sorted
      }, {})
  }
  return value
}

/** Compact JSON, recursively sorted keys, unescaped Unicode, whole floats as ints. */
export function diditCanonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(shortenFloats(value)))
}

export function diditSignatureHex(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex')
}

export function diditTimestampFresh(
  timestampHeader: string | null,
  nowSeconds = Math.floor(Date.now() / 1000)
): boolean {
  if (!timestampHeader || !/^\d+$/.test(timestampHeader)) return false
  const timestamp = Number(timestampHeader)
  if (!Number.isSafeInteger(timestamp)) return false
  return Math.abs(nowSeconds - timestamp) <= 300
}

function signaturesMatch(expected: string, received: string | null): boolean {
  if (!received || !/^[0-9a-f]{64}$/i.test(received)) return false
  const left = Buffer.from(expected, 'utf8')
  const right = Buffer.from(received.toLowerCase(), 'utf8')
  return left.length === right.length && timingSafeEqual(left, right)
}

function headerValues(headers: Headers, name: string): string[] {
  return [headers.get(name), headers.get(`${name}-Previous`)].filter(
    (value): value is string => Boolean(value && value.trim())
  )
}

/**
 * Accept X-Signature-V2 (canonical JSON) first, then X-Signature (raw body).
 * The matching -Previous header is accepted with the same configured secret.
 * X-Signature-Simple is never accepted.
 */
export function verifyDiditWebhook(input: {
  rawBody: string
  headers: Headers
  secret: string
  nowSeconds?: number
}): boolean {
  if (!input.secret) return false
  if (!diditTimestampFresh(input.headers.get('X-Timestamp'), input.nowSeconds)) {
    return false
  }

  let parsed: unknown
  let parsedOk = false
  try {
    parsed = JSON.parse(input.rawBody) as unknown
    parsedOk = true
  } catch {
    parsedOk = false
  }

  if (parsedOk) {
    const expected = diditSignatureHex(input.secret, diditCanonicalJson(parsed))
    for (const signature of headerValues(input.headers, 'X-Signature-V2')) {
      if (signaturesMatch(expected, signature)) return true
    }
  }

  const rawExpected = diditSignatureHex(input.secret, input.rawBody)
  for (const signature of headerValues(input.headers, 'X-Signature')) {
    if (signaturesMatch(rawExpected, signature)) return true
  }

  return false
}
