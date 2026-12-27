'use client'

import { useState, useTransition, type ChangeEvent } from 'react'
import { useRouter } from 'next/navigation'
import EventSponsorsField from '@/components/events/event-sponsors-field'
import EventHostAssignmentFields from '@/components/events/event-host-assignment-fields'
import {
  buttonPrimaryClassName,
  buttonSecondaryClassName,
  inputClassName,
} from '@/lib/event-labels'
import {
  formatFeeCents,
  toDatetimeLocalValue,
} from '@/lib/membership-tier-config'
import { updateEvent } from '@/app/(club)/events/actions'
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

type EventEditFormProps = {
  eventId: string
  initialTitle: string
  initialLocation: string | null
  initialStartsAt: string
  initialDescription: string | null
  initialEndsAt: string | null
  initialEventType: string
  initialStatus?: string | null
  initialFeeCents?: number | null
  initialPriorityRsvpOpensAt?: string | null
  initialGeneralRsvpOpensAt?: string | null
  initialAttendanceMax?: number | null
  initialCoverImageUrl?: string | null
  initialRsvpQuestion?: string | null
  initialRsvpQuestionRequired?: boolean | null
  initialListedPublicly?: boolean | null
  initialPaymentProvider?: string | null
  initialSponsorIds?: string[]
  availableSponsors?: SponsorOption[]
  initialPrimaryHost?: AssignedHost
  initialAdditionalHosts?: AssignedHost[]
  /** Admins can edit type, status, fee, RSVP windows, and sponsors. */
  isAdminEditor?: boolean
  /** Hosts and admins can show a published event on the public calendar. */
  canListPublicly?: boolean
}

export default function EventEditForm({
  eventId,
  initialTitle,
  initialLocation,
  initialStartsAt,
  initialDescription,
  initialEndsAt,
  initialEventType,
  initialStatus = 'pending_approval',
  initialFeeCents = null,
  initialPriorityRsvpOpensAt = null,
  initialGeneralRsvpOpensAt = null,
  initialAttendanceMax = null,
  initialCoverImageUrl = null,
  initialRsvpQuestion = null,
  initialRsvpQuestionRequired = false,
  initialListedPublicly = false,
  initialPaymentProvider = 'stripe',
  initialSponsorIds = [],
  availableSponsors: initialAvailableSponsors = [],
  initialPrimaryHost,
  initialAdditionalHosts = [],
  isAdminEditor = false,
  canListPublicly = false,
}: EventEditFormProps) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  const [title, setTitle] = useState(initialTitle)
  const [location, setLocation] = useState(initialLocation ?? '')
  const [startsAt, setStartsAt] = useState(toDatetimeLocalValue(initialStartsAt))
  const [description, setDescription] = useState(initialDescription ?? '')
  const [endsAt, setEndsAt] = useState(toDatetimeLocalValue(initialEndsAt))
  const [eventType, setEventType] = useState(initialEventType || 'standard_event')
  const [status, setStatus] = useState(initialStatus || 'pending_approval')
  const [feeDollars, setFeeDollars] = useState(formatFeeCents(initialFeeCents))
  const [priorityRsvpOpensAt, setPriorityRsvpOpensAt] = useState(
    toDatetimeLocalValue(initialPriorityRsvpOpensAt)
  )
  const [generalRsvpOpensAt, setGeneralRsvpOpensAt] = useState(
    toDatetimeLocalValue(initialGeneralRsvpOpensAt)
  )
  const [attendanceMax, setAttendanceMax] = useState(
    initialAttendanceMax != null ? String(initialAttendanceMax) : ''
  )
  const [coverImageUrl, setCoverImageUrl] = useState(initialCoverImageUrl ?? '')
  const [coverImageName, setCoverImageName] = useState(
    initialCoverImageUrl ? 'Current cover image' : ''
  )
  const [isUploadingImage, setIsUploadingImage] = useState(false)
  const [rsvpQuestion, setRsvpQuestion] = useState(initialRsvpQuestion ?? '')
  const [rsvpQuestionRequired, setRsvpQuestionRequired] = useState(
    Boolean(initialRsvpQuestion?.trim()) && Boolean(initialRsvpQuestionRequired)
  )
  const [listedPublicly, setListedPublicly] = useState(
    canListPublicly && initialListedPublicly === true
  )
  const [paymentProvider, setPaymentProvider] = useState(
    initialPaymentProvider === 'square' ? 'square' : 'stripe'
  )
  const [availableSponsors, setAvailableSponsors] = useState<SponsorOption[]>(
    initialAvailableSponsors
  )
  const [selectedSponsorIds, setSelectedSponsorIds] =
    useState<string[]>(initialSponsorIds)
  const [primaryHost, setPrimaryHost] = useState<AssignedHost | null>(
    initialPrimaryHost ?? null
  )
  const [additionalHosts, setAdditionalHosts] = useState<AssignedHost[]>(
    initialAdditionalHosts
  )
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
      const result = await updateEvent({
        eventId,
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
        ...(isAdminEditor
          ? {
              eventType,
              status,
              feeDollars,
              priorityRsvpOpensAt,
              generalRsvpOpensAt,
              paymentProvider,
              sponsorIds: selectedSponsorIds,
              ...(primaryHost
                ? {
                    primaryHostId: primaryHost.id,
                    additionalHostIds: additionalHosts.map((host) => host.id),
                  }
                : {}),
            }
          : {}),
      })

      if (result.error) {
        setMessage(result.error)
        return
      }

      setMessage('Event updated successfully.')
      router.refresh()
    })
  }

  return (
    <section>
      <div className="grid max-w-md gap-3">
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
            Optional cover image. JPEG, PNG, or WebP up to 5 MB.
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

        {canListPublicly ? (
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

        {isAdminEditor ? (
          <>
            <select
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              className={inputClassName}
              aria-label="Event type"
            >
              <option value="standard_event">Standard event</option>
              <option value="circle_social">Circle Social</option>
              <option value="premium_event">Premium event</option>
            </select>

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

            {primaryHost ? (
              <EventHostAssignmentFields
                primaryHost={primaryHost}
                additionalHosts={additionalHosts}
                onPrimaryHostChange={setPrimaryHost}
                onAdditionalHostsChange={setAdditionalHosts}
                disabled={isPending || isUploadingImage}
              />
            ) : null}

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
            </div>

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
          </>
        ) : null}

        <button
          type="button"
          onClick={handleSave}
          disabled={isPending || isUploadingImage}
          className={buttonPrimaryClassName}
        >
          {isPending ? 'Saving…' : 'Save Changes'}
        </button>

        {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}
      </div>
    </section>
  )
}
