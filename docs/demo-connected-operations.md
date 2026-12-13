# Phase 16.1E — Connected fictional operations and reports

Implemented December 3, 2026. This extends B/C/D in the isolated `iris_demo` database at **http://localhost:3002**. Use the [existing staff accounts](demo-practice-foundation.md). The original application/database stays separate. The practice calendar remains frozen at December 2, 2026; posting, review, signing and audit clocks remain real.

## Connected examples

| Surface                | Authored workflow                                                                                                                                                                                                                                                      |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Patient billing        | Eleven office-review invoices tied to D's signed clinical sources; self-pay and insurance-pending responsibility, partial/full receipts, unapplied credit, a goodwill adjustment, a duplicate-receipt correction, a payment arrangement and two saved paper statements |
| Optical fulfillment    | Emma's delivered frame/lenses; James's OD Biofinity retail pack ready; Sophia's OD MyDay toric pack ordered; Robert's returned frame/lenses with exact stock restoration; Liam's unissued frame/lens quote                                                             |
| Stock                  | Receipt-backed whole frames and sealed packs; separate, explicit whole-pack trial use for James/Ava. No fractional pack conversion or invented MyDay toric trial stock                                                                                                 |
| Insurance              | Four fictional policies, four local eligibility outcomes, two accepted claim simulations, a rejected claim and an uncertain transmission; a settled simulated remittance and a separate denied remittance awaiting follow-up                                           |
| Staff time             | Fourteen missing-shift corrections, employee acknowledgments, independent manager approval and three approved timesheets for November 16–22. Worked hours: Jamie 45, Elena 32, Taylor 40                                                                               |
| Overtime and paid time | Reviewed fixed 168-hour policies; 112 regular and five overtime hours in the saved hours-only export. Separately approved eight-hour PTO, sick and holiday designations in the following week                                                                          |
| Intake and portal      | Three fictional adult access examples; pending Mia/Nora questionnaires; one versioned fictional consent form with accept/decline examples; Emma's explicitly published visit summary; Mia's nonurgent conversation with an authored staff reply                        |
| Recall and schedule    | Benjamin's clinician-released follow-up, recorded local phone-contact example and accepted earlier waitlist opening. Native booking/rescheduling and confirmation evidence remain linked; scheduling completion does not complete clinical care                        |
| Accounting and reports | Native preview-supported ledger/receipt/fulfillment journals, FIFO valuation capture, a prior-period exception snapshot and four reports owned by their actual fictional staff creators                                                                                |

These are **automatically authored fictional records**. Native “reviewed,” identity, acknowledgment, receipt and confirmation fields describe the fictional scenario; they do not assert real human action, clinical acceptance, patient identity verification, real cash movement or actual delivery. The synthetic application indicator, source notes, immutable ownership references and operation reasons preserve that distinction. Contact/clearinghouse results stay locally simulated. No email, text, lab transmission, payer submission, bank connection or external message is sent.

Retail orders use the verified C product subset and exact prescribed OD parameters. The contact orders intentionally contain one OD retail pack, not an assumed bilateral supply. Frame/lens orders have separately priced lab lenses and clearly authored fitting values. Liam's quote remains unissued. Native availability and reservation checks prevent overselling. Returns restore the actual original frame unit; financial corrections retain the original evidence.

Loaded dataset: `operations-54dbf3dd3adc5d0158476de51b23`. The pack created **2,130 new ownership claims** and **19 immutable advancement checkpoints**. All **15,673** B/C/D/E claims reconcile; all four loaders replay without new records. The pack posts **39 balanced journals**, saves four creator-owned reports and one hours-only export, and keeps the original 169 signed exams and PDFs unchanged.

## Dates and controls

Office invoice service dates use `Encounter.clinicalOn` when present. Charges and receipts retain their actual posting timestamps. Consequently, **the new receivables are in the current aging bucket**. No old posting dates or overdue balances are fabricated to decorate aging reports. The payment correction is a ledger correction, not a refund claim or evidence of cash returned. Net patient receipts reconcile to **$590.00**; the 39 journals have matching debit/credit totals of **$73,300.50**. Stock history now contains **731 movements**.

The saved payroll artifact covers November 16–22 only. The following week's approved PTO/sick/holiday entries remain separate; they are not silently included in that export. The export contains exact hours/categories and approved source relationships, not wage rates, payroll amounts or a payroll-vendor delivery. Staff coverage is distinct from recorded/approved time.

Benjamin's opening must be on or after the clinician's follow-up date, even if an earlier calendar slot is free. The sample creates a later future appointment, records the waiting-list request and moves that appointment to a valid earlier opening. For the frozen pack, the appointment moves from March 16 to **March 2, 2027 at 9:00 a.m. Boise time**. No notification is requested. The completed scheduling task and closed recall handoff retain the pending clinical plan.

Only journals with a clean native preview are posted. Unsupported/unposted source effects and unavailable bank controls remain disclosed. FIFO cost evidence comes from C's receipts. The prior-period artifact is an **exception snapshot**, not a closed or bank-reconciled period. There is no fabricated statement, settlement match or forced period close.

## Review by role

- **Reception (`frontdesk@iris.test`)**: Optical orders, patient billing, work queues and Recalls & waitlist. Paper statements are generated locally, with no delivery claim.
- **Billing (`billing@iris.test`)**: invoices/receipts/credits, eligibility, claims/remittances and the saved “Patient receipts and current receivables” report.
- **Manager (`manager@iris.test`)**: “Optical stock activity,” accounting/valuation/period review, approved time and Time reports & exports. Expand “Frozen report & reconciliation” in the saved export.
- **Clinician (`doctor@iris.test`)**: “Clinical workday and unfinished charts,” pending intake, portal documents/consent and Mia's message history.

Saved reports are creator-scoped. A report created by the clinician is not listed as the manager's report. The reporting dictionary still marks some workforce/quality metrics unavailable; these are not populated with invented zeroes. Timekeeping uses its implemented specialized report/export instead.

## Load and preservation

```sh
npm run demo:operations                 # read-only dependency/ownership preview
npm run demo:operations -- --apply       # atomic additive local import
npm run demo:check
npm run demo:load -- --apply             # B replay preserves later native changes
npm run demo:catalog -- --apply          # C replay follows immutable advancements
npm run demo:clinical -- --apply         # D replay preserves original signed evidence
```

The authored artifact is `demo/operations-stories.v1.json`. It includes a fingerprint of the authored workflow source, exact B/C/D dependency identities, fictional-only controls and a version. Source drift is refused. Native services expose transaction helpers so the whole import, its PDFs/exports and ownership metadata commit together. The normal eligibility/submission orchestrators retain their separate preparation/result transaction boundaries; only this local import binds those stages to one transaction.

Before/after row fingerprints cover the selected practice and secondary tenant. Existing rows can advance only through an immutable checkpoint attached to their original claim; unowned existing rows cannot be adopted or overwritten. New rows receive exact primary-key claims. Later staff edits or missing owned evidence block replay. Ordinary authentication sessions/invites remain ephemeral authentication state rather than importer-owned records. No destructive reset/refresh is added.

**16.1F is complete:** see [sample workflows, acceptance and maintenance](demo-acceptance.md). **Next: 16B availability and patient requests**. Readiness, hardware and controlled-pilot work remain later.
