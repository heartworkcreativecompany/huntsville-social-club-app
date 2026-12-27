import Link from 'next/link'
import { redirect } from 'next/navigation'
import { loadProfileAccountEmails } from '@/lib/load-profile-account-emails'
import { MEMBER_DIRECTORY_PROFILES } from '@/lib/member-directory-profiles'
import { MEMBER_PROFILES_VIEW } from '@/lib/member-profiles-view'
import {
  adminAttendeeLabel,
  memberFacingAttendeeRows,
} from '@/lib/member-removal'
import { loadRemovedMemberIds } from '@/lib/member-removal-db'
import { createClient } from '@/lib/supabase/server'
import EventLivePerksBubble from '@/components/events/event-live-perks-bubble'
import EventGuestInviteControls from '@/components/events/event-guest-invite-controls'
import EventMetaBadges from '@/components/events/event-meta-badges'
import EventPremiumRegistrationSection from '@/components/events/event-premium-registration-section'
import EventPriorityRsvpBubble from '@/components/events/event-priority-rsvp-bubble'
import EventRsvpCounts from '@/components/events/event-rsvp-counts'
import EventDescription from '@/components/events/event-description'
import EventImageCard from '@/components/events/event-image-card'
import EventTypeBadge from '@/components/events/event-type-badge'
import {
  AttendeeRosterSummary,
  PaidGuestAttendeeItems,
} from '@/components/events/paid-guest-attendees'
import Card from '@/components/ui/card'
import EmptyState from '@/components/ui/empty-state'
import { formatEventDate } from '@/lib/event-labels'
import {
  eventCoverImage,
  isRemoteEventCoverImage,
} from '@/lib/event-images'
import {
  EVENT_DETAIL_SELECT_FIELDS_BASE,
  EVENT_DETAIL_SELECT_FIELDS_WITH_COVER,
  isMissingCoverImageColumnError,
  withNullCoverImage,
} from '@/lib/event-cover-image-column'
import {
  EVENT_RSVP_QUESTION_SELECT_FIELDS,
  isMissingRsvpAnswerColumnError,
  isMissingRsvpQuestionColumnError,
  withNullRsvpQuestion,
} from '@/lib/event-rsvp-question'
import { isMissingListedPubliclyColumnError } from '@/lib/event-public-listing'
import { loadEventHostMap } from '@/lib/event-host-store'
import {
  additionalHostLabel,
  primaryHostLabel,
  profileHostName,
  visibleAdditionalHostIds,
} from '@/lib/event-host-assignment'
import { loadPendingRsvpAnswer } from '@/lib/event-rsvp-pending-answer'
import { isEventPast, memberGoingLabel, availabilityLabel } from '@/lib/event-display'
import {
  EVENT_AT_CAPACITY_MESSAGE,
  formatAttendanceMaxLabel,
  isEventAtCapacity,
  seatsCountedForAvailability,
} from '@/lib/event-attendance'
import { loadEventTakenSeatCount } from '@/lib/event-seat-count'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  countAttendeeRsvps,
  loadAllRsvpCountRows,
  loadPaidGuestCountsByEvent,
} from '@/lib/event-rsvp-counts'
import { loadMemberEntitlementsForViewer } from '@/lib/load-member-entitlements'
import { evaluateEventRegistration } from '@/lib/membership-entitlements'
import type { EventAccessType } from '@/lib/membership-tier-config'
import {
  ELITE_CIRCLE_PREMIUM_CREDITS_PER_PERIOD,
  EVENT_SPONSORSHIP_PRICE_LABEL,
  INNER_CIRCLE_PREMIUM_CREDITS_PER_PERIOD,
  formatFeeCents,
} from '@/lib/membership-tier-config'
import {
  effectiveAttendeeStatus,
  isConfirmedGoingAttendee,
  isGoingRegistrationEligible,
} from '@/lib/event-rsvp-going'
import { membershipPerksSnapshotFromEntitlements } from '@/lib/member-perks-snapshot'
import {
  premiumCreditsSummary,
  resolveEventRsvpWindow,
  type MembershipPerksSnapshot,
} from '@/lib/event-rsvp-window'
import { getViewer } from '@/lib/viewer'
import EventEditForm from '../event-edit-form'
import EventRsvp from '../event-rsvp'
import DeleteEventButton from './delete-event-button'
import EventSponsorButton from '@/components/events/event-sponsor-button'
import EventSponsorsList from '@/components/events/event-sponsors-list'
import {
  isSponsorshipEligibleEventType,
  listSponsorsForAdmin,
  loadEventSponsors,
} from '@/lib/event-sponsors'
import ExportAttendeesCsv, {
  type AttendeeExportRow,
} from './export-attendees-csv'
import {
  canViewEventAttendeeRoster,
  loadPaidGuestRegistrations,
  paidGuestExportRows,
} from '@/lib/event-paid-guest-roster'

type ProfileRow = {
  id: string
  full_name: string | null
}

function memberLabel(profile: ProfileRow | undefined): string {
  if (!profile) return 'Unknown member'
  if (profile.full_name) return profile.full_name
  return 'Member'
}

type PageProps = {
  params: Promise<{ id: string }>
}

export default async function EventDetailPage({ params }: PageProps) {
  const { id } = await params
  const viewer = await getViewer()

  if (!viewer) {
    redirect('/login')
  }

  if (!viewer.canAccessApp) {
    redirect('/application')
  }

  const supabase = await createClient()
  const user = { id: viewer.userId }

  const detailSelectWithQuestion =
    `${EVENT_DETAIL_SELECT_FIELDS_WITH_COVER}, ${EVENT_RSVP_QUESTION_SELECT_FIELDS}` as const

  let { data: event, error: eventError } = await supabase
    .from('events')
    .select(`${detailSelectWithQuestion}, listed_publicly`)
    .eq('id', id)
    .single()

  if (eventError && isMissingListedPubliclyColumnError(eventError)) {
    const withoutListing = await supabase
      .from('events')
      .select(detailSelectWithQuestion)
      .eq('id', id)
      .single()
    event = withoutListing.data
      ? { ...withoutListing.data, listed_publicly: false }
      : null
    eventError = withoutListing.error
  }

  if (eventError && isMissingRsvpQuestionColumnError(eventError)) {
    const withoutQuestion = await supabase
      .from('events')
      .select(EVENT_DETAIL_SELECT_FIELDS_WITH_COVER)
      .eq('id', id)
      .single()
    event = withoutQuestion.data
      ? {
          ...withNullRsvpQuestion(withNullCoverImage(withoutQuestion.data)),
          listed_publicly: false,
        }
      : withoutQuestion.data
    eventError = withoutQuestion.error
  }

  if (eventError && isMissingCoverImageColumnError(eventError)) {
    const fallback = await supabase
      .from('events')
      .select(EVENT_DETAIL_SELECT_FIELDS_BASE)
      .eq('id', id)
      .single()
    event = fallback.data
      ? {
          ...withNullRsvpQuestion(withNullCoverImage(fallback.data)),
          listed_publicly: false,
        }
      : null
    eventError = fallback.error
  } else if (event) {
    event = withNullRsvpQuestion(withNullCoverImage(event))
  }

  if (eventError || !event) {
    return (
      <EmptyState
        title="Event not found"
        description="This event may have been removed or is no longer available."
        action={
          <Link href="/events" className="text-sm font-medium text-accent underline">
            Back to events
          </Link>
        }
      />
    )
  }

  const userRole = viewer.role
  let paymentProvider = 'stripe'
  if (userRole === 'admin') {
    const providerRow = await supabase
      .from('events')
      .select('payment_provider')
      .eq('id', event.id)
      .maybeSingle()
    if (!providerRow.error && providerRow.data?.payment_provider === 'square') {
      paymentProvider = 'square'
    }
  }
  const profileNames = userRole === 'admin' ? MEMBER_PROFILES_VIEW : MEMBER_DIRECTORY_PROFILES
  const hostMap = await loadEventHostMap(supabase, [
    { id: event.id, owner_id: event.owner_id },
  ])
  const storedHosts = hostMap.loadError ? null : (hostMap.byEventId[event.id] ?? null)
  const additionalHostIds = storedHosts
    ? visibleAdditionalHostIds(storedHosts.primaryHostId, storedHosts.additionalHostIds)
    : []
  const hostIds = storedHosts
    ? [storedHosts.primaryHostId, ...additionalHostIds]
    : []

  const { data: hostProfiles } =
    hostIds.length > 0
      ? await supabase.from(profileNames).select('id, full_name, role').in('id', hostIds)
      : { data: [] }
  const hostProfilesById: Record<
    string,
    { id: string; full_name: string | null; role: string | null }
  > = {}
  for (const profile of hostProfiles ?? []) {
    hostProfilesById[profile.id] = profile
  }
  const primaryHostProfile = storedHosts
    ? hostProfilesById[storedHosts.primaryHostId]
    : undefined
  const primaryLabel = storedHosts
    ? primaryHostLabel({
        hostId: storedHosts.primaryHostId,
        viewerId: user.id,
        profile: primaryHostProfile,
        style: 'sentence',
      })
    : 'Host names could not be loaded'
  const alsoHostingLabel = additionalHostLabel({
    hostIds: additionalHostIds,
    viewerId: user.id,
    profilesById: hostProfilesById,
  })
  const canExportAttendees = canViewEventAttendeeRoster({
    viewerId: user.id,
    eventOwnerId: event.owner_id,
    role: userRole,
  })
  const canManageEvent = user.id === event.owner_id || userRole === 'admin'
  const paidGuests = canExportAttendees
    ? await loadPaidGuestRegistrations(supabase, event.id)
    : []

  const attendeeSelectWithAnswer =
    'event_id, user_id, status, payment_status, created_at, guest_name, guest_invite_consumed, rsvp_answer'
  const attendeeSelectBase =
    'event_id, user_id, status, payment_status, created_at, guest_name, guest_invite_consumed'

  const firstAttendeeQuery = await supabase
    .from('event_attendees')
    .select(attendeeSelectWithAnswer)
    .eq('event_id', event.id)

  let attendeeRows = firstAttendeeQuery.data

  if (
    firstAttendeeQuery.error &&
    isMissingRsvpAnswerColumnError(firstAttendeeQuery.error)
  ) {
    const fallbackAttendees = await supabase
      .from('event_attendees')
      .select(attendeeSelectBase)
      .eq('event_id', event.id)
    attendeeRows = (fallbackAttendees.data ?? []).map((row) => ({
      ...row,
      rsvp_answer: null,
    }))
  }

  const attendeeUserIds = [
    ...new Set((attendeeRows ?? []).map((row) => row.user_id)),
  ]
  const removedAttendeeIds = await loadRemovedMemberIds(attendeeUserIds)
  const rosterRows = memberFacingAttendeeRows(
    attendeeRows ?? [],
    removedAttendeeIds,
    userRole === 'admin'
  )

  const attendeeProfilesById: Record<string, ProfileRow> = {}

  if (attendeeUserIds.length > 0) {
    const { data: attendeeProfiles } = await supabase
      .from(profileNames)
      .select('id, full_name')
      .in('id', attendeeUserIds)

    for (const profile of attendeeProfiles ?? []) {
      attendeeProfilesById[profile.id] = profile
    }
  }

  const currentUserAttendee =
    attendeeRows?.find((row) => row.user_id === user.id) ?? null
  const currentUserStatus = effectiveAttendeeStatus(currentUserAttendee)
  const currentGuestName = currentUserAttendee?.guest_name ?? null
  const currentGuestInviteConsumed =
    currentUserAttendee?.guest_invite_consumed === true
  const savedUserRsvpAnswer =
    typeof currentUserAttendee?.rsvp_answer === 'string'
      ? currentUserAttendee.rsvp_answer
      : null
  const pendingUserRsvpAnswer = savedUserRsvpAnswer
    ? null
    : await loadPendingRsvpAnswer(supabase, {
        eventId: event.id,
        userId: user.id,
      })
  const currentUserRsvpAnswer = savedUserRsvpAnswer ?? pendingUserRsvpAnswer

  const isMine = event.owner_id === user.id
  const eventType = (event.event_type ?? 'standard_event') as EventAccessType
  const isPast = isEventPast(event.starts_at, event.ends_at)
  const isCancelled = event.status === 'cancelled'

  const { entitlements } = await loadMemberEntitlementsForViewer()
  const registrationPreview = entitlements
    ? evaluateEventRegistration({
        entitlements,
        eventType,
        eventStatus: event.status,
        isGoingRsvp: true,
        priorityRsvpOpensAt: event.priority_rsvp_opens_at,
        generalRsvpOpensAt: event.general_rsvp_opens_at,
      })
    : null

  const creditSummary =
    entitlements &&
    (eventType === 'premium_event' || eventType === 'circle_social')
      ? premiumCreditsSummary({
          productTier: entitlements.productTier,
          premiumCreditsRemaining: entitlements.premiumCreditsRemaining,
          guestInvitesRemaining: entitlements.guestInvitesRemaining,
          creditsGranted:
            entitlements.activeCycle?.credits_granted ??
            (entitlements.productTier === 'elite_circle'
              ? ELITE_CIRCLE_PREMIUM_CREDITS_PER_PERIOD
              : entitlements.productTier === 'inner_circle'
                ? INNER_CIRCLE_PREMIUM_CREDITS_PER_PERIOD
                : null),
          circleSocialCreditsRemaining: entitlements.circleSocialCreditsRemaining,
        })
      : null

  const membershipPerksSnapshot: MembershipPerksSnapshot | null =
    entitlements &&
    (entitlements.productTier === 'inner_circle' ||
      entitlements.productTier === 'elite_circle')
      ? membershipPerksSnapshotFromEntitlements(entitlements)
      : null

  const sponsorshipEligible =
    event.sponsorship_eligible === true ||
    isSponsorshipEligibleEventType(eventType)

  const eventSponsors = sponsorshipEligible
    ? await loadEventSponsors(supabase, event.id)
    : []

  const availableSponsors =
    userRole === 'admin' ? await listSponsorsForAdmin(supabase) : []

  const sponsorshipAvailable =
    sponsorshipEligible &&
    eventType !== 'standard_event' &&
    !isPast &&
    !isCancelled

  const admin = createAdminClient()
  const countRows = admin
    ? await loadAllRsvpCountRows(admin, [event.id])
    : null
  const paidGuestCounts = admin
    ? await loadPaidGuestCountsByEvent(admin, [event.id])
    : null
  const paidGuestCount = paidGuestCounts
    ? (paidGuestCounts[event.id] ?? 0)
    : null
  const rsvpCounts = countRows
    ? countAttendeeRsvps(countRows)
    : countAttendeeRsvps(attendeeRows ?? [])
  const takenSeats =
    event.attendance_max != null
      ? await loadEventTakenSeatCount(event.id)
      : null
  const seatsForAvailability = seatsCountedForAvailability(
    takenSeats,
    rsvpCounts.going
  )
  const atCapacity =
    currentUserStatus !== 'going' &&
    isEventAtCapacity(seatsForAvailability, event.attendance_max)
  const canRegisterGoing = isGoingRegistrationEligible(
    registrationPreview,
    atCapacity
  )
  const spotsLabel = availabilityLabel(
    seatsForAvailability,
    event.attendance_max
  )
  const attendanceMaxLabel = formatAttendanceMaxLabel(event.attendance_max)
  const feeLabel =
    event.fee_cents != null && event.fee_cents > 0
      ? `$${formatFeeCents(event.fee_cents)}`
      : null
  const isPremiumEvent = eventType === 'premium_event'
  const isCircleSocial = eventType === 'circle_social'
  const rsvpWindow = resolveEventRsvpWindow({
    eventType,
    priorityRsvpOpensAt: event.priority_rsvp_opens_at,
    generalRsvpOpensAt: event.general_rsvp_opens_at,
  })
  const showMembershipPerks =
    (isPremiumEvent || isCircleSocial) &&
    Boolean(creditSummary) &&
    Boolean(membershipPerksSnapshot) &&
    (entitlements?.productTier === 'inner_circle' ||
      entitlements?.productTier === 'elite_circle')

  const goingRows = rosterRows.filter((row) => isConfirmedGoingAttendee(row))
  const maybeRows = rosterRows.filter((row) => row.status === 'maybe')
  const notGoingRows = rosterRows.filter((row) => row.status === 'not_going')

  const eventDateLabel = formatEventDate(event.starts_at)
  const exportFilename = `${event.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'event'}-attendees.csv`

  const attendeeAccountEmails = canExportAttendees
    ? await loadProfileAccountEmails(attendeeUserIds)
    : new Map<string, string | null>()

  const configuredRsvpQuestion = event.rsvp_question?.trim() ?? ''

  const exportRows: AttendeeExportRow[] = (attendeeRows ?? []).map((row): AttendeeExportRow | null => {
    if (userRole !== 'admin' && removedAttendeeIds.has(row.user_id)) return null
    const profile = attendeeProfilesById[row.user_id]
    return {
      eventTitle: event.title,
      eventDate: eventDateLabel,
      attendeeType: 'Member',
      attendeeName: adminAttendeeLabel(
        profile?.full_name ?? '',
        row.user_id,
        removedAttendeeIds,
        userRole === 'admin'
      ),
      attendeeEmail: attendeeAccountEmails.get(row.user_id) ?? '',
      rsvpStatus: row.status.replace('_', ' '),
      rsvpAnswer: canExportAttendees
        ? (row.rsvp_answer ?? '').trim()
        : '',
      respondedAt: row.created_at
        ? new Date(row.created_at).toLocaleString()
        : '',
    }
  }).filter((row): row is AttendeeExportRow => row !== null).concat(
    paidGuestExportRows({
      guests: paidGuests,
      eventTitle: event.title,
      eventDate: eventDateLabel,
    })
  )

  function renderAttendeeList(
    title: string,
    rows: typeof goingRows,
    guests: typeof paidGuests = []
  ) {
    const isEmpty = rows.length === 0 && guests.length === 0
    return (
      <div>
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        {isEmpty ? (
          <p className="mt-2 text-sm text-muted-foreground">None</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {rows.map((row) => (
              <li
                key={`${title}-${row.user_id}`}
                className="text-sm text-foreground"
              >
                {adminAttendeeLabel(
                  memberLabel(attendeeProfilesById[row.user_id]),
                  row.user_id,
                  removedAttendeeIds,
                  userRole === 'admin'
                )}
                {row.guest_name ? (
                  <span className="text-muted-foreground">
                    {' '}
                    (+ guest: {row.guest_name})
                  </span>
                ) : null}
                {configuredRsvpQuestion ? (
                  <p className="mt-0.5 whitespace-pre-wrap text-xs text-muted-foreground">
                    {row.rsvp_answer?.trim()
                      ? row.rsvp_answer.trim()
                      : 'No answer'}
                  </p>
                ) : null}
              </li>
            ))}
            <PaidGuestAttendeeItems guests={guests} />
          </ul>
        )}
      </div>
    )
  }

  const coverSrc = eventCoverImage(event.id, event.cover_image_url)

  return (
    <>
      <Link
        href="/events"
        className="mb-6 inline-block text-sm text-muted-foreground hover:text-foreground"
      >
        ← Back to events
      </Link>

      <EventImageCard
        imageSrc={coverSrc}
        imageSizes="100vw"
        unoptimized={isRemoteEventCoverImage(coverSrc)}
        priority
        aspectClassName="aspect-[21/9]"
        bodyClassName="space-y-2 p-6 sm:p-8"
        className="mb-8"
      >
        <EventTypeBadge eventType={event.event_type} />
        <h1 className="text-display text-3xl font-semibold text-balance sm:text-4xl">
          {event.title}
        </h1>
        <p className="text-sm text-muted-foreground">
          {formatEventDate(event.starts_at)}
        </p>
        {event.location ? (
          <p className="text-sm text-muted-foreground">{event.location}</p>
        ) : null}
      </EventImageCard>

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <EventMetaBadges
          isPast={isPast}
          isCancelled={isCancelled}
          currentUserStatus={currentUserStatus}
        />
        {hostMap.loadError ? (
          <p className="text-sm text-danger">
            Could not load event hosts: {hostMap.loadError}
          </p>
        ) : null}
        <p className="text-sm text-muted-foreground">
          Hosted by {primaryLabel}
          {alsoHostingLabel ? (
            <>
              <span className="mx-2 text-border">·</span>
              Also hosting {alsoHostingLabel}
            </>
          ) : null}
          <span className="mx-2 text-border">·</span>
          {memberGoingLabel(rsvpCounts.going, paidGuestCount ?? 0)}
          {spotsLabel ? (
            <>
              <span className="mx-2 text-border">·</span>
              {spotsLabel}
            </>
          ) : null}
          {attendanceMaxLabel && !spotsLabel ? (
            <>
              <span className="mx-2 text-border">·</span>
              {attendanceMaxLabel}
            </>
          ) : null}
          {feeLabel ? (
            <>
              <span className="mx-2 text-border">·</span>
              Event fee: {feeLabel}
            </>
          ) : null}
        </p>
      </div>

      {event.description?.trim() ? (
        <EventDescription text={event.description} />
      ) : null}

      {!isPast && !isCancelled && isPremiumEvent ? (
        <section className="mb-8">
          <EventPriorityRsvpBubble window={rsvpWindow} />
          {showMembershipPerks && membershipPerksSnapshot ? (
            <EventPremiumRegistrationSection
              eventId={event.id}
              eventStatus={event.status ?? 'published'}
              currentStatus={currentUserStatus}
              registrationPreview={registrationPreview}
              canRegisterGoing={canRegisterGoing}
              atCapacityMessage={atCapacity ? EVENT_AT_CAPACITY_MESSAGE : null}
              feeCents={event.fee_cents}
              eventType={eventType}
              guestName={currentGuestName}
              guestInviteConsumed={currentGuestInviteConsumed}
              isElite={entitlements?.productTier === 'elite_circle'}
              initialPerks={membershipPerksSnapshot}
              rsvpQuestion={event.rsvp_question}
              rsvpQuestionRequired={event.rsvp_question_required}
              initialRsvpAnswer={currentUserRsvpAnswer}
            />
          ) : (
            <EventRsvp
              eventId={event.id}
              eventStatus={event.status ?? 'published'}
              currentStatus={currentUserStatus}
              registrationPreview={registrationPreview}
              canRegisterGoing={canRegisterGoing}
              atCapacityMessage={atCapacity ? EVENT_AT_CAPACITY_MESSAGE : null}
              feeCents={event.fee_cents}
              premiumLayout
              rsvpQuestion={event.rsvp_question}
              rsvpQuestionRequired={event.rsvp_question_required}
              initialRsvpAnswer={currentUserRsvpAnswer}
            />
          )}
          {sponsorshipEligible ? (
            <div className="mb-6 rounded-2xl border border-border px-5 py-4">
              <p className="mb-2 text-sm font-medium text-foreground">
                Event Sponsorship — {EVENT_SPONSORSHIP_PRICE_LABEL} per event
              </p>
              <EventSponsorButton
                eventId={event.id}
                sponsorshipAvailable={sponsorshipAvailable}
              />
            </div>
          ) : null}
        </section>
      ) : null}

      <EventSponsorsList sponsors={eventSponsors} />

      {isMine ? (
        <Card className="mb-8">
          <h2 className="text-display text-lg font-semibold">Host dashboard</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Attendance overview for your event.
          </p>
          <div className="mt-4">
            <EventRsvpCounts counts={rsvpCounts} showCaption={false} />
            {attendanceMaxLabel ? (
              <p className="mt-2 text-sm text-muted-foreground">
                {attendanceMaxLabel}
                {spotsLabel ? ` · ${spotsLabel}` : ''}
              </p>
            ) : null}
          </div>
        </Card>
      ) : null}

      {!isPast && !isCancelled && !isPremiumEvent ? (
        <section className="mb-8">
          <h2 className="text-display mb-4 text-xl font-medium text-foreground">
            Your RSVP
          </h2>
          <Card>
            <div className="grid gap-6 sm:grid-cols-[1fr_auto] sm:items-start">
              <div>
                <EventRsvp
                  eventId={event.id}
                  eventStatus={event.status ?? 'published'}
                  currentStatus={currentUserStatus}
                  registrationPreview={registrationPreview}
                  canRegisterGoing={canRegisterGoing}
                  atCapacityMessage={
                    atCapacity ? EVENT_AT_CAPACITY_MESSAGE : null
                  }
                  feeCents={event.fee_cents}
                  rsvpQuestion={event.rsvp_question}
                  rsvpQuestionRequired={event.rsvp_question_required}
                  initialRsvpAnswer={currentUserRsvpAnswer}
                />
                <EventGuestInviteControls
                  eventId={event.id}
                  eventType={eventType}
                  isGoing={currentUserStatus === 'going'}
                  guestName={currentGuestName}
                  guestInviteConsumed={currentGuestInviteConsumed}
                  guestInvitesRemaining={
                    entitlements?.guestInvitesRemaining ?? 0
                  }
                  isElite={entitlements?.productTier === 'elite_circle'}
                />
                {isCircleSocial && membershipPerksSnapshot ? (
                  <div className="mt-6">
                    <EventLivePerksBubble
                      eventId={event.id}
                      eventType={eventType}
                      isGoing={currentUserStatus === 'going'}
                      guestName={currentGuestName}
                      guestInviteConsumed={currentGuestInviteConsumed}
                      isElite={entitlements?.productTier === 'elite_circle'}
                      initialPerks={membershipPerksSnapshot}
                    />
                  </div>
                ) : null}
              </div>
              {sponsorshipEligible && eventType !== 'standard_event' ? (
                <div className="min-w-[200px] border-t border-border pt-4 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-6">
                  <p className="mb-2 text-sm font-medium text-foreground">
                    Event Sponsorship — {EVENT_SPONSORSHIP_PRICE_LABEL} per event
                  </p>
                  <EventSponsorButton
                    eventId={event.id}
                    sponsorshipAvailable={sponsorshipAvailable}
                  />
                </div>
              ) : null}
            </div>
          </Card>
        </section>
      ) : null}

      {canExportAttendees ? (
        <section className="mb-8">
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <h2 className="text-display text-xl font-medium text-foreground">
              Attendee responses
            </h2>
            {canExportAttendees ? (
              <ExportAttendeesCsv filename={exportFilename} rows={exportRows} />
            ) : null}
          </div>

          <AttendeeRosterSummary
            membersGoing={rsvpCounts.going}
            paidGuests={paidGuests.length}
          />
          {!attendeeRows?.length && paidGuests.length === 0 ? (
            <EmptyState
              title="No responses yet"
              description="Member names will appear here as RSVPs come in."
            />
          ) : (
            <Card className="grid gap-6 sm:grid-cols-3">
              {renderAttendeeList('Going', goingRows, paidGuests)}
              {renderAttendeeList('Maybe', maybeRows)}
              {renderAttendeeList('Not going', notGoingRows)}
            </Card>
          )}
        </section>
      ) : null}

      {canManageEvent ? (
        <section>
          <h2 className="text-display mb-4 text-xl font-medium text-foreground">
            Edit event
          </h2>
          <Card>
            <EventEditForm
              eventId={event.id}
              initialTitle={event.title}
              initialLocation={event.location}
              initialStartsAt={event.starts_at}
              initialDescription={event.description}
              initialEndsAt={event.ends_at}
              initialEventType={event.event_type ?? 'standard_event'}
              initialStatus={event.status}
              initialFeeCents={event.fee_cents}
              initialPriorityRsvpOpensAt={event.priority_rsvp_opens_at}
              initialGeneralRsvpOpensAt={event.general_rsvp_opens_at}
              initialAttendanceMax={event.attendance_max}
              initialCoverImageUrl={event.cover_image_url}
              initialRsvpQuestion={event.rsvp_question}
              initialRsvpQuestionRequired={event.rsvp_question_required}
              initialListedPublicly={event.listed_publicly === true}
              initialPaymentProvider={paymentProvider}
              initialSponsorIds={eventSponsors.map((sponsor) => sponsor.id)}
              availableSponsors={availableSponsors}
              isAdminEditor={userRole === 'admin'}
              canListPublicly={userRole === 'host' || userRole === 'admin'}
              initialPrimaryHost={
                userRole === 'admin' && storedHosts
                  ? {
                      id: storedHosts.primaryHostId,
                      fullName: profileHostName(primaryHostProfile),
                    }
                  : undefined
              }
              initialAdditionalHosts={
                userRole === 'admin' && storedHosts
                  ? additionalHostIds.map((hostId) => ({
                      id: hostId,
                      fullName: profileHostName(hostProfilesById[hostId]),
                    }))
                  : undefined
              }
            />
            <div className="mt-4 border-t border-border pt-4">
              <DeleteEventButton eventId={event.id} />
            </div>
          </Card>
        </section>
      ) : null}
    </>
  )
}
