# Reconciliation and exceptions · Phase 11B

Administrators open **Accounting → Reconciliation & daily checks**. The workspace compares recorded billing and received-stock sources with preserved journals, imports manual statement CSVs, supports reviewed exact-cent receipt matching, and captures repeatable reconciliation/daily-check evidence. Existing financial sources and posted journals are preserved. Reconciliation does not post missing journals automatically.

## Source-to-journal controls

Preview a period of 1–366 inclusive clinic dates, or a **Daily check** with the same from/through date. Cutoff balances include prior source history before the end-date clinic midnight, converted to UTC. They are checked against **current posting coverage at capture**, including journals posted later for those source transactions. This is not a reconstruction of which journals had been posted at an earlier point in time.

The engine compares each canonical BillingOperation or InventoryReceipt with its journal and immutable component evidence. It checks source fingerprints, component completeness, expected line counts, exact amounts, mapping class and debit/credit direction under the preserved mapping revision. Source corrections are compared against their original posted lines. Current mapping changes do not relabel or invalidate an otherwise correct old journal. Late additions to a posted source group become explicit drift, rather than silently disappearing behind its earlier posted status.

Cutoff patient receivables, insurance receivables, unapplied patient credit and net signed balance retain the billing ledger's integrity checks. The same buckets are derived independently from preserved journal source evidence, with differences shown separately. Partial source posting remains visible; a balanced journal alone does not prove complete source coverage. Invalid billing allocation integrity makes source balances unavailable instead of manufacturing zeroes.

A separate **Journal account trial control** sums actual debit/credit lines by account for the selected source-cutoff transactions and current posting coverage. It shows debit totals, credit totals and signed debit-less-credit balances. Account labels are captured from current configuration; original account labels and versions remain in the immutable journal lines. This control does not assert that every financial source is posted or that a period is finalized.

Period activity keeps manual recorded receipts, portal sandbox receipts, payer sandbox receipts, unclassified receipt evidence, noncash allocations, gross received purchase cost and manually statement-matched evidence separate. Unknown methods/provenance are not classified as verified manual receipts. Corrections contribute their signed effects on their recording dates; an allocation is never counted as a second receipt.

Physical receipt quantities, item/stock identity and units are compared to the linked stock movements at cutoff. Existing database constraints also prevent ordinary receipt lines from committing without their physical movement. Missing openings, missing opening acquisition costs and physical adjustments/returns/transfers without cost or supplier-credit workflows remain explicit informational items. Receipt costs are acquisition inputs, not invented inventory valuation or cost of goods sold. Valuation remains Phase 11D.

## Open items and follow-up

A preview identifies posted, pending, blocked and drifted source groups. Open items include unposted sources, missing/inactive mappings or original journals, source drift, invalid provenance, cutoff differences, missing stock evidence, unmatched statement rows, unmatched receipt-side journal lines and evidence outside the selected cutoff. Unsupported controls stay visible.

Save reviewed evidence with a reason and acknowledgement. Saved checks preserve the data, control totals, source links, evidence fingerprints and open items seen at capture. They are shared among authorized administrators in that practice. Identical request-key retries return the original capture; changed source/configuration/review evidence requires a fresh preview. The UI resets the acknowledgement on every new preview. Failed saves retain the local draft.

An administrator can assign an open item to an active practice administrator, set a due date and record **Follow-up required** or **Timing difference acknowledged**. This review is bound to the saved exception's evidence fingerprint. It does not clear an exception, override a difference or rewrite the saved check. Later follow-up appears separately from frozen capture facts; a new capture includes the applicable reviews known then. Fix the source/posting/match condition and generate a new check to show that it has resolved.

Source links open the exact current journal/source preview. Saved source evidence remains unchanged. Source, exception, saved-check and statement pagination are independent at 20 records. Filters and visible pages never truncate the saved evidence or exception CSV. CSV exports freeze the reviews known at capture; later follow-up remains separate until another capture. An empty exception selection exports headers only.

## Manual statement import

Choose an active asset account in the practice, a unique statement reference, inclusive clinic dates, opening balance and closing balance. Upload a CSV file or paste its text. The fixed provider-neutral contract is:

```csv
transaction_id,date,description,amount
BANK-001,2026-11-30,"Synthetic deposit, example",100.00
BANK-002,2026-11-30,Synthetic correction,-10.00
```

- Headers must be exactly `transaction_id,date,description,amount`, in that order. CSV quoting and a UTF-8 BOM are supported.
- Use stable IDs from the export, not newly invented IDs each import. IDs must be unique within the file and within the selected practice/account across all imported statements.
- Dates are real `YYYY-MM-DD` clinic dates, within the statement interval. Future statement dates are rejected.
- Amounts are signed USD decimals with at most two decimal places: deposits positive, withdrawals negative. Currency symbols, thousands separators, exponent notation and zero rows are rejected.
- Opening balance plus signed transactions must equal closing balance in exact cents.
- The prototype accepts **1–500 rows / 256 KiB**, with descriptions up to 240 characters. Header-only/no-activity statements are not supported yet.

Preview displays the chosen account, dates, rows and balance equation before reviewed import. Duplicate references, semantically duplicate statements and overlapping transaction IDs are blocked atomically. The original content hash, normalized hash, row IDs, amounts, importer and reason are preserved. No rows are silently skipped, rewritten or matched during import. A malformed or incomplete statement cannot commit, including at the PostgreSQL constraint boundary. Imports do not create cash journals.

## Reviewed receipt matching

Choose an imported statement and review a row. Eligible candidates are **receipt-side journal lines in that same asset account**, within 31 calendar days of the statement row. Exact-amount and nearby-date candidates sort first. Suggestions are not accepted automatically. Candidate choices persist across candidate pages for that same row.

A bank deposit may match multiple receipt-side lines, with up to 100 selected lines. Their signed debit-less-credit total must equal the statement amount exactly. Patient-credit, allocation, revenue, ordinary AR and stock-accrual legs cannot be substituted as receipt evidence. Payer-payment AR credits are excluded even though they are asset-account lines. A negative row may match a receipt's posted correction on its original receipt-side account. All source provenance remains intact.

Preview and explicitly confirm the selected match with a reason and acknowledgement. Each journal line can be reserved by only one active statement match; a statement row has one current match. Concurrent requests and stale match/account versions are rechecked. An acknowledged retry returns the original result. A different later action uses a fresh request key.

To correct a match, **Release reviewed match**, give a reason and acknowledge the correction. This advances the version, releases its journal-line reservations and preserves the prior selection in immutable accounting-operation history. The statement row and journal lines are unchanged. PostgreSQL checks active match amounts, receipt-side/account eligibility, uniqueness, version/state transitions and complete attributed review history. Even balanced, net-zero additions to an existing match are rejected when they were not part of its preserved review.

Fees, partial receipt settlements, FX, supplier payments and arbitrary balancing entries have no matching-source adapter in this phase. A mismatch cannot be forced or hidden with an estimated adjustment. Leave it open with follow-up until a supported reviewed source exists.

## Meaning of bank evidence and daily checks

Imported statements are **manual synthetic evidence**, not an authenticated bank feed. `MANUAL_IMPORTED_SYNTHETIC` remains distinct from `UNAVAILABLE`; a reviewed match is shown as manually statement-matched evidence, while manual/portal/payer source provenance remains separate. No real funds are moved, verified or refunded by matching.

Unmatched rows and receipt lines before the cutoff remain open even if they originated before the selected start date. A receipt matched to a later-dated statement remains unmatched for an earlier cutoff. Matches involving receipt evidence outside a selected source cutoff are flagged. Matching and follow-up state are current-at-capture; original recording timestamps and capture time remain visible.

`NO_OPEN_ITEMS` means the implemented controls found no open items in the bounded evidence. `NEEDS_REVIEW` retains both blocking and informational items, including controls awaiting later workflows. Bank evidence can still be unavailable. A daily check **does not close or lock a period**, prevent later source posting, assert inventory valuation or constitute a bank/financial certification. Controlled close/reopen and accountant-facing period exports are implemented separately in [11C](period-close.md).

## Access, limits and implementation

All operations use the administrator-only accounting permission plus current active membership/user checks. Other roles, practices and portal contexts cannot read or change statements, matches or saved checks. Composite foreign keys, row-level policies, deferred amount/count checks and immutable storage protect the new evidence. Exception downloads recheck current access, are audited and use private/no-store responses with formula-safe quoted text. Billing descriptions, patient names, clinical findings and private supplier terms are not copied into reconciliation snapshots.

Snapshots use schema version 1. Preview runs in a repeatable-read transaction; writes serialize with other practice accounting changes and recompute the reviewed evidence before commit. Current match state is versioned; accounting-operation history is append-only. The engine bounds cumulative history to **500 canonical transactions**, 5,000 combined billing-entry/allocation/stock-movement records, and 5,000 records per remaining evidence family. Existing configuration limits apply. Cutoff controls need opening history, so narrowing the start date does not remove that history. Oversized or unsafe totals fail without a partial capture; a larger-source adapter is needed for larger histories.

The thirty-second additive migration adds statements, immutable rows, match reservations and reconciliation captures. The thirty-third binds match state/reservations to their exact attributed review history. Existing financial/stock/journal sources are preserved. Contracts are in `reconciliation-contract.ts`; import/matching is in `statement-service.ts`; reconciliation controls/capture/export are in `reconciliation-service.ts`; paginated reads are in `reconciliation-workspace.ts`.

Phase **11B is complete**. [11C period close and accounting exports](period-close.md) is implemented; [11D inventory valuation](inventory-valuation.md) is implemented; [8.2A employee time clock](time-clock.md) is implemented; [8.2B1 reviewed worked time](reviewed-timesheets.md) is implemented; next is **8.2C reports and categorized exports**. Optional timekeeping, production readiness, hardware, live service integrations and controlled pilots retain their later roadmap positions.
