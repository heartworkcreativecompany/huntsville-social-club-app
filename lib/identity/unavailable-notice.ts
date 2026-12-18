export const IDENTITY_UNAVAILABLE_NOTICE =
  'Online ID verification is temporarily unavailable. You can verify your identity in person with a staff member at any Huntsville Social Club event. Bring a valid government-issued photo ID. Questions? Email hello@huntsvillesocialclub.com.'

export const IDENTITY_RETURN_CONFIRMING_NOTICE =
  "Thanks. We're confirming your verification. This usually takes a minute."

export function showIdentityReturnConfirmingNotice(input: {
  identity: string | undefined
  status: string | null | undefined
  accepted?: 'verified' | 'unverified' | 'unavailable' | null
}): boolean {
  if (input.identity !== 'return' && input.identity !== 'returned') return false
  if (input.accepted === 'verified') return false
  return input.status === 'pending' || input.status === 'processing'
}

export type OnlineIdentityProvider = 'didit' | 'stripe'
