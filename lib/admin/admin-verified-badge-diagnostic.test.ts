import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import AdminMemberPublicBadge, {
  adminVerifiedBadgeExplanation,
} from '@/components/admin/admin-member-public-badge'
import MemberDiscoveryCard from '@/components/members/member-discovery-card'
import MemberProfileCard from '@/components/members/member-profile-card'
import MemberProfileDetailsPanel from '@/components/members/member-profile-details-panel'
import { buildAdminMemberOverview } from '@/lib/admin/member-detail'
import { acceptedIdentityForAdmin } from '@/lib/identity-verification-admin'
import { buildDirectoryMember } from '@/lib/members-discovery'
import {
  reviewStatusLabel,
  type ReviewStatus,
  type VerificationState,
} from '@/lib/membership-systems'

const APPROVED: VerificationState = {
  email: 'approved',
  phone: 'approved',
  profile_reviewed: 'approved',
  photo_reviewed: 'approved',
  locality: 'approved',
}

const CHECKS = [
  ['email', 'email'],
  ['phone', 'phone'],
  ['profile_reviewed', 'profile review'],
  ['photo_reviewed', 'photo review'],
  ['locality', 'locality'],
] as const

const UNAPPROVED: ReviewStatus[] = [
  'incomplete',
  'pending_review',
  'rejected',
  'needs_followup',
]

const activeInPerson = acceptedIdentityForAdmin({
  stripeStatus: 'not_started',
  lookupOk: true,
  active: true,
})

function overviewState(verificationState: unknown): VerificationState {
  return buildAdminMemberOverview({
    id: 'member-1',
    email: 'alex@example.com',
    fullName: 'Alex Rivera',
    role: 'member',
    applicationStatus: 'approved',
    membershipIntent: null,
    locationArea: null,
    locationCity: null,
    connectionIntents: null,
    connectionsOpenTo: null,
    discoveryIntent: null,
    identityVerificationStatus: 'not_started',
    identityVerifiedAt: null,
    verificationState,
    membershipBilling: { tier: 'member', subscription_status: 'none' },
    messagingSuspendedAt: null,
    messagingSuspensionReason: null,
    profileRevisionStatus: null,
    applicationDraft: null,
    accessOverride: null,
  }).publicVerificationState
}

function renderDiagnostic(
  verificationState: unknown,
  publicIdentity: ReturnType<typeof acceptedIdentityForAdmin>
): string {
  const state = overviewState(verificationState)
  const explanation = adminVerifiedBadgeExplanation(state, publicIdentity)
  const html = renderToStaticMarkup(
    createElement(AdminMemberPublicBadge, {
      verificationState: state,
      publicIdentity,
    })
  )
  if (explanation) expect(html).toContain(explanation)
  else expect(html).not.toContain('Public Verified badge is waiting on')
  return html
}

describe('admin verified badge diagnostic', () => {
  it('shows Verified when every profile check is approved and in-person identity is active', () => {
    expect(activeInPerson).toBe('verified')
    const html = renderDiagnostic(APPROVED, activeInPerson)
    expect(html).toContain('>Verified<')
    expect(html).not.toContain('Identity accepted.')
    expect(html).not.toContain('Profile checks incomplete')
    expect(html).not.toContain('Identity unverified.')
    expect(html).not.toContain('Identity lookup unavailable.')
  })

  it.each(CHECKS)(
    'names a missing %s check instead of treating it as incomplete',
    (key, label) => {
      const state = { ...APPROVED }
      delete state[key]
      const html = renderDiagnostic(state, activeInPerson)
      expect(html).toContain(
        `Identity accepted. Public Verified badge is waiting on: ${label} (missing).`
      )
      expect(html).not.toContain(`${label} (incomplete)`)
      expect(html).not.toContain('>Verified<')
    }
  )

  it.each(
    CHECKS.flatMap(([key, label]) =>
      UNAPPROVED.map((status) => [key, label, status] as const)
    )
  )(
    'names %s when its parsed status is %s',
    (key, label, status) => {
      const html = renderDiagnostic(
        { ...APPROVED, [key]: status },
        activeInPerson
      )
      expect(html).toContain(
        `Identity accepted. Public Verified badge is waiting on: ${label} (${reviewStatusLabel(status).toLowerCase()}).`
      )
      expect(html).not.toContain(`${label} (missing)`)
      expect(html).not.toContain('>Verified<')
    }
  )

  it('lists every blocking check from the parsed overview state', () => {
    const html = renderDiagnostic(
      {
        phone: 'incomplete',
        profile_reviewed: 'pending_review',
        photo_reviewed: 'rejected',
        locality: 'needs_followup',
        note: 'Checked by staff at the door',
        approved_by: 'admin-9',
        identity_verification_session_id: 'vs_secret',
      },
      activeInPerson
    )
    expect(html).toContain(
      'Identity accepted. Public Verified badge is waiting on: email (missing), phone (incomplete), profile review (pending review), photo review (rejected), locality (needs follow-up).'
    )
    expect(html).not.toContain('Checked by staff')
    expect(html).not.toContain('admin-9')
    expect(html).not.toContain('vs_secret')
    expect(html).not.toContain('>Verified<')
  })

  it('says identity is unverified only after the profile checks are approved', () => {
    const unverified = acceptedIdentityForAdmin({
      stripeStatus: 'not_started',
      lookupOk: true,
      active: false,
    })
    expect(unverified).toBe('unverified')
    const html = renderDiagnostic(APPROVED, unverified)
    expect(html).toContain('Identity unverified.')
    expect(html).not.toContain('Identity lookup unavailable.')
    expect(html).not.toContain('Profile checks incomplete')
    expect(html).not.toContain('>Verified<')
  })

  it('keeps a failed identity lookup distinct from unverified identity', () => {
    const unavailable = acceptedIdentityForAdmin({
      stripeStatus: 'verified',
      lookupOk: false,
      active: true,
    })
    expect(unavailable).toBe('unavailable')
    const html = renderDiagnostic(
      { ...APPROVED, phone: 'incomplete' },
      unavailable
    )
    expect(html).toContain('Identity lookup unavailable.')
    expect(html).not.toContain('Identity unverified.')
    expect(html).not.toContain('waiting on')
    expect(html).not.toContain('>Verified<')
  })

  it('does not treat an approved application or member role as the public badge', () => {
    const html = renderDiagnostic({}, activeInPerson)
    expect(html).toContain(
      'Identity accepted. Public Verified badge is waiting on: email (missing), phone (missing), profile review (missing), photo review (missing), locality (missing).'
    )
    expect(html).not.toContain('>Verified<')
  })

  it('lists incomplete profile checks when identity itself is not accepted', () => {
    const unverified = acceptedIdentityForAdmin({
      stripeStatus: 'not_started',
      lookupOk: true,
      active: false,
    })
    const html = renderDiagnostic({ ...APPROVED, phone: 'incomplete' }, unverified)
    expect(html).toContain('Profile checks incomplete: phone (incomplete).')
    expect(html).not.toContain('Identity unverified.')
    expect(html).not.toContain('Identity accepted.')
    expect(html).not.toContain('>Verified<')
  })

  it('keeps the diagnostic off member-facing profile surfaces', () => {
    const member = buildDirectoryMember({
      id: 'member-1',
      full_name: 'Alex Rivera',
      role: 'member',
      created_at: null,
      application_status: 'approved',
      verification_state: { ...APPROVED, phone: 'incomplete' },
    })
    member.publicIdentity = activeInPerson
    for (const html of [
      renderToStaticMarkup(createElement(MemberDiscoveryCard, { member })),
      renderToStaticMarkup(
        createElement(MemberProfileDetailsPanel, { member })
      ),
      renderToStaticMarkup(
        createElement(MemberProfileCard, { member, isCurrentUser: true })
      ),
    ]) {
      expect(html).not.toContain('Public Verified badge is waiting on')
      expect(html).not.toContain('Profile checks incomplete')
      expect(html).not.toContain('Identity lookup unavailable.')
      expect(html).not.toContain('>Verified<')
    }
  })

  it('feeds the header badge and the identity panel from the same acceptedIdentity value', () => {
    const page = readFileSync(
      join(__dirname, '../../app/(club)/admin/users/[id]/page.tsx'),
      'utf8'
    )
    const badgeStart = page.indexOf('<AdminMemberPublicBadge')
    const badgeEnd = page.indexOf('/>', badgeStart)
    const badge = page.slice(badgeStart, badgeEnd)
    expect(badge).toContain('verificationState={overview.publicVerificationState}')
    expect(badge).toContain('publicIdentity={acceptedIdentity}')
    expect(badge).not.toContain('overview.role')
    expect(badge).not.toContain('applicationStatus')

    const panelStart = page.indexOf('<AdminInPersonIdentityVerification')
    const panel = page.slice(panelStart, page.indexOf('/>', panelStart))
    expect(panel).toContain('accepted={acceptedIdentity}')
    expect(panel).not.toContain('publicVerificationState')
    expect(page.indexOf('const acceptedIdentity = acceptedIdentityForAdmin')).toBeGreaterThan(
      -1
    )
    expect(page.match(/const acceptedIdentity = /g)).toHaveLength(1)
  })
})
