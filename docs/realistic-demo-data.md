# Phase 16.1 — Realistic practice data and placeholder cleanup

Planning added December 2, 2026, at the user's request. This interrupts feature expansion after completed 16A and before 16B. **16.1A–16.1F are complete; next is 16B availability and patient requests.** See [sample workflows, acceptance and maintenance](demo-acceptance.md). See the [loaded optical catalog, provenance and safeguards](demo-optical-catalog.md). The original presentation database remains intact; the curated practice, staff, patient roster and calendar are loaded into `iris_demo`. See [B implementation, demo preview and accounts](demo-practice-foundation.md). See [implemented foundation and commands](demo-data-foundation.md) and [surface audit](demo-surface-audit.md).

Execution order: **16A complete → 16.1A–16.1F → 16B → 16C**. Existing phase numbers, dependent/proxy deferral and later readiness/device/live-integration/pilot work remain unchanged.

## Outcome and scope

Make the app feel like a coherent working optometry practice. Names, appointments, charts, prescriptions, stock, orders, transactions and reports should tell consistent stories across screens. Replace generic demonstration values with deliberately authored fictional records and verified real product names. Keep a clear application-level synthetic/demo indicator; remove repetitive “synthetic patient”, “test result” and “example item” wording from ordinary patient/product content where it adds no useful provenance.

This is a dataset and presentation pass. It does not activate live delivery, payment/payer connections, physical instruments, dependent portals or new clinical workflows. Real product identities do not make stock, prices, suppliers, transactions or patients real.

Initial working size, adjustable during 16.1A:

| Dataset              | Target                                                                                                                       |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Primary practice     | Meadow Vision, two fictional Boise/Meridian locations                                                                        |
| Secondary tenant     | Small Riverbend Eye Care dataset for meaningful tenant switching/isolation                                                   |
| Staff                | 10 named people, including 2 optometrists, with actual existing role boundaries                                              |
| Patients             | 80 fictional patients, including 12 featured longitudinal stories and 68 supporting profiles                                 |
| Clinical history     | Up to 24 months for featured cases; roughly 120–180 encounters overall, subject to supported historical loaders              |
| Operational history  | About 6 months of coherent activity, with a 90-day calendar/operations focus                                                 |
| Current clinic day   | About 18–24 appointments across two providers, plus believable open blocks, breaks and exceptions                            |
| Contact lens catalog | Approximately 12 verified families, with a curated 80–120 supported stock/trial variants rather than every power combination |
| Frame catalog        | Approximately 30 verified models and 60 size/color stock variants                                                            |
| Other inventory      | Approximately 15–20 accessories/consumables, with coherent stock units                                                       |
| Reports              | 8–10 useful saved examples generated from actual seeded source activity                                                      |

Avoid filling every surface with exceptions. Most records should follow ordinary workflows, with a smaller intentional set of overdue, incomplete, returned, declined, canceled or corrected cases. Preserve genuine “unknown”, “not assessed” and missing states rather than turning every result normal or every account zero.

## Current findings

- `prisma/seed.ts` provides seven primary patients and three staff accounts, with mostly repeated history, a small current-day schedule and limited clinical examples. Its upserts intentionally preserve existing records, so rerunning it does not clean previous submitted fixtures or fill newer modules.
- The preserved original database contains 220 practices and 1,013 patients, including legacy seed and submitted fixtures. Ownership is unverified, so all original domain records remain preserved. Its baseline archive and attachments were captured and a temporary restore matched all 170 original table fingerprints.
- Browser tests previously reused port 3000. In 16.1A they moved to `iris_e2e`, port 3001 and separate document/build folders, with environment guards and run attestation. Database tests continue using `iris_test`. `iris_demo` now contains the B practice/staff/calendar pack: 80 primary patients, four separate secondary-tenant patients, 10 staff, 190 appointments and two published staffing weeks.
- Posted financial records, signed exams, prescription corrections, source snapshots and audit rows are deliberately immutable. Cleanup cannot safely mean editing their labels in place or deleting arbitrary records whose names contain “Synthetic”.
- The existing inventory model already supports manufacturer, model, variant and internal SKU, with stock, receipts, lots and movement history. Real product catalogs can use this foundation; verified variant attributes need a consistent data dictionary first.
- Reports are source-backed, versioned and creator-scoped. A convincing report requires believable source activity and the appropriate demo account; inserting attractive totals or another user's report snapshot would be misleading.

- C loaded 180 optical/supply items (102 contact lens variants, 60 frames across 30 models, 18 supplies), 360 stock positions and receipt-backed purchasing with fictional costs/retail. All C and B ownership fingerprints reconcile. Patient-specific optical reservations and fulfillment depend on D/E rather than fabricated prescriptions.

## Delivery subphases

| Subphase                                                               | Scope                                                                                                                                                                                     | Complete when                                                                                                                                       |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **16.1A — Audit, environment separation and seed contract (complete)** | Inventory fixture ownership and all affected surfaces; preserve a baseline; separate presentation data from automated tests; define deterministic manifest, chronology and snapshot modes | A future browser run cannot pollute the presentation database; a preview explains exactly which environment/owned records a load or refresh affects |
| **16.1B — Practice, staff and calendar foundation (complete)**         | Two locations, named staff, duties, provider hours, coverage, shifts, sensible appointment reasons and the base patient roster                                                            | Overview, Schedule, Patients, Staff and account switching describe the same practice day with correct permissions and visible openings              |
| **16.1C — Verified optical catalog and stock (complete)**              | Real contact lens/frame identities and supported variants; internal SKU conventions; fictional costs/prices, purchases, receipts, trial stock and replenishment states                    | Catalog, inventory, receiving, optical selection and stock reports agree on products, units and quantities                                          |
| **16.1D — Patient histories, exams and prescriptions (complete)**      | Distinct longitudinal histories, encounters, signed records/addenda, manual measurements, refraction, fitting trials, final prescriptions, care plans and selected results/referrals      | Featured patients have plausible, internally consistent timelines and clear current versus historical evidence without repeated boilerplate         |
| **16.1E — Connected operational and reporting stories (complete)**     | Fulfillment, insurance/billing/accounting, actual stock movements, staffing/time records, tasks, intake, portal consent/messages and recalls; save reports through their real workflows   | Reports reconcile to their source records and each visible queue has deliberate, explainable work rather than disconnected placeholders             |
| **16.1F — Every-surface review and sustainable refresh (complete)**    | Inventory remaining placeholder copy, PDFs/exports and empty states; inspect role-based desktop/mobile journeys; document refresh/reset and demo walkthroughs                             | A repeatable clean demo survives normal testing, dates do not become stale silently, and the walkthrough works across all implemented surfaces      |

The phase can be delivered incrementally: B makes the workday feel populated, C makes optical/inventory credible, D makes patient charts useful, and E makes operational dashboards/reporting meaningful. F verifies that the same stories remain consistent everywhere.

## 16.1A implementation contract

### Isolate before cleaning

Prefer a **new presentation database** with a curated, versioned practice pack while retaining the current development database as a recoverable baseline. Decide the exact database/configuration names during A; do not silently repoint a running app or reset its database as part of planning.

Browser tests should use an explicitly separate database and app origin/port, such as `iris_e2e` and port 3001. Propagate those settings to the test server, fixture subprocesses and workers; keep origin checks intact. Ensure the runner cannot silently reuse the presentation server. Keep the existing isolated integration-test database behavior. Test fixtures may retain intentionally obvious names and negative cases in their own environment.

Use an ownership manifest with stable IDs, seed-pack version, scenario key, dependencies, source references and loaded record IDs. Audit current records into curated seed-owned, automated-test-owned and user-created/unknown groups. Unknown/manual records are preserved. The first usable deliverable is a dry-run inventory and environment separation, not a blanket delete.

### Determinism, dates and integrity

- Define a frozen snapshot mode for reproducible screenshots/verification and an explicit fresh-clinic-day mode for normal review. Use a deliberate anchor date and clinic timezone.
- Generate fictional chronology at record creation. Separate scenario/effective dates from actual load/audit timestamps. Do not globally alter the app/security clock or silently move existing signed, posted or closed records forward in time.
- Audit each domain's supported loading path. Use normal services for workflow events; historical fixtures that need special handling require a scoped synthetic-only loader with importer provenance and dedicated integrity checks. Never disable immutability/RLS just to make the seed succeed or claim a real person performed historical work.
- Loading the same pack twice must not duplicate appointments, stock openings, payments, journal entries, tasks or messages, and must not overwrite user edits. A refreshed chronology should create an explicitly new owned snapshot/environment when historical records cannot be safely updated.
- Keep existing test-account aliases where useful, reserved `.test` email addresses and fictional phone/contact endpoints. Do not import actual patients, clinicians' identifiers, insurance members, bank details or contact lists.
- Define planned prepare/load/check/refresh commands and failure recovery in A; document them as runnable only after implementation. Derive new snapshots from a manifest, not an untracked collection of one-off scripts.

## Proposed staff cast

These are fictional display identities. Existing aliases can remain compatible with the development login flow; duties and titles must not grant new permissions.

| Person          | Practice responsibility                                  | Existing authority to use                                                  |
| --------------- | -------------------------------------------------------- | -------------------------------------------------------------------------- |
| Dr. Alex Morgan | Lead optometrist, regular Boise clinic                   | Optometrist; retain current administrative membership where configured     |
| Dr. Priya Shah  | Second optometrist, Meridian and rotating Boise sessions | Optometrist                                                                |
| Jamie Lee       | Lead technician and pretesting                           | Technician                                                                 |
| Elena Vasquez   | Technician and contact lens instruction                  | Technician                                                                 |
| Taylor Reed     | Reception and new-patient scheduling                     | Front desk                                                                 |
| Marcus Chen     | Reception, recalls and waitlist calls                    | Front desk                                                                 |
| Rachel Bennett  | Optician, frame selections and order handoff             | Appropriate existing operational role; no clinical signing authority       |
| Melissa Grant   | Practice manager, inventory approval and accounting      | Administrative-only account to demonstrate clinical separation             |
| Owen Price      | Billing, benefit verification and receivables follow-up  | Existing billing-capable operational role                                  |
| Samira Patel    | Optical support and part-time coverage                   | Existing profile/operational or clock-only access as explicitly configured |

Populate normal coverage, a lunch/break handoff, one leave example and a manageable timekeeping exception. Keep published shifts, actual punches, reviewed hours and payroll-ready exports distinct. Never create completed attendance simply because a shift is on the schedule.

## Proposed featured patient stories

Retain familiar names from the current seed for continuity, with newly authored histories in the curated pack. All dates and clinical content are fictional. These describe software scenarios, not treatment recommendations.

| Patient        | Fictional DOB | Main story and cross-surface use                                                                                                                                   |
| -------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Emma Wilson    | 1988-04-12    | Returning spectacle wearer: prior annual exam, current refraction change, signed prescription, frame/lens quote and order ready for pickup                         |
| James Carter   | 1972-09-23    | Contact lens wearer with near-vision concerns: prior lenses, documented fitting trials, reassessment and separately finalized prescription                         |
| Sophia Chen    | 1995-02-17    | Daily toric contact wearer: recorded ocular history, verified product parameters, renewal visit and a consistent reorder/stock story                               |
| Oliver Brooks  | 1965-11-05    | Diabetes-related eye review: reported systemic history/medications, dated exam evidence and selected follow-up/results correspondence                              |
| Ava Patel      | 2001-06-30    | New contact lens wearer: baseline examination, trial dispensing, instruction, follow-up and explicit finalization rather than an automatically issued prescription |
| Lucas Rivera   | 1980-08-14    | Monitoring case: several manually entered measurement visits, clinician-reviewed results, longitudinal comparisons and a dated care plan                           |
| Mia Anderson   | 1990-12-03    | Dryness/symptom follow-up: distinct patient-reported history, clinical documentation and an adult non-urgent portal conversation                                   |
| Grace Thompson | 1954-02-08    | Cataract referral: signed visit, explicit referral packet, recorded manual dispatch, received outside record and reviewed follow-through                           |
| Liam Parker    | 2014-09-08    | Pediatric examination and spectacle order with recorded guardian contact; no dependent/proxy portal access is implied                                              |
| Robert Ellis   | 1958-02-10    | Returning patient with prior ocular procedure/outside records, dated history and a routine follow-up appointment                                                   |
| Benjamin Ortiz | 1986-07-21    | Missed/rescheduled follow-up, a clinician-approved recall, recorded phone attempts and a waitlist request filled by an earlier opening                             |
| Nora Bennett   | 1993-11-16    | New patient: registration/duplicate review, incomplete intake and verification steps, upcoming visit and ordinary self-pay checkout                                |

The remaining supporting patients should vary in age, visit type, communication preferences, insurance/self-pay status and record completeness. Include a few similar names to make patient matching meaningful. Keep the small secondary-tenant example separate from the main practice population and reports.

For featured charts, aim for two to four relevant visits across time, plus current work only where the story calls for it. Distinguish no known allergies, reported allergy, unknown and not reviewed; medications should have meaningful status/source/date rather than the same narrative for everyone. Reconcile diagnoses, laterality, measurements, cylinder conventions, prescriptions, lens variants, fitting state and appointment dates. Clinically significant example content needs a plausibility review; filling a screen does not establish clinical acceptance for live care.

## Real optical products, fictional inventory

Use US manufacturer references as the starting point. Record source URL, checked date, market, manufacturer, family/model, exact supported variant and packaging. A product family is not a stock item: stock variants must identify the supported power/size/color/pack and unit. Keep trial lenses, retail boxes, frames and accessories distinct; do not generate every mathematically possible power/axis/add combination.

Initial verified candidate families, checked December 2, 2026:

| Manufacturer             | Candidate catalog families                             | Primary reference                                                                                                       |
| ------------------------ | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Johnson & Johnson Vision | ACUVUE OASYS 1-Day with HydraLuxe                      | [Manufacturer product page](https://www.jnjvisionpro.com/en-us/products/acuvue-oasys-1-day-hydraluxe/)                  |
| Alcon                    | DAILIES TOTAL1, PRECISION1, TOTAL30                    | [US professional contact lens catalog](https://www.myalcon.com/professional/contact-lenses/)                            |
| CooperVision             | MyDay, clariti 1 day, Biofinity families               | [Manufacturer product catalog](https://coopervision.com/contact-lenses)                                                 |
| Bausch + Lomb            | INFUSE One-Day, Biotrue ONEday, ULTRA Monthly families | [US professional catalog/FAQ](https://ecp.bauschcontactlenses.com/faqs/)                                                |
| Ray-Ban                  | Clubmaster Optics, RX5154/model variants               | [Manufacturer model page](https://www.ray-ban.com/usa/eyeglasses/RX5154clubmaster%2Boptics-dark%2Bhavana/8053672195781) |
| Oakley                   | Airdrop, OX8046/model variants                         | [Manufacturer model page](https://www.oakley.com/en-us/product/W0OX8046?variant=888392602596)                           |

Expand to approximately 12 contact lens families and 30 frame models during C after verifying additional current manufacturer references. The table is a starting catalog, not a claim that every family variant is already verified or implemented. Verify base curve, diameter, power/toric/add availability, package counts and frame size/color codes per actual selected variant. Do not invent manufacturer UPCs, UDIs, catalog codes or frame model numbers. Internal demo SKUs, lots and barcodes must be clearly internal.

Costs, retail prices, lead times, supplier accounts and quantities are **fictional practice assumptions**, distinct from verified product attributes. Include healthy stock, low stock, a pending receipt, retail versus trial stock, a transfer, a counted difference, reserved optical stock and a completed order/return. Generate balances from proper opening/receipt/movement/hold records rather than setting quantity fields directly. Product references do not imply an active vendor account, purchasing connection or affiliation. Product photography requires a usable license; images are optional for this phase.

## Connected reports and operational scenarios

Derive reports from the seeded source records using implemented definitions and each role's actual access. Proposed saved examples:

1. Today's/this week's schedule operations with attended, canceled, missed and open time kept distinct.
2. Current unsigned-chart and operational follow-up workload.
3. Staff coverage versus planned demand, with actual time/approved time examples in the appropriate timekeeping views.
4. Recent patient receipts, charges, adjustments and ledger activity.
5. Patient responsibility aging with ordinary current balances and a small overdue cohort.
6. Inventory movements, low-stock/replenishment and open purchasing work.
7. Stock valuation/accounting evidence from the actual seeded costs and postings.
8. A selected prior-period reconciliation/close snapshot with preserved source relationships.

Use available report presets and specialized report/export pages; do not fabricate metrics the reporting dictionary still marks unavailable. Save creator-scoped reports under the demo account that should actually see them. Attach readable report titles, date scopes and documented expected controls. Counts, stock units, balances, journal totals and saved captures must reconcile exactly.

Populate a small number of coherent insurance/eligibility/claim/remittance simulator stories, ordinary invoices/receipts, unapplied credit, a correction/refund and a payment arrangement. Real carrier display names, if used, must not imply real eligibility responses or accurate current plan benefits. Keep all account/member references and money movement fictional and existing simulation labels intact.

Use the same patient stories for optical fulfillment, tasks, orders/results, referrals, adult intake, versioned consent, released documents, non-urgent conversations and recall/contact history. Do not fill unsupported future features with fake successes. Published clinical copies and replies require explicit authorship/publication; receipt, review, contact, delivery and confirmation remain separate events.

## Surface review checklist

16.1A inventories these; F walks each as the appropriate role:

- Overview, patient search/directory, duplicate matches and patient context summaries.
- Schedule day/week/month/quarter/year, availability, appointment details and revision history.
- Clinical/operational work queues, readiness, handoff and checkout.
- Staff directory, shifts, coverage, time clock, pay categories, timesheets and exports.
- History/details, allergies, problems, medications/care, measurements, exam drafts, signed PDFs and addenda.
- Contact lens fitting/finalization, prescription states/release, optical quotes/orders and fulfillment.
- Inventory catalog, stock locations/lots, purchases/receipts, counts, transfers, replenishment and valuation.
- Insurance, eligibility, billing, claims, remittances, balances, collections and statements.
- Reports, accounting mappings/postings, reconciliation/close and original exports.
- Test orders, results, referrals, follow-through and original record packets.
- Adult intake, consent, released documents, clinical conversations and patient-facing PDFs.
- Recalls, contact history, waitlists and cancellation-fill suggestions.
- Practice settings, catalogs, forms, users, audit attribution, tenant switching and intentionally empty/unavailable states.

Remove irrelevant placeholder content, not meaningful simulation/error/unknown indicators. A realistic case may legitimately be incomplete. Avoid claiming seeded submissions were entered by real humans; keep importer/fixture provenance available through audit/details without repeating internal fixture names throughout the workflow.

## Acceptance and validation

- All featured stories have a walkthrough and traceable cross-surface record relationships.
- No automated fixture practices, placeholder patient names or test report titles appear in the default presentation environment after a normal browser test run.
- Product attributes are sourced; all fabricated operational values are identified as demo assumptions in the manifest.
- Repeated load/check is idempotent; failed loads can resume or discard only their owned snapshot without altering user-created or immutable original records.
- Native invariants and role/tenant isolation remain intact. A full reset is never hidden inside a normal app startup or test command.
- Future work stays future, historical sources remain historical, and “refresh today” does not move posted or signed records.
- Reports reconcile to their actual source population and creator access; no unsupported measure is represented as a fabricated zero.
- Use focused manifest/data-integrity checks and representative browser walkthroughs for each slice. Do one broad all-surface acceptance review at F; do not run the full regression automatically after every data slice.

**16.1D is complete:** see [clinical stories, chronology and evidence](demo-clinical-stories.md). [16.1E connected operations](demo-connected-operations.md) is also complete. [16.1F sample workflows, acceptance and maintenance](demo-acceptance.md) is complete. **Next delivery: 16B.** 16B remains the next feature-expansion phase after this data-quality round. 16.1A added migration 78 and isolated prepared/test databases without resetting the original database, switching the running app or changing existing clinical/financial records. B/C/D/E loading, ownership checks and replay safeguards are implemented. Destructive refresh remains unavailable; F adds date-aware walkthroughs, verified demo checkpoints and sustainable maintenance documentation.
