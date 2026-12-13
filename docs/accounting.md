# Accounting foundation · Phase 11A

Administrators open **Administration → Accounting**. This is a shared practice workspace, separate from creator-private reports. It supports a reviewed USD chart of accounts, immutable mapping revisions, source previews and balanced source-backed journals. Nothing posts automatically when billing or stock activity occurs.

## Setup and review

A new practice can review and explicitly adopt the demo chart and its 15 source mappings. Adoption creates configuration only. It requires an attributed reason, review acknowledgement and an idempotent request key; it cannot replace an existing chart. Alternatively, the service supports creating accounts and individual mappings without adopting the demo chart. The UI offers demo adoption first.

Account codes are unique within the practice. Code and type are fixed after creation; names and active state can change only with the next version and attributed change history. Accounts are deactivated rather than deleted. Posted lines preserve their original account ID, code, name, type and version. Renaming an account does not relabel prior journals.

Mappings define the debit and credit accounts for a **positive source effect**. Signed reductions swap sides. Select distinct, active accounts of the required types; accounts from another practice are rejected. Mapping revisions are append-only and require review of the prior version, account choices and reason. History retains the reviewed account snapshots. Later revisions apply to new postings, without rewriting posted lines.

The demo account names deliberately distinguish unverified manual receipt clearing, portal sandbox clearing, payer sandbox clearing, patient/insurance receivables, unapplied patient credit, responsibility-transfer clearing, acquisition costs pending valuation, receiving accrual clearing, recorded revenue and adjustments. They are editable demo configuration, not an adopted production accounting policy.

## Source posting rules

| Source                                              | Demo treatment                                                                  | Preserved distinction                                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Patient / insurance charge                          | Debit the corresponding receivable; credit recorded service revenue             | Invoice responsibility remains explicit                                                                       |
| Signed adjustment, invoice void or payer adjustment | Signed receivable / adjustment movement; reductions swap sides                  | Not another receipt                                                                                           |
| Patient payment                                     | Debit the configured method's clearing account; credit unapplied patient credit | Cash, check, external card, bank-transfer, other and portal-sandbox mappings are separate                     |
| Allocation of patient credit                        | Debit unapplied credit; credit patient receivables                              | Noncash redistribution, not revenue or a second payment                                                       |
| Payer payment                                       | Debit payer-sandbox clearing; credit insurance receivables                      | Requires immutable SANDBOX remittance provenance; not bank settlement                                         |
| Responsibility transfer                             | Signed receivable / transfer-clearing legs, posted together                     | Transfer legs, including corrections, must net to zero                                                        |
| Purchase receipt                                    | Debit acquisition costs pending valuation; credit receiving accrual clearing    | Gross received quantity × recorded actual unit cost; not supplier payment or final inventory valuation        |
| Source-linked reversal                              | Exact inverse of original posted component lines                                | Original accounts, mapping revision and account snapshots survive later mapping edits or account deactivation |

The canonical posting unit is a **BillingOperation** or **InventoryReceipt**. A billing journal includes every recorded entry and allocation from that transaction; a purchase journal includes every receipt line. This keeps a received payment and its immediate allocation, or all remittance transfer legs, in one atomic posting. Source workflows must publish complete transaction groups atomically and use a new canonical transaction for subsequent activity; accounting is not an adapter for appending asynchronous children to an already-posted source transaction.

Each canonical source and each component can appear in only one journal in its practice. Unique constraints prevent duplicate posting even under different request keys. Identical retries return the original result; changed payloads under a used key are rejected. Concurrent posting requests are serialized with practice accounting changes.

A correction cannot post before its original component journal. Once available, the original two component lines are reversed exactly. A missing original, inconsistent source linkage, unsupported method/kind, missing payer/portal provenance, incomplete transfer, future source date, missing/inactive/incompatible mapping or oversized source prevents posting. The UI retains failed posting drafts and requires another explicit preview/review after a stale preview.

Posting is intentionally explicit and can be partial across the practice's source history. Independent transactions may be posted in a different order; positive allocations are not dependency-gated on previously posting their receipts or invoice charges. Individual account balances therefore must not be interpreted as a fully reconciled book while sources remain unposted. [Reconciliation and exception workflows (11B)](reconciliation.md) are now implemented.

## Preview, dates and evidence

Choose billing transactions or purchase receipts and an inclusive source-date range of 1–366 clinic days. Lists paginate oldest first, 20 records per page, and label already-posted sources with a journal link. Canonical **transaction recording time** determines its source day in the practice timezone. Service dates, invoice issue dates, component recording times and receipt effective dates may differ; component timestamps remain in preserved evidence. The date range filters the source list, not posted-journal history. Source dates after the current clinic day cannot post. Journals retain both source day/timezone and the actual posting timestamp.

Preview loads a consistent source/configuration snapshot and displays exact-cent debit/credit lines, account choices, mapping revisions, correction links, provenance and blocking issues. Its fingerprint binds the practice, timezone, adapter version, canonical/component evidence, original correction lines, current account state and latest mapping revisions. Posting recomputes the preview while accounting configuration is locked. A source or configuration change invalidates the earlier review. Posted journals remain frozen when source invoice status, names, mappings or practice timezone subsequently change.

Every journal has equal, positive debit and credit totals in USD. No floating-point currency conversion is used. PostgreSQL deferred checks require complete source evidence, the expected line/source counts and balanced totals at transaction commit. Individual lines must have exactly one nonzero side. Composite foreign keys and source checks preserve practice, canonical transaction, account, mapping and original-line ownership. Sources cannot be duplicated. Journals, lines, source evidence, mapping revisions and accounting-operation history reject updates/deletes at the database level.

Source evidence retains schema version 1, immutable IDs, source fingerprints, recording timestamps and links. Billing descriptions, patient names, chart findings, payment reference/note text and private supplier terms are omitted. Purchase sources retain quantity, unit, SKU and actual unit cost, separately from physical stock quantities. Links open current authorized source records; a posted journal continues to show its captured evidence. Expanded evidence wraps on narrow screens.

## Unknown and unsupported sources

Bank settlement is **unavailable**. Manual recordings, portal sandbox receipts and payer sandbox receipts remain distinguishable; none is treated as bank-confirmed funds. Purchase-receipt accrual clearing does not assert supplier invoice approval or payment.

Opening stock, physical counts, damage, returns without monetary supplier-credit sources, transfers of physical stock, payroll, supplier payments and bank statements have no monetary posting adapter in 11A. Their absence is not represented by fabricated zero journal entries. Opening acquisition costs stay unknown in the monetary ledger. [11D](inventory-valuation.md) supplies separately reviewed FIFO cost evidence and valuation reports; it does not post opening costs or stock valuation journals. Gross receipt cost remains an acquisition input, separate from landed cost and cost of goods sold. [13D](optical-dispensing.md) now adds reviewed FIFO optical delivery and exact restocked-return cost sources. Nonstock lab expenses are not inferred.

A source group with no nonzero monetary effect is explicitly blocked rather than creating an empty/zero journal. A zero-cost line within a nonzero purchase receipt remains in the source evidence without producing zero debit/credit lines.

## Access, history and limits

The dedicated `accounting` permission is administrator-only. Billing, clinical and general report permissions do not grant it. Current active user, practice membership and roles are rechecked on every operation and workspace read. Another active administrator in the same practice may inspect journals and change history. Other practices and portal contexts are denied by both service checks and database policies; missing accounting user context denies access.

Account/mapping edits and posting require explicit review and an attributed reason. The UI protects unsaved drafts, permits only one edited form at a time, preserves invalid/stale drafts and resets completed forms. Source navigation and preview replacement require explicit discard when local edits exist. Preview selection moves focus to the review panel. Journal, source, mapping-history and change-history pagination are independent. Changes append accounting-operation and audit records; accounting posting does not alter billed amounts, allocations, payments, claims or stock movements.

The prototype bounds configuration to 500 accounts and 5,000 mapping revisions, and previews at most 100 monetary components in one source transaction. Sources exceeding the limit fail without partial posting. Journal totals use exact integers, with a supported total limit of 9 trillion USD minor units. Database header/line storage uses bigint; browser DTOs are bounded exact integers.

## Delivery and next phase

The thirtieth additive migration adds the six accounting tables and their tenant/admin/portal, immutability, version, source and balance guards. The thirty-first strengthens actual-original correction links and complete source-group capture. Existing billing, inventory and report sources are preserved. Definitions are in `src/lib/accounting/definitions.ts`, contracts in `contract.ts`, source adapters in `sources.ts`, and reviewed mutations/workspace queries in `service.ts`.

Phase **11A is complete**. [11B reconciliation and exceptions](reconciliation.md) is also implemented, including source-to-journal completeness, unmatched items, statement CSV matching and saved daily checks. [11C period close and accounting exports](period-close.md) is implemented, including controlled close/reopen, dated-source locks and frozen accountant exports. [11D inventory valuation](inventory-valuation.md) is implemented; [8.2A employee time clock](time-clock.md) is implemented; [8.2B1 reviewed worked time](reviewed-timesheets.md) is implemented; next is 13A prescription correction safeguards. Optional timekeeping (8.2), production-readiness review (20), physical devices (21), live integrations (22) and controlled pilots (23) keep their later roadmap positions. This delivery adds no external accounting connection, real funds movement, payroll execution or live service.
