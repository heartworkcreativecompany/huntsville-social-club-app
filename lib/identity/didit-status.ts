import type { IdentityVerificationStatus } from '@/lib/stripe/identity-status'

const DIDIT_STATUS_MAP: Record<string, IdentityVerificationStatus> = {
  Approved: 'verified',
  Declined: 'requires_input',
  'In Review': 'processing',
  'Not Started': 'pending',
  'In Progress': 'pending',
  Resubmitted: 'pending',
  'Awaiting User': 'pending',
  Abandoned: 'canceled',
  Expired: 'canceled',
  'Kyc Expired': 'canceled',
}

export function mapDiditIdentityStatus(
  status: string | null | undefined
): IdentityVerificationStatus | null {
  if (!status) return null
  return DIDIT_STATUS_MAP[status] ?? null
}

const SAFE_DIDIT_REASON_BY_CODE: Record<string, string> = {
  DOCUMENT_EXPIRED:
    'That ID appears expired. Please try again with a valid government ID.',
  DOCUMENT_UNREADABLE:
    'We could not read that ID. Please try again with a clear photo of a valid government ID.',
  DOCUMENT_NOT_SUPPORTED:
    'That ID type is not supported. Please try a different government ID.',
  SELFIE_MISMATCH:
    'We could not match your selfie to your ID. Please try again in good lighting.',
  FACE_MISMATCH:
    'We could not match your selfie to your ID. Please try again in good lighting.',
}

const SAFE_REASON_CONTAINERS = [
  'decision',
  'warnings',
  'id_verifications',
  'liveness_checks',
  'face_matches',
] as const

const GENERIC_DIDIT_RETRY_REASON =
  'We need a bit more information to finish verification. Please try again.'

function readSafeRiskCode(value: unknown, depth = 0): string | null {
  if (depth > 6 || !value || typeof value !== 'object') return null
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = readSafeRiskCode(item, depth + 1)
      if (found) return found
    }
    return null
  }

  const record = value as Record<string, unknown>
  const risk = record.risk
  if (typeof risk === 'string' && SAFE_DIDIT_REASON_BY_CODE[risk]) return risk

  for (const key of SAFE_REASON_CONTAINERS) {
    if (!(key in record)) continue
    const found = readSafeRiskCode(record[key], depth + 1)
    if (found) return found
  }
  return null
}

/** Member-safe retry sentence. Never returns payload text, images, or document values. */
export function diditMemberRetryReason(payload: unknown): string {
  const code = readSafeRiskCode(payload)
  return (code && SAFE_DIDIT_REASON_BY_CODE[code]) || GENERIC_DIDIT_RETRY_REASON
}
