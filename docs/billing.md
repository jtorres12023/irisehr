# Billing foundation · Phase 3

This is a synthetic-data billing workflow for local development. It stores reviewed charges and records externally received payments; it does not submit claims, contact payers, process cards, move funds, or issue financial refunds.

## Staff workflow

1. An administrator opens **Billing → Services & fees**, adds local service codes/names and optional procedure-code references, creates a fee schedule, and records date-effective USD prices. The catalog starts empty so fees and codes are explicit practice choices. Prices are immutable revisions, including corrections for the same effective date.
2. **Billing** lists signed visits awaiting charge review. Opening a visit creates or reopens its one current invoice; signing a clinical chart never posts a charge. A minimal handoff contains provider, dates, procedure text and diagnosis text. It contains no exam findings. Staff can also start an invoice directly from a patient account.
3. Choose the schedule, services, dates, provider, units, procedure references/modifiers, and responsibility for each line. Record the basis for confirmed patient responsibility or pending insurance. Pending insurance must not be treated as a patient balance. Clinical text and eligibility benefit amounts do not automatically create charge lines, fees, allocations, or patient liability.
4. Save the draft, review its saved prices and identity, mark reviewed, then explicitly confirm issuance. Saving edits clears review. Identity changes after review require a new review. Future completed-service dates are rejected at review. Issuing creates a permanent original invoice/PDF and posts its nonzero charge lines.
5. Open **Patient account** to see confirmed patient balance, insurance pending, and unallocated credit separately. Record money already received using cash, check, an external processor reference, bank transfer, or another external method. An optional invoice receives up to its confirmed patient balance; the remainder stays account credit. A payment may also be recorded entirely as credit. External card references must not contain card numbers.
6. Apply existing payment credit to another invoice's confirmed patient balance. Each allocation is separate from the account ledger, so applying credit does not change total account value.

Existing draft prices are retained on ordinary edits. Changing a service, service date, or fee schedule reprices that line; an explicit refresh reprices all lines. Service quantities range from 1–999. Individual invoice totals/entries are limited to $10,000,000.00. USD values use integer cents with exact decimal parsing, not floating-point dollars. Zero-price services can be reviewed and issued without zero-value ledger entries.

## Corrections and history

Administrators may record a credit/write-off against the remaining patient or insurance bucket, unapply a payment allocation, or reverse an incorrect payment or adjustment. A paid charge must have its payment unapplied before it can be credited; a payment must be fully unapplied before its record can be reversed. Reversals preserve the original entry and require a reason. A second reversal of the same record is rejected. Account invariants prevent negative responsibility balances or negative available payment credit.

Billing users may void drafts; issued invoices require an administrator. Voiding an issued invoice reverses its allocations into account credit and offsets its net charges in one transaction. Payment records remain; no money is refunded. The original issued invoice, PDF, fee and patient snapshots, review attribution and all history remain intact. A replacement invoice may then be prepared for that signed visit. Use this replacement workflow when correcting issued service details or responsibility assignments; automated insurance adjudication and responsibility transfers are future work.

Original invoice and receipt PDFs describe amounts at issuance/receipt. The current account ledger carries later payments, corrections, and void status. A preserved original PDF is not a live balance statement.

## Access and technical safeguards

- Admin, front desk and optometrist roles have billing access. Catalog changes and financial corrections require admin. Billing authority does not grant clinical-chart authority. Technicians have no billing page, financial PDF, financial activity or financial export access.
- Billing records are practice-scoped by PostgreSQL RLS and composite practice/patient foreign keys. Posted entries, allocations, operations, fee rates, catalog revisions and invoice events are append-only. Issued invoice content and bytes are database-protected; only attributed void metadata may change.
- Posting operations acquire a patient row lock and compare the expected account version. An idempotency UUID plus payload fingerprint makes unchanged retries safe; reusing a UUID with different details is rejected. Draft edits have a separate invoice version. The UI preserves failed inputs and requires reloading stale records before another post.
- Payment allocations and account value obey: confirmed patient due + insurance pending − unallocated credit = net ledger entries. The service verifies this inside every financial posting transaction before committing.
- Patient ZIP export schema **5** includes financial source records, invoice events, operation history and original invoice/receipt PDFs only for users with both clinical export and billing permissions. Technician exports exclude all financial records and billing audit events. Front desk uses the billing workspace without receiving a clinical ZIP.

## Deferred integrations

Claims/837P, clearinghouse submission and acknowledgments, payer-specific/VSP workflows, ERA/835 adjudication, automated secondary coordination, statements, refunds, online collection, tax/material inventory rules and live price/code dictionaries are not included. A future clearinghouse/payment adapter can post reviewed source-linked records through this ledger without changing the clinical signing workflow. Live integration requires separate vendor access, enrollment and deployment/compliance work.
