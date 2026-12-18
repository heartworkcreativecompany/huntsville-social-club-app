import { describe, expect, it } from 'vitest'
import { diditMemberRetryReason, mapDiditIdentityStatus } from '@/lib/identity/didit-status'

describe('mapDiditIdentityStatus', () => {
  it.each([
    ['Approved', 'verified'],
    ['Declined', 'requires_input'],
    ['In Review', 'processing'],
    ['Not Started', 'pending'],
    ['In Progress', 'pending'],
    ['Resubmitted', 'pending'],
    ['Awaiting User', 'pending'],
    ['Abandoned', 'canceled'],
    ['Expired', 'canceled'],
    ['Kyc Expired', 'canceled'],
  ] as const)('maps %s to %s', (diditStatus, expected) => {
    expect(mapDiditIdentityStatus(diditStatus)).toBe(expected)
  })

  it('ignores unknown and empty statuses', () => {
    expect(mapDiditIdentityStatus('approved')).toBeNull()
    expect(mapDiditIdentityStatus('KYC_EXPIRED')).toBeNull()
    expect(mapDiditIdentityStatus('')).toBeNull()
    expect(mapDiditIdentityStatus(null)).toBeNull()
  })

  it('keeps decline reasons short and drops document values', () => {
    const reason = diditMemberRetryReason({
      decision: {
        document_number: 'SECRET-ID-9',
        selfie_url: 'https://cdn.example/selfie.jpg',
        warnings: [{ risk: 'DOCUMENT_EXPIRED', full_name: 'Ada Lovelace' }],
      },
    })
    expect(reason).toContain('expired')
    expect(reason).not.toContain('SECRET-ID-9')
    expect(reason).not.toContain('selfie')
    expect(reason).not.toContain('Ada Lovelace')
    expect(
      diditMemberRetryReason({ decision: { warnings: [{ risk: 'FREE_TEXT' }] } })
    ).toBe('We need a bit more information to finish verification. Please try again.')
  })
})
