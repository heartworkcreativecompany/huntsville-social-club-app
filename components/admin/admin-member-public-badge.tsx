import MemberTrustBadges from '@/components/members/member-trust-badges'
import {
  memberVerifiedTrustBadge,
  type PublicIdentityStatus,
  type VerificationState,
} from '@/lib/membership-systems'

/**
 * The same public Verified badge the directory and profile headers use.
 * Accepted identity is only the yes/no/unavailable result. Verifier names,
 * revocation reasons, and notes stay off this header.
 */
export default function AdminMemberPublicBadge({
  verificationState,
  publicIdentity,
}: {
  verificationState: VerificationState
  publicIdentity: PublicIdentityStatus
}) {
  const badge = memberVerifiedTrustBadge(verificationState, publicIdentity)
  if (!badge) return null
  return <MemberTrustBadges badges={[badge]} />
}
