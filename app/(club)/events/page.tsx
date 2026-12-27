import { redirect } from 'next/navigation'
import { loadProfileAccountEmails } from '@/lib/load-profile-account-emails'
import { MEMBER_DIRECTORY_PROFILES } from '@/lib/member-directory-profiles'
import { MEMBER_PROFILES_VIEW } from '@/lib/member-profiles-view'
import { createClient } from '@/lib/supabase/server'
import EmptyState from '@/components/ui/empty-state'
import PageHeader from '@/components/ui/page-header'
import EventsBrowser, {
  type EventBrowserItem,
} from '@/components/events/events-browser'
import { listSponsorsForAdmin } from '@/lib/event-sponsors'
import EventForm from './event-form'
import { getViewer } from '@/lib/viewer'
import { loadMemberEntitlementsForViewer } from '@/lib/load-member-entitlements'
import { evaluateEventRegistration } from '@/lib/membership-entitlements'
import type { EventAccessType } from '@/lib/membership-tier-config'
import {
  EVENT_SELECT_FIELDS_BASE,
  EVENT_SELECT_FIELDS_WITH_COVER,
  isMissingCoverImageColumnError,
  withNullCoverImage,
} from '@/lib/event-cover-image-column'
import { loadEventHostMap } from '@/lib/event-host-store'
import { loadEventTakenSeatCount } from '@/lib/event-seat-count'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  countAttendeeRsvpsByEvent,
  countViewerVisibleRsvps,
  loadAllRsvpCountRows,
  loadPaidGuestCountsByEvent,
} from '@/lib/event-rsvp-counts'
import {
  additionalHostLabel,
  primaryHostLabel,
  visibleAdditionalHostIds,
} from '@/lib/event-host-assignment'

type ProfileRow = {
  id: string
  full_name: string | null
}

function canViewEvent(
  event: { owner_id: string; status: string | null },
  userId: string,
  userRole: string
) {
  if (userRole === 'admin') return true
  if (event.owner_id === userId) return true

  const status = event.status ?? 'published'
  return status === 'published' || status === 'cancelled'
}

type RsvpCounts = {
  going: number
  maybe: number
  not_going: number
}

export default async function EventsPage() {
  const viewer = await getViewer()

  if (!viewer) {
    redirect('/login')
  }

  if (!viewer.canAccessApp) {
    redirect('/application')
  }

  const supabase = await createClient()
  const user = { id: viewer.userId }
  const userRole = viewer.role
  const { entitlements } = await loadMemberEntitlementsForViewer()
  const isAdminCreator = userRole === 'host' || userRole === 'admin'
  const canManageSponsors = userRole === 'admin'
  const canCreateEvents =
    isAdminCreator || Boolean(entitlements?.canCreateStandardEvents)
  const availableSponsors = canManageSponsors
    ? await listSponsorsForAdmin(supabase)
    : []

  let { data: events, error } = await supabase
    .from('events')
    .select(EVENT_SELECT_FIELDS_WITH_COVER)
    .order('starts_at', { ascending: true })

  if (error && isMissingCoverImageColumnError(error)) {
    const fallback = await supabase
      .from('events')
      .select(EVENT_SELECT_FIELDS_BASE)
      .order('starts_at', { ascending: true })
    events = (fallback.data ?? []).map((row) => withNullCoverImage(row))
    error = fallback.error
  }

  const visibleEvents =
    events?.filter((event) => canViewEvent(event, user.id, userRole)) ?? []

  const hostMap = await loadEventHostMap(
    supabase,
    visibleEvents.map((event) => ({
      id: event.id,
      owner_id: event.owner_id,
    }))
  )
  const hostIds = hostMap.loadError
    ? []
    : [
        ...new Set(
          visibleEvents.flatMap((event) => {
            const hosts = hostMap.byEventId[event.id]
            if (!hosts) return []
            return [hosts.primaryHostId, ...hosts.additionalHostIds]
          })
        ),
      ]
  const profilesById: Record<string, ProfileRow> = {}

  if (hostIds.length > 0) {
    const { data: profiles } = await supabase
      .from(userRole === 'admin' ? MEMBER_PROFILES_VIEW : MEMBER_DIRECTORY_PROFILES)
      .select('id, full_name')
      .in('id', hostIds)

    for (const profile of profiles ?? []) {
      profilesById[profile.id] = profile
    }
  }

  const eventIds = visibleEvents.map((event) => event.id)
  const rsvpCountsByEvent: Record<string, RsvpCounts> = {}
  const currentUserStatusByEvent: Record<string, string | null> = {}
  let paidGuestCounts: Record<string, number> | null = null

  if (eventIds.length > 0) {
    const { data: attendeeRows } = await supabase
      .from('event_attendees')
      .select('event_id, user_id, status')
      .in('event_id', eventIds)

    for (const row of attendeeRows ?? []) {
      if (row.user_id === user.id) {
        currentUserStatusByEvent[row.event_id] = row.status
      }
    }

    const admin = createAdminClient()
    const countRows = admin
      ? await loadAllRsvpCountRows(admin, eventIds)
      : null
    paidGuestCounts = admin
      ? await loadPaidGuestCountsByEvent(admin, eventIds)
      : null

    Object.assign(
      rsvpCountsByEvent,
      countRows
        ? countAttendeeRsvpsByEvent(countRows)
        : countViewerVisibleRsvps(attendeeRows ?? [])
    )
  }

  const cappedEventIds = visibleEvents
    .filter((event) => event.attendance_max != null)
    .map((event) => event.id)
  const takenSeatEntries = await Promise.all(
    cappedEventIds.map(async (eventId) => {
      const taken = await loadEventTakenSeatCount(eventId)
      return [eventId, taken] as const
    })
  )
  const takenSeatsByEvent = Object.fromEntries(takenSeatEntries)

  const browserEvents: EventBrowserItem[] = visibleEvents.map((event) => {
    const hosts = hostMap.loadError ? null : hostMap.byEventId[event.id]
    const additionalHostIds = hosts
      ? visibleAdditionalHostIds(hosts.primaryHostId, hosts.additionalHostIds)
      : []
    return {
      id: event.id,
      title: event.title,
      location: event.location,
      starts_at: event.starts_at,
      ends_at: event.ends_at,
      description: event.description,
      status: event.status ?? 'published',
      event_type: event.event_type,
      attendance_max: event.attendance_max ?? null,
      cover_image_url: event.cover_image_url ?? null,
      creatorLabel: hosts
        ? primaryHostLabel({
            hostId: hosts.primaryHostId,
            viewerId: user.id,
            profile: profilesById[hosts.primaryHostId],
            style: 'card',
          })
        : 'Host names could not be loaded',
      additionalHostLabel: additionalHostLabel({
        hostIds: additionalHostIds,
        viewerId: user.id,
        profilesById,
      }),
      counts: rsvpCountsByEvent[event.id] ?? {
        going: 0,
        maybe: 0,
        not_going: 0,
      },
      takenSeats:
        event.attendance_max != null
          ? (takenSeatsByEvent[event.id] ?? null)
          : null,
      paidGuests: paidGuestCounts
        ? (paidGuestCounts[event.id] ?? 0)
        : null,
      currentUserStatus: currentUserStatusByEvent[event.id] ?? null,
      registrationPreview: entitlements
        ? evaluateEventRegistration({
            entitlements,
            eventType: (event.event_type ?? 'standard_event') as EventAccessType,
            eventStatus: event.status,
            isGoingRsvp: true,
            priorityRsvpOpensAt: event.priority_rsvp_opens_at,
            generalRsvpOpensAt: event.general_rsvp_opens_at,
          })
        : null,
    }
  })

  return (
    <>
      <PageHeader
        eyebrow="Nights out"
        title="Events"
        description="Curated mixers, game nights, and local experiences worth showing up for."
      />

      {error ? (
        <p className="text-sm text-danger">Could not load events: {error.message}</p>
      ) : visibleEvents.length === 0 ? (
        <EmptyState
          title="No events yet"
          description="Programming from the club will appear here as it is announced."
        />
      ) : (
        <>
          {hostMap.loadError ? (
            <p className="mb-4 text-sm text-danger">
              Could not load event hosts: {hostMap.loadError}
            </p>
          ) : null}
          <EventsBrowser events={browserEvents} />
        </>
      )}

      {canCreateEvents ? (
        <section className="mt-12">
          <h2 className="text-display mb-4 text-xl font-semibold">Create event</h2>
          <EventForm
            isAdminCreator={isAdminCreator}
            canManageSponsors={canManageSponsors}
            availableSponsors={availableSponsors}
            canCreateStandardOnly={!isAdminCreator}
            canManageTicketPayments={userRole === 'admin'}
            creator={
              canManageSponsors
                ? {
                    id: viewer.userId,
                    fullName: viewer.profile?.full_name?.trim() ?? '',
                  }
                : null
            }
          />
        </section>
      ) : null}
    </>
  )
}
