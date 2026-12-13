# Period close and accountant exports · Phase 11C

Administrators open **Accounting → Period close & exports**. Create a named, nonoverlapping inclusive period of 1–366 clinic days; dates, name and timezone remain fixed. Previous-month dates are offered as editable defaults. Review fresh evidence before saving an open snapshot or closing. Only elapsed clinic dates can close; today can be captured as an explicitly open snapshot.

## Review and close

The review includes signed account opening balances, period debits/credits and closing balances, with cumulative trial controls. Opening history is retained, not assumed zero. Source coverage, operational-ledger comparisons, journal fingerprints, receipt provenance, purchase-cost inputs and statement matching reuse the reconciliation engine. Manual receipts, portal simulations, payer simulations and noncash allocations stay distinct. Bank evidence remains unavailable or manually imported synthetic evidence; closing is not bank verification.

Source/configuration/journal integrity failures block closing. Timing items (unmatched receipts/statements), information items and explicitly unavailable zero-cost receipt posting may be individually acknowledged. Every disclosed acknowledgeable item must be checked before close; acknowledgement preserves the exception and does not resolve it. An open snapshot can preserve blockers for follow-up. Preview fingerprints cover current source, mapping, journal and match evidence; changed evidence requires another review. Reasons, explicit review, idempotency keys and current active administrator membership are checked on writes.

## Closed-date protection and corrections

Close increments the period version, records an immutable event and installs a derived date/timezone lock in the same transaction. Reopen requires the current closed version, an explicit review and a reason; it records another event and releases the lock. Competing transitions serialize with accounting changes. Period history and all previous captures remain immutable after reopen/reclose.

Database guards check canonical UTC recording instants against the fixed clinic timezone for billing operations, entries, allocations, inventory receipts/lines and stock records/movements. Children cannot be appended later to closed canonical source groups. Journal insertion checks both its accounting date and canonical source instant. Statement rows and match/reservation changes use the bank row's posted date. Source services continue to publish complete groups atomically. Minimal tenant lock metadata is readable by billing and portal writers without granting access to private accounting evidence.

Corrections use existing attributed billing/inventory source workflows and their new recording dates; this phase adds no arbitrary manual general-ledger entry. A current-day invoice void or receipt reversal may correct an original from a closed period. Exact reversals retain original journal-line references; invoice voids/adjustments also retain their invoice family. The capture screen separately shows later posted corrections referencing those captured lines or invoices. That live trail is excluded from the frozen export. An old receipt can match a later open-period statement row within the existing 31-day candidate window. Changing a match on a closed-period bank row requires reopening.

Recording date is the accounting boundary. A historical service date or stock effective date does not itself backdate the source's accounting record. Changing clinic timezone does not bypass fixed-period instant guards; restore the period timezone before recapturing/closing. Future-dated source evidence remains blocked by the existing posting checks.

## Frozen exports

Every open snapshot or close event is independently exportable. CSVs include capture/version, period, timezone, actor, practice and synthetic status. A ZIP bundle contains:

- `summary.csv`: trial, source-balance, receipt-channel and open-item controls.
- `trial-balance.csv`: signed opening plus period debits less credits equals closing, in exact cents and decimal USD.
- `journal-lines.csv`: opening and activity lines, original account/mapping versions, source identifiers and correction links.
- `sources.csv`: preserved source schema, fingerprints, provenance, identifiers and snapshots.
- `bank-evidence.csv`: preserved imported rows, statement balances and match/reservation evidence at capture.
- `open-items.csv`: unresolved exceptions, acknowledgements and follow-up ownership at capture.
- `manifest.json`: capture metadata, reason, currency, basis, totals and SHA-256/byte count for every CSV.

Downloads read the saved capture, not current financial tables; repeated ZIPs are byte-stable, including after reopening, new source activity, account renaming or later settlement. Text cells are quoted and spreadsheet-formula escaped. Downloads recheck current access, are audited and use private/no-store responses. Exports are generic CSVs, not a claimed QuickBooks/Xero import contract or external accounting connection.

## Scope and limits

Shared practice accounting remains administrator-only and separate from creator-private reports. Tenant/portal policies protect periods/events; only minimal lock dates are tenant-readable. The workspace paginates periods, events, lines, sources and bank evidence in groups of 20; exports include the full bounded capture. Limits are 500 periods, the existing 500 cumulative canonical source transactions and 5,000 records per evidence family, plus existing configuration/exact-cent bounds. Oversized evidence fails rather than producing partial results. Opening-cost monetary postings and unsupported stock journal adapters remain explicit exceptions. [11D](inventory-valuation.md) adds separate FIFO valuation evidence without rewriting closed captures or posting valuation journals.

The thirty-fourth additive migration adds periods, immutable transition/capture events and derived locks. No existing source amount or stock quantity is rewritten. See `period-service.ts`, `period-workspace.ts`, `period-export.ts`, `period-locks.ts` and the period contracts for implementation. No live patient data, external message, accounting API, bank feed, actual funds movement, hardware or controlled pilot is involved. **11C is complete; [11D inventory valuation](inventory-valuation.md) is implemented; [8.2A employee time clock](time-clock.md) is implemented; [8.2B1 reviewed worked time](reviewed-timesheets.md) is implemented; next is 13A prescription correction safeguards.**
