'use server'

import { revalidatePath } from 'next/cache'
import { removeMemberAccount } from '@/lib/admin/delete-member'
import { MEMBER_PROFILES_VIEW } from '@/lib/member-profiles-view'
import { createClient } from '@/lib/supabase/server'
import { requireAdminClient } from '@/lib/supabase/require-admin-client'

async function requireAdmin() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: 'You must be signed in.', userId: null as string | null }
  }

  const { data: profile } = await supabase
    .from(MEMBER_PROFILES_VIEW)
    .select('role')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'admin') {
    return { error: 'Administrator access required.', userId: null }
  }

  return { error: null, userId: user.id }
}

const MEMBER_ROLES = new Set(['member', 'host', 'admin'])

export async function updateMemberRole(targetUserId: string, role: string) {
  const auth = await requireAdmin()
  if (auth.error || !auth.userId) {
    return { error: auth.error ?? 'Unauthorized' }
  }

  if (!MEMBER_ROLES.has(role)) {
    return { error: 'Choose a valid role.' }
  }

  if (targetUserId === auth.userId) {
    return { error: "You can't change your own role." }
  }

  const admin = requireAdminClient()
  const { data: target, error: loadError } = await admin
    .from('profiles')
    .select('id')
    .eq('id', targetUserId)
    .maybeSingle()

  if (loadError) {
    return { error: loadError.message }
  }
  if (!target) {
    return { error: 'Member not found.' }
  }

  const { data: updated, error } = await admin
    .from('profiles')
    .update({
      role,
      updated_at: new Date().toISOString(),
    })
    .eq('id', targetUserId)
    .select('id')

  if (error) {
    return { error: error.message }
  }
  if (!updated?.length) {
    return { error: 'Member not found.' }
  }

  revalidatePath('/admin/users')
  revalidatePath(`/admin/users/${targetUserId}`)
  return { success: true as const }
}

/**
 * Admin-only: mirror profiles.full_name into Auth user_metadata for Users list.
 * Idempotent. Returns counts only (updated / skipped / failed).
 */
export async function backfillAuthDisplayNamesAction() {
  const auth = await requireAdmin()
  if (auth.error || !auth.userId) {
    return { error: auth.error ?? 'Unauthorized' }
  }

  const { backfillAuthDisplayNames } = await import(
    '@/lib/sync-auth-display-name'
  )
  const counts = await backfillAuthDisplayNames()
  return { success: true as const, counts }
}

export async function removeMember(input: {
  targetUserId: string
  confirmationText: string
}) {
  const auth = await requireAdmin()
  if (auth.error || !auth.userId) {
    return { error: auth.error ?? 'Unauthorized' }
  }

  const admin = requireAdminClient()
  const { data: target, error } = await admin
    .from('profiles')
    .select(
      'id, email, full_name, role, application_draft, membership_billing'
    )
    .eq('id', input.targetUserId)
    .maybeSingle()

  if (error) {
    return { error: error.message }
  }

  const result = await removeMemberAccount({
    actorId: auth.userId,
    targetUserId: input.targetUserId,
    confirmationText: input.confirmationText,
    target: target ?? {
      id: input.targetUserId,
      email: null,
      full_name: null,
      role: null,
      application_draft: null,
      membership_billing: null,
    },
  })

  if (!result.success) {
    return { error: result.error }
  }

  revalidatePath('/admin/users')
  revalidatePath('/admin/applications')
  revalidatePath(`/admin/applications/${input.targetUserId}`)
  revalidatePath('/members')

  return { success: true as const }
}
