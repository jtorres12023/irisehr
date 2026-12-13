# Order review and patient follow-through — Phase 14B

Status: Complete for the synthetic manual workflow. Open **Results & follow-through** in the clinical sidebar or Work queues, or use the inbox link from a patient's orders. This extends [14A orders and manual results](clinical-orders.md).

## Review inbox

The inbox defaults to outstanding work across the team. Filter by owner (team, mine or unassigned/inactive), workflow stage, overdue status, full patient name/MRN or test name/code. It has complete filtered counts and 25-row pagination. Urgent orders sort first, followed by overdue and earliest due work. Priority labels do not dispatch alerts.

Stages are **Awaiting results**, **Needs clinician review**, **Patient / clinical follow-through**, **Follow-through complete**, **Closed with exception**, and **Cancelled**. Completed/exception/cancelled history remains available through the stage filters. Original order receipt status remains separate from these derived stages.

Each order initially uses its ordering clinician as the follow-through owner and its original expected-result date, when supplied. Clinical staff can explicitly reassign ownership and set a follow-through date with an attributed note/reason. Only active clinical staff in the same practice are selectable. An inactive/revoked owner becomes unassigned in the inbox without rewriting the historical assignment.

Overdue means an outstanding due date is earlier than today's date in the clinic timezone. An incomplete linked task's earlier due date also contributes. Missing dates remain missing, not inferred clinical intervals. Follow-through ownership and existing task ownership remain separate; reassign tasks in their own workspace.

## Clinician acknowledgment

Only optometrists acknowledge current results. Review all current receipts and linked documents, document interpretation/plan, explicitly indicate whether all expected results are present, choose whether patient communication is required, and select an owner/due date. A decision that communication is not required needs an explanation. Outstanding results or communication require an explicit date.

Acknowledgment is bound to the exact current, nonvoided result IDs, receipt revision and document metadata/hash/status. It is recorded separately from the original order and result rows. Current linked clinical documents must remain clean and match their original result evidence; their bytes are integrity-checked again at acknowledgment. More results expected keeps the order awaiting results even when the available receipts have been acknowledged.

New or corrected receipts invalidate the earlier acknowledgment. It remains historical, along with any earlier communication. A changed/unavailable document also prevents that earlier evidence from counting as current. Staff must review the current evidence again; old contacts do not satisfy a new acknowledgment.

A clinician may explicitly create a clinical follow-up task in the same transaction as the acknowledgment. Creation requires a title, due date and the selected owner; the original order's exam context is retained. Nothing creates a task merely from receiving a result or entering a date. Later acknowledgments retain the existing task link and reviewed version. Review failures roll back task/event/audit insertion together.

Task completion is independent of patient communication. A linked open, in-progress, cancelled or missing task keeps follow-through outstanding until resolved through the task workflow or an explained clinician exception. Closing the order through an exception does not silently close that task.

## Actual communication versus attempts

Optometrists and technicians can record manual contact evidence against the current acknowledgment once all expected results are included and communication is required. Record the actual method, outcome, staff-reported occurrence time, recipient/representative where applicable, and summary. The form labels its time input **UTC**; the recorded event time remains separately attributed. Future times are rejected.

**Reviewed results communicated** requires an identified recipient and explicit confirmation that the reviewed results were communicated. **No answer**, **message left**, **patient declined**, and **no usable contact information** do not complete communication: each needs another due date. An active follow-through owner is required. Once communication is confirmed, another attempt is blocked until explicit reopening or correction, even when a clinical task remains open.

These are records of actions that already occurred. This phase sends no email, text, letter, portal notice or phone call, and a channel selection is not transport/delivery evidence from an external service.

## Corrections, exceptions and reopening

Under **Corrections and exceptions**, clinicians can close unresolved work with an explained missing-results, unreachable-patient, declined or other exception. This does not invent results, acknowledgment, communication or task completion. Explicit reopening requires another clinician review. A new receipt also invalidates an older exception and returns the order to current review.

Clinicians can mark contact evidence entered in error in the history. The original recipient/outcome/summary remains retained and visibly marked. Voided communication no longer satisfies follow-through; earlier valid contacts, if any, remain evidence. Existing 14A cancellation is terminal and retains all order/result/follow-through history.

## Access, attribution and export

Actual active clinical membership is required for reads and staff actions. Acknowledgment, exceptions, reopening and contact corrections are optometrist-only; front desk, administrative-only and portal sessions cannot access clinical result details. Tenant and patient/order/review/task relationships are checked again at the database boundary.

Patient locks serialize order receipts, follow-through and linked task mutations. Reviews use order/follow-through versions and source fingerprints including current task/owner evidence. Competing edits fail with draft contents retained. Unchanged actor-scoped retries return the original result; changed retry contents are rejected.

Immutable follow-through events retain source evidence, clinician decisions, contact details, ownership, reasons and attribution. Additive migrations **63–64** provide tenant/role policies, source/version/task guards and explicit decision/contact rules without resetting existing records. Original orders, signed exams/PDFs, result text and prescription/billing/inventory evidence remain intact.

Acknowledgments appear as **reviews** in patient Activity; assignment, contact, exception, reopening and correction appear as changes. Inbox reads create practice access audits; viewing orders does not advance the latest clinical-change stamp. Record schema 7's existing `clinicalOrders` schema 1 gains `followThrough`, `followTasks` and `followThroughState`: immutable events, captured linked tasks and derived stage/owner/due/review/contact evidence from the same repeatable-read patient/encounter/document capture.

The inbox rejects oversized evidence rather than returning partial counts: 2,000 practice orders, 10,000 order events/results/follow-through events and 1,000 active clinical owners. A selected order supports 1,000 follow-through events, reserving the last mutation slot for a clinician exception; patient exports support 5,000 follow-through events. Larger practices need a later database paging/scaling pass. Prior 14A selector/history limits still apply.

See [verification](verification.md). [14C referrals and outside records](referrals-outside-records.md) is complete. Next: **15A intake and reconciliation**. External transport, live integrations, physical-device validation and controlled pilots retain their later roadmap positions.
