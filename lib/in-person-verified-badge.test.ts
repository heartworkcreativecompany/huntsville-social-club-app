import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import AdminMemberPublicBadge from '@/components/admin/admin-member-public-badge'
import MemberDiscoveryCard from '@/components/members/member-discovery-card'
import MemberProfileCard from '@/components/members/member-profile-card'
import MemberProfileDetailsPanel from '@/components/members/member-profile-details-panel'
import { buildAdminMemberOverview } from '@/lib/admin/member-detail'
import { attachPublicIdentityDecisions } from '@/lib/identity-verification-access'
import { acceptedIdentityStatus } from '@/lib/identity-verification'
import { prepareSafeDirectoryRow } from '@/lib/member-directory-profiles'
import {
  buildDirectoryMember,
  DEFAULT_DISCOVERY_FILTERS,
  directoryCardBadges,
  filterDirectoryMembers,
  profilePageBadges,
  type DirectoryMember,
} from '@/lib/members-discovery'
import {
  memberVerifiedTrustBadge,
  type VerificationState,
} from '@/lib/membership-systems'

const ELIGIBLE_CHECKS: VerificationState = {
  email: 'approved',
  phone: 'approved',
  profile_reviewed: 'approved',
  photo_reviewed: 'approved',
  locality: 'approved',
}

function memberFromSafeRow(
  checksApproved: boolean,
  identity: DirectoryMember['publicIdentity']
): DirectoryMember {
  const row = prepareSafeDirectoryRow({
    id: 'member-1',
    full_name: 'Alex Rivera',
    role: 'member',
    created_at: '2026-01-01T00:00:00.000Z',
    application_status: 'approved',
    membership_intent: null,
    profile_checks_approved: checksApproved,
    public_profile: null,
  })
  const member = buildDirectoryMember(row)
  member.publicIdentity = identity
  return member
}

function identity(input: Parameters<typeof acceptedIdentityStatus>[0]) {
  return acceptedIdentityStatus(input)
}

const activeInPerson = identity({
  stripeStatus: 'not_started',
  inPersonLookup: {
    ok: true,
    record: { status: 'verified', revokedAt: null },
  },
})

const stripeVerified = identity({
  stripeStatus: 'verified',
  inPersonLookup: { ok: true, record: null },
})

const neither = identity({
  stripeStatus: 'not_started',
  inPersonLookup: { ok: true, record: null },
})

const revokedInPerson = identity({
  stripeStatus: 'not_started',
  inPersonLookup: {
    ok: true,
    record: { status: 'revoked', revokedAt: '2026-10-02T00:00:00.000Z' },
  },
})

const revokedInPersonStripeRemains = identity({
  stripeStatus: 'verified',
  inPersonLookup: {
    ok: true,
    record: { status: 'revoked', revokedAt: '2026-10-02T00:00:00.000Z' },
  },
})

function renderedLabels(member: DirectoryMember): string[] {
  const card = renderToStaticMarkup(
    createElement(MemberDiscoveryCard, { member })
  )
  const profile = renderToStaticMarkup(
    createElement(MemberProfileDetailsPanel, { member })
  )
  const ownProfile = renderToStaticMarkup(
    createElement(MemberProfileCard, { member, isCurrentUser: true })
  )
  const admin = renderToStaticMarkup(
    createElement(AdminMemberPublicBadge, {
      verificationState: member.verification_state,
      publicIdentity: member.publicIdentity ?? 'unavailable',
    })
  )
  return [card, profile, ownProfile, admin]
}

describe('in-person identity and the public Verified badge', () => {
  it('shows Verified for an eligible profile with an active in-person record and Stripe not started', () => {
    expect(activeInPerson).toBe('verified')
    const member = memberFromSafeRow(true, activeInPerson)
    expect(directoryCardBadges(member).map((badge) => badge.label)).toContain(
      'Verified'
    )
    expect(profilePageBadges(member)).toEqual(directoryCardBadges(member))
    for (const html of renderedLabels(member)) {
      expect(html).toContain('>Verified<')
    }
  })

  it('shows the same badge when Stripe is verified and there is no in-person record', () => {
    expect(stripeVerified).toBe(activeInPerson)
    const inPerson = memberFromSafeRow(true, activeInPerson)
    const stripe = memberFromSafeRow(true, stripeVerified)
    expect(directoryCardBadges(stripe)).toEqual(directoryCardBadges(inPerson))
    expect(profilePageBadges(stripe)).toEqual(profilePageBadges(inPerson))
    expect(renderedLabels(stripe).map((html) => html.includes('>Verified<'))).toEqual(
      [true, true, true, true]
    )
  })

  it('hides Verified when neither accepted identity source is present', () => {
    expect(neither).toBe('unverified')
    const member = memberFromSafeRow(true, neither)
    expect(directoryCardBadges(member).map((badge) => badge.label)).toEqual([
      'Member',
    ])
    const [card, profile, ownProfile, admin] = renderedLabels(member)
    for (const html of [card, profile, ownProfile]) {
      expect(html).not.toContain('>Verified<')
      expect(html).toContain('>Member<')
    }
    expect(admin).not.toContain('>Verified<')
  })

  it('hides Verified when the in-person record is revoked and Stripe is not verified', () => {
    expect(revokedInPerson).toBe('unverified')
    const member = memberFromSafeRow(true, revokedInPerson)
    expect(
      memberVerifiedTrustBadge(member.verification_state, revokedInPerson)
    ).toBeNull()
    for (const html of renderedLabels(member)) {
      expect(html).not.toContain('>Verified<')
    }
  })

  it('keeps accepted identity when Stripe is still verified after the in-person record is revoked', () => {
    expect(revokedInPersonStripeRemains).toBe('verified')
    const member = memberFromSafeRow(true, revokedInPersonStripeRemains)
    expect(directoryCardBadges(member).map((badge) => badge.label)).toContain(
      'Verified'
    )
    for (const html of renderedLabels(member)) {
      expect(html).toContain('>Verified<')
    }
  })

  it('still withholds Verified when another profile check is unmet', () => {
    const member = buildDirectoryMember({
      id: 'member-1',
      full_name: 'Alex Rivera',
      role: 'member',
      created_at: null,
      application_status: 'approved',
      verification_state: { ...ELIGIBLE_CHECKS, phone: 'incomplete' },
    })
    member.publicIdentity = activeInPerson
    expect(directoryCardBadges(member).map((badge) => badge.label)).toEqual([
      'Member',
    ])
    expect(profilePageBadges(member).some((badge) => badge.label === 'Verified')).toBe(
      false
    )
    const admin = renderToStaticMarkup(
      createElement(AdminMemberPublicBadge, {
        verificationState: member.verification_state,
        publicIdentity: activeInPerson,
      })
    )
    expect(admin).not.toContain('>Verified<')
  })

  it('filters the directory with the same accepted-identity result used on the cards', () => {
    const shown = memberFromSafeRow(true, activeInPerson)
    const hiddenIdentity = memberFromSafeRow(true, neither)
    const hiddenPhone = buildDirectoryMember({
      id: 'member-2',
      full_name: 'Blair Quinn',
      role: 'member',
      created_at: null,
      application_status: 'approved',
      verification_state: { ...ELIGIBLE_CHECKS, locality: 'incomplete' },
    })
    hiddenPhone.publicIdentity = stripeVerified
    const matched = filterDirectoryMembers(
      [shown, hiddenIdentity, hiddenPhone],
      { ...DEFAULT_DISCOVERY_FILTERS, verifiedOnly: true }
    )
    expect(matched.map((member) => member.id)).toEqual(['member-1'])
  })

  it('keeps the admin header on parsed profile checks and does not keep verifier notes', () => {
    const overview = buildAdminMemberOverview({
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
      verificationState: {
        ...ELIGIBLE_CHECKS,
        note: 'Checked by staff at the door',
        approved_by: 'admin-9',
      },
      membershipBilling: { tier: 'member', subscription_status: 'none' },
      messagingSuspendedAt: null,
      messagingSuspensionReason: null,
      profileRevisionStatus: null,
      applicationDraft: null,
      accessOverride: null,
    })
    expect(overview.publicVerificationState).toEqual(ELIGIBLE_CHECKS)
    expect(JSON.stringify(overview.publicVerificationState)).not.toContain(
      'Checked by staff'
    )
    expect(JSON.stringify(overview.publicVerificationState)).not.toContain(
      'admin-9'
    )
    const html = renderToStaticMarkup(
      createElement(AdminMemberPublicBadge, {
        verificationState: overview.publicVerificationState,
        publicIdentity: activeInPerson,
      })
    )
    expect(html).toContain('>Verified<')
    expect(html).not.toContain('Checked by staff')
    expect(html).not.toContain('admin-9')
  })
})

describe('verified badge refresh and loading', () => {
  const root = join(__dirname, '..')

  it('propagates an active in-person row through the real identity loader into the rendered badge', async () => {
    const selected: string[] = []
    const admin = {
      from(table: string) {
        const query: Record<string, unknown> = {}
        const chain = () => query
        query.select = (columns: string) => {
          selected.push(`${table}: ${columns}`)
          return query
        }
        query.in = chain
        query.eq = chain
        query.is = chain
        query.then = (
          resolve: (value: { data: unknown; error: null }) => unknown
        ) =>
          Promise.resolve(
            table === 'profiles'
              ? {
                  data: [
                    {
                      id: 'member-1',
                      identity_verification_status: 'not_started',
                      identity_verification_session_id: 'vs_secret',
                    },
                  ],
                  error: null,
                }
              : {
                  data: [
                    {
                      profile_id: 'member-1',
                      approved_by: 'admin-9',
                      note: 'Checked by staff at the door',
                    },
                  ],
                  error: null,
                }
          ).then(resolve)
        return query
      },
    }

    const [attached] = await attachPublicIdentityDecisions(admin as never, [
      memberFromSafeRow(true, 'unavailable'),
    ])

    expect(attached.publicIdentity).toBe('verified')
    expect(selected).toEqual([
      'profiles: id, identity_verification_status',
      'in_person_identity_verifications: profile_id',
    ])
    const html = renderToStaticMarkup(
      createElement(MemberDiscoveryCard, { member: attached })
    )
    expect(html).toContain('>Verified<')
    expect(html).not.toContain('vs_secret')
    expect(html).not.toContain('admin-9')
    expect(html).not.toContain('Checked by staff')
    expect(JSON.stringify(attached.publicIdentity)).not.toContain('admin-9')
  })

  it('reads the loader, profile page, and admin header wiring from source', () => {
    const directory = readFileSync(
      join(root, 'lib/load-directory-profiles.ts'),
      'utf8'
    )
    for (const name of [
      'loadDirectoryProfiles',
      'hydrateDirectoryPage',
      'loadMemberProfile',
    ]) {
      const start = directory.indexOf(`async function ${name}`)
      const exportStart = directory.indexOf(`export async function ${name}`)
      const bodyStart = start === -1 ? exportStart : start
      expect(bodyStart, name).toBeGreaterThan(-1)
      const next = directory.indexOf('\nasync function ', bodyStart + 10)
      const nextExport = directory.indexOf('\nexport async function ', bodyStart + 10)
      const endCandidates = [next, nextExport].filter((index) => index > bodyStart)
      const bodyEnd = endCandidates.length > 0 ? Math.min(...endCandidates) : directory.length
      const body = directory.slice(bodyStart, bodyEnd)
      expect(body, name).toContain('attachPublicIdentityDecisions')
    }

    const profile = readFileSync(join(root, 'app/(club)/profile/page.tsx'), 'utf8')
    expect(profile.indexOf('currentMember.publicIdentity = identityStatus')).toBeLessThan(
      profile.indexOf('<MemberProfileCard')
    )
    expect(profile).toContain('loadMatchingIdentityPresentation')

    const adminPage = readFileSync(
      join(root, 'app/(club)/admin/users/[id]/page.tsx'),
      'utf8'
    )
    expect(adminPage).toContain('AdminMemberPublicBadge')
    expect(adminPage).toContain('publicVerificationState')
    expect(adminPage).toContain('acceptedIdentity')
    expect(adminPage).not.toContain('verifierName')
  })

  it('refreshes the member header, directory, and own profile after record and revoke', () => {
    const actions = readFileSync(
      join(root, 'app/(club)/admin/applications/identity-actions.ts'),
      'utf8'
    )
    expect(actions).toContain('publicMemberDisplayRevalidatePaths')
    const refresh = actions.slice(actions.indexOf('function revalidateIdentitySurfaces'))
    expect(refresh).toContain("revalidatePath('/profile')")
    expect(refresh).toContain('publicMemberDisplayRevalidatePaths(profileId)')
    expect(actions).toContain('revalidateIdentitySurfaces(profileId)')
    expect(
      actions.indexOf('revalidateIdentitySurfaces(profileId)')
    ).toBeLessThan(actions.indexOf('return { success: true as const, alreadyVerified'))
    const revokeStart = actions.indexOf('export async function revokeInPersonIdentityVerification')
    const revokeBody = actions.slice(revokeStart)
    expect(revokeBody.indexOf('revalidateIdentitySurfaces(profileId)')).toBeLessThan(
      revokeBody.indexOf('return { success: true as const }')
    )

    const panel = readFileSync(
      join(root, 'components/admin/admin-in-person-identity-verification.tsx'),
      'utf8'
    )
    expect(panel).toContain('router.refresh()')
    expect(panel.match(/router\.refresh\(\)/g)?.length).toBe(2)
  })
})
