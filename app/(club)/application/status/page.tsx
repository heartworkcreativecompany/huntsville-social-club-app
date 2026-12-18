import Link from 'next/link'
import { redirect } from 'next/navigation'
import ApplicationStatusPanel from '@/components/application/application-status-panel'
import PageHeader from '@/components/ui/page-header'
import { syncEmailApprovalGateForUser } from '@/lib/approval-gate-sync'
import { captureOperationalError } from '@/lib/capture-error'
import { loadActiveInPersonIdentity } from '@/lib/identity-verification-admin'
import { loadProfileForUser } from '@/lib/load-profile'
import { parseApprovalGates } from '@/lib/membership-systems'
import { reconcileIdentityVerification } from '@/lib/stripe/identity'
import { onlineIdentityProvider } from '@/lib/identity/online-availability'
import { showIdentityReturnConfirmingNotice } from '@/lib/identity/unavailable-notice'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { getViewer } from '@/lib/viewer'

type PageProps = {
  searchParams: Promise<{ submitted?: string; identity?: string }>
}

export default async function ApplicationStatusPage({
  searchParams,
}: PageProps) {
  const viewer = await getViewer()
  const params = await searchParams

  if (!viewer) {
    redirect('/login')
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const emailConfirmed = Boolean(user?.email_confirmed_at)
  if (emailConfirmed) {
    try {
      await syncEmailApprovalGateForUser(supabase, viewer.userId, true)
    } catch {
      captureOperationalError('email_approval_gate_sync', 'sync_failed')
    }
  }

  let profile = viewer.profile
  const identityStatus = profile?.identity_verification_status
  const shouldReconcileIdentity =
    params.identity === 'return' ||
    identityStatus === 'pending' ||
    identityStatus === 'processing'
  const admin = createAdminClient()
  if (shouldReconcileIdentity && admin) {
    try {
      const reconciled = await reconcileIdentityVerification(viewer.userId, admin)
      if (!reconciled.ok) {
        console.error('[identity] verification status refresh failed')
      }
      const reloaded = await loadProfileForUser(supabase, viewer.userId)
      if (reloaded.profile) profile = reloaded.profile
    } catch {
      console.error('[identity] verification status refresh failed')
    }
  }

  const status = viewer.applicationStatus
  const gates = parseApprovalGates(profile?.approval_gates)
  if (emailConfirmed) {
    gates.email_verified = 'approved'
  }
  const inPersonIdentity = await loadActiveInPersonIdentity(
    admin,
    viewer.userId
  )

  const showSubmitBanner = params.submitted === '1'
  const showIdentityReturnNotice = showIdentityReturnConfirmingNotice({
    identity: params.identity,
    status: profile?.identity_verification_status,
    accepted: inPersonIdentity ? 'verified' : 'unverified',
  })

  return (
    <>
      <Link
        href="/application"
        className="mb-6 inline-block text-sm text-muted-foreground hover:text-foreground"
      >
        ← Back to application
      </Link>

      <PageHeader
        eyebrow="Membership"
        title="Application status"
        description="Track where you are in the membership process and complete any remaining verification steps."
      />

      <ApplicationStatusPanel
        status={status}
        submittedAt={profile?.application_submitted_at}
        verifiedAt={profile?.verified_at}
        adminNotes={profile?.admin_review_notes}
        approvalGates={gates}
        email={viewer.email}
        emailConfirmed={emailConfirmed}
        identityVerificationStatus={profile?.identity_verification_status}
        identityVerifiedAt={profile?.identity_verified_at}
        identityVerificationLastError={
          profile?.identity_verification_last_error
        }
        verifiedPhoneE164={profile?.verified_phone_e164}
        authPhoneE164={user?.phone ?? null}
        inPersonIdentityVerified={Boolean(inPersonIdentity)}
        showSubmitBanner={showSubmitBanner}
        showIdentityReturnNotice={showIdentityReturnNotice}
        onlineIdentityProvider={onlineIdentityProvider()}
      />
    </>
  )
}
