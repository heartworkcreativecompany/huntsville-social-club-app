import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { startMemberIdentityVerification } from '@/lib/stripe/identity'
import { isStripeIdentityConfigured } from '@/lib/stripe/config'
import { onlineIdentityProvider } from '@/lib/identity/online-availability'
import { IDENTITY_UNAVAILABLE_NOTICE } from '@/lib/identity/unavailable-notice'
import { isStripeIdentityEnabled } from '@/lib/stripe/identity-availability'

export const runtime = 'nodejs'

/**
 * Creates a Stripe Identity VerificationSession for the member-facing
 * "Identity & location verification" step. Outcomes are applied via webhook
 * (`applyIdentityVerificationSession`).
 *
 * Requires STRIPE_IDENTITY_ENABLED=true, STRIPE_SECRET_KEY, and
 * NEXT_PUBLIC_APP_URL (return URL). Supabase Auth email/phone config is
 * unrelated to this route.
 */
export async function POST() {
  if (onlineIdentityProvider() !== 'stripe') {
    return NextResponse.json(
      { error: IDENTITY_UNAVAILABLE_NOTICE },
      { status: 503 }
    )
  }

  if (!isStripeIdentityEnabled()) {
    return NextResponse.json(
      { error: IDENTITY_UNAVAILABLE_NOTICE },
      { status: 503 }
    )
  }

  if (!isStripeIdentityConfigured()) {
    return NextResponse.json(
      {
        error:
          'Identity verification is not configured. Set STRIPE_SECRET_KEY and NEXT_PUBLIC_APP_URL.',
      },
      { status: 503 }
    )
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 })
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select(
      'application_status, identity_verification_status, identity_verification_session_id, identity_verification_provider'
    )
    .eq('id', user.id)
    .maybeSingle()

  if (!profile) {
    return NextResponse.json({ error: 'Profile not found.' }, { status: 404 })
  }

  const admin = createAdminClient()
  if (!admin) {
    return NextResponse.json(
      { error: 'Could not start identity verification. Please try again.' },
      { status: 503 }
    )
  }

  try {
    const result = await startMemberIdentityVerification({
      supabase: admin,
      userId: user.id,
      email: user.email,
      applicationStatus: profile.application_status,
      identityStatus: profile.identity_verification_status,
      storedSessionId: profile.identity_verification_session_id,
      storedProvider: profile.identity_verification_provider,
    })

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.httpStatus })
    }

    return NextResponse.json({
      sessionId: result.sessionId,
      url: result.url,
      status: result.status,
    })
  } catch {
    console.error('[identity] verification status refresh failed')
    return NextResponse.json(
      { error: 'Could not start identity verification. Please try again.' },
      { status: 500 }
    )
  }
}
