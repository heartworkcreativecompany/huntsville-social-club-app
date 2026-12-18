'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import {
  mergeProfileIntoDraft,
  profileColumnsFromDraft,
} from '@/lib/application-draft-sync'
import {
  canSubmitApplication,
  emptyDraft,
  parseApplicationDraft,
  type ApplicationDraft,
} from '@/lib/application'
import { resolveApplicationStatus } from '@/lib/application'
import { validateApplicationForSubmit } from '@/lib/application-validation'
import { APPLICATION_TOTAL_STEPS } from '@/lib/application-form-content'
import { trackServerEvent } from '@/lib/analytics'
import { captureOperationalError } from '@/lib/capture-error'
import {
  initializeApprovalGatesForSubmit,
  localityFromDraft,
  verificationStateFromGates,
} from '@/lib/membership-systems'
import { runCompatibilityConnectionsLifecycle } from '@/lib/compatibility/sync-server'
import { syncAuthDisplayNameBestEffort } from '@/lib/sync-auth-display-name'
import { loadSignupNames } from '@/lib/load-signup-names'
import { removedApplicationBlock } from '@/lib/member-removal-db'
import { createAdminClient } from '@/lib/supabase/admin'

export async function saveApplicationDraft(draft: ApplicationDraft) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'You must be signed in.' }
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('application_status, connection_intents')
    .eq('id', user.id)
    .single()

  const status = resolveApplicationStatus(profile)

  if (status !== 'draft' && status !== 'needs_info' && status !== 'rejected') {
    return { error: 'This application cannot be edited in its current status.' }
  }

  const previousIntents = profile?.connection_intents ?? []
  const nextStatus = status === 'rejected' ? 'draft' : status
  const columns = profileColumnsFromDraft(draft)

  const { error } = await supabase
    .from('profiles')
    .update({
      application_status: nextStatus,
      ...columns,
      updated_at: new Date().toISOString(),
    })
    .eq('id', user.id)

  if (error) {
    return { error: error.message }
  }

  await syncAuthDisplayNameBestEffort({
    userId: user.id,
    publicFacingName: columns.full_name,
  })

  await runCompatibilityConnectionsLifecycle(
    user.id,
    previousIntents,
    columns.connection_intents
  )

  revalidatePath('/application')
  revalidatePath('/application/status')
  revalidatePath('/home')
  revalidatePath('/members')

  trackServerEvent('application_draft_saved')

  return { success: true as const }
}

export async function submitApplication() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'You must be signed in.' }
  }

  const removedBlock = await removedApplicationBlock(createAdminClient(), user.email)
  if (removedBlock) {
    return { error: removedBlock }
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select(
      'application_status, full_name, membership_intent, location_area, application_draft, connections_open_to, connection_intents'
    )
    .eq('id', user.id)
    .single()

  if (!profile) {
    return { error: 'Profile not found.' }
  }

  const status = resolveApplicationStatus(profile)

  if (!canSubmitApplication(status)) {
    return { error: 'This application cannot be submitted right now.' }
  }

  const signupNames = await loadSignupNames(supabase, user.id)
  const draft = mergeProfileIntoDraft({ ...profile, ...signupNames })
  const validationError = validateApplicationForSubmit(draft)

  if (validationError) {
    return { error: validationError }
  }

  const columns = profileColumnsFromDraft({
    ...draft,
    step: APPLICATION_TOTAL_STEPS,
  })

  const previousIntents = profile.connection_intents ?? []

  const gates = initializeApprovalGatesForSubmit(Boolean(user.email_confirmed_at))
  const verification_state = verificationStateFromGates(gates)

  const locality = localityFromDraft(draft)
  locality.reviewStatus = 'pending_review'

  const admin = createAdminClient()
  if (!admin) {
    return { error: 'Could not submit your application. Please try again.' }
  }

  const { data: submitted, error } = await admin
    .from('profiles')
    .update({
      application_status: 'submitted',
      ...columns,
      approval_gates: gates,
      verification_state,
      locality_confirmation: locality,
      application_submitted_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', user.id)
    .in('application_status', ['draft', 'needs_info'])
    .select('id')

  if (error) {
    captureOperationalError('application_submit', error)
    return { error: error.message }
  }

  if (!submitted?.length) {
    return { error: 'This application cannot be submitted right now.' }
  }

  await syncAuthDisplayNameBestEffort({
    userId: user.id,
    publicFacingName: columns.full_name,
  })

  await runCompatibilityConnectionsLifecycle(
    user.id,
    previousIntents,
    columns.connection_intents
  )

  revalidatePath('/application')
  revalidatePath('/application/status')
  revalidatePath('/home')
  revalidatePath('/admin/applications')

  trackServerEvent('application_submitted')

  // Applicant status email delivery is handled by the Supabase application-status-email webhook pipeline after production activation.

  return { success: true as const }
}

export async function getApplicationDraftForUser(): Promise<ApplicationDraft> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) return emptyDraft()

  const { data: profile } = await supabase
    .from('profiles')
    .select(
      'full_name, membership_intent, location_area, application_draft'
    )
    .eq('id', user.id)
    .single()

  if (!profile) return emptyDraft()

  const signupNames = await loadSignupNames(supabase, user.id)
  return mergeProfileIntoDraft({ ...profile, ...signupNames })
}
