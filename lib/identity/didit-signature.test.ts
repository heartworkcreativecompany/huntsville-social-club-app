import { describe, expect, it } from 'vitest'
import {
  diditCanonicalJson,
  diditSignatureHex,
  diditTimestampFresh,
  verifyDiditWebhook,
} from '@/lib/identity/didit-signature'

const SECRET = 'didit-webhook-secret'
const NOW = 1_700_000_000

function headers(values: Record<string, string>) {
  return new Headers(values)
}

function signed(rawBody: string, secret = SECRET) {
  const parsed = JSON.parse(rawBody) as unknown
  return {
    v2: diditSignatureHex(secret, diditCanonicalJson(parsed)),
    raw: diditSignatureHex(secret, rawBody),
  }
}

describe('Didit webhook signatures', () => {
  const rawBody = JSON.stringify({
    z: 1,
    a: { d: 2, c: 'José' },
    webhook_type: 'status.updated',
  })

  it('canonicalizes sorted keys, compact JSON, and unescaped Unicode', () => {
    expect(diditCanonicalJson(JSON.parse(rawBody))).toBe(
      '{"a":{"c":"José","d":2},"webhook_type":"status.updated","z":1}'
    )
  })

  it('accepts a valid X-Signature-V2 signature', () => {
    const signature = signed(rawBody)
    expect(
      verifyDiditWebhook({
        rawBody,
        secret: SECRET,
        nowSeconds: NOW,
        headers: headers({
          'X-Timestamp': String(NOW),
          'X-Signature-V2': signature.v2,
          'X-Signature': 'not-the-raw-signature',
        }),
      })
    ).toBe(true)
  })

  it('accepts a valid raw X-Signature when V2 is absent', () => {
    const signature = signed(rawBody)
    expect(
      verifyDiditWebhook({
        rawBody,
        secret: SECRET,
        nowSeconds: NOW,
        headers: headers({
          'X-Timestamp': String(NOW),
          'X-Signature': signature.raw,
        }),
      })
    ).toBe(true)
  })

  it('rejects a signature from the wrong secret', () => {
    const signature = signed(rawBody, 'other-secret')
    expect(
      verifyDiditWebhook({
        rawBody,
        secret: SECRET,
        nowSeconds: NOW,
        headers: headers({
          'X-Timestamp': String(NOW),
          'X-Signature-V2': signature.v2,
          'X-Signature': signature.raw,
        }),
      })
    ).toBe(false)
  })

  it('rejects a stale timestamp even when the signature matches', () => {
    const signature = signed(rawBody)
    expect(diditTimestampFresh(String(NOW - 301), NOW)).toBe(false)
    expect(diditTimestampFresh(String(NOW - 300), NOW)).toBe(true)
    expect(
      verifyDiditWebhook({
        rawBody,
        secret: SECRET,
        nowSeconds: NOW,
        headers: headers({
          'X-Timestamp': String(NOW - 301),
          'X-Signature-V2': signature.v2,
        }),
      })
    ).toBe(false)
  })

  it('accepts the previous signature header during secret rotation', () => {
    const signature = signed(rawBody)
    expect(
      verifyDiditWebhook({
        rawBody,
        secret: SECRET,
        nowSeconds: NOW,
        headers: headers({
          'X-Timestamp': String(NOW),
          'X-Signature-V2': 'a'.repeat(64),
          'X-Signature-V2-Previous': signature.v2,
        }),
      })
    ).toBe(true)
  })

  it('does not accept X-Signature-Simple', () => {
    const signature = signed(rawBody)
    expect(
      verifyDiditWebhook({
        rawBody,
        secret: SECRET,
        nowSeconds: NOW,
        headers: headers({
          'X-Timestamp': String(NOW),
          'X-Signature-Simple': signature.v2,
        }),
      })
    ).toBe(false)
  })
})
