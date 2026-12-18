'use client'

import { useState, useTransition } from 'react'
import Badge from '@/components/ui/badge'
import Card from '@/components/ui/card'
import ProfilePhoneVerificationCard from '@/components/profile/profile-phone-verification-card'
import ResendConfirmationEmail from '@/components/auth/resend-confirmation-email'
import {
  APPLICANT_VERIFICATION_GATES,
  applicantVerificationGateTitle,
  applicantVerificationRowState,
  identityVerificationRowState,
  type ApprovalGates,
  type ApprovalGateKey,
} from '@/lib/membership-systems'
import { buttonPrimaryClassName, buttonSecondaryClassName, mobileFullButtonClassName } from '@/lib/event-labels'
import { useRouter } from 'next/navigation'
import {
  IdentityVerificationFaq,
  IdentityVerificationIntro,
  IdentityVerificationPrepare,
} from '@/components/application/identity-verification-guidance'
import {
  IDENTITY_RETURN_CONFIRMING_NOTICE,
  IDENTITY_UNAVAILABLE_NOTICE,
  type OnlineIdentityProvider,
} from '@/lib/identity/unavailable-notice'

function identityCtaLabel(cta: 'start' | 'continue' | 'retry'): string {
  switch (cta) {
    case 'retry':
      return 'Retry verification'
    case 'continue':
      return 'Continue verification'
    default:
      return 'Start verification'
  }
}

/**
 * Member-facing verification list on Application status.
 * Email: Supabase Auth confirmation. Phone: Supabase Auth SMS (SMS provider
 * configured in Supabase, e.g. Twilio). Identity: Didit when enabled, otherwise
 * the existing Stripe Identity route. In-person verification is separate.
 */
export default function ApplicantVerificationProgress({
  gates,
  email,
  emailConfirmed,
  identityVerificationStatus,
  identityVerifiedAt,
  identityVerificationLastError,
  verifiedPhoneE164,
  authPhoneE164,
  inPersonIdentityVerified = false,
  showIdentityReturnNotice = false,
  onlineIdentityProvider = null,
}: {
  gates: ApprovalGates
  email?: string | null
  emailConfirmed: boolean
  identityVerificationStatus?: string | null
  identityVerifiedAt?: string | null
  identityVerificationLastError?: string | null
  verifiedPhoneE164?: string | null
  authPhoneE164?: string | null
  inPersonIdentityVerified?: boolean
  showIdentityReturnNotice?: boolean
  /** Server-read online provider. Null hides the hosted-session button. */
  onlineIdentityProvider?: OnlineIdentityProvider | null
}) {
  const router = useRouter()
  const [phoneOpen, setPhoneOpen] = useState(false)
  const [phoneSkipped, setPhoneSkipped] = useState(false)
  const [identityError, setIdentityError] = useState('')
  const [isPending, startTransition] = useTransition()

  const phoneVerified = gates.phone_verified === 'approved'
  const identityRow = identityVerificationRowState(
    identityVerificationStatus,
    gates.identity_verified ?? 'incomplete',
    inPersonIdentityVerified
  )

  const sessionPath =
    onlineIdentityProvider === 'didit'
      ? '/api/identity/session'
      : '/api/stripe/identity/session'

  const startIdentity = () => {
    if (!onlineIdentityProvider) return
    setIdentityError('')
    startTransition(async () => {
      const response = await fetch(sessionPath, {
        method: 'POST',
      })
      const payload = (await response.json().catch(() => ({}))) as {
        url?: string
        error?: string
      }

      if (!response.ok || !payload.url) {
        setIdentityError(
          payload.error ?? 'Could not start identity verification.'
        )
        return
      }

      window.location.href = payload.url
    })
  }

  return (
    <Card>
      <h3 className="text-display text-lg font-semibold text-foreground">
        Verification progress
      </h3>
      <p className="mt-2 text-sm text-muted-foreground">
        Complete any member steps below. Photo and application review are handled
        by the membership team.
      </p>

      {showIdentityReturnNotice && !identityRow.approved ? (
        <p className="mt-3 text-sm text-muted-foreground">
          {IDENTITY_RETURN_CONFIRMING_NOTICE}
        </p>
      ) : null}

      <ul className="mt-4 grid gap-3">
        {APPLICANT_VERIFICATION_GATES.map((gate) => {
          const rawStatus = gates[gate.key] ?? 'incomplete'
          // Supabase Auth email_confirmed_at is the source of truth for this row.
          const status =
            gate.key === 'email_verified' && emailConfirmed
              ? 'approved'
              : rawStatus

          const isIdentity = gate.key === 'identity_verified'
          const row = isIdentity
            ? {
                label: identityRow.label,
                tone: identityRow.tone,
              }
            : applicantVerificationRowState(gate.key, status)
          const title = applicantVerificationGateTitle(gate.key, status)
          const approved = isIdentity ? identityRow.approved : status === 'approved'

          return (
            <li
              key={gate.key}
              className="rounded-lg border border-border bg-surface-elevated px-3 py-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">
                    {verificationRowTitle(gate.key, title)}
                  </p>
                  {gateDescription(gate.key, onlineIdentityProvider) ? (
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {gateDescription(gate.key, onlineIdentityProvider)}
                    </p>
                  ) : null}
                </div>
                <Badge
                  variant={
                    row.tone === 'success'
                      ? 'success'
                      : row.tone === 'danger'
                        ? 'danger'
                        : row.tone === 'warning'
                          ? 'warning'
                          : 'muted'
                  }
                >
                  {row.label}
                </Badge>
              </div>

              {gate.key === 'email_verified' && !approved && email ? (
                <div className="mt-3">
                  <ResendConfirmationEmail email={email} />
                </div>
              ) : null}

              {gate.key === 'phone_verified' && !approved ? (
                <div className="mt-3 grid gap-3">
                  {!phoneOpen ? (
                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                      {phoneSkipped ? (
                        <p className="text-sm text-muted-foreground">
                          You can verify a phone number later. It is not required
                          for membership approval.
                        </p>
                      ) : null}
                      <button
                        type="button"
                        className={`${buttonPrimaryClassName} ${mobileFullButtonClassName}`}
                        onClick={() => {
                          setPhoneSkipped(false)
                          setPhoneOpen(true)
                        }}
                      >
                        {status === 'pending_review'
                          ? 'Continue phone verification'
                          : 'Start phone verification'}
                      </button>
                      <button
                        type="button"
                        className={`${buttonSecondaryClassName} ${mobileFullButtonClassName}`}
                        onClick={() => {
                          setPhoneOpen(false)
                          setPhoneSkipped(true)
                        }}
                      >
                        Skip for now
                      </button>
                    </div>
                  ) : (
                    <ProfilePhoneVerificationCard
                      verifiedPhoneE164={verifiedPhoneE164 ?? null}
                      phoneVerified={phoneVerified}
                      authPhoneE164={authPhoneE164 ?? null}
                      embedded
                    />
                  )}
                </div>
              ) : null}

              {isIdentity && !approved && identityRow.cta ? (
                <div className="mt-3 grid gap-3">
                  <IdentityVerificationIntro provider={onlineIdentityProvider} />
                  <IdentityVerificationPrepare />
                  {identityVerificationStatus === 'requires_input' &&
                  identityVerificationLastError ? (
                    <p className="min-w-0 text-sm break-words text-danger">
                      {identityVerificationLastError}
                    </p>
                  ) : null}
                  {identityError ? (
                    <p className="min-w-0 text-sm break-words text-danger">{identityError}</p>
                  ) : null}
                  {onlineIdentityProvider ? null : (
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {IDENTITY_UNAVAILABLE_NOTICE}
                    </p>
                  )}
                  <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                    {onlineIdentityProvider ? (
                      <button
                        type="button"
                        className={`${buttonPrimaryClassName} ${mobileFullButtonClassName}`}
                        data-identity-provider={onlineIdentityProvider}
                        disabled={isPending}
                        onClick={startIdentity}
                      >
                        {isPending
                          ? 'Starting…'
                          : identityCtaLabel(identityRow.cta)}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={`${buttonSecondaryClassName} ${mobileFullButtonClassName}`}
                      disabled={isPending}
                      onClick={() => router.refresh()}
                    >
                      Refresh status
                    </button>
                  </div>
                  <IdentityVerificationFaq provider={onlineIdentityProvider} />
                </div>
              ) : null}

              {isIdentity && approved && identityVerifiedAt ? (
                <p className="mt-3 text-xs text-muted-foreground">
                  Verified {new Date(identityVerifiedAt).toLocaleString()}
                </p>
              ) : null}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

function verificationRowTitle(
  key: ApprovalGateKey,
  fallback: string
): string {
  switch (key) {
    case 'email_verified':
      return 'Email Verification'
    case 'phone_verified':
      return 'Phone Verification'
    default:
      return fallback
  }
}

function gateDescription(
  key: ApprovalGateKey,
  provider: OnlineIdentityProvider | null
): string {
  switch (key) {
    case 'email_verified':
      return ''
    case 'phone_verified':
      // Underlying flow: Supabase Auth phone_change SMS (provider set in Supabase).
      return 'Optional. Verify your mobile number with a text code if you want to. Not required for membership approval.'
    case 'photos_reviewed':
      return 'Membership team reviews your photos.'
    case 'application_reviewed':
      return 'Membership team reviews your application.'
    case 'identity_verified':
      return provider === 'didit'
        ? 'Optional for membership approval. Verify with our secure verification partner, Didit, or the membership team can record an in-person check. You do not need to do both.'
        : 'Optional for membership approval. Verify online, or the membership team can record an in-person check. You do not need to do both.'
    default:
      return ''
  }
}
