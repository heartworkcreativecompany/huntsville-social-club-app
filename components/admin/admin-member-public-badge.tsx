import MemberTrustBadges from '@/components/members/member-trust-badges'
import {
  memberVerifiedTrustBadge,
  publicVerifiedBadgeReason,
  reviewStatusLabel,
  type PublicIdentityStatus,
  type ReviewStatus,
  type VerificationState,
} from '@/lib/membership-systems'

/**
 * The same public Verified badge the directory and profile headers use.
 * Accepted identity is only the yes/no/unavailable result. Verifier names,
 * revocation reasons, and notes stay off this header.
 *
 * The explanation uses that same parsed state and accepted-identity value.
 * Application approval and account role are not inputs.
 */
const PUBLIC_BADGE_CHECKS = [
  ['email', 'email'],
  ['phone', 'phone'],
  ['profile_reviewed', 'profile review'],
  ['photo_reviewed', 'photo review'],
  ['locality', 'locality'],
] as const satisfies ReadonlyArray<
  readonly [keyof VerificationState, string]
>

function parsedCheckStatus(
  state: VerificationState,
  key: (typeof PUBLIC_BADGE_CHECKS)[number][0]
): string {
  const status: ReviewStatus | undefined = state[key]
  if (!status) return 'missing'
  return reviewStatusLabel(status).toLowerCase()
}

function unmetCheckList(state: VerificationState): string {
  return PUBLIC_BADGE_CHECKS.filter(([key]) => state[key] !== 'approved')
    .map(([key, label]) => `${label} (${parsedCheckStatus(state, key)})`)
    .join(', ')
}

export function adminVerifiedBadgeExplanation(
  verificationState: VerificationState,
  publicIdentity: PublicIdentityStatus
): string | null {
  const reason = publicVerifiedBadgeReason(verificationState, publicIdentity)
  if (reason === 'shown') return null
  if (reason === 'hidden_identity_unavailable') {
    return 'Identity lookup unavailable.'
  }
  if (reason === 'hidden_identity_unverified') {
    return 'Identity unverified.'
  }
  const checks = unmetCheckList(verificationState)
  if (publicIdentity === 'verified') {
    return `Identity accepted. Public Verified badge is waiting on: ${checks}.`
  }
  return `Profile checks incomplete: ${checks}.`
}

export default function AdminMemberPublicBadge({
  verificationState,
  publicIdentity,
}: {
  verificationState: VerificationState
  publicIdentity: PublicIdentityStatus
}) {
  const badge = memberVerifiedTrustBadge(verificationState, publicIdentity)
  const explanation = adminVerifiedBadgeExplanation(
    verificationState,
    publicIdentity
  )
  if (!badge && !explanation) return null
  return (
    <>
      {badge ? <MemberTrustBadges badges={[badge]} /> : null}
      {explanation ? (
        <p className="order-last w-full min-w-0 text-sm text-muted-foreground">
          {explanation}
        </p>
      ) : null}
    </>
  )
}
