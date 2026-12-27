'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { isApprovedMember } from '@/lib/application'
import { parseAttendanceMax } from '@/lib/event-attendance'
import { persistEventDescription } from '@/lib/event-description'
import { isMissingCoverImageColumnError } from '@/lib/event-cover-image-column'
import {
  isMissingListedPubliclyColumnError,
  resolveListedPublicly,
} from '@/lib/event-public-listing'
import {
  isMissingRsvpQuestionColumnError,
  normalizeEventRsvpQuestionConfig,
  omitRsvpQuestionFields,
} from '@/lib/event-rsvp-question'
import { loadMemberEntitlementsForViewer } from '@/lib/load-member-entitlements'
import {
  parseDatetimeLocalToIso,
  parseFeeDollarsToCents,
} from '@/lib/membership-tier-config'
import { getViewer } from '@/lib/viewer'
import {
  isSponsorshipEligibleEventType,
  replaceEventSponsors,
} from '@/lib/event-sponsors'
import {
  decideHostAssignment,
  EVENT_HOST_SCHEMA_REQUIRED_MESSAGE,
  isMissingEventHostSchemaError,
  sameHostIds,
} from '@/lib/event-host-assignment'
import {
  createEventWithHosts,
  loadEventHostMap,
  loadHostCandidates,
  updateEventWithHosts,
} from '@/lib/event-host-store'
import {
  isMissingPaymentProviderColumnError,
  parseAdminEventPaymentProvider,
} from '@/lib/event-payment-provider'
import { createAdminClient } from '@/lib/supabase/admin'
import { deactivatePendingSquareCheckouts } from '@/lib/square/guest-hold-expiry'

const EVENT_TYPES = new Set([
  'standard_event',
  'circle_social',
  'premium_event',
])

const EVENT_STATUSES = new Set([
  'draft',
  'pending_approval',
  'published',
  'cancelled',
])

function isPrivilegedEventManager(role: string | null | undefined): boolean {
  return role === 'admin' || role === 'host'
}

function hostAssignmentSubmitted(input: {
  primaryHostId?: string
  additionalHostIds?: string[]
}): boolean {
  return (
    input.primaryHostId !== undefined || input.additionalHostIds !== undefined
  )
}

async function planAdminHostAssignment(
  client: Awaited<ReturnType<typeof createClient>>,
  input: {
    ownerId: string
    event?: { id: string; owner_id: string }
    nextPrimaryHostId?: string
    nextAdditionalHostIds?: string[]
  }
) {
  let rawPrimaryHostId: string | null = null
  let currentPrimaryHostId = input.ownerId
  let currentAdditionalHostIds: string[] = []
  let schemaReady = true

  if (input.event) {
    const loaded = await loadEventHostMap(client, [input.event])
    if (loaded.loadError) return { error: loaded.loadError }
    const stored = loaded.byEventId[input.event.id]
    if (!stored) return { error: 'Could not load event hosts.' }
    rawPrimaryHostId = stored.rawPrimaryHostId
    currentPrimaryHostId = stored.primaryHostId
    currentAdditionalHostIds = stored.additionalHostIds
    schemaReady = loaded.schemaReady
  }

  if (
    input.nextPrimaryHostId === undefined &&
    input.nextAdditionalHostIds === undefined
  ) {
    return { apply: false as const }
  }

  const nextPrimaryHostId =
    input.nextPrimaryHostId?.trim() || currentPrimaryHostId
  const nextAdditionalHostIds =
    input.nextAdditionalHostIds ?? currentAdditionalHostIds
  const retainedAdditional = new Set(currentAdditionalHostIds)
  const candidateIds = [
    ...(nextPrimaryHostId !== currentPrimaryHostId ? [nextPrimaryHostId] : []),
    ...nextAdditionalHostIds.filter((hostId) => !retainedAdditional.has(hostId)),
  ]
  const candidates = await loadHostCandidates(client, candidateIds)
  if ('error' in candidates) return { error: candidates.error }

  const decision = decideHostAssignment({
    actorRole: 'admin',
    currentPrimaryHostId,
    currentAdditionalHostIds,
    nextPrimaryHostId,
    nextAdditionalHostIds,
    candidates: candidates.candidates,
  })
  if (!decision.ok) return { error: decision.error }

  const primaryChanged = decision.primaryHostId !== currentPrimaryHostId
  const additionalChanged = !sameHostIds(
    decision.additionalHostIds,
    currentAdditionalHostIds
  )
  if (!primaryChanged && !additionalChanged) return { apply: false as const }
  if (!schemaReady) return { error: EVENT_HOST_SCHEMA_REQUIRED_MESSAGE }

  return {
    apply: true as const,
    primaryHostId: decision.primaryHostId,
    rawPrimaryHostId,
    additionalHostIds: decision.additionalHostIds,
    primaryChanged,
    additionalChanged,
  }
}

function parseEventSchedule(input: {
  startsAt: string
  endsAt?: string
}): { error: string } | { startsAt: string; endsAt: string | null } {
  try {
    const startsAt = parseDatetimeLocalToIso(input.startsAt)
    if (!startsAt) {
      return { error: 'Title, location, and start time are required.' }
    }
    return {
      startsAt,
      endsAt: parseDatetimeLocalToIso(input.endsAt ?? ''),
    }
  } catch (error) {
    return {
      error:
        error instanceof Error ? error.message : 'Enter a valid date and time.',
    }
  }
}

function getEventWriteErrorMessage(error: {
  message: string
  code?: string
}): string {
  const msg = error.message.toLowerCase()
  const isPermissionDenied =
    error.code === '42501' ||
    error.code === 'PGRST301' ||
    msg.includes('permission') ||
    msg.includes('policy') ||
    msg.includes('row-level security') ||
    msg.includes('row level security') ||
    msg.includes('not authorized') ||
    msg.includes('violates')

  if (isPermissionDenied) {
    return 'You do not have permission to save this event.'
  }

  return error.message
}

function stripUnknownEventWriteColumns<T extends Record<string, unknown>>(
  payload: T,
  error: { message: string; code?: string; details?: string; hint?: string }
): T | null {
  if (isMissingCoverImageColumnError(error) && 'cover_image_url' in payload) {
    const rest = { ...payload }
    delete rest.cover_image_url
    return rest
  }
  if (
    isMissingListedPubliclyColumnError(error) &&
    'listed_publicly' in payload
  ) {
    const rest = { ...payload }
    delete rest.listed_publicly
    return rest
  }
  if (
    isMissingRsvpQuestionColumnError(error) &&
    ('rsvp_question' in payload || 'rsvp_question_required' in payload)
  ) {
    return omitRsvpQuestionFields(payload) as T
  }
  if (
    isMissingPaymentProviderColumnError(error) &&
    'payment_provider' in payload
  ) {
    const rest = { ...payload }
    delete rest.payment_provider
    return rest
  }
  return null
}

async function persistAdminPaymentProvider(
  supabase: Awaited<ReturnType<typeof createClient>>,
  eventId: string,
  paymentProvider: unknown
): Promise<{ error?: string }> {
  const parsed = parseAdminEventPaymentProvider(paymentProvider)
  if ('error' in parsed) return parsed
  const { error } = await supabase
    .from('events')
    .update({ payment_provider: parsed.provider })
    .eq('id', eventId)
  if (error && !isMissingPaymentProviderColumnError(error)) {
    return { error: getEventWriteErrorMessage(error) }
  }
  return {}
}

async function deactivateSquareCheckoutsAfterEventSave(input: {
  existing: {
    id: string
    fee_cents?: number | null
    payment_provider?: string | null
    status: string
  }
  canManageTypeAndFee: boolean
  feePatch: Record<string, number | string | null>
  paymentProvider?: 'stripe' | 'square'
  status: string
  eventId?: string
}): Promise<{ error?: string }> {
  const eventId = input.eventId ?? input.existing.id
  const nextFee =
    input.canManageTypeAndFee && 'fee_cents' in input.feePatch
      ? (input.feePatch.fee_cents ?? null)
      : input.existing.fee_cents
  const feeChanged =
    input.canManageTypeAndFee && nextFee !== (input.existing.fee_cents ?? null)
  const providerChanged =
    Boolean(input.paymentProvider) &&
    input.paymentProvider !== (input.existing.payment_provider ?? 'stripe')
  const cancelledNow =
    input.canManageTypeAndFee &&
    input.status === 'cancelled' &&
    input.existing.status !== 'cancelled'
  if (!feeChanged && !providerChanged && !cancelledNow) return {}

  const admin = createAdminClient()
  if (!admin) {
    return { error: 'Could not deactivate pending Square checkouts.' }
  }
  return deactivatePendingSquareCheckouts(admin, { eventId })
}

export async function createEvent(input: {
  title: string
  location: string
  startsAt: string
  description?: string
  endsAt?: string
  eventType?: string
  status?: string
  feeDollars?: string
  priorityRsvpOpensAt?: string
  generalRsvpOpensAt?: string
  attendanceMax?: string
  coverImageUrl?: string
  sponsorIds?: string[]
  rsvpQuestion?: string
  rsvpQuestionRequired?: boolean
  listedPublicly?: boolean
  paymentProvider?: string
  primaryHostId?: string
  additionalHostIds?: string[]
}) {
  const viewer = await getViewer()
  if (!viewer) {
    return { error: 'You must be signed in.' }
  }
  if (!viewer.canAccessApp || !isApprovedMember(viewer.applicationStatus, viewer.role)) {
    return { error: 'Membership approval is required.' }
  }
  if (hostAssignmentSubmitted(input) && viewer.role !== 'admin') {
    return { error: 'You do not have permission to assign event hosts.' }
  }
  if (input.paymentProvider != null && viewer.role !== 'admin') {
    return { error: 'Only admins can set ticket payments.' }
  }

  const privileged = isPrivilegedEventManager(viewer.role)
  if (!privileged) {
    const { entitlements } = await loadMemberEntitlementsForViewer()
    if (!entitlements?.canCreateStandardEvents) {
      return { error: 'You do not have permission to create events.' }
    }
  }

  const title = input.title.trim()
  const location = input.location.trim()
  if (!title || !location || !input.startsAt.trim()) {
    return { error: 'Title, location, and start time are required.' }
  }

  const schedule = parseEventSchedule({
    startsAt: input.startsAt,
    endsAt: input.endsAt,
  })
  if ('error' in schedule) {
    return { error: schedule.error }
  }
  const { startsAt, endsAt } = schedule

  const attendanceParsed = parseAttendanceMax(input.attendanceMax)
  if ('error' in attendanceParsed) {
    return { error: attendanceParsed.error }
  }

  const rsvpQuestionConfig = normalizeEventRsvpQuestionConfig({
    question: input.rsvpQuestion,
    required: input.rsvpQuestionRequired,
  })
  if ('error' in rsvpQuestionConfig) {
    return { error: rsvpQuestionConfig.error }
  }

  const coverImageUrl = input.coverImageUrl?.trim() || null
  if (coverImageUrl && !/^https?:\/\//i.test(coverImageUrl)) {
    return { error: 'Event image URL is invalid.' }
  }

  let eventType = 'standard_event'
  let status = 'pending_approval'
  let feeCents: number | null = null
  let priorityIso: string | null = null
  let generalIso: string | null = null
  let paymentProvider: 'stripe' | 'square' = 'stripe'

  if (privileged) {
    const requestedType = input.eventType?.trim() || 'standard_event'
    if (!EVENT_TYPES.has(requestedType)) {
      return { error: 'Invalid event type.' }
    }
    eventType = requestedType

    const requestedStatus = input.status?.trim() || 'published'
    if (!EVENT_STATUSES.has(requestedStatus)) {
      return { error: 'Invalid event status.' }
    }
    status = requestedStatus

    try {
      feeCents = parseFeeDollarsToCents(input.feeDollars ?? '')
      priorityIso = parseDatetimeLocalToIso(input.priorityRsvpOpensAt ?? '')
      generalIso = parseDatetimeLocalToIso(input.generalRsvpOpensAt ?? '')
    } catch (error) {
      return {
        error:
          error instanceof Error ? error.message : 'Invalid fee or RSVP window.',
      }
    }
  }

  if (viewer.role === 'admin') {
    const parsedProvider = parseAdminEventPaymentProvider(input.paymentProvider)
    if ('error' in parsedProvider) return { error: parsedProvider.error }
    paymentProvider = parsedProvider.provider
  }

  const sponsorshipEligible = isSponsorshipEligibleEventType(eventType)
  const listedPublicly = resolveListedPublicly({
    role: viewer.role,
    requested: input.listedPublicly,
  })

  const supabase = await createClient()
  const hostPlan = hostAssignmentSubmitted(input)
    ? await planAdminHostAssignment(supabase, {
        ownerId: viewer.userId,
        nextPrimaryHostId: input.primaryHostId,
        nextAdditionalHostIds: input.additionalHostIds,
      })
    : { apply: false as const }
  if ('error' in hostPlan) return { error: hostPlan.error }

  const insertPayload = {
    owner_id: viewer.userId,
    title,
    location,
    starts_at: startsAt,
    description: persistEventDescription(input.description),
    ends_at: endsAt,
    visibility: 'public' as const,
    event_type: eventType,
    status,
    sponsorship_eligible: sponsorshipEligible,
    attendance_max: attendanceParsed.value,
    cover_image_url: coverImageUrl,
    rsvp_question: rsvpQuestionConfig.rsvp_question,
    rsvp_question_required: rsvpQuestionConfig.rsvp_question_required,
    listed_publicly: listedPublicly,
    ...(privileged
      ? {
          fee_cents: feeCents,
          priority_rsvp_opens_at: priorityIso,
          general_rsvp_opens_at: generalIso,
        }
      : {}),
    ...(viewer.role === 'admin'
      ? {
          payment_provider: paymentProvider,
        }
      : {}),
  }

  let newEvent: { id: string } | null = null
  let eventError: { message: string; code?: string } | null = null

  if (hostPlan.apply) {
    const created = await createEventWithHosts(supabase, {
      title,
      location,
      startsAt,
      description: persistEventDescription(input.description),
      endsAt,
      eventType,
      status,
      sponsorshipEligible,
      attendanceMax: attendanceParsed.value,
      coverImageUrl,
      applyCoverImage: true,
      rsvpQuestion: rsvpQuestionConfig.rsvp_question,
      rsvpQuestionRequired: rsvpQuestionConfig.rsvp_question_required,
      listedPublicly,
      feeCents,
      priorityRsvpOpensAt: priorityIso,
      generalRsvpOpensAt: generalIso,
      nextPrimaryHostId: hostPlan.primaryChanged
        ? hostPlan.primaryHostId
        : viewer.userId,
      additionalHostIds: hostPlan.additionalHostIds,
    })
    if ('error' in created) return { error: created.error }
    newEvent = { id: created.eventId }
    if (viewer.role === 'admin') {
      const savedProvider = await persistAdminPaymentProvider(
        supabase,
        created.eventId,
        paymentProvider
      )
      if (savedProvider.error) {
        return { error: savedProvider.error, eventId: created.eventId }
      }
    }
  } else {
    let insertAttempt: Record<string, unknown> = insertPayload
    const inserted = await supabase
      .from('events')
      .insert(insertPayload)
      .select('id')
      .single()
    newEvent = inserted.data
    eventError = inserted.error

    for (let i = 0; i < 3 && eventError; i += 1) {
      const stripped = stripUnknownEventWriteColumns(insertAttempt, eventError)
      if (!stripped) break
      insertAttempt = stripped
      const retry = await supabase
        .from('events')
        .insert(insertAttempt as typeof insertPayload)
        .select('id')
        .single()
      newEvent = retry.data
      eventError = retry.error
    }

    if (eventError) {
      return {
        error: isMissingEventHostSchemaError(eventError)
          ? EVENT_HOST_SCHEMA_REQUIRED_MESSAGE
          : getEventWriteErrorMessage(eventError),
      }
    }
  }

  if (
    privileged &&
    viewer.role === 'admin' &&
    sponsorshipEligible &&
    newEvent?.id &&
    input.sponsorIds
  ) {
    const sponsorResult = await replaceEventSponsors(supabase, {
      eventId: newEvent.id,
      sponsorIds: input.sponsorIds,
    })
    if (sponsorResult.error) {
      return {
        error: `Event created, but sponsors could not be saved: ${sponsorResult.error}`,
        eventId: newEvent.id,
      }
    }
  }

  if (status === 'published' && newEvent?.id) {
    const { error: attendeeError } = await supabase.from('event_attendees').upsert({
      event_id: newEvent.id,
      user_id: viewer.userId,
      status: 'going',
    })

    if (attendeeError) {
      revalidatePath('/events')
      return {
        error: `Event created, but could not add you as an attendee: ${attendeeError.message}`,
        eventId: newEvent.id,
      }
    }
  }

  revalidatePath('/events')
  revalidatePath('/admin/events')
  if (newEvent?.id) {
    revalidatePath(`/events/${newEvent.id}`)
  }

  return {
    success: true as const,
    eventId: newEvent?.id,
    status,
  }
}

export async function updateEvent(input: {
  eventId: string
  title: string
  location: string
  startsAt: string
  description?: string
  endsAt?: string
  eventType?: string
  status?: string
  feeDollars?: string
  priorityRsvpOpensAt?: string
  generalRsvpOpensAt?: string
  attendanceMax?: string
  coverImageUrl?: string
  sponsorIds?: string[]
  rsvpQuestion?: string
  rsvpQuestionRequired?: boolean
  listedPublicly?: boolean
  paymentProvider?: string
  primaryHostId?: string
  additionalHostIds?: string[]
}) {
  const viewer = await getViewer()
  if (!viewer) {
    return { error: 'You must be signed in.' }
  }
  if (input.paymentProvider != null && viewer.role !== 'admin') {
    return { error: 'Only admins can set ticket payments.' }
  }

  const supabase = await createClient()
  const withProvider = await supabase
    .from('events')
    .select(
      'id, owner_id, event_type, status, visibility, fee_cents, payment_provider'
    )
    .eq('id', input.eventId)
    .single()

  let existing = withProvider.data
  let loadError = withProvider.error
  if (loadError && isMissingPaymentProviderColumnError(loadError)) {
    const fallback = await supabase
      .from('events')
      .select('id, owner_id, event_type, status, visibility, fee_cents')
      .eq('id', input.eventId)
      .single()
    existing = fallback.data
      ? { ...fallback.data, payment_provider: 'stripe' }
      : null
    loadError = fallback.error
  }

  if (loadError || !existing) {
    return { error: loadError?.message ?? 'Event not found.' }
  }

  const isOwner = existing.owner_id === viewer.userId
  const isAdmin = viewer.role === 'admin'
  if (!isAdmin && !isOwner) {
    return { error: 'You do not have permission to edit this event.' }
  }
  if (hostAssignmentSubmitted(input) && !isAdmin) {
    return { error: 'You do not have permission to assign event hosts.' }
  }

  const hostPlan = isAdmin
    ? await planAdminHostAssignment(supabase, {
        ownerId: existing.owner_id,
        event: { id: existing.id, owner_id: existing.owner_id },
        nextPrimaryHostId: input.primaryHostId,
        nextAdditionalHostIds: input.additionalHostIds,
      })
    : { apply: false as const }
  if ('error' in hostPlan) return { error: hostPlan.error }

  const title = input.title.trim()
  const location = input.location.trim()
  if (!title || !location || !input.startsAt.trim()) {
    return { error: 'Title, location, and start time are required.' }
  }

  const schedule = parseEventSchedule({
    startsAt: input.startsAt,
    endsAt: input.endsAt,
  })
  if ('error' in schedule) {
    return { error: schedule.error }
  }
  const { startsAt, endsAt } = schedule

  const attendanceParsed = parseAttendanceMax(input.attendanceMax)
  if ('error' in attendanceParsed) {
    return { error: attendanceParsed.error }
  }

  const rsvpQuestionConfig = normalizeEventRsvpQuestionConfig({
    question: input.rsvpQuestion,
    required: input.rsvpQuestionRequired,
  })
  if ('error' in rsvpQuestionConfig) {
    return { error: rsvpQuestionConfig.error }
  }

  const coverImageUrl =
    input.coverImageUrl === undefined
      ? undefined
      : input.coverImageUrl.trim() || null
  if (coverImageUrl && !/^https?:\/\//i.test(coverImageUrl)) {
    return { error: 'Event image URL is invalid.' }
  }

  // Match edit UI: only admins manage type, status, fee, and RSVP windows.
  const canManageTypeAndFee = isAdmin

  let eventType = existing.event_type ?? 'standard_event'
  let status = existing.status
  let feePatch: Record<string, number | string | null> = {}
  let paymentProvider: 'stripe' | 'square' | undefined

  if (canManageTypeAndFee) {
    const requestedType = input.eventType?.trim() || eventType
    if (!EVENT_TYPES.has(requestedType)) {
      return { error: 'Invalid event type.' }
    }
    eventType = requestedType

    if (input.status != null && input.status.trim() !== '') {
      const requestedStatus = input.status.trim()
      if (!EVENT_STATUSES.has(requestedStatus)) {
        return { error: 'Invalid event status.' }
      }
      status = requestedStatus
    }

    try {
      feePatch = {
        fee_cents: parseFeeDollarsToCents(input.feeDollars ?? ''),
        priority_rsvp_opens_at: parseDatetimeLocalToIso(
          input.priorityRsvpOpensAt ?? ''
        ),
        general_rsvp_opens_at: parseDatetimeLocalToIso(
          input.generalRsvpOpensAt ?? ''
        ),
      }
    } catch (error) {
      return {
        error:
          error instanceof Error ? error.message : 'Invalid fee or RSVP window.',
      }
    }

    if (input.paymentProvider !== undefined) {
      const parsedProvider = parseAdminEventPaymentProvider(input.paymentProvider)
      if ('error' in parsedProvider) return { error: parsedProvider.error }
      paymentProvider = parsedProvider.provider
    }
  }

  const sponsorshipEligible = isSponsorshipEligibleEventType(eventType)
  const listedPublicly = resolveListedPublicly({
    role: viewer.role,
    requested: input.listedPublicly,
  })

  const updatePayload = {
    title,
    location: location || null,
    starts_at: startsAt,
    description: persistEventDescription(input.description),
    ends_at: endsAt,
    visibility: 'public' as const,
    attendance_max: attendanceParsed.value,
    updated_at: new Date().toISOString(),
    rsvp_question: rsvpQuestionConfig.rsvp_question,
    rsvp_question_required: rsvpQuestionConfig.rsvp_question_required,
    listed_publicly: listedPublicly,
    ...(coverImageUrl !== undefined ? { cover_image_url: coverImageUrl } : {}),
    ...(canManageTypeAndFee
      ? {
          event_type: eventType,
          status,
          sponsorship_eligible: sponsorshipEligible,
          ...feePatch,
          ...(paymentProvider ? { payment_provider: paymentProvider } : {}),
        }
      : {}),
  }

  if (hostPlan.apply) {
    const saved = await updateEventWithHosts(supabase, input.eventId, {
      title,
      location: location || null,
      startsAt,
      description: persistEventDescription(input.description),
      endsAt,
      eventType,
      status,
      sponsorshipEligible,
      attendanceMax: attendanceParsed.value,
      coverImageUrl: coverImageUrl ?? null,
      applyCoverImage: coverImageUrl !== undefined,
      rsvpQuestion: rsvpQuestionConfig.rsvp_question,
      rsvpQuestionRequired: rsvpQuestionConfig.rsvp_question_required,
      listedPublicly,
      feeCents: typeof feePatch.fee_cents === 'number' ? feePatch.fee_cents : null,
      priorityRsvpOpensAt:
        typeof feePatch.priority_rsvp_opens_at === 'string'
          ? feePatch.priority_rsvp_opens_at
          : null,
      generalRsvpOpensAt:
        typeof feePatch.general_rsvp_opens_at === 'string'
          ? feePatch.general_rsvp_opens_at
          : null,
      nextPrimaryHostId: hostPlan.primaryChanged
        ? hostPlan.primaryHostId
        : hostPlan.rawPrimaryHostId,
      additionalHostIds: hostPlan.additionalHostIds,
    })
    if (saved.error) return { error: saved.error }
    if (isAdmin && input.paymentProvider !== undefined) {
      const savedProvider = await persistAdminPaymentProvider(
        supabase,
        input.eventId,
        input.paymentProvider
      )
      if (savedProvider.error) {
        const deactivated = await deactivateSquareCheckoutsAfterEventSave({
          existing,
          canManageTypeAndFee,
          feePatch,
          paymentProvider,
          status,
          eventId: input.eventId,
        })
        if (deactivated.error) return { error: deactivated.error }
        return { error: savedProvider.error }
      }
    }
  } else {
    let updateAttempt: Record<string, unknown> = updatePayload
    let { error } = await supabase
      .from('events')
      .update(updatePayload)
      .eq('id', input.eventId)

    for (let i = 0; i < 3 && error; i += 1) {
      const stripped = stripUnknownEventWriteColumns(updateAttempt, error)
      if (!stripped) break
      updateAttempt = stripped
      const retry = await supabase
        .from('events')
        .update(updateAttempt as typeof updatePayload)
        .eq('id', input.eventId)
      error = retry.error
    }

    if (error) {
      return {
        error: isMissingEventHostSchemaError(error)
          ? EVENT_HOST_SCHEMA_REQUIRED_MESSAGE
          : getEventWriteErrorMessage(error),
      }
    }
  }

  const deactivated = await deactivateSquareCheckoutsAfterEventSave({
    existing,
    canManageTypeAndFee,
    feePatch,
    paymentProvider,
    status,
    eventId: input.eventId,
  })
  if (deactivated.error) return { error: deactivated.error }

  if (isAdmin && input.sponsorIds !== undefined) {
    const sponsorResult = await replaceEventSponsors(supabase, {
      eventId: input.eventId,
      sponsorIds: sponsorshipEligible ? input.sponsorIds : [],
    })
    if (sponsorResult.error) {
      return { error: `Event updated, but sponsors could not be saved: ${sponsorResult.error}` }
    }
  }

  revalidatePath('/events')
  revalidatePath('/admin/events')
  revalidatePath(`/events/${input.eventId}`)
  return { success: true as const }
}
