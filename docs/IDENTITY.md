## Online identity verification

Members can verify online with Didit, or in person with staff. Messaging, matching, and the Verified badge accept either `profiles.identity_verification_status = 'verified'` or an active in-person record.

Didit stays off until `DIDIT_IDENTITY_ENABLED` is exactly `true` and `DIDIT_API_KEY`, `DIDIT_WORKFLOW_ID`, and `DIDIT_WEBHOOK_SECRET` are all set. Those four variables are server-only. Do not prefix them with `NEXT_PUBLIC_`. Add them in the host’s environment when you are ready. They are documented in `.env.example` and are not set by this repo.

When Didit is off, `STRIPE_IDENTITY_ENABLED=true` still starts a Stripe Identity session. When both are off, the profile card and application status page show the in-person notice and do not start a hosted session.

### Didit webhook

Paste this URL into the Didit workflow webhook settings:

`https://members.huntsvillesocialclub.com/api/didit/webhook`

The app checks `X-Signature-V2` first, then `X-Signature`, including the `-Previous` headers while a secret is rotating. It rejects timestamps more than five minutes off. It stores the status result only. It does not store document images, selfies, or the decision payload.

### Session return

Approved members return to `/profile?identity=returned`. Everyone else returns to `/application/status?identity=returned`. Both pages show a short confirming message until the webhook updates the status. Stripe Identity still returns to `/application/status?identity=return`.

### Deploy order

Apply `supabase/migrations/20261218120000_didit_identity_provider.sql` to production before merging this change. Confirm `profiles.identity_verification_provider`, `profiles.identity_verification_event_at`, and `didit_webhook_events` exist, then merge. The app reads those columns. Merging first will break identity reads. Do not enable `DIDIT_IDENTITY_ENABLED` until that migration is applied.
