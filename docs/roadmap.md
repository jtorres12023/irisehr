# Iris implementation roadmap

Updated: 2026-12-02.

The next implementation round prioritizes clinical workflow, patient follow-through, and staff efficiency. Phases 1–7 established insurance and billing workflows through a synthetic patient portal. Phases 8–19 prioritize software features that can be built and tested with synthetic data. Phases 20–23 defer production readiness, physical-device validation, live integrations and controlled pilot work. Phases 8A–8C, 8.1A–8.1C, 9A–9D, 10A–10C and 11A–11D are implemented and verified. [8.2A employee time clock](time-clock.md) is also implemented. The remaining phases and subphases are planned.

The application remains a synthetic-data prototype. Dedicated production-readiness work is scheduled for Phase 20, followed by later device/integration validation and a controlled pilot in Phase 23. Existing access controls, source integrity, audit requirements and the synthetic-only restriction remain in force during feature development. This roadmap does not authorize live patient data, external communications, or financial transactions.

## Current priority — realistic demo data

At the user's request, pause feature expansion after completed 16A and deliver **[Phase 16.1 realistic practice data and placeholder cleanup](realistic-demo-data.md)** before 16B. Execution order is **16A → 16.1A–16.1F → 16B → 16C**; established phase numbers and later readiness/device/live-integration/pilot deferrals remain unchanged. The running server and its original records remain available; no database reset is performed.

The new phase covers environment/test-fixture isolation, a coherent practice/staff/calendar, verified real optical products with fictional stock/prices, longitudinal fictional patient stories, source-backed operational reports and an all-surface content pass. **16.1A is complete:** preserved/restored baseline, isolated browser database/server/storage, clean prepared demo database and immutable versioned ownership contract. See [foundation and scope](demo-data-foundation.md) and [surface audit](demo-surface-audit.md). **16.1B is complete:** [practice/staff/calendar pack](demo-practice-foundation.md) loaded into `iris_demo`, with a separate localhost:3002 preview. **16.1C is complete:** [verified optical catalog and stock](demo-optical-catalog.md), source-backed purchasing/receipts, unit-safe movements and fictional retail prices. **16.1D is complete:** [longitudinal clinical stories](demo-clinical-stories.md), including 169 signed historical examples and seven drafts. **16.1E is complete:** [connected operations and reports](demo-connected-operations.md), including native financial/optical workflows, approved hours, portal/recall stories and saved reports. **16.1F is complete:** [role-based sample workflows, content acceptance and verified checkpoints](demo-acceptance.md). Next delivery: **16B availability and patient requests**.

## Current baseline

Implemented foundations include registration and duplicate detection; attributed demographics/history changes; scheduling and availability; encounter editing, signing and addenda; spectacle/contact lens prescription issuance and release evidence; device-neutral refraction imports; protected document storage and exports; role/practice isolation; and billing workflows.

| Completed phase | Scope                                                                                    | Integration boundary                         |
| --------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------- |
| 1               | Insurance records, manual benefit verification, authorizations and preparation queue     | No live payer connection                     |
| 2               | Provider-neutral eligibility requests, response review and retry history                 | Local simulator                              |
| 3               | Catalog, fee schedules, invoices, ledger, received payments, credits and receipts        | No real payment processing                   |
| 4               | Claim preparation, review, acknowledgments, corrections and reconciliation               | Local simulator; no live claims submission   |
| 5               | Reviewed remittance posting, responsibility transfers and reversals                      | Local simulator; no actual ERA import        |
| 6               | Checkout, aging, statements, follow-up, holds, arrangements and notification preferences | No external message delivery                 |
| 7               | Separate patient access, billing documents, sandbox payments, questions and replies      | Billing portal and payments remain synthetic |

Latest full-suite baseline (11B): 436 automated/database tests, 85 browser tests, TypeScript, formatting checks and the production build passed. See [verification history](verification.md). Focused 11C/11D verification is recorded separately in that history; a full regression is not required after each subphase. These baseline results include Phases 8A–8C, 8.1A–8.1C, 9A–9D, 10A–10C and 11A–11B; they do not establish acceptance of the remaining planned phases.

11C focused validation: 18 new period-close tests, 100 affected existing tests and two browser scenarios passed, with TypeScript and production build checks. The full suite was not rerun. See [11C workflow and limits](period-close.md).

11D focused validation: 17 new valuation tests, 103 affected existing checks and two browser scenarios passed, with TypeScript and production build checks. No full regression was run. See [valuation workflow and limits](inventory-valuation.md).

8.2A focused validation: 18 new clock tests, 25 affected existing checks and seven focused browser scenarios passed, with TypeScript and production build checks. No full regression was run. See [personal time clock and boundaries](time-clock.md).

8.2B1 focused validation: 14 new reviewed-timesheet tests, 31 affected existing checks and nine focused browser scenarios passed, with TypeScript and production build checks. No full regression was run. See [corrections and reviewed worked time](reviewed-timesheets.md).

## Implementation sequence

Use the lettered subphases below as delivery units. Each should include its data model, permissions, usable workflow, audit evidence and meaningful acceptance checks. A database-only or UI-only slice does not complete a subphase. Validate changes in proportion to their risk: focused feature checks and affected-module checks first. Reserve full regression for broad changes, unresolved regressions or release acceptance; do not rerun it automatically after every subphase.

The revised priority is: clinical workday (8), staffing/coverage (8.1), inventory control (9), reporting (10), accounting (11), optional timekeeping (8.2), then deeper clinical and patient workflows (12–19). Phases 8A–8C, 8.1A–8.1C, 9A–9D and 10A–10C are complete. [11A accounting foundation](accounting.md) is also complete; [11B reconciliation and exceptions](reconciliation.md) is also complete; [11C period close and accounting exports](period-close.md) is complete; [11D inventory valuation](inventory-valuation.md) is complete; [8.2A employee time clock](time-clock.md) is complete; [8.2B1 reviewed worked time](reviewed-timesheets.md) is complete; [8.2B2 pay categories](pay-time.md) is complete; [8.2B3 weekly overtime](overtime.md) is complete; [8.2C reports and categorized exports](timekeeping-exports.md) is complete; [12A problems and chart summary](patient-problems.md) is complete; [12B medication reconciliation and care plans](medications-care.md) is complete; [12C longitudinal measurements](measurement-trends.md) is complete; 13A prescription correction safeguards is next, with 10D dependent on later clinical sources. Decimal phases preserve the established phase numbers: 8.1 extends the workday, while 8.2 is independently scheduled after the early business features. These software phases require no physical devices, external accounts or controlled pilot.

Phase 20 is dedicated production readiness and is no longer a parallel prerequisite for building the earlier synthetic workflows. Physical hardware validation is Phase 21, live external integration activation is Phase 22, and controlled pilot/cutover work is Phase 23. No early phase depends on owning a device, sending an external message, moving real funds or conducting a live pilot. Software-only import/export and adapter contracts may be prepared earlier using fixtures.

Follow actual dependencies within this order: reporting can expand as sources appear; inventory-linked dispensing follows prescription states; care-plan recalls follow longitudinal charting. Phase numbers changed as documented in the renumbering table below. Each later live integration still needs its own validation in addition to the Phase 20 deployment gate.

## Phase 8 Clinical workday and staff handoffs

Status: Complete for the Phase 8 core (8A–8C). Staff directory, shift planning, provider teams, break coverage and work handoffs are implemented in 8.1A–8.1C.

Provide a shared view of who needs attention, what remains, and who owns the next action.

- Role-specific My work and Team work queues, with patient/encounter links, assignee, due date, priority and status.
- Explicit technician-to-provider handoff and readiness indicators.
- A Today coverage summary and daily board from Phase 8.1A showing duty/location assignments and duties without recorded coverage; interval targets, provider teams, break relief and reviewed task reassignment are implemented in Phase 8.1C.
- Complete unsigned-chart visibility, including older drafts beyond the overview's current short list.
- Visit preparation and checkout checklists, with unfinished actions remaining visible after signing.
- Explicit no-show handling and attributed rescheduling history that preserves prior appointment details.
- Version checks, ownership permissions and attributed completion/reopening history.

Use a clinical task lifecycle separate from billing collection tasks. Derive existing open-chart work from its source rather than creating duplicate task records on every page load. Keep appointment progress, chart signing and task completion distinct. Scheduled shifts, manual work availability and clocked attendance are separate states; neither a scheduled shift nor a clock-in grants chart access or marks a person available for a patient.

### Delivery subphases

| Subphase                                            | Scope                                                                                                | Exit evidence                                                                                          |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 8A Work queues and task ownership — complete        | My work/Team work, full unsigned-chart list, clinical task assignment, due dates, status and history | Correct role visibility; no duplicate derived work; stale assignment/completion updates rejected       |
| 8B Visit readiness and handoff — complete           | Technician checklist, explicit ready-for-provider handoff, outstanding preparation                   | Handoff retains actor/time and unresolved items; appropriate staff can progress the visit              |
| 8C Visit closure and schedule exceptions — complete | Checkout checklist, no-show status, attributed rescheduling and reasons                              | Signing does not silently complete tasks; rescheduling preserves history and rejects booking conflicts |

Acceptance: front desk, technician and optometrist can follow a synthetic visit from arrival through handoff, signing and checkout. Every unfinished action has an accountable owner or visible unassigned status. Stale updates and unauthorized clinical access are rejected without losing local edits.

Completed delivery: [8A work queues and task ownership](work-queues.md), including paginated unsigned charts, clinical/operational permissions, attributed task history, stale-edit protection and exports. [8B visit readiness and handoff](visit-readiness.md) is also complete, including manual preparation, explicit unresolved-work evidence, assigned-provider acceptance and source-change protection. [8C visit closure and scheduling exceptions](visit-closure.md) is complete, including explicit checkout, acknowledged outstanding work, no-show correction and conflict-checked rescheduling with immutable history. [8.1A staff directory and daily coverage](staffing.md) is also implemented. [8.1B shift planning and availability](shift-planning.md) is also implemented. [8.1C coverage and handoffs](coverage-handoffs.md) is also implemented. [9A inventory catalog and stock ledger](inventory.md) is implemented. [9B purchasing and receiving](purchasing.md) is also implemented. [9C counts, adjustments and transfers](stock-operations.md) is also implemented. [9D replenishment and inventory reporting](inventory-reporting.md) is also implemented. [10A reporting definitions and access](reporting.md) is also implemented. [10B financial operations reports](financial-reporting.md) is also implemented. [10C inventory and staff operations reporting](operations-reporting.md) is implemented. [11A accounting foundation](accounting.md) is also complete. [11B reconciliation](reconciliation.md) and [11C period close/exports](period-close.md) are complete. [11D inventory valuation](inventory-valuation.md) is complete. [8.2A employee time clock](time-clock.md) is complete. [8.2B1 reviewed worked time](reviewed-timesheets.md) is complete. Next: 8.2B2 pay categories; dependent 10D follows its source workflows.

## Phase 8.1 Staffing and daily coverage

Status: Complete for 8.1A–8.1C. [Staff directory](staffing.md), [shift planning](shift-planning.md) and [coverage and handoffs](coverage-handoffs.md) are implemented. [9A inventory catalog and stock ledger](inventory.md) is implemented. [9B purchasing and receiving](purchasing.md) is also implemented. [9C counts, adjustments and transfers](stock-operations.md) is also implemented. [9D replenishment and inventory reporting](inventory-reporting.md) is also implemented. [10A reporting definitions and access](reporting.md) is also implemented. [10B financial operations reports](financial-reporting.md) is also implemented. [10C inventory and staff operations reporting](operations-reporting.md) is implemented. [11A accounting foundation](accounting.md) is also complete. [11B reconciliation](reconciliation.md) and [11C period close/exports](period-close.md) are complete. [11D inventory valuation](inventory-valuation.md) is complete. [8.2A employee time clock](time-clock.md) is complete. [8.2B1 reviewed worked time](reviewed-timesheets.md) is complete. Next: 8.2B2 pay categories; dependent 10D follows its source workflows. Staffing does not depend on timekeeping.

Support reception/front desk, technicians, opticians, assistants, billers, office managers and optometrists through configurable job functions. Job functions describe coverage; existing application permissions continue to determine which records/actions a person can access. A receptionist's staffing entry must not require clinical access.

### Delivery subphases

| Subphase                                           | Scope                                                                                                                                                            | Exit evidence                                                                                                                                               |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 8.1A Staff directory and coverage board — complete | Practice-scoped staff profiles, active employment status, job functions, locations, shift roster and daily duty assignments; employee self-view and manager view | Workday shows who covers check-in, pretesting, checkout or other duties; staffing data does not grant application roles or expose unnecessary employee data |
| 8.1B Shift planning and availability — complete    | Editable shift templates, weekly rosters, published revisions, availability, absence/leave requests, approval and cross-location overlap checks                  | Staff can distinguish requested versus approved leave and draft versus published shifts; coverage gaps and conflicting shifts remain visible                |
| 8.1C Handoffs and capacity awareness — complete    | Duty/provider-team assignments, break coverage, reassignment of open work and configurable coverage targets                                                      | Unassigned work survives shift changes; reassignment is attributed; a coverage warning cannot silently cancel or move patient appointments                  |

Acceptance: staff can answer who is working, where, in which function, who is covering a break and who owns outstanding work. Planned coverage is useful with manually maintained availability and does not depend on punches. Provider appointment hours retain their existing scheduling rules; supporting-staff coverage initially produces explicit warnings rather than automatically changing patient capacity.

Initial staffing leave scope is requests, approval and coverage. It does not create paid hours. Phase 8.2B2 adds reviewed holiday/sick/PTO entries, 8.2B3 adds overtime classification, and optional 8.2D adds leave balances/accrual policies. Payroll deductions remain separate. Limit employee contact information, leave details and cross-team visibility to the necessary audience. Existing synthetic accounts can exercise the software; production staff provisioning remains Phase 20.

## Phase 8.2 Timekeeping and timesheets

Status: Complete for the scheduled baseline: [8.2A employee time clock](time-clock.md), [8.2B1 reviewed worked time](reviewed-timesheets.md), [8.2B2 pay categories](pay-time.md), [8.2B3 weekly overtime](overtime.md) and [8.2C reports and categorized exports](timekeeping-exports.md). Optional 8.2D leave banks/accruals remains planned after policy requirements are specified. Next main delivery: 16B availability and patient requests. Inventory, reporting and accounting retain their completed earlier order; readiness, hardware, live integrations and pilots remain later.

### Delivery subphases

| Subphase                                               | Scope                                                                                                                                       | Exit evidence                                                                                                                                            |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 8.2A Employee time clock — complete                    | Individual browser sign-in, clock in/out, actual break start/end, selected work location and personal punch history                         | Concurrent/repeated actions cannot open duplicate time sessions; overnight shifts, timezone/DST changes and missing punches are handled explicitly       |
| 8.2B Reviewed timesheets and pay-hour rules — complete | Deliver B1 corrections/approval, B2 holiday/sick/PTO entries and B3 weekly overtime classification; preserve source/version evidence        | Original punches remain preserved; missing punches are flagged rather than invented; approved periods cannot silently change                             |
| 8.2C Reports and payroll-ready exports — complete      | Scheduled/recorded/approved comparisons and versioned employee/location exports, including regular/overtime and holiday/sick/PTO categories | Exported totals reconcile to approved records; export/re-export identity is retained; recorded hours, approved hours and payroll payment remain distinct |

[8.2C implementation](timekeeping-exports.md) provides manager-only scheduled/original/effective/approved comparisons, whole-period employee and clinic reconciliation, exact-millisecond category CSVs, frozen source/manifest bundles, repeatable downloads and linked revisions. Full classified approvals are required for every selected date; overlapping duplicate batches are blocked. This completes the scheduled timekeeping baseline; optional leave-bank policies remain 8.2D.

### 8.2B delivery steps

8.2A records work and breaks, and [8.2B1](reviewed-timesheets.md) adds reviewed corrections, employee acknowledgement and frozen timesheet approvals. [8.2B2](pay-time.md) adds reviewed holiday, sick, PTO and unpaid entries with separate holiday-work and premium evidence. B1, B2 and [B3 weekly overtime](overtime.md) are complete; next is 13A prescription correction safeguards. Leave balances and wages remain outside these completed deliveries:

| Step                                                     | Scope                                                                                                                                                                                                                                                                      | Acceptance evidence                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **8.2B1 Exceptions and reviewed worked time — complete** | Missed-punch requests, proposed corrected intervals, manager approval/rejection, employee acknowledgement, versioned timesheets and attributed reopening                                                                                                                   | Original punches remain immutable; unresolved/incomplete time is visible; approved versions cannot silently change                                                                                                                                                                                                                                                |
| **8.2B2 Pay categories and non-worked time — complete**  | Manager-reviewed hour entries for holiday, sick, PTO/vacation and unpaid leave; partial days; configurable holiday calendars, employee eligibility and category-to-export mappings; links to existing leave requests                                                       | Entries retain date, hours, category, source, actor, reason and approval; scheduling leave does not fabricate paid hours; overlapping/duplicate work/leave/holiday entries require explicit resolution; holiday hours worked remain distinct from holiday time off and premium designation                                                                        |
| **8.2B3 Weekly overtime and pay-hour policy — complete** | Effective-dated employee eligibility and employer/workweek policy, initial clearly labeled synthetic rule for overtime-eligible hours above 40 per fixed workweek, regular/overtime buckets, approaching-threshold warnings and reviewed break-compensation classification | Approved source hours split once across complete workweeks; cross-midnight/week and pay-period boundaries are handled; eligible hours aggregate across authorized clinic locations within the same employer scope; leave and holiday credits do not silently become worked hours; captured calculations retain policy/source versions and reasons for corrections |

A manager can add an hours entry without altering punches. Each pay category must distinguish **worked hours**, **overtime-eligible hours**, **paid non-worked hours** and any **premium designation**. Raw break intervals are not automatically unpaid; B3 determines compensable treatment from the reviewed applicable policy. Avoid double counting holiday work as two sets of worked hours. Payroll category mapping is not evidence of wages paid.

For the initial weekly policy, expose an explicit workweek anchor, timezone, employee eligibility, included categories and employer/location scope. Preserve a fixed recurring 168-hour workweek; define timestamp boundaries explicitly, including daylight-saving behavior, rather than silently resetting the anchor to a local calendar/payroll week. Do not average hours across weeks or start the overtime count over at a pay-period boundary. Exempt status must be explicitly reviewed, not inferred from job title or salary. Unknown employment scope, missing time, unsupported daily overtime/double-time/other applicable rules or unreviewed policy assignments must remain exceptions before payroll-ready approval/export. A weekly 40-hour demo is not a universal jurisdictional compliance policy.

Examples under a reviewed weekly policy that excludes paid time off from overtime-eligible hours: **45 worked hours → 40 regular + 5 overtime**; **36 worked + 8 PTO → 36 regular + 0 overtime + 8 PTO**, while retaining 44 total paid-category hours. Company benefits may be more generous, but additional company premium classifications must remain distinguishable from statutory overtime. Dollar wage calculations, regular-rate adjustments, gross/net pay, withholding and payment execution remain outside this hour-classification delivery.

### 8.2D Optional leave banks and accruals

Add separate sick/PTO banks with reviewed opening balances, grants/accrual schedules, caps, carryover/expiry, eligibility, reservations, approved consumption and attributed corrections. Distinguish available, reserved and used balances; prevent duplicate consumption when a leave request becomes a timesheet entry. Unknown balances are untracked, not assumed zero. Leave details remain private to the employee/authorized timekeeping manager; operational coverage does not expose medical reasons. This can follow 8.2C if the first release only needs manually reviewed paid-hour categories. Configured balance checks must precede approval/export where required by the selected policy.

Implementation order is **B1 → B2 → B3 → C**, with D optional after policy requirements are specified. The existing planned C identifier remains reserved for reports/exports. C adds separate regular/overtime, holiday, sick, PTO and unpaid categories, immutable export identity, policy/source versions and revised exports after authorized reopening. Focused checks should cover weekly boundaries, partial-day credits, paid-break treatment, holiday-work premiums without duplicate hours, category overlap, stale approval and export reconciliation.

Planning reference: the U.S. Department of Labor describes the federal baseline for covered nonexempt employees as hours worked above 40 in a fixed workweek; paid holiday/vacation/sick time off is generally not hours worked for that threshold. Actual holiday work counts as work. See [DOL overtime guidance](https://www.dol.gov/agencies/whd/overtime/) and [DOL hours-worked guidance for paid time off](https://webapps.dol.gov/elaws/whd/flsa/hoursworked/screenEr14.asp). Review applicable jurisdiction and employer policies before live use in Phase 20; these planning examples do not select a clinic's legal/payroll policy.

Acceptance: staff can record and review time, and a manager can approve a complete timesheet without altering its original punch history. Authorized employees can access their own timekeeping without needing patient-chart or financial access. Timekeeping-manager authority does not grant clinical access. Sensitive compensation details, if later added, need separate permissions.

Use raw elapsed timestamps as the initial record; do not silently round punches, deduct unrecorded breaks or derive attendance from clinical audit activity. 8.2B3 adds policy-based hour classification, including the reviewed weekly overtime rule; 8.2C exports these approved categories. Gross/net pay, tax withholding, monetary overtime premiums, automatic deductions and payroll execution still require separately specified and validated policies. Applicable employment/timekeeping requirements and production identity are reviewed in Phase 20 before live employee use.

No biometric reader, badge terminal, GPS tracking or shared clinical login is required. Shared kiosk/device access is a separate later feature. Live payroll-provider connectivity is deferred to 22H; early exports use synthetic records.

## Phase 9 Inventory control

Status: Complete. [9A catalog and stock ledger](inventory.md), [9B purchasing and receiving](purchasing.md), [9C counts, adjustments and transfers](stock-operations.md) and [9D replenishment and inventory reporting](inventory-reporting.md) are complete. [Reporting definitions and access (10A)](reporting.md) is also implemented; [financial operations reports (10B)](financial-reporting.md) are also implemented; [inventory/staff operations reporting (10C)](operations-reporting.md) is complete; [11A accounting foundation](accounting.md) is complete; [11B reconciliation and exceptions](reconciliation.md) is also complete; [11C period close and accounting exports](period-close.md) is complete; [11D inventory valuation](inventory-valuation.md) is complete; [8.2A employee time clock](time-clock.md) is complete; [8.2B1 reviewed worked time](reviewed-timesheets.md) is complete; [8.2B2 pay categories](pay-time.md) is complete; [8.2B3 weekly overtime](overtime.md) is complete; [8.2C reports and categorized exports](timekeeping-exports.md) is complete; [12A problems and chart summary](patient-problems.md) is complete; [12B medication reconciliation and care plans](medications-care.md) is complete; [12C longitudinal measurements](measurement-trends.md) is complete; 13A–13D prescriptions and optical fulfillment are complete; 14A orders and manual result association is complete; 14B review and patient follow-through is complete; 14C referrals and outside records is complete; 15A intake and reconciliation is complete; 15B clinical document release and consent is next.

### Delivery subphases

| Subphase                                            | Scope                                                                                                                      | Exit evidence                                                                                                        |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 9A Catalog and stock ledger — complete              | Frames, contact lenses, supplies and other stock items; SKUs, categories, units, locations and attributed opening balances | Stock quantities derive from preserved movements; units and locations are explicit; stale or unauthorized edits fail |
| 9B Purchasing and receiving — complete              | Supplier records, manual purchase orders, partial receipts, unit costs and outstanding quantities                          | Duplicate receiving cannot increase stock twice; ordered, received and available quantities remain distinct          |
| 9C Counts adjustments and transfers — complete      | Cycle counts, reasoned adjustments, inter-location transfers, damaged stock and supplier returns                           | Every change has a source and actor; transfers conserve quantity; corrections preserve the original movement         |
| 9D Replenishment and inventory reporting — complete | Low-stock thresholds, reorder suggestions, lot/expiry tracking where relevant and CSV import/export                        | Reorder suggestions do not place purchases; stock reports reconcile to movements and expose import exceptions        |

Acceptance: staff can receive, count, transfer and reconcile synthetic stock without a scanner, lab connection or physical-device test. Optical dispensing and prescription-bound reservations are added in 13D. Live supplier/lab ordering is deferred to 22E.

## Phase 10 Reporting and management dashboards

Status: In progress. [10A reporting definitions and access](reporting.md) is complete, including versioned definitions, clinic-date boundaries, creator-scoped snapshots, role checks, source evidence and CSV exports. [10B financial operations reports](financial-reporting.md) is also complete, including source-linked exact-cent activity, historical cutoff balances/aging/controls, explicit simulation provenance and daily reconciliation. [Inventory and staff operations reporting (10C)](operations-reporting.md) is complete, with source-backed schedule utilization, quantity/cost inputs, planned coverage and workload aging. Dependent quality measures remain 10D and explicitly unavailable until their workflows exist. [11A accounting foundation](accounting.md) is also complete. Next independent delivery: 13A prescription correction safeguards; [8.2B1 reviewed worked time](reviewed-timesheets.md) is complete; [8.2A employee time clock](time-clock.md) is complete; [11D inventory valuation](inventory-valuation.md) is complete; [11C period close/exports](period-close.md) is complete; [11B reconciliation](reconciliation.md) is complete.

### Delivery subphases

| Subphase                                        | Scope                                                                                                                                     | Exit evidence                                                                                                                                            |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 10A Reporting definitions and access — complete | Metric definitions, clinic timezone/date boundaries, source links, filters, role permissions and CSV exports                              | Each metric has a documented meaning; cross-practice data is excluded; synthetic/simulated transactions are identifiable                                 |
| 10B Financial operations reports — complete     | Charges, adjustments, recorded payments, patient versus insurance balances, credit, aging, collection exceptions and daily reconciliation | Totals reconcile to the existing ledger; reversals and date cutoffs are handled consistently; simulated postings are not represented as real settlements |
| 10C Inventory and staff operations — complete   | Stock movement, purchasing/receiving, valuation inputs, appointment utilization, no-shows, unsigned charts and task aging                 | Reports reconcile to stock/workflow sources; permission rules prevent unauthorized clinical or financial disclosure                                      |
| 10D Follow-through and quality views            | Recall, result review, referral completion and data-quality worklists as their sources become available                                   | Measures are labeled unavailable until their source workflow exists; reports link to actionable work and preserve unknown values                         |

Workforce reporting is added as Phases 8.1/8.2 deliver data: coverage gaps and scheduled hours first, then approved-hours and attendance exceptions. Restrict individual attendance reports to the employee or authorized manager; clinician/clinical-task access alone does not grant timekeeping visibility.

Acceptance: staff can answer operational questions using reproducible, scoped reports and trace totals to source records. 10A–10C use existing sources plus Phases 8–9. Deliver the dependent 10D reports after their clinical workflows exist; this does not block the earlier dashboards.

## Phase 11 Accounting foundation and reconciliation

Status: Complete for available sources; dispensing-related costs are now supplied by [13D](optical-dispensing.md). [11A account mapping and journal foundation](accounting.md) is complete: administrator-only shared practice accounting, reviewed USD accounts and append-only mappings, atomic source previews/posting, exact-cent balanced journals, immutable source/account/version evidence, duplicate protection and original-line corrections. [11B reconciliation and exceptions](reconciliation.md) is also complete, including bounded source/stock/journal controls, manual statement import, reviewed exact-cent matching, attributed open-item follow-up and immutable daily-check evidence. [11C period close and accounting exports](period-close.md) is complete. [11D inventory valuation](inventory-valuation.md) is complete. [8.2A employee time clock](time-clock.md) is complete. [8.2B1 reviewed worked time](reviewed-timesheets.md) is complete. Next is 15B clinical document release and consent. Build and test with synthetic transactions and imported statement fixtures.

### Delivery subphases

| Subphase                                              | Scope                                                                                                                          | Exit evidence                                                                                                                          |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| 11A Account mapping and journal foundation — complete | Practice chart of accounts, reviewed source-to-account mappings, balanced journal entries and preserved source/version links   | Every posted journal balances; one source event cannot post twice; mapping changes cannot silently rewrite posted history              |
| 11B Reconciliation and exceptions — complete          | Reconcile billing/stock sources to journals; manual statement CSV matching, unmatched items and daily close checks             | Recorded receipts, unallocated credit, payer-reported amounts and bank-confirmed funds remain distinguishable; exceptions stay visible |
| 11C Period close and accounting exports — complete    | Period summaries, controlled close/reopen history, corrections through attributed entries and stable accountant-facing exports | Closed periods resist silent edits; exports reconcile to journals and retain source identifiers                                        |
| 11D Inventory valuation and cost reporting — complete | Explicit costing policy, inventory value, cost of goods when dispensing exists and return/remake effects                       | Valuation reconciles to stock movements and costs; unsupported/missing cost inputs remain exceptions rather than invented values       |

Acceptance: a synthetic practice can reconcile its operational ledger to balanced accounting records and repeatable exports. Accounting policy and production-use validation belong to Phase 20. 11D can establish valuation from inventory early; dispensing-related cost events follow 13D. Live bank feeds and accounting-system APIs are deferred to 22F. Scope is practice transaction accounting and exports. Phase 8.2 supplies approved time records and exports; payroll is not calculated or posted from clock events. Any future payroll journal imports must link to reviewed provider output without duplicate posting. Payroll execution and statutory filing are separate requirements.

## Phase 12 Longitudinal patient chart

Status: Complete for the scheduled baseline. [12A persistent problems/chart summary](patient-problems.md), [12B medication reconciliation/care plans](medications-care.md) and [12C longitudinal measurements](measurement-trends.md) are complete. Trends preserve signed versus provisional sources, original values/units/methods/times, context-specific plots/comparisons, source links and full filtered exports. Next: 16B availability and patient requests. Clinical production readiness, new device validation and controlled pilots remain later.

- Persistent patient problems with laterality, status, attribution and encounter links.
- Structured medication reconciliation, retaining original narrative history and corrections.
- Clinician-entered care plans with explicit follow-up dates and task links.
- Measurement trends with units, timestamps, provenance and clear handling of missing or incomparable values.
- A concise chart summary linking to the underlying signed record and change history.

### Delivery subphases

| Subphase                                                | Scope                                                                                            | Exit evidence                                                                          |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| 12A Problems and chart summary — complete               | Persistent problem list, laterality/status, source encounter and revision history                | Explicit promotion from encounter findings; source records remain unchanged            |
| 12B Medication reconciliation and care plans — complete | Structured medication history, reconciliation evidence, clinician follow-up dates and task links | Conflicting edits preserve drafts; care-plan changes update linked work explicitly     |
| 12C Longitudinal measurements — complete                | Trend views, measurement provenance, units, methods and comparison controls                      | Missing/incomparable values remain identifiable; chart points open the original source |

Acceptance: a clinician can understand the patient's course across multiple visits without opening every encounter. Encounter diagnoses do not silently become persistent problems; care-plan changes remain attributed. Displaying trends does not generate clinical interpretations or follow-up intervals automatically.

## Phase 13 Prescriptions and contact lens lifecycle

Status: Complete for the scheduled baseline. [13A prescription correction safeguards](prescription-corrections.md) is complete. Uses Phase 8 follow-up and Phase 12 chart context. [13B contact lens fitting episodes](contact-lens-fittings.md) is also complete. [13C finalization and release follow-through](prescription-finalization.md) is complete. [13D optical dispensing and fulfillment](optical-dispensing.md) is complete. Next: **16B availability and patient requests**.

- Attributed prescription void/replacement relationships, preserving original issued records.
- Clear current, expired, voided and superseded states with correction reasons.
- Structured contact lens trials, dispensing, fitting follow-ups and clinician finalization.
- Trial versus final prescription distinctions across chart, print and staff views.
- A release-status queue linked to existing acknowledgment/refusal evidence.

### Delivery subphases

| Subphase                                               | Scope                                                                                      | Exit evidence                                                                                                                                       |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 13A Prescription correction safeguards — Complete      | Void/replacement relationships, reasons, current/superseded status and protected originals | Prior issued content remains intact across chart, print and export; focused evidence is recorded in [verification](verification.md)                 |
| 13B Contact lens fitting episodes — Complete           | Structured eye-specific trials, dispensing and fitting follow-ups linked to encounters     | Trial history survives changes; trial records cannot be mistaken for finalized prescriptions; [workflow and evidence](contact-lens-fittings.md)     |
| 13C Finalization and release follow-through — Complete | Clinician finalization, release work queue and consistent printed status                   | Authorized finalization and acknowledgment/refusal evidence remain distinct and attributable; [workflow and evidence](prescription-finalization.md) |

Acceptance: staff can distinguish trial lenses, final prescriptions, superseded records and outstanding release work. Corrections cannot silently alter an issued prescription. Trial and finalization behavior is exercised with synthetic cases; clinical approval for live use is deferred to Phase 20.

### Additional delivery subphase

| Subphase                                          | Scope                                                                                                               | Exit evidence                                                                                                                                                                                        |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 13D Optical dispensing and fulfillment — Complete | Prescription-bound quotes/orders, frame/lens selections, stock reservations, delivery status and manual lab packets | Quotes do not post sales; reservations prevent overselling; issue/cancel/return/remake evidence links stock, invoices and reviewed FIFO cost sources; [workflow and evidence](optical-dispensing.md) |

Dependencies: Phase 9 stock controls and prescription states in 13A–13C. No lab connection or barcode scanner is required; live vendor ordering is deferred to 22E.

## Phase 14 Orders results and referrals

Status: Complete for the scheduled baseline. [14A orders and manual result association](clinical-orders.md) is complete: versioned test catalog, patient/visit binding, attributed manual receipts and clean-document evidence, retained entered-in-error/cancellation history, Activity and record export. [14B review and patient follow-through](order-follow-through.md) is complete: inbox ownership/dates, source-bound acknowledgment, independent manual contact evidence and clinical tasks, retained exceptions/reopening and captured state exports. [14C referrals and outside records](referrals-outside-records.md) is complete: immutable referral destination/request, selected original packet contents/addenda, manual dispatch/response tracking and explicit clinician closure. Next: **16B availability and patient requests**. Uses the task lifecycle, longitudinal chart and document safeguards.

- Structured internal/external test orders and referral records.
- Results and clean documents linked to their patient, encounter and originating order.
- Explicit clinician review/acknowledgment, cancellation and exception states.
- Referral tracking, due dates, ownership and overdue follow-up.
- Patient-notification evidence distinct from result review and message delivery.

Begin with manual entry and document association; physical-device interfaces and external transport are separate adapters.

### Delivery subphases

| Subphase                                            | Scope                                                                             | Exit evidence                                                                                                                                                                            |
| --------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 14A Orders and manual result association — Complete | Order catalog, patient/encounter binding, manual results and clean-document links | Wrong-patient associations rejected; cancellation retains original history; [workflow and evidence](clinical-orders.md)                                                                  |
| 14B Review and patient follow-through — Complete    | Review inbox, acknowledgment, notification evidence and overdue ownership         | Receipt, acknowledgment, actual communication and clinical task completion remain distinct; [workflow and evidence](order-follow-through.md)                                             |
| 14C Referrals and outside records — Complete        | Referral destination, outgoing packet, response tracking and closure reason       | Missing responses stay visible; packet preparation does not claim delivery; original signed PDFs/addenda and closure evidence remain preserved; [workflow](referrals-outside-records.md) |

Acceptance: an order remains visible until required results, review and follow-through are accounted for, or an attributed cancellation/exception is recorded. Uploading a document does not mark it reviewed or the patient notified.

## Phase 15 Patient intake and clinical portal

Status: Complete for the adult 15A–15C baseline; dependent/proxy 15D remains deferred. [15A adult intake and reconciliation](adult-intake.md) is complete: immutable patient questionnaires/contact proposals, current adult ownership and visit binding, role-scoped field review, atomic native chart revisions, generic patient review status and original-source export. [15B clinical document release and consent](clinical-release-consent.md) is also complete: clinician-approved summaries/issued prescriptions, immutable publication/withdrawal, versioned clinic-authored consent, exact patient decisions, separate staff review, protected downloads and preserved record exports. [15C clinical conversations](clinical-conversations.md) is complete: separate clinical permissions, a patient-owned message history, private coordination, routing/ownership/dates, explicit clinician replies, unresolved-work visibility and protected exports. Next scheduled main phase: **16B availability and patient requests**. Extends the existing billing portal after the clinical review workflows exist.

- Previsit questionnaires and visit preparation.
- Proposed history/contact corrections with staff reconciliation.
- Versioned consent records and visible review status.
- Explicitly released visit summaries and prescriptions with ownership-protected downloads.
- Separate clinical messaging permissions, triage ownership and response expectations.
- Explicit scope for adult access; dependent/proxy access requires a separately reviewed authorization workflow.

### Delivery subphases

| Subphase                                             | Scope                                                                                              | Exit evidence                                                                                                          |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 15A Intake and reconciliation — Complete             | Adult questionnaires, proposed corrections and staff review                                        | Originals retained; explicit role-scoped reconciliation and native revisions; [workflow and evidence](adult-intake.md) |
| 15B Clinical document release and consent — Complete | Explicit release of summaries/prescriptions, versioned consent and protected downloads             | Patient ownership and publication state enforced on every download                                                     |
| 15C Clinical conversations — Complete                | Separate messaging permissions, routing, ownership and response expectations                       | Staff-only notes excluded; urgent-use guidance and unresolved-message visibility verified                              |
| 15D Dependent and proxy access                       | Relationship verification, authorization scope, expiry/revocation and restricted patient switching | Reviewed access rules and tests for revocation, relationship changes and unauthorized records                          |

15D is a separate access-control project. Adult-only acceptance of 15A–15C does not imply dependent/proxy support; keep 15D deferred until its requirements are reviewed.

Acceptance: patient submissions retain their original source and cannot silently overwrite the chart. Staff can accept, reject or reconcile changes with attribution. Only released clinical content is visible to the correct patient; private staff material remains excluded.

## Phase 16 Recall and scheduling operations

Status: In progress. [16A recall and waitlist work](recalls-waitlists.md) is complete: clinician-approved dated handoffs, protected clinical sources, patient preferences, manual contact history, cancellation-fill suggestions and atomic reviewed booking/rescheduling. **Phase 16.1 realistic demo data is complete**; the next delivery is 16B. Uses care-plan dates, existing task/appointment history and reviewed communication preferences.

- Recall worklists linked to clinician-entered follow-up recommendations.
- Waitlists and cancellation-fill workflow with explicit booking confirmation.
- Cross-provider availability search, retaining provider/location constraints and transactional conflict checks.
- Patient confirmation and rescheduling requests reviewed against current availability.
- Reminder outbox, withdrawal/suppression rules, bounded retries and delivery history.
- Separate appointment preferences and confirmation evidence from billing consent and message delivery.

### Delivery subphases

| Subphase                                | Scope                                                                                                  | Exit evidence                                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| 16A Recall and waitlist work — Complete | Care-plan recalls, contact attempts, waitlist preferences and cancellation-fill suggestions            | Recall remains distinct from a booked appointment; staff confirm a suggestion before booking  |
| 16B Availability and patient requests   | Cross-provider search and patient confirmation/rescheduling requests                                   | Competing requests cannot double-book; changing a request preserves appointment history       |
| 16C Notification delivery foundation    | Consent, suppression/withdrawal, quiet-hour configuration, durable outbox, retry and callback contract | Simulated callbacks are replay-safe; cancellation and contact changes suppress stale messages |

16A is complete with manual contact records and local booking. 16B–16C remain planned; notification verification will use local/simulated transports. First live notification delivery is deferred to 22D after the selected provider and relevant Phase 20 controls are validated. Message delivery is not evidence that a patient confirmed or read a message.

Acceptance: staff can turn follow-up recommendations and cancellations into actionable booking work without duplicate appointments or reminders. Finding a slot does not reserve it. Requests and delivery callbacks do not silently change clinical recommendations or count as completed visits.

External message delivery stays disabled until a transport and its operational requirements are explicitly implemented and validated. Existing preview drafts must not be bulk-sent when a provider is enabled.

## Phase 16.1 Realistic practice data and placeholder cleanup

Status: Complete. **16.1A–16.1F are complete; next delivery: 16B availability and patient requests**. See [sample workflows, acceptance and maintenance](demo-acceptance.md). See the [detailed dataset plan, sample people, product sources and acceptance criteria](realistic-demo-data.md). Preserve existing phase numbering.

| Subphase                                                         | Scope                                                                                                                                  | Exit evidence                                                                                        |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 16.1A Audit, environment separation and seed contract — complete | Surface/fixture inventory, preserved baseline, isolated presentation/E2E environments, deterministic ownership manifest and chronology | Browser tests cannot pollute the presentation dataset; load/refresh scope is explicit and repeatable |
| 16.1B Practice, staff and calendar — complete                    | Two locations, named staff/duties/coverage, provider hours and base patient roster                                                     | Overview, staff and scheduling agree on the same practical clinic day                                |
| 16.1C Verified optical catalog and stock — complete              | Real manufacturer/model/variant references, fictional costs, internal SKUs, stock and purchasing history                               | Inventory, optical selections, receipts and units/balances agree                                     |
| 16.1D Longitudinal patient stories                               | Distinct history, exams, signed evidence, prescriptions/fittings, care plans and selected results/referrals                            | Plausible timelines and source relationships replace repeated clinical boilerplate                   |
| 16.1E Connected operations and reports                           | Billing/insurance/accounting, fulfillment, work/time records, portal and recall scenarios; source-backed report examples               | Real seeded sources reconcile to report totals and role-visible queues                               |
| 16.1F All-surface review and sustainable refresh                 | Remaining placeholders, role-based desktop/mobile walkthroughs, PDFs/exports and refresh documentation                                 | A clean coherent demo remains usable after tests and repeated loads                                  |

Working target: 80 fictional patients with 12 featured stories, 10 staff, two primary-practice locations, approximately 12 verified contact lens families, 30 frame models and 8–10 source-backed report examples. Keep the application-level synthetic indicator, explicit simulation boundaries and original audit/record integrity. Start with separation and dry-run ownership review; do not delete unknown/manual records or rewrite signed/posted history. Future database loading is separate from this planning update.

## Phase 17 Specialty optometry workflows

- **17A Select one clinical workflow:** draft requirements for a disease or service such as glaucoma monitoring, diabetic eye exams, dry eye or myopia management.
- **17B Structured documentation:** clinician-approved templates, relevant longitudinal measures, care-plan links and explicit review of any carried-forward information.
- **17C Software validation:** synthetic cases, signed/exported records and documentation consistency. Clinical acceptance for live use belongs to Phase 20; validation with actual hardware is deferred to Phase 21.

Dependencies: Phases 12 and 14. Use manual measurements and synthetic import fixtures during this phase; actual device-derived validation follows Phase 21. Exit: one software workflow supports documented longitudinal care with preserved sources. Clinical interpretation and treatment decisions remain clinician responsibilities.

## Phase 18 Interoperability and migration

- **18A Identity and mapping:** source inventory, patient matching, duplicate review, explicit record-link/merge requirements and preservation of provenance.
- **18B One exchange/import pathway:** choose a target system and required format; implement mappings, bounded imports, quarantine/review and reconciliation reports.
- **18C Synthetic migration rehearsal:** test imports, record counts, signed-document integrity, exception resolution and rollback using fixtures. Prepare a cutover plan; execution involving actual patient records is deferred to Phase 23.

Dependencies: the affected clinical models. Exit: a repeatable, reconciled software pathway for one named source/target using fixtures. General FHIR, HL7 or historical migration support is not implied by existing JSON/ZIP export. Real source-system connectivity, patient-data migration and cutover require Phase 20 controls and Phase 23 acceptance; required data migration precedes pilot activation.

## Phase 19 Practice configuration and multi-location operations

Status: Planned. Software administration and scaling workflows, separated from later production identity and deployment work.

- **19A Practice configuration:** editable locations, provider assignments, visit/task configuration and operational settings with versioned changes. Reuse existing scheduling hours/location models rather than duplicating them.
- **19B Multi-location workflows:** location-aware inventory, work queues, schedule resources and report filters, retaining provider/patient conflict checks across locations.
- **19C Software administration and performance:** permission-aware administrative screens, synthetic staff lifecycle scenarios, larger fixture sets, accessibility and performance improvements.

Acceptance: configuration changes and multi-location operations are usable and auditable with synthetic accounts and records. Managed identity/MFA, production staff provisioning, infrastructure and live deployment are deferred to Phase 20.

## Phase 20 Production readiness and acceptance

Status: Planned. Deferred until after the main software features; no longer scheduled alongside Phase 8.

| Subphase                        | Scope                                                                                                                                              | Exit evidence                                                                                    |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 20A Identity and administration | Managed identity/MFA, real staff invitations, session controls, provider administration and offboarding                                            | Access revocation and role boundaries demonstrated across sessions and practices                 |
| 20B Storage and deployment      | Private storage, validated malware scanning, secrets, environment separation and controlled migrations                                             | Originals protected; failed scans remain quarantined; deployment recovery exercised              |
| 20C Recovery and monitoring     | Database/document backups, restoration, alerting, job recovery and downtime procedures                                                             | Restore rehearsal measures recovery targets; failures have an accountable recovery path          |
| 20D Independent validation      | Security assessment, accessibility, performance, accounting/timekeeping policy review and clinician approval of the implemented clinical workflows | Material findings resolved or accepted by accountable reviewers for a defined scope              |
| 20E Deployment readiness gate   | Applicable contractual/regulatory review, training plan, operating procedures and recorded deployment decision                                     | Documented readiness decision before real patient data, live integration activation or pilot use |

Acceptance: the implementation meets the reviewed requirements for a defined environment and workflow scope. See [production readiness](production-readiness.md). Passing software tests alone does not clear this gate. Earlier phases continue to enforce existing role checks, practice/patient scoping, audit history and synthetic-only restrictions; postponing readiness does not remove those controls. Controlled pilot activation is Phase 23.

## Phase 21 Diagnostic devices and imaging

- **21A First validated hardware adapter:** choose one actual device/export format, validate patient/laterality mapping and test reconnect/retry behavior against physical hardware.
- **21B Imaging and result organization:** associate diagnostic images/reports with orders, preserve acquisition/source metadata, and provide appropriate viewing and comparison. Define the required formats before choosing a receiver or viewer.
- **21C Installation and support:** secure connector queues, credentials, deployment/update procedures, health visibility and vendor-specific acceptance.

Dependencies: Phase 14 orders/results and Phase 20 operational controls. Exit: one real device workflow works end to end with reviewed provenance and failure recovery. Support for one device does not imply compatibility with other vendors or image formats.

## Phase 22 Live service integrations

- **22A One live eligibility route:** choose the clearinghouse/payer route, complete required access and mapping, and validate identity, error and response-review behavior.
- **22B Claims and remittances:** validate actual submission/acknowledgment formats and remittance ingestion, correlation, reconciliation and exception handling against the selected partner.
- **22C Patient payment processing:** hosted checkout, provider-native callback verification, original-attempt reconciliation, refunds and settlement accounting. The synthetic callback contract alone is insufficient for live processing.
- **22D Live notification delivery:** one selected email/SMS transport, consent/suppression enforcement, bounded retries, authenticated callbacks and delivery-event history from the Phase 16 foundation. Do not bulk-send old preview drafts.
- **22E Live lab and supplier adapters:** vendor-specific order/acknowledgment mapping and exception recovery for the Phase 9/13 stock and dispensing workflows.
- **22F Live accounting and bank adapters:** validated accounting exports/API mapping, bank feed ingestion and reconciliation. Preserve journal source identity and prevent duplicate transfers.
- **22G Payer-specific expansion:** add confirmed partner capabilities, secondary coordination and replacement/void or appeal workflows where supported. VSP-specific access and requirements remain a separate dependency.
- **22H Live payroll adapter:** approved-timesheet export/API mapping, employee/pay-period correlation, duplicate protection, correction handling and provider-result reconciliation. Depends on Phase 8.2 and reviewed payroll policies; exporting hours is not evidence that employees were paid.

Dependencies: Phases 1–7 and the relevant inventory, accounting, dispensing and notification foundations, selected vendor access and Phase 20 controls. Each subphase has its own test-environment and activation gate. Implement eligibility, claims/remittances, payments, notifications, lab/supplier, accounting and payroll adapters independently when appropriate. No adapter is mandatory unless needed for the selected pilot scope. Exit: a bounded live route with evidence of correct accounting and operational recovery; simulated acceptance does not count as live acceptance.

## Phase 23 Controlled pilot and workflow refinement

- **23A Pilot preparation and cutover rehearsal:** supervised workflow validation, role training, baseline timing, required historical-data reconciliation, record-of-truth policy and support/stop criteria. Shadow work or migration involving patient information requires the relevant readiness approval.
- **23B Limited live cohort:** only after 20E and any hardware/service validation required for the selected workflow scope, activate the permitted workflow scope with support coverage, daily reconciliation and defined stop criteria.
- **23C Stabilization:** resolve observed workflow failures, measure charting and follow-up completion, rehearse downtime, and decide whether to expand the cohort.

Exit: the practice demonstrates reliable daily use and recoverability, with recorded evidence supporting any expansion. Stabilization takes priority over optional modules.

## Rules across all phases

- Preserve signed records, source measurements and attributed correction history.
- Require clinician review of patient-specific findings and decisions. Presets must not silently document normal findings.
- Preserve unknown, unassessed and missing values rather than treating them as normal or zero.
- Apply practice/patient scoping, role checks, stale-write protection and safe patient-facing data contracts to new workflows.
- Keep clinical tasks separate from billing collection tasks, and clinical, appointment and billing communication preferences distinct.
- Test representative workflows, cross-role/patient boundaries, failure recovery, unsaved edits and narrow-screen use for each phase.
- Use additive migrations and preserve existing clinical and financial records.
- Keep early acceptance software-based with synthetic fixtures; actual hardware, live delivery, real-data cutover and controlled pilot evidence are deferred to the relevant later phases.
- Record completed scope and actual verification results when a phase closes; do not mark a phase complete merely because its UI exists.

## Renumbering from the previous roadmap

| Previous phase                  | Revised placement                                                      |
| ------------------------------- | ---------------------------------------------------------------------- |
| 8 Clinical workday              | 8, unchanged                                                           |
| 9 Longitudinal chart            | 12                                                                     |
| 10 Prescriptions/contact lenses | 13, with dispensing in 13D                                             |
| 11 Orders/results/referrals     | 14                                                                     |
| 12 Clinical portal              | 15                                                                     |
| 13 Recall/scheduling            | 16A–16C; live transport moves to 22D                                   |
| 14 Readiness                    | 20, deferred rather than running in parallel                           |
| 15 Controlled pilot             | 23                                                                     |
| 16 Devices/imaging              | 21                                                                     |
| 17 Specialty workflows          | 17, software/fixture scope first                                       |
| 18 Interoperability/migration   | 18 for tooling; real-data cutover moves to 23                          |
| 19 Optical/inventory            | 9 for inventory; 13D for dispensing; live lab/supplier adapters in 22E |
| 20 Live financial integrations  | 22A–22C and 22G                                                        |
| 21 Advanced reporting/scale     | 10 for reporting; 11 for accounting; 19 for multi-location operations  |

New dedicated accounting scope is Phase 11. Staffing/coverage is Phase 8.1 and optional timekeeping is Phase 8.2, scheduled after Phases 9–11. These additions preserve the existing phase numbers. Refer to these revised numbers for future implementation requests.

## Further candidate work

Electronic medication prescribing, broader external APIs, generalized template authoring, additional specialty modules and assistive documentation remain discovery candidates. Give each a concrete user need, vendor/clinical requirements and acceptance scope before assigning implementation phases. Assistive features must preserve clinician responsibility and source provenance.

## Supporting implementation references

- [Architecture](architecture.md)
- [Scheduling behavior and remaining gaps](scheduling.md)
- [Instrument integration contract](instrument-integration.md)
- [Patient portal access and integration boundaries](portal.md)
- [Production readiness](production-readiness.md)
- [Verification history](verification.md)
