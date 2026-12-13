# Checkout, statements and staff follow-up · Phase 6

This phase adds a checkout workspace, preserved patient statement PDFs, separate responsibility aging, staff follow-up tasks, and a consent-aware local notification simulator. The app continues to accept synthetic data only. No payment is charged online, no message is sent externally, and no billing reminder is scheduled outside the application.

## Checkout

Open **Checkout & statements** from a patient billing account, or **Billing → Balances & follow-up → Open checkout**. The first tab shows additional payment requested, confirmed patient balances, insurance pending, available credit, dispute holds and arrangement deferrals separately. Use the existing manual received-payment/receipt and credit-allocation workflow in this compact view; detailed invoices, administrative corrections and ledger/remittance history remain in **Full patient ledger**.

Recording a payment refreshes statement guidance. It does not create a statement or resolve a follow-up task automatically. Payments entered here must already have been received outside the application. A hold or arrangement affects requested amounts, not the underlying charge/payment ledger. Staff can still record money that has actually been received; guidance is not an online payment authorization.

## Statement request calculation

For each invoice, start with the confirmed patient balance after ledger corrections and payment allocations:

- An active dispute excludes that invoice's full confirmed patient balance from the request.
- An active payment arrangement requests at most the agreed installment on or after its next action date. Before that date, the balance is deferred. The remainder stays deferred after the installment becomes requestable.
- A dispute takes precedence over an arrangement on the same invoice.
- Remaining confirmed patient balances are eligible for the request. Insurance-pending amounts are excluded throughout.

Available unallocated patient credit then reduces the combined eligible request, floored at zero. This is a request calculation only: it does not silently allocate credit or hide the original invoice balances. Checkout and statements show the gross confirmed balance, available credit and credit offset explicitly. Staff can allocate the existing credit through the ledger workflow.

For example, a $100 confirmed patient balance with $40 available credit requests an additional $60, while showing the unallocated $40 separately. A $100 disputed balance requests $0. A $100 balance under a $25 installment arrangement due today requests at most $25 before credit; $75 remains deferred. These controls never create a write-off, payment, interest charge, late fee or financial refund.

## Issue and preserve a statement

The **Statements** tab previews the current request and exclusions. Record an optional patient-facing note and explicitly acknowledge review of balances, credit, holds and arrangements. Issuance validates the current account, patient and collection-control versions and freezes a numbered statement snapshot and original PDF in one transaction. Practice-scoped request keys prevent duplicates on unchanged retries; deliberately issuing another statement after a successful request creates another preserved document.

The PDF includes itemized invoice services, original billed amounts, current patient/insurance balances, generic financial entry labels, payment allocation history and request/exclusion totals. It excludes internal invoice/payment notes, clinical diagnoses, tax/provider identifiers and patient contact consent evidence. The statement is a snapshot, not a live payment link or balance statement that changes on download.

The statement page links to the current ledger and original PDF/print view, lists source invoices and preserves issuance/delivery history. Voiding requires a reason and explicit acknowledgment, changes only attributed metadata, and keeps the original PDF unchanged. A stale or voided statement cannot prepare a notification. Staleness includes later financial activity, patient identity/contact changes, changed active dispute/arrangement terms and the start of a new clinic day.

## Responsibility aging and work queue

**Balances & follow-up** separates patient balances, insurance pending, open staff tasks and statement holds, with patient/MRN search. Results are bounded to 100 displayed rows from up to 200 matching accounts and show a notice when limited. Narrow the patient search to locate additional records.

Aging measures elapsed days since responsibility was posted, in the practice timezone, using 0–30, 31–60, 61–90 and 91+ buckets. It is not a contractual past-due or legal delinquency determination. A later insurance-to-patient transfer begins aging at the transfer date, rather than the original service date. Both sides of attributed reversals are excluded so restored charges retain their original age. Reductions prefer the specified service line; invoice-level reductions and net patient allocations apply oldest first. Every bucket calculation reconciles with current invoice balances. Gross patient aging, insurance aging and available credit remain distinct.

The work queue reads a consistent repeatable-read database snapshot. Patient checkout/actions use patient row locks and optimistic versions. No aging operation changes the ledger.

## Follow-up, disputes and arrangements

The **Follow-up** tab supports patient balance follow-up, insurance follow-up, dispute holds and payment arrangements. Staff can assign an active financial-workspace team member, record a next action date, edit notes/title/status and review attributed before/after history. Statuses are open, in progress, resolved and cancelled. Invoice and task kind are fixed after creation; close an incorrect task and create the correct scope.

Disputes and arrangements require an issued invoice with a current confirmed patient balance. Only one active dispute and one active arrangement per invoice are allowed. Installments must be positive exact-cent USD amounts no larger than the current patient balance when created/edited. Staff must manually advance installment dates/amounts and resolve completed tasks; this is not an automatic recurring debit, recurring statement scheduler or complete amortization engine. Task dates can become overdue as staff actions independently of financial responsibility age.

Contact attempts record phone/email/SMS/in-person/other activity that already occurred outside the app. They require an occurrence acknowledgment, date not in the future, outcome and note. Contact logging does not send a message, infer consent, update financial balances, or automatically create a payment arrangement. Retrying the same request does not duplicate the event. Contact recording advances the task version so concurrent edits are reviewed against the current evidence.

## Consent-aware notification preview

**Contact preferences** records unknown, granted or revoked billing notification consent separately for email and SMS. Granting requires a documented source/reference and explicit staff verification of the current recipient and consent. Recipients come from Patient details; email must be valid and SMS requires a recorded international `+country` number. Consent is bound to the patient identity/contact version. A contact or identity correction requires verification again. Scheduling preferences do not grant billing consent.

On a current issued statement, **Prepare email preview** or **Prepare SMS preview** creates an immutable recipient/body/consent snapshot. The minimal message asks the recipient to contact the practice about an account statement. It contains no patient name, diagnosis, service detail, amount, attachment or patient portal link. Destinations are masked in the preview UI.

**Run local delivery simulation** rechecks consent, current recipient, statement status and financial/control freshness. Revocation, changed contact details, stale balances/controls or statement voiding produce a preserved blocked result. A valid local transport result is labeled simulated, never delivered. Prepared messages are not sent automatically by any worker. A later new preview can be prepared with fresh consent; a blocked/simulated source is not rewritten. Provider reference and dispatch-time consent version are retained as attributed evidence.

The current adapter is synchronous and strictly local. A future real transport needs a separate durable dispatch worker with external I/O outside database transactions, vendor access/configuration, secure patient delivery, opt-out/consent handling, verified callbacks, uncertain-delivery recovery, rate limits and production validation. Online payments, secure patient portal access, actual email/SMS delivery and automatic reminders remain future work.

## Access, history and exports

Admin, front desk and optometrist roles have the separate collections permission. Financial access does not grant clinical-chart authority. Technicians cannot use checkout, collections, statement PDFs/source JSON or financial activity. Statement/task/preference/delivery records are protected by practice RLS and composite patient/invoice/statement foreign keys. Statement source/PDF, final delivery snapshots, idempotency requests and audit/event history are database-protected; changes to tasks and preferences append attributed evidence rather than replacing it.

Patient ZIP schema 5 adds financial statements and original PDFs, collection tasks/events, billing contact preferences, request history and statement delivery evidence when the exporting user has both clinical-export and billing authority. Front desk can download a financial statement/PDF without obtaining a clinical ZIP. Technician exports exclude all billing data, billing activity and the collections version. Checkout lists the latest 50 statements and latest 100 follow-up/preference events; full source history remains in authorized exports.
