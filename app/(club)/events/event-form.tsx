'use client'

import { useState, useTransition, type ChangeEvent } from 'react'
import { useRouter } from 'next/navigation'
import Card from '@/components/ui/card'
import EventSponsorsField from '@/components/events/event-sponsors-field'
import EventHostAssignmentFields from '@/components/events/event-host-assignment-fields'
import {
  buttonPrimaryClassName,
  buttonSecondaryClassName,
  inputClassName,
} from '@/lib/event-labels'
import { createEvent } from '@/app/(club)/events/actions'
import { createSponsorForAdmin } from '@/app/(club)/events/sponsor-actions'
import { uploadEventCoverImage } from '@/lib/event-image-storage'
import type { SponsorOption } from '@/lib/event-sponsors'
import type { AssignedHost } from '@/lib/event-host-assignment'
import EventRsvpQuestionFields from '@/components/events/event-rsvp-question-fields'
import {
  TICKET_PAYMENTS_HELP,
  TICKET_PAYMENTS_LABEL,
  TICKET_PAYMENTS_SQUARE_LABEL,
  TICKET_PAYMENTS_STRIPE_LABEL,
} from '@/lib/event-payment-provider'

type EventFormProps = {
  /** Admin/host can create all types and choose publish status. */
  isAdminCreator?: boolean
  /** Admins can attach sponsors to Circle Social / Premium events. */
  canManageSponsors?: boolean
  availableSponsors?: SponsorOption[]
  /** Paid members may only create standard events pending approval. */
  canCreateStandardOnly?: boolean
  /** Signed-in creator. A cleared primary host displays and saves as this member. */
  creator?: AssignedHost | null
  /** Only admins may choose Square for community event tickets. */
  canManageTicketPayments?: boolean
}

export default function EventForm({
  isAdminCreator = false,
  canManageSponsors = false,
  availableSponsors: initialSponsors = [],
  canCreateStandardOnly = false,
  creator = null,
  canManageTicketPayments = false,
}: EventFormProps) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  const [title, setTitle] = useState('')
  const [location, setLocation] = useState('')
  const [startsAt, setStartsAt] = useState('')
  const [description, setDescription] = useState('')
  const [endsAt, setEndsAt] = useState('')
  const [eventType, setEventType] = useState('standard_event')
  const [status, setStatus] = useState(
    isAdminCreator ? 'published' : 'pending_approval'
  )
  const [feeDollars, setFeeDollars] = useState('')
  const [priorityRsvpOpensAt, setPriorityRsvpOpensAt] = useState('')
  const [generalRsvpOpensAt, setGeneralRsvpOpensAt] = useState('')
  const [attendanceMax, setAttendanceMax] = useState('')
  const [coverImageUrl, setCoverImageUrl] = useState('')
  const [coverImageName, setCoverImageName] = useState('')
  const [isUploadingImage, setIsUploadingImage] = useState(false)
  const [rsvpQuestion, setRsvpQuestion] = useState('')
  const [rsvpQuestionRequired, setRsvpQuestionRequired] = useState(false)
  const [listedPublicly, setListedPublicly] = useState(false)
  const [paymentProvider, setPaymentProvider] = useState('stripe')
  const [availableSponsors, setAvailableSponsors] =
    useState<SponsorOption[]>(initialSponsors)
  const [selectedSponsorIds, setSelectedSponsorIds] = useState<string[]>([])
  const [primaryHost, setPrimaryHost] = useState<AssignedHost | null>(null)
  const [additionalHosts, setAdditionalHosts] = useState<AssignedHost[]>([])
  const [message, setMessage] = useState('')

  const onCoverImageChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    setMessage('')
    setIsUploadingImage(true)
    const result = await uploadEventCoverImage(file)
    setIsUploadingImage(false)

    if (result.error) {
      setMessage(result.error)
      return
    }

    setCoverImageUrl(result.url ?? '')
    setCoverImageName(file.name)
  }

  const clearCoverImage = () => {
    setCoverImageUrl('')
    setCoverImageName('')
  }

  const handleSave = () => {
    setMessage('Saving...')
    startTransition(async () => {
      const result = await createEvent({
        title,
        location,
        startsAt,
        description,
        endsAt,
        attendanceMax,
        coverImageUrl,
        rsvpQuestion,
        rsvpQuestionRequired,
        listedPublicly,
        ...(isAdminCreator
          ? {
              eventType,
              status,
              feeDollars,
              priorityRsvpOpensAt,
              generalRsvpOpensAt,
            }
          : {}),
        ...(canManageSponsors ? { sponsorIds: selectedSponsorIds } : {}),
        ...(canManageTicketPayments ? { paymentProvider } : {}),
        ...(canManageSponsors && (primaryHost || additionalHosts.length > 0)
          ? {
              ...(primaryHost ? { primaryHostId: primaryHost.id } : {}),
              additionalHostIds: additionalHosts.map((host) => host.id),
            }
          : {}),
      })

      if (result.error) {
        setMessage(result.error)
        return
      }

      setTitle('')
      setLocation('')
      setStartsAt('')
      setDescription('')
      setEndsAt('')
      setFeeDollars('')
      setPriorityRsvpOpensAt('')
      setGeneralRsvpOpensAt('')
      setAttendanceMax('')
      setRsvpQuestion('')
      setRsvpQuestionRequired(false)
      setListedPublicly(false)
      setPaymentProvider('stripe')
      clearCoverImage()
      setSelectedSponsorIds([])
      setEventType('standard_event')
      setStatus(isAdminCreator ? 'published' : 'pending_approval')
      setMessage(
        result.status === 'pending_approval'
          ? 'Event submitted for admin approval.'
          : 'Event created successfully.'
      )
      router.refresh()
    })
  }

  return (
    <Card>
      <div className="grid gap-4">
        {canCreateStandardOnly ? (
          <p className="text-sm text-muted-foreground">
            Paid members can create standard events. An admin must approve before
            the event is published.
          </p>
        ) : null}

        <input
          type="text"
          placeholder="Event title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className={inputClassName}
        />

        <input
          type="text"
          placeholder="Location"
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          className={inputClassName}
        />

        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Description</span>
          <textarea
            placeholder="Event description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className={`${inputClassName} min-h-[120px] resize-y`}
            aria-label="Event description"
          />
          <span className="text-xs text-muted-foreground">
            Use blank lines to separate paragraphs.
          </span>
        </label>

        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Start (Central Time)</span>
          <input
            type="datetime-local"
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
            className={inputClassName}
            aria-label="Start time (Central Time)"
          />
        </label>

        <label className="grid gap-1 text-sm">
          <span className="text-muted-foreground">End (Central Time)</span>
          <input
            type="datetime-local"
            value={endsAt}
            onChange={(e) => setEndsAt(e.target.value)}
            className={inputClassName}
            aria-label="End time (Central Time)"
          />
        </label>

        <div className="grid gap-1.5">
          <label className="text-sm font-medium text-foreground">
            Event image
          </label>
          <p className="text-xs text-muted-foreground">
            Optional cover image for the event card and detail page. JPEG, PNG,
            or WebP up to 5 MB.
          </p>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground"
            disabled={isUploadingImage || isPending}
            onChange={onCoverImageChange}
          />
          {isUploadingImage ? (
            <p className="text-xs text-muted-foreground">Uploading image…</p>
          ) : null}
          {coverImageUrl ? (
            <div className="mt-1 flex flex-wrap items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={coverImageUrl}
                alt="Event cover preview"
                className="h-20 w-32 rounded-md object-cover"
              />
              <div className="grid gap-2">
                <p className="text-xs text-muted-foreground">
                  {coverImageName || 'Image ready'}
                </p>
                <button
                  type="button"
                  className={buttonSecondaryClassName}
                  disabled={isPending || isUploadingImage}
                  onClick={clearCoverImage}
                >
                  Remove image
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div className="grid gap-1.5">
          <label className="text-sm font-medium text-foreground">
            Attendance Max
          </label>
          <input
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            placeholder="e.g. 40"
            value={attendanceMax}
            onChange={(e) => setAttendanceMax(e.target.value)}
            className={inputClassName}
          />
          <p className="text-xs text-muted-foreground">
            Optional. Leave blank for unlimited attendance.
          </p>
        </div>

        <EventRsvpQuestionFields
          question={rsvpQuestion}
          required={rsvpQuestionRequired}
          disabled={isPending || isUploadingImage}
          onQuestionChange={setRsvpQuestion}
          onRequiredChange={setRsvpQuestionRequired}
        />

        {isAdminCreator ? (
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-1 h-5 w-5 shrink-0"
              checked={listedPublicly}
              disabled={isPending || isUploadingImage}
              onChange={(event) => setListedPublicly(event.target.checked)}
            />
            <span className="min-w-0 leading-relaxed">
              <span className="font-medium text-foreground">
                Show on public calendar
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">
                Published events with this checked can appear on the public
                calendar. It stays off unless a host or admin turns it on.
              </span>
            </span>
          </label>
        ) : null}

        {isAdminCreator ? (
          <select
            value={eventType}
            onChange={(e) => setEventType(e.target.value)}
            className={inputClassName}
            aria-label="Event type"
          >
            <option value="standard_event">Standard event</option>
            <option value="circle_social">Circle Social (admin)</option>
            <option value="premium_event">Premium event (admin)</option>
          </select>
        ) : null}

        {isAdminCreator ? (
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className={inputClassName}
            aria-label="Event status"
          >
            <option value="draft">Draft</option>
            <option value="pending_approval">Pending approval</option>
            <option value="published">Published</option>
            <option value="cancelled">Cancelled</option>
          </select>
        ) : null}

        {isAdminCreator ? (
          <div className="grid gap-3 rounded-lg border border-border p-3">
            <p className="text-sm font-medium text-foreground">Admin event controls</p>
            <label className="grid gap-1 text-sm">
              <span className="text-muted-foreground">Event fee (USD)</span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="e.g. 25 or 25.00"
                value={feeDollars}
                onChange={(e) => setFeeDollars(e.target.value)}
                className={inputClassName}
              />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-muted-foreground">
                Priority RSVP opens (Elite, Central Time)
              </span>
              <input
                type="datetime-local"
                value={priorityRsvpOpensAt}
                onChange={(e) => setPriorityRsvpOpensAt(e.target.value)}
                className={inputClassName}
              />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-muted-foreground">
                General RSVP opens (Central Time)
              </span>
              <input
                type="datetime-local"
                value={generalRsvpOpensAt}
                onChange={(e) => setGeneralRsvpOpensAt(e.target.value)}
                className={inputClassName}
              />
            </label>
            <p className="text-xs text-muted-foreground">
              Leave RSVP windows empty to keep registration open for all eligible
              members. Entitlement rules are unchanged by these fields.
            </p>
            {canManageTicketPayments ? (
              <label className="grid gap-1 text-sm">
                <span className="text-muted-foreground">{TICKET_PAYMENTS_LABEL}</span>
                <select
                  value={paymentProvider}
                  onChange={(e) => setPaymentProvider(e.target.value)}
                  className={inputClassName}
                  aria-label={TICKET_PAYMENTS_LABEL}
                >
                  <option value="stripe">{TICKET_PAYMENTS_STRIPE_LABEL}</option>
                  <option value="square">{TICKET_PAYMENTS_SQUARE_LABEL}</option>
                </select>
                <span className="text-xs text-muted-foreground">
                  {TICKET_PAYMENTS_HELP}
                </span>
              </label>
            ) : null}
          </div>
        ) : null}

        {canManageSponsors ? (
          <EventHostAssignmentFields
            primaryHost={primaryHost}
            additionalHosts={additionalHosts}
            onPrimaryHostChange={setPrimaryHost}
            onAdditionalHostsChange={setAdditionalHosts}
            disabled={isPending || isUploadingImage}
            creator={creator}
            creatorFallbackLabel="Leave this as you, or search for another hosting-enabled member."
          />
        ) : null}

        {canManageSponsors ? (
          <EventSponsorsField
            eventType={eventType}
            availableSponsors={availableSponsors}
            selectedSponsorIds={selectedSponsorIds}
            onChange={setSelectedSponsorIds}
            disabled={isPending}
            onCreateSponsor={async (businessName) => {
              const result = await createSponsorForAdmin({ businessName })
              if ('sponsor' in result) {
                setAvailableSponsors((current) => {
                  if (current.some((row) => row.id === result.sponsor.id)) {
                    return current
                  }
                  return [...current, result.sponsor].sort((a, b) =>
                    a.business_name.localeCompare(b.business_name)
                  )
                })
              }
              return result
            }}
          />
        ) : null}

        <button
          type="button"
          onClick={handleSave}
          disabled={isPending || isUploadingImage}
          className={buttonPrimaryClassName}
        >
          {isPending
            ? 'Saving…'
            : canCreateStandardOnly
              ? 'Submit for approval'
              : 'Save event'}
        </button>

        {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}
      </div>
    </Card>
  )
}
