# Phase 16.1D — Longitudinal fictional clinical stories

Implemented December 3, 2026. This extends the isolated Meadow Vision practice in `iris_demo`. The original presentation database and its signed records remain preserved. Open [the demo](http://localhost:3002) using the [existing demo accounts](demo-practice-foundation.md).

The sample day stays frozen at **December 2, 2026**. The application clock is real. These are automatically authored fictional software examples, **not human-reviewed clinical records or treatment recommendations**. The chart, exam, print view and preserved exam PDFs state that provenance explicitly.

| Examples              | Scope                                                                                                                                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Longitudinal roster   | All 80 Meadow patients; six history sections each, including explicit unknowns and patient-reported information                                                                                                      |
| Exams                 | 169 signed historical examples and seven unfinished drafts; Nora has incomplete intake and no invented examination measurements                                                                                      |
| Featured stories      | Spectacle changes, spherical and toric contact fitting, reported diabetes history, pressure monitoring, dry-eye symptoms, cataract referral, pediatric history, reported prior surgery, recall source and new intake |
| Signed clarifications | Two retained addenda, clarifying unconfirmed lubricant details and the unknown exact operative date                                                                                                                  |
| Prescriptions         | Four spectacle prescriptions and two finalized contact-lens prescriptions, retaining source evidence; actual issuance dates, no fabricated historical release                                                        |
| Contact lenses        | Three episodes, six eye-specific trials and dispenses; two finalized examples and Ava awaiting follow-up. Product parameters match the verified catalog subset                                                       |
| Longitudinal records  | Eleven featured problems and care plans, reported medication entries for two patients and medication reconciliation evidence                                                                                         |
| Orders and referrals  | Two monitoring orders and one referral order; one manually authored result awaiting review and one open ophthalmology referral                                                                                       |

Supporting patients have varied symptoms, histories and measurements. Missing outside records, uncertain family history, unknown medication strengths/doses and incomplete intake stay visible. The prior-surgery year is a patient report; an exact day or implant record is not invented. Diagnosis codes, dosing instructions and live device measurements are not fabricated.

## Chronology and evidence

`Encounter.clinicalOn` records the fictional visit day independently of actual `createdAt`, `signedAt`, revision and audit timestamps. It and the import metadata are immutable. Only owner import tooling can insert fictional provenance. Existing encounters retain their original date behavior. Visit lists, prior-exam selection, measurement timelines/exports, fitting/order visit selections, signed charts and future visit-summary publication use the clinical day where available. Original creation/signature timestamps remain available as evidence.

The importer uses native history, exam/save/sign, prescription, fitting/finalization, problem, medication, care-plan, order/result and referral services inside one transaction. Native permission, version and evidence checks remain active. Order evidence is checked after its complete creation operation before a later result advances the same order. A failed import rolls back its charts, PDFs and ownership claims together.

The 80 foundation patient records and seven appointments advance through immutable `DemoRecordAdvance` checkpoints. Original B ownership claims stay intact. Checks and B replay follow the exact fingerprint chain; a later staff edit blocks replay and is preserved. Existing clinical rows are compared before/after and never automatically adopted. New clinical rows receive exact primary-key claims, including the activity-link table's `eventId` key. The loaded D dataset is `clinical-95553a8003c7a6505d265ff5d49b`: 7,846 new claims and 87 advancement checkpoints; all 13,543 B/C/D claims reconcile.

## Commands

```sh
npm run demo:clinical                # read-only preview and private receipt
npm run demo:clinical -- --apply      # atomic additive import into marked iris_demo
npm run demo:check                   # original + advanced + newly claimed rows
npm run demo:load -- --apply          # B replay preserves clinical advancement
npm run demo:catalog -- --apply       # C replay creates nothing
```

There is no destructive refresh or automatic repair of changed/missing rows. A different authored version requires review; changing the artifact does not authorize replacing existing patient histories.

## D boundaries and the E extension

**[16.1E is now complete](demo-connected-operations.md):** connected fulfillment, billing/insurance/accounting, time records, intake/portal/consent/messages, recalls and reconciled report examples. The D loader itself does not post trial inventory consumption, publish to the portal, assert paper prescription release, deliver referrals, send messages, create live instrument results or mark files as scanned/verified. Fitting dispense records describe the clinical examples; warehouse movements are a separate workflow for E. Nora has no fabricated self-pay checkout. The E documentation describes the later fictional handout, publication, fulfillment and operational events.

The source-database preservation comparison covers all 171 pre-existing domain/metadata tables other than migration history. It normalizes only the two new nullable Encounter columns; no pre-existing row values changed. Private receipts and verification evidence stay under `.local/demo/`.
