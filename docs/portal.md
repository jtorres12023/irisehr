# Patient portal · Phase 7

This is a synthetic local prototype. It exposes billing self-service through a separate patient session and collects no real money. No email or SMS is sent. Open `/portal/login` for patient sign-in. Staff open **Portal access & questions** from a patient account or checkout.

## Access and identity

Front desk, optometrists and administrators can issue access after verifying an adult patient and their current recorded email. A replacement invitation immediately revokes existing sessions and unused links; pending sandbox payments require staff review. Direct access is limited to adults. Dependent/proxy access, public registration and self-service account recovery are deferred.

Copy the one-time link from the staff view and share it through a verified channel outside this prototype. Links expire in 24 hours and are stored only as SHA-256 hashes. Activation consumes the link atomically, requires a password of at least 12 characters and creates a separate one-hour HTTP-only, SameSite=Strict patient session. Passwords use the existing salted scrypt implementation. Subsequent sign-in uses the generated portal access ID and password. Five failed attempts lock that access for 15 minutes. Staff can disable or reset access. Changes to patient details invalidate access until staff verification is repeated.

The portal cookie is independent of the staff cookie. Patient credentials do not grant staff roles. Each portal transaction revalidates the session and applies both practice scope and a restrictive database patient policy. Portal-scoped transactions cannot read clinical tables. Patient-facing responses use an explicit field whitelist: they omit clinical records, internal invoice notes, tax identifiers, staff review notes and credential/session material. Original statement/receipt downloads also enforce ownership. Financial ZIP exports include portal threads, immutable events and payment evidence only for staff with the existing chart-export and billing permissions; they exclude authentication credentials.

## Patient and staff workflows

Patients can see current patient balances, insurance-pending amounts, available credit, dispute holds and deferred installments. Issued statements and original receipts retain their historical values; stale snapshots and reversed receipts are labeled. Voided statements cannot be downloaded through the portal. **Refresh account** retrieves current balances and published replies.

Patients can submit billing questions or invoice-specific disputes, then append messages. Each request creates a staff follow-up task. A dispute immediately holds the selected invoice's patient balance from additional collection. Staff reply from the portal management view; only an explicitly published reply becomes patient-visible. Resolving a conversation does not silently resolve its associated hold or follow-up task. Staff review those separately in Checkout & follow-up. Requests/messages are rate limited and reject likely card-number sequences. This is a billing channel, not urgent clinical messaging.

Billing email/SMS choices update the same versioned consent record used by staff statement-delivery previews. Opt-in requires explicit confirmation and a valid current recorded destination. Patients cannot change contact destinations here. Notification delivery remains simulated.

## Sandbox payment contract

No card or bank field exists. Patients prepare a payment for all or part of the current additional amount requested. The server builds the invoice allocation plan and excludes insurance-pending, held and deferred responsibility. Available credit reduces the additional amount requested without being automatically spent. Applied payments/credits reduce the current installment requested; staff must explicitly update installment terms/dates for subsequent installments.

A patient can have only one pending or uncertain/review payment attempt. The immutable intent binds a UUID, amount in integer USD cents, allocation plan, billing version and account source fingerprint. Preparation is idempotent. Every result rechecks current account controls before posting one immutable ledger payment, allocations and original receipt atomically. Duplicate callbacks do not create another receipt. A timeout requires lookup of the original attempt. Signed mismatches, conflicting results, revoked access or changed accounts require staff review rather than another collection. A late conflict on an earlier attempt also freezes a newer pending attempt. Administrator closure only closes the local review; it is not a refund or external cancellation.

The local simulator offers success, decline, uncertain outcome, amount mismatch and invalid signature scenarios. It uses a private per-process signing key unless an explicit webhook secret is configured. Restarting cannot automatically settle an uncertain real-world payment: all processing remains local simulation.

The provider-neutral normalized callback contains `schemaVersion: 1`, `environment: SANDBOX`, `practiceId`, `intentId`, `eventId`, `amountMinor`, `currency: USD`, `outcome: SUCCEEDED | DECLINED` and `reference`. `POST /api/portal/payments/webhook` is disabled with HTTP 503 until `PORTAL_PAYMENT_WEBHOOK_SECRET` is configured. It accepts at most 16 KiB and requires `x-iris-timestamp` (Unix seconds within five minutes) and `x-iris-signature` (hex HMAC-SHA256 of `timestamp + "." + rawBody`). Exact raw bytes must be signed. Event IDs are deduplicated within the practice; conflicting reuse is retained for review. Do not point a real processor at this synthetic contract.

## Before live deployment

Select and validate a payment provider/hosted checkout, applicable contracts and compliance requirements; implement provider-native webhook verification, durable reconciliation/retries, refunds and settlement accounting. Add managed identity/MFA, stronger abuse controls, verified invitation delivery, recovery/proxy workflows, monitoring and patient access reviews. Complete the broader [production readiness work](production-readiness.md), including security and legal review, before entering live patient data. No HIPAA or payment-security certification is claimed.
