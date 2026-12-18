import { NextResponse } from 'next/server'
import { createDiditVerificationSession } from '@/lib/identity/didit-session'
import { onlineIdentityProvider } from '@/lib/identity/online-availability'
import { IDENTITY_UNAVAILABLE_NOTICE } from '@/lib/identity/unavailable-notice'
import { lookupActiveInPersonIdentity } from '@/lib/identity-verification-access'
import { appOrigin } from '@/lib/site'
import { markIdentitySessionPending } from '@/lib/stripe/identity'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

export const runtime = 'nodejs'

const DIDIT_START_ERROR = 'Could not start identity verification. Please try again.'

/**
 * Starts a Didit hosted identity session. Stripe Identity stays on its own route.
 * Returns 503 before auth unless the online provider is Didit.
 */
export async function POST() {
  if (onlineIdentityProvider() !== 'didit') {
    return NextResponse.json(
      { error: IDENTITY_UNAVAILABLE_NOTICE },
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

  if (profile.identity_verification_status === 'verified') {
    return NextResponse.json(
      { error: 'Identity is already verified.' },
      { status: 400 }
    )
  }

  const admin = createAdminClient()
  if (!admin) {
    console.error('[didit] session_create_failed', 'admin_unconfigured')
    return NextResponse.json({ error: DIDIT_START_ERROR }, { status: 502 })
  }
  const inPerson = await lookupActiveInPersonIdentity(admin, user.id)
  if (!inPerson.ok) {
    console.error('[didit] session_create_failed', 'in_person_lookup')
    return NextResponse.json({ error: DIDIT_START_ERROR }, { status: 502 })
  }
  if (inPerson.record) {
    return NextResponse.json(
      { error: 'Identity is already verified.' },
      { status: 400 }
    )
  }

  const applicationStatus = profile.application_status ?? 'draft'
  if (applicationStatus === 'draft' || applicationStatus === 'rejected') {
    return NextResponse.json(
      {
        error:
          'Submit your membership application before starting identity verification.',
      },
      { status: 400 }
    )
  }

  try {
    const returnPath =
      applicationStatus === 'approved'
        ? '/profile?identity=returned'
        : '/application/status?identity=returned'
    const created = await createDiditVerificationSession({
      profileId: user.id,
      callbackUrl: `${appOrigin()}${returnPath}`,
    })
    if (!created.ok) {
      console.error('[didit] session_create_failed', created.code)
      return NextResponse.json({ error: DIDIT_START_ERROR }, { status: 502 })
    }

    const registration = await markIdentitySessionPending(
      supabase,
      user.id,
      created.sessionId,
      profile.identity_verification_session_id,
      'didit'
    )
    if (!registration.ok) {
      if (registration.reason === 'already_verified') {
        return NextResponse.json(
          { error: 'Identity is already verified.' },
          { status: 400 }
        )
      }
      console.error('[didit] session_create_failed', registration.reason)
      return NextResponse.json({ error: DIDIT_START_ERROR }, { status: 502 })
    }

    return NextResponse.json({ url: created.url })
  } catch {
    console.error('[didit] session_create_failed', 'unexpected')
    return NextResponse.json({ error: DIDIT_START_ERROR }, { status: 502 })
  }
}
