# Financial operations reports · Phase 10B

Open **Reports → Generate report → Financial overview · practice-wide**. This preset explicitly clears provider/location filters and selects the financial measures. Billing-authorized staff can also select individual financial measures. Saved results remain creator-private, practice-isolated and subject to current permissions, with the same review, retry, source-evidence and audit controls established in [10A](reporting.md).

## Measures and date bases

| Measure                              | Result                                                                         | Date basis                                      |
| ------------------------------------ | ------------------------------------------------------------------------------ | ----------------------------------------------- |
| Charges posted                       | Signed charge activity                                                         | Recording time within selected interval         |
| Adjustments and voids                | Signed manual/insurance adjustments and voids, including reversals             | Recording time within interval                  |
| Patient receipts                     | Net patient payment records, with separate manual and portal-sandbox subtotals | Recording time within interval                  |
| Payer-reported simulations           | Net posted insurance-payment simulations                                       | Recording time within interval                  |
| Patient responsibility               | Confirmed invoice responsibility less signed payment allocations               | All recorded history before end-date cutoff     |
| Insurance pending                    | Remaining insurance responsibility                                             | All recorded history before cutoff              |
| Unapplied patient credit             | Unreversed received-payment credit less net allocations                        | All recorded history before cutoff              |
| Net account balance                  | Signed ledger total                                                            | All recorded history before cutoff              |
| Patient aging                        | Confirmed patient balance split into 0–30, 31–60, 61–90 and 91+ days           | Existing collections rules evaluated at cutoff  |
| Collection controls and overdue work | Active disputes/arrangements plus overdue active follow-up tasks               | Latest immutable task-event state before cutoff |
| Net ledger change                    | Signed period change, with clinic-day reconciliation                           | Recording time within interval                  |

Financial amounts are stored, summed and exported as exact integer **USD_MINOR** cents. The UI formats dollars; summary/source exports additionally include exact decimal text and USD currency. Money metrics do not display source counts as if they were dollar amounts. The financial overview emphasizes cutoff balances and receipt provenance before detailed activity measures.

Period activity and cutoff balances answer different questions. The start date limits activity but does not truncate opening history or cutoff balances. No financial cutoff may be in the future. A cutoff on the current clinic day is labeled partial and reflects records available when the snapshot was generated. Dates use the existing clinic-timezone contract: inclusive calendar labels, local midnight converted to UTC, end exclusive, including DST changes. These are recording-date reports, not service-date revenue recognition, tax filings or a locked accounting close.

## Reversals, allocations and balances

The adapter reads preserved ledger entries and signed allocations before the end-date cutoff. It retains original and correction rows at their own recording times. A reversal posted after the cutoff does not cancel an earlier receipt or adjustment in that historical view. Later voids do not remove earlier charges by checking the invoice's current status. Reversal source, invoice, responsibility, line and amount linkage must agree; allocation corrections must preserve the original payment/invoice/source linkage.

The cutoff equation is:

**patient responsibility + insurance pending − unapplied credit = net signed ledger balance**.

An allocation reduces an invoice's patient balance and the payment's available credit by the same amount. It is not a second receipt and does not change net account balance. Positive credit remains separate from invoice balances until an explicit allocation. Negative net account balances can represent unapplied credit; balances are not silently clipped to zero. Existing billing/collections helpers validate invoice buckets, payment availability, account equations and aging. A failed integrity check rejects the entire report, including other selected measures.

## Receipt provenance and daily reconciliation

Manual payment methods (cash, check, externally received card/bank transfer or other) are labeled **MANUAL_SYNTHETIC** in this synthetic build. A `PORTAL_SANDBOX` payment additionally requires preserved SANDBOX receipt evidence. Payer payments, insurance adjustments and responsibility transfers require immutable SANDBOX remittance-posting evidence. Reversal classification follows the original entry, retaining its origin even when the correction row has no payment method. Unknown or mismatched provenance fails rather than being silently classified as manual receipts.

Manual receipts, portal simulations and payer simulations have distinct subtotals and source labels. The recorded patient-receipt total includes manual and portal records but its definition and breakdown retain that distinction. Pending payment intents, unposted remittances and draft documents do not contribute ledger money. Nothing is represented as bank-confirmed settlement; the field is explicitly **UNAVAILABLE**, rather than zero.

Each clinic day reconciles:

**opening + charges + signed adjustments + net responsibility transfers − manual receipts − portal simulations − payer simulations = closing**.

Transfers between responsibility buckets net to zero across the account. Original and reversal amounts appear on their recording days; a correction-only day can have a negative receipt subtotal. Signed allocation movements are disclosed separately as noncash redistribution. Daily differences and the cutoff account equation must be zero. The reconciliation retains opening history before the selected interval, shows zero-activity days and exports every selected clinic day. The on-screen daily list paginates independently at 20 days.

## Aging and collection exceptions

Aging reuses existing collections calculations. Positive responsibility lots age from their recorded clinic dates; line-specific reductions are applied first, then other reductions and patient allocations reduce FIFO. Responsibility transferred to the patient starts a new recorded responsibility lot. Reversal pairs cancel only when both sides have been recorded by the cutoff. Patient and insurance bucket totals must match their respective cutoff balances.

Collection controls are reconstructed from immutable TASK_CREATED/TASK_UPDATED events. Current mutable task status does not erase a hold that existed at an earlier cutoff. The latest recorded version determines kind, status, due date, installment and effective terms. Active disputes/arrangements remain visible even if the balance later reaches zero, so unresolved operational controls are not hidden. Active patient/insurance follow-up work is considered overdue when due before the cutoff clinic date.

Collection guidance is calculated separately for each patient. A dispute holds the patient's invoice balance; arrangements defer amounts under existing installment/effective-term rules. Available credit offsets eligible amounts within that patient's account. One patient's credit cannot reduce another patient's requested payment. Held, deferred, eligible, requested and credit-offset subtotals are separate from total patient/insurance balances. Historical task versions and numeric terms are retained in financial evidence; private task notes and clinical content are omitted.

## Saved evidence, exports and access

New snapshots use report format **2**. Definitions, values, breakdowns, daily reconciliations, source IDs/correction links, cutoff labels, numeric collection terms and origin labels are frozen. Format-1 reports remain readable, and their summary/source CSV column contracts remain unchanged. An unchanged saved snapshot exports identical bytes after later ledger, allocation or control changes; generate a new snapshot to evaluate newer data or a later cutoff.

Four CSV exports are available on financial snapshots:

- **Summary:** selected definitions, values/units, decimal amounts, date rules and source fingerprints.
- **Sources:** contributing rows per selected measure, including correction and origin fields. Contributions reconcile to each result.
- **Cutoff financial evidence:** all retained ledger, allocation and collection-event evidence used for balances/opening history and controls. Record type distinguishes signed ledger effects from noncash allocations and task history. Sum ENTRY amounts for net ledger balance; do not sum allocations as additional receipts. Task-event amount cells remain blank where no monetary movement applies, while installment/term fields retain applicable control data.
- **Daily reconciliation:** the complete clinic-day series, integer cents, opening/change/closing categories and settlement availability.

Exports retain practice, report, capture/operator, clinic timezone and date boundaries, and SYNTHETIC_LOCAL mode. User text is quoted and formula-safe; internally generated negative decimal amounts remain numeric decimal fields. Exports are audited and private/no-store. Source and daily/history UI pagination does not truncate downloads.

Financial measures require the existing billing permission in addition to Reports access. Technicians do not receive financial pickers/results/exports. Ownership, current membership, lost-role handling, portal denial and cross-practice isolation apply to both new export kinds. Financial scopes are explicitly practice-wide: invoices can contain multiple providers and account credit lacks a consistent provider/location assignment. Unsupported filters are rejected rather than allocating credit arbitrarily.

## Limits, implementation and next work

Financial generation accepts up to 5,000 combined ledger, allocation and collection-history records before the cutoff. This protects the current in-memory prototype calculation; narrowing the start date does not reduce required opening history. Oversized history is rejected without a partial snapshot and requires a larger-source adapter before real-scale use. Other metrics retain their 5,000-row limit. A report can now contain up to 16 measures; the twenty-ninth additive migration only relaxes that immutable report-selection constraint, preserving existing snapshots and source records.

Financial definitions are in `src/lib/reporting/financial-definitions.ts`, adapters/reconstruction are in `financial.ts`, and the shared service retains snapshot/access/export handling. This phase reads existing sources and creates report/audit records; it does not issue invoices, alter allocations, collect/refund money, submit claims, send messages or close accounting periods. Tests use clearly labeled, isolated synthetic fixtures, including actual billing-service integration.

[10C inventory and staff operations reporting](operations-reporting.md) is also implemented. [11A accounting foundation](accounting.md) is implemented; [11B reconciliation](reconciliation.md) is also implemented; next is **11C period close and accounting exports**; dependent quality measures remain 10D. Account mappings/journals are delivered in 11A; manual statement reconciliation is delivered in 11B; approved attendance/timekeeping stays in 8.2. Live services, physical devices and controlled pilots remain later.
