# Iris · Optometry EHR

A local, persistent **synthetic-data clinical prototype** built with Next.js, TypeScript, PostgreSQL, and Prisma. This implements the initial clinical core and SaaS isolation foundation from the project plan. It is **not a production EHR and is not approved for real patient information or patient care**. Setting `APP_MODE` to anything other than `synthetic` disables authenticated access.

## Hosted demo sign-in

Open **[https://iris.jtdesignidaho.com/login](https://iris.jtdesignidaho.com/login)** for the deployed demo and select Meadow Vision.

| Account | Role |
| --- | --- |
| `doctor@iris.test` | Dr. Alex Morgan — optometrist and practice administrator |
| `frontdesk@iris.test` | Taylor Reed — reception and scheduling |
| `tech@iris.test` | Jamie Lee — technician |
| `manager@iris.test` | Melissa Grant — administrative and timekeeping management |
| `billing@iris.test` | Owen Price — billing and insurance workflows |

**Hosted password:** use the private deployment password supplied by the administrator. The `ChangeMe-Synthetic-2026!` example below is for local development and does not work on the deployed site. The account email addresses are shared between environments; their passwords and records are independent.

The deployment owner has a private access record at `.local/deploy/iris-access.txt` on the original deployment computer. That file is excluded from Git, so cloning this repository does not supply the hosted password. Request the hosted credentials from the deployment owner if you do not have them. See [VPS administration](docs/vps-deployment.md) for the deployment configuration.

## Current priority

The [UX-01–UX-03 correction plan](docs/ux/correction-implementation-plan.md) is in progress: **UX-C1A–UX-C1C are implemented and technically verified**, awaiting user retest. This includes filter scope, patient search and [UTC timestamp/evidence handling](docs/timestamp-evidence.md). Next is UX-C2A reason-specific staffing context. Corrective work precedes further feature expansion; 16B remains the next feature phase.

The **[Phase 16.1 realistic practice data and placeholder cleanup](docs/realistic-demo-data.md)** round after 16A is complete. **16.1A–16.1F are complete:** isolated environments, the practice/staff/patient/calendar foundation, the verified optical catalog with fictional stock, purchasing and pricing, [longitudinal clinical stories](docs/demo-clinical-stories.md), and [connected operational examples/reports](docs/demo-connected-operations.md). The [sample workflows and maintenance guide](docs/demo-acceptance.md) covers role-based review, date context and verified demo checkpoints. Next: **16B availability and patient requests**.

Review the new dataset at **http://localhost:3002** (`npm run demo:dev`); the original app and database remain on port 3000. See [demo accounts](docs/demo-practice-foundation.md) and [optical catalog, sources and commands](docs/demo-optical-catalog.md).

## Run locally

Requires Node.js 22.12+ (verified on 24.3), npm, PostgreSQL 16 client/server binaries on your PATH, and ripgrep. The local database binds only to `127.0.0.1:55432`, stores its files under `.local/postgres`, and uses disposable development credentials.

```sh
npm ci
npm run db:local
npm run db:generate
npm run db:migrate
npm run db:seed
npm run dev
```

Open **http://127.0.0.1:3000**. `db:local` copies `.env.example` to `.env` if necessary. Existing `.env` files and seeded records are preserved. Re-running the seed adds appointments for the current Boise date without resetting clinical work. Use the exact configured APP_ORIGIN when visiting; Server Actions reject mismatched origins.

| Local account         | Role                                                                      |
| --------------------- | ------------------------------------------------------------------------- |
| `doctor@iris.test`    | Optometrist + practice administrator; belongs to both synthetic practices |
| `tech@iris.test`      | Technician; draft charting and history, no signing                        |
| `frontdesk@iris.test` | Registration and scheduling, no clinical chart access                     |

**Local development only:** the initial password is the `SEED_PASSWORD` value in your local `.env` (default: `ChangeMe-Synthetic-2026!`). Changing that variable does not reset existing accounts. These are development-only accounts. No email, SMS, pharmacy, insurance, or third-party clinical service is contacted.

To run the optimized application locally:

```sh
npm run build
npm start
```

Stop the foreground server with Ctrl-C. Stop only this project's database with `pg_ctl -D .local/postgres stop`. The database and document files persist across restarts. Never remove `.local` when records need to be retained.

## Recreate the populated demo from Git

The repository includes versioned synthetic seed packs (about 176 KB), all schema migrations, and the seed loaders. See [fresh checkout and demo database setup](docs/fresh-checkout.md) for the full sequence. Local database files, SQL/database dumps, credentials, sessions, uploaded documents, and private backups are excluded from Git. The seed packs recreate the authored baseline; appointments and other changes made during manual UX testing remain local.

## VPS demo deployment

The [hosted synthetic demo](https://iris.jtdesignidaho.com) is available over HTTPS. Its passwords are supplied privately; the public development defaults do not work there.

See [hosted synthetic demo and GitHub Actions deployment](docs/vps-deployment.md) for the Docker image, restricted deployment command, persistent storage, backup behavior, and HTTPS setup.

## Implemented workflows

- Practice-aware overview, provider/location scheduling, conflict prevention, check-in and cancellation.
- Patient registration with duplicate detection, search, demographics, history and medications. History & Details includes structured allergies, family history, eye surgeries/injuries, attributed section reviews, before/after history, and conflict/unsaved-edit protection. Patient details support attributed corrections; the Activity tab separates data changes, reviews, and record access with visible update timestamps.
- Comprehensive, contact lens, and problem-visit encounter templates.
- Bilateral findings, explicit unassessed values, prior signed exam comparison, debounced server autosave, optimistic concurrency, and unsaved-change warnings.
- Provider-only signing with a frozen patient/history snapshot and stored PDF. Signed encounters and measurements are protected by database triggers. Corrections are append-only addenda.
- Final spectacle/contact lens prescriptions with lens parameters, validity checks, printable receipt, and permanent paper-release acknowledgment/refusal records.
- Patient ZIP exports: structured JSON, original signed PDFs, attributed addenda PDFs, and clean attachments. JSON preserves full Unicode; the standard-font PDF encodes unsupported glyphs as visible Unicode code points.
- File signature/size checks, private filesystem storage, SHA-256 integrity checks, quarantine, and scan jobs. Quarantined/rejected files cannot be downloaded or included in exports.
- Append-only access/change audit records, role checks, practice access revocation, cookie sessions, hashed passwords, account lockout, origin checks, and PostgreSQL RLS.
- Device-neutral refraction imports, clinician review inbox, separate objective/subjective/lensometry records, manual unilateral measurements, and a reference connector with persistent offline retry.

Use Emma Wilson's current draft to compare the seeded prior exam. Start a new encounter from the patient chart to choose a different template. Issuing or printing a prescription does not automatically record release.

## Instrument imports

Run migrations and the seed to add the instrument workspace and a simulated refractor to each synthetic practice. Open **Instrument inbox**, then **Send simulated result**. Choose the verified EHR patient and a draft encounter assigned to you, confirm identity/laterality/convention, and accept. The readings appear under **Refractions** in that encounter; existing draft fields and prescriptions are not replaced.

The refraction workspace also supports manual entry, one or both eyes, plus/minus cylinder conventions, prism, acuity notation, PD, and explicitly unknown measurement times. Recording readings advances the chart version, so save open chart edits first. Signed charts/PDFs preserve reviewed refractions and provenance. Patient exports now use schema version 5 and include accepted source imports; unassigned/pending results are excluded.

File upload supports the documented **Iris CSV/JSON v1 formats**, with downloadable examples in the inbox. A vendor CSV/XML file still requires a matching adapter. No physical device compatibility, FHIR service, or DICOM receiver is claimed.

See [instrument integration contract and connector guide](docs/instrument-integration.md) for the HTTP API, credential management, CSV columns, adapter interface, and offline simulator commands.

## Document scanner

Install ClamAV separately and update its signatures before enabling scanning. Set `CLAMSCAN_BIN` if the executable is not on PATH. Then:

```sh
npm run worker
# Process one pass and exit:
npm run worker -- --once
```

If the scanner is missing or fails, documents remain quarantined. No mock scanner marks files clean. The worker claims jobs transactionally, retries failures up to three attempts, and can reclaim jobs abandoned for over five minutes. This local scanner/storage implementation must be replaced or hardened for production.

## Verification

```sh
npm run typecheck
npm test
npm run test:e2e
npm run build
```

Database tests create/use a separate **local `iris_test` database**, migrate it, and add isolated synthetic fixtures. Their attachments use `.local/test/documents`. They never reset the application database. They require the local owner connection to create the test database. Test fixtures are retained, so the test database may grow between runs.

Browser tests use their own **`iris_e2e` database, port 3001 server and `.local/e2e/documents` folder**, and default to installed Google Chrome. The runner refuses to reuse an existing server and verifies its database/run identity before fixtures execute. It derives credentials from the local configuration without changing `.env`; direct fixture helper invocation outside the runner is rejected. For Playwright Chromium, install it with `npx playwright install chromium` and run `PLAYWRIGHT_CHANNEL=chromium npm run test:e2e`. See [demo/test environment boundaries](docs/demo-data-foundation.md).

## Structure

- `src/app`: authenticated pages, Server Actions, download/upload routes.
- `src/lib/services.ts`: authorization, validation, transactional clinical mutations.
- `src/lib/queries.ts`: chart reads and access audits.
- `src/lib/db.ts`: Prisma client and transaction-local tenant context.
- `prisma/schema.prisma`: clinical and organizational persistence model.
- `prisma/migrations`: schema, RLS, composite tenant foreign keys, immutable-record triggers.
- `scripts/worker.ts`: quarantined-document scanner.
- `src/lib/instruments`: versioned schemas, CSV/JSON adapters, ingestion/review services, and reference connector.
- `scripts/instrument-simulator.ts`: synthetic device simulator with a connection-bound disk queue.
- `tests`: clinical, database, and browser scenarios.

The runtime uses `iris_app`, a non-owner role without RLS bypass. Migration/seed commands use `DIRECT_DATABASE_URL`. Never point the runtime URL at the owner account. Identity tables are accessed only by server code; clinical tenant tables use RLS. Database-superuser access remains privileged and is not made tamper-proof by application audit triggers.

## Remaining work before a real pilot

See the [implementation roadmap](docs/roadmap.md) for the completed billing/insurance baseline and planned Phases 8–23 with delivery subphases. Clinical work queues (8A), visit readiness/handoff (8B) and visit closure/schedule exceptions (8C) are implemented. Staff directory, shift planning, coverage and handoffs (8.1A–8.1C) are implemented. Inventory catalog/stock ledger (9A), purchasing/receiving (9B), [counts, adjustments and transfers (9C)](docs/stock-operations.md), [replenishment/inventory reporting (9D)](docs/inventory-reporting.md) and [reporting definitions/access (10A)](docs/reporting.md), and [financial operations reports (10B)](docs/financial-reporting.md) are implemented; [inventory/staff operations reporting (10C)](docs/operations-reporting.md) is implemented; [11A accounting foundation](docs/accounting.md) is also implemented; [11B reconciliation and exceptions](docs/reconciliation.md) is also implemented; [11C period close and accounting exports](docs/period-close.md) is implemented; [11D inventory valuation](docs/inventory-valuation.md) is implemented; [8.2A employee time clock](docs/time-clock.md) is implemented; [8.2B1 reviewed worked time](docs/reviewed-timesheets.md) is implemented; [8.2B2 pay categories](docs/pay-time.md) is complete; [8.2B3 weekly overtime](docs/overtime.md) is complete; [8.2C reports and categorized exports](docs/timekeeping-exports.md) is complete; [12A problems and chart summary](docs/patient-problems.md) is complete; [12B medication reconciliation and care plans](docs/medications-care.md) is complete; [12C longitudinal measurements](docs/measurement-trends.md) is complete; 13A prescription correction safeguards is next. Inventory (9), reporting (10) and accounting (11) precede optional timekeeping (8.2) and deeper clinical expansion (12–19). Dedicated readiness (20), physical-device validation (21), live service integrations (22) and controlled pilot/cutover (23) are deferred until later. Existing access controls and synthetic-data restrictions remain in force throughout.

See [production readiness](docs/production-readiness.md) and [architecture](docs/architecture.md). Production identity/MFA, AWS infrastructure, operational controls, validated state-specific rules, clinical usability validation, and independent security assessment remain required work. The application intentionally does not implement a switch that declares it production-ready.

Live claims and payment processing, optical inventory/orders, medication e-prescribing, vendor-specific physical device drivers, a general template builder, and bulk legacy migration remain outside this release. Billing and the patient portal operate with synthetic data and local simulators.

Exam entry supports a compact OD/OS manifest grid, configurable power/axis increments, exact decimal steppers, and direct typing of unknown/not-assessed values. Ctrl/Cmd+S saves drafts; Enter/Shift+Enter advances within the manifest grid. Keyboard help is available in the exam outline. Narrative notes expand as needed and offer personal quick phrases. Create a phrase from a note’s Phrases dialog, preview it, and append explicitly. Undo is available while the inserted note remains unchanged. Phrase definitions and insertion/undo evidence are preserved per clinician and practice, and included in signed snapshots and exports.

Reviewed objective readings now appear alongside manifest refraction. Use **Use as starting point** to select individual values and preview replacements; copy/undo source evidence remains in Activity, signed charts/PDFs, and exports. Device-neutral v2 JSON/CSV supports optional keratometry powers and axes while retaining v1 imports. Select **Objective autorefraction + keratometry** in the inbox simulator to exercise the workflow. **New prescription** from an exam offers an explicit, patient-bound manifest preview before copying into an editable spectacle draft. See [instrument workflow details](docs/instrument-integration.md).

Scheduling now supports day/week/month/quarter/year browsing, provider/location filters, fitting start-time suggestions, next-available search, configurable split working hours and provider time off. The phone-booking panel supports keyboard patient search, inline new-patient creation, visit-length presets, phone confirmation, and consented SMS/email previews in a durable outbox. Notification transports are preview-only and send nothing. See [scheduling workflow and boundaries](docs/scheduling.md).

Insurance Phase 1 provides structured medical/vision coverage, separate subscriber details, versioned manual benefit checks and authorizations, insurance-only document handling for front desk, schedule preparation badges, and a 14-day **Insurance preparation** queue. Original legacy insurance notes and immutable source/change history are retained. No payer/clearinghouse is contacted and no claim or financial transaction is created. See [insurance workflow and boundaries](docs/insurance.md).

Eligibility Phase 2 adds **Check eligibility · simulator** to each current insurance policy, a provider-neutral request/response contract, explicit review/dismissal, missing-value/warning handling, retry history, and immutable raw/source records in patient exports. Only the local simulator is registered. Simulated reviews cannot clear real appointment preparation or displace manual verification. No clearinghouse or VSP connection is enabled. See [eligibility workflow and next integration requirements](docs/eligibility.md).

## Billing · Phase 3

Open **Billing** to review signed visits, configure a local service catalog and date-effective fees (administrator), prepare and review charges, and issue invoices. Patient accounts separate confirmed patient balances, insurance-pending charges, and unallocated credit. Staff can record payments received externally, preserve original receipts, and apply existing credit. Administrators can make attributed corrections or void issued invoices without deleting history. Technician roles cannot access financial records or PDFs. No claim submission, card processing, funds transfer, or refund is performed.

See [billing workflow, accounting rules and integration boundaries](docs/billing.md). Patient ZIP schema 5 includes financial source records and original PDFs only when the exporting user also has billing permission.

## Claims · Phase 4

Open **Billing → Claims** or **Prepare / view claim** on an issued invoice. Review primary coverage, provider identifiers, diagnosis pointers and insurance-pending services; mark reviewed and queue a local simulation. Simulated rejection, correction/resubmission, acceptance and uncertain-delivery reconciliation preserve original sources and responses without changing ledger balances. Administrators can close a simulation before invoice correction. The optional `npm run claims:worker -- --once` processes a bounded queue pass independently of document scanning. No clearinghouse or payer is contacted; exported claim JSON is an internal sandbox contract, not an 837 transaction. See [claim workflows and integration boundaries](docs/claims.md).

## Remittances · Phase 5

Open **Billing → Remittances**, or **Simulate remittance** on an accepted claim. Review payer-reported payments, contractual adjustments, patient responsibility, denials and unresolved amounts against the original services. Confirm the review and posting preview before changing the synthetic ledger. Denials remain insurance pending; patient transfers require explicit acknowledgment. Duplicate sources are deduplicated or flagged as conflicts, and administrative reversals retain all original evidence. Patient accounts link ledger entries to their remittance source. No real ERA/835 import, payer request or funds movement occurs. See [remittance workflow and accounting boundaries](docs/remittances.md).

## Checkout, statements & follow-up · Phase 6

Open **Checkout & statements** from a patient account, or **Billing → Balances & follow-up**. Checkout combines received-payment/credit actions with responsibility aging and clear request guidance. Printable statements request confirmed patient responsibility after available credit, dispute holds and dated installment caps; insurance pending stays separate. Staff can assign follow-up tasks, record contact attempts and preserve dispute/arrangement history. Billing-specific contact preferences gate minimal email/SMS previews, with consent/contact/balance checks repeated at local simulation. Original statement PDFs remain unchanged after later payments or voids. No external notification, recurring debit or online payment is performed. See [checkout, statement and collections workflow](docs/collections.md).

## Patient portal · Phase 7

Open **Portal access & questions** from a patient account or checkout. Verified adults receive a staff-issued single-use activation link; `/portal/login` uses separate patient sessions. Patients can view their own balances, original statements/receipts, update billing contact choices, raise billing questions/disputes and run sandbox payments with duplicate protection and original-attempt reconciliation. Staff publish replies and administrators resolve payment exceptions. No real funds are collected or messages sent. See [portal workflows, access boundaries and callback contract](docs/portal.md).

## Clinical work queues · Phase 8A

Open **Work queues** for My work, Team work and Unassigned patient tasks, plus the full paginated unsigned-chart list for authorized clinicians. Create patient-linked clinical or operational tasks, assign active staff, set due dates/priority, and preserve attributed status/reassignment/reopening history. Front desk sees operational work without clinical task/chart access. Patient and exam views link directly to follow-up work. See [work queues and permissions](docs/work-queues.md). Handoffs, staffing and timekeeping remain later roadmap deliveries.

## Visit readiness and handoff · Phase 8B

Open **Visit readiness** from an exam to record preparation and explicitly send it to the assigned provider. Identity review, deferred/not-needed explanations and unresolved-work acknowledgment preserve what remains. Only the assigned optometrist can accept or return a handoff. Changed waiting sources require recheck; acceptance does not sign the chart or close tasks. Work queues and Today show readiness labels with role-appropriate visibility. See [readiness states, evidence and boundaries](docs/visit-readiness.md).

## Visit checkout and schedule exceptions · Phase 8C

Open **Visit checkout** from an exam, appointment details or Work queues. Checkout records departure explicitly, with visible outstanding documentation, tasks and prescription handoffs. Chart signing no longer completes an appointment or closes work. Appointment details preserve revisions and support explicit no-shows/corrections; **Find a new appointment time** reuses the calendar with stale/conflict protection. Moves clear confirmation and suppress old message previews. See [visit checkout and appointment history](docs/visit-closure.md).

## Staff directory and daily coverage · Phase 8.1A

Open **Staff & coverage** for the daily roster, location filters, My coverage and staff directory. Administrators can maintain optional account-linked staff profiles, configurable duties and manual coverage intervals, with overlap protection, cancellation and attributed history. Staff can view their own and team coverage; Today shows a compact summary. Staffing changes never grant clinical access or change appointment availability. See [staffing workflow](docs/staffing.md). Weekly shift publishing, availability and leave are implemented in 8.1B. Provider teams, break coverage, capacity targets and work handoffs are implemented in 8.1C. Timekeeping remains planned in 8.2 after Phases 9–11.

## Shift planning and availability · Phase 8.1B

Use **Staff & coverage → Weekly shifts & leave** to maintain reusable templates and weekly drafts, explicitly publish roster revisions, record availability and request or approve leave. Published shifts feed daily coverage; draft edits preserve the active roster. Cross-location overlaps, eligibility, unavailability and approved leave are checked before publication. Approval affecting existing shifts requires review and keeps those shifts visible for correction. Leave notes remain private to the employee and administrators. See [shift planning](docs/shift-planning.md).

## Coverage and work handoffs · Phase 8.1C

Use **Staff & coverage → Coverage & handoffs** for duty/provider teams, explicit break relief, interval coverage targets and reviewed reassignment of open work. Today and the daily board expose gap and break warnings. Reassignment preserves task status and history, respects clinical access, and keeps unassigned work visible. Coverage warnings never alter patient appointments. See [coverage and handoffs](docs/coverage-handoffs.md).

## Inventory catalog and stock ledger · Phase 9A

Open **Inventory** for frames, contact lenses, supplies and other stock. Administrators can create explicit SKU/variant/unit records, track practice locations and post reviewed opening balances; staff can read quantities and attributed history. Unknown openings stay distinct from recorded zero. Quantities derive from immutable movements, and units become fixed after stock is recorded. See [inventory workflow](docs/inventory.md). Purchasing/receiving (9B) and stock operations (9C) are implemented; [CSV counts and replenishment/reporting (9D)](docs/inventory-reporting.md) are also implemented.

## Purchasing and receiving · Phase 9B

Use **Inventory → Purchasing & receiving** for administrator-managed suppliers, reviewed manual purchase orders and partial delivery receipts. Delivery references and version checks prevent duplicate receiving; actual costs retain explicit variance review. Item stock views separate ordered, received, outstanding and ledger quantities. Purchasing does not send a supplier order, move funds or change patient billing. See [purchasing workflow](docs/purchasing.md). Counts, adjustments, transfers and supplier returns are implemented in [9C](docs/stock-operations.md).

## Counts, adjustments and transfers · Phase 9C

Use **Inventory → an item → Counts & stock operations** for reviewed cycle counts, linked stock corrections, damaged stock, paired location transfers, receipt-linked supplier returns and compensating reversals. Original movements remain visible; stale drafts cannot overwrite newer stock and decrements cannot create negative balances. Returns preserve purchase-order delivery history and do not create supplier credits or payments. See [stock operations](docs/stock-operations.md). [Replenishment, lots/expiry, CSV counts and inventory reporting (9D)](docs/inventory-reporting.md) are also implemented.

## Replenishment and inventory reporting · Phase 9D

Use **Inventory → Replenishment & reports** for location policies, reorder suggestions that account for open orders and recorded expired stock, lot/expiry attribution, movement reconciliation and full-selection CSV exports. Administrators can preview CSV cycle counts, correct row-level exceptions and post the reviewed batch atomically. Unassigned stock stays explicit, transfers/reversals preserve chosen lots and original evidence remains visible. See [inventory reporting workflow](docs/inventory-reporting.md). [Reporting definitions/access (10A)](docs/reporting.md) is also implemented; [financial operations reports (10B)](docs/financial-reporting.md) are also implemented; [inventory/staff operations reporting (10C)](docs/operations-reporting.md) is implemented; [11A accounting foundation](docs/accounting.md) is also implemented; [11B reconciliation and exceptions](docs/reconciliation.md) is also implemented; [11C period close and accounting exports](docs/period-close.md) is implemented; [11D inventory valuation](docs/inventory-valuation.md) is implemented; [8.2A employee time clock](docs/time-clock.md) is implemented; [8.2B1 reviewed worked time](docs/reviewed-timesheets.md) is implemented; [8.2B2 pay categories](docs/pay-time.md) is complete; [8.2B3 weekly overtime](docs/overtime.md) is complete; [8.2C reports and categorized exports](docs/timekeeping-exports.md) is complete; [12A problems and chart summary](docs/patient-problems.md) is complete; [12B medication reconciliation and care plans](docs/medications-care.md) is complete; [12C longitudinal measurements](docs/measurement-trends.md) is complete; 13A prescription correction safeguards is next.

## Reporting definitions and access · Phase 10A

Open **Reports** for versioned measure definitions, clinic-date/provider/location scopes, private saved snapshots, paginated source evidence and complete summary/source CSV exports. Foundation measures cover appointment starts, active operational tasks due, unsigned encounter creation cohorts and stock movement recording activity, subject to current source permissions. Financial adapters are implemented in 10B; attendance/quality adapters remain explicitly unavailable. Saved results preserve their original evidence while source links open current records. See [reporting workflow](docs/reporting.md). [Financial operations reports (10B)](docs/financial-reporting.md) are also implemented.

## Financial operations reports · Phase 10B

Use **Reports → Financial overview · practice-wide** for exact-cent charges/adjustments/receipts, patient versus insurance balances, unapplied credit, cutoff aging and collection controls. Daily reconciliation separates manual receipts, portal simulations, payer simulations and noncash allocation movements. Saved evidence and complete CSVs preserve cutoff/correction history; bank settlement remains explicitly unavailable. See [financial reporting](docs/financial-reporting.md). [Inventory and staff operations reporting (10C)](docs/operations-reporting.md) is also implemented; [11A accounting foundation](docs/accounting.md) is implemented; [11B reconciliation and exceptions](docs/reconciliation.md) is also implemented; [11C period close and accounting exports](docs/period-close.md) is implemented; [11D inventory valuation](docs/inventory-valuation.md) is implemented; [8.2A employee time clock](docs/time-clock.md) is implemented; [8.2B1 reviewed worked time](docs/reviewed-timesheets.md) is implemented; [8.2B2 pay categories](docs/pay-time.md) is complete; [8.2B3 weekly overtime](docs/overtime.md) is complete; [8.2C reports and categorized exports](docs/timekeeping-exports.md) is complete; [12A problems and chart summary](docs/patient-problems.md) is complete; [12B medication reconciliation and care plans](docs/medications-care.md) is complete; [12C longitudinal measurements](docs/measurement-trends.md) is complete; 13A prescription correction safeguards is next, while 10D awaits its clinical source workflows.

## Inventory and staff operations reports · Phase 10C

Use **Reports → Schedule operations / Stock & purchasing / Workload / Staff coverage** for configured utilization, no-shows, per-stock quantities and unknown openings, gross receipt costs, outstanding purchase lines, planned coverage, target deficits and task/chart aging. Missing configuration remains unavailable; current backlog, current purchase state and historical cutoffs are labeled separately. Purchase costs and workforce measures require administrator permissions; clinical backlog requires chart access. Saved evidence and complete CSV exports preserve quantities/units, ratios, ages and current permissions. See [operations reporting](docs/operations-reporting.md). Scheduled duty is not worked hours, receipt costs are not inventory valuation, and timekeeping remains Phase 8.2.

## Accounting foundation · Phase 11A

Administrators open **Administration → Accounting** to review/adopt the demo USD chart, maintain versioned accounts and source mappings, preview billing transactions or purchase receipts and post balanced, immutable journals. Patient receivables, unapplied credit, noncash allocation, manual/portal/payer clearing and gross purchase-cost accrual remain distinct. Saved lines preserve account/mapping versions and source fingerprints; original-source corrections reverse original posted lines. Duplicate posting, stale previews, incompatible mappings, incomplete sources and unauthorized practice/role access are blocked. No source posts automatically. See [accounting workflow and limits](docs/accounting.md). [11C period close and accounting exports](docs/period-close.md) is implemented; [11D inventory valuation](docs/inventory-valuation.md) is implemented; [8.2A employee time clock](docs/time-clock.md) is implemented; [8.2B1 reviewed worked time](docs/reviewed-timesheets.md) is implemented; next: 12C longitudinal measurements; [11B reconciliation](docs/reconciliation.md) is also implemented; valuation remains 11D.

## Reconciliation and exceptions · Phase 11B

Open **Accounting → Reconciliation & daily checks** for source-to-journal/stock controls, account trial controls, reviewed CSV statement imports, exact-cent receipt matching, unmatched items and attributed follow-up ownership. Saved checks and exception exports preserve reviewed evidence; timing acknowledgement does not hide open items. Bank evidence remains manually imported and synthetic, separate from recorded manual/portal/payer receipts and unapplied patient credit. Daily checks do not lock periods. See [reconciliation workflow, CSV contract and limits](docs/reconciliation.md). [11C period close and accounting exports](docs/period-close.md) is implemented; [11D inventory valuation](docs/inventory-valuation.md) is implemented; [8.2A employee time clock](docs/time-clock.md) is implemented; [8.2B1 reviewed worked time](docs/reviewed-timesheets.md) is implemented; next is 13A prescription correction safeguards.

## Period close and exports · Phase 11C

Open **Accounting → Period close & exports** to review opening/activity/closing controls, acknowledge timing items, save an open snapshot or close elapsed clinic dates. Reviewed reopen preserves old captures; dated financial writes and closed statement matches are protected. Download frozen CSVs or a ZIP bundle with source IDs, original account/mapping versions, correction links and checksums. See [period close workflow and limits](docs/period-close.md). [11D inventory valuation](docs/inventory-valuation.md) is implemented. [8.2A employee time clock](docs/time-clock.md) is implemented. [8.2B1 reviewed worked time](docs/reviewed-timesheets.md) is implemented. Next: **16B availability and patient requests**.

## Inventory valuation and cost reporting · Phase 11D

Open **Inventory → Valuation & costs** or **Accounting → Inventory valuation** to adopt the fixed FIFO policy, review opening/adjustment costs, compare gross acquisition inputs with receipt journals, and preserve valuation captures with six CSV exports. Unknown costs remain explicit; transfers and reversals retain source cost evidence. See [valuation workflow and limits](docs/inventory-valuation.md). Cost of goods sold/remakes follow dispensing; this module does not post valuation journals.

## Personal employee time clock · Phase 8.2A

Open **My time clock** to select an eligible clinic, clock in/out, record actual breaks and view original personal punches. Server timestamps, stale-tab/version checks and one open shift per person preserve the record across overnight shifts and practice switches. Active linked demo staff profiles can use existing logins; no attendance is seeded. Clock-only staff accounts do not receive patient or financial access. See [time-clock workflow and boundaries](docs/time-clock.md). [8.2B1 reviewed worked time](docs/reviewed-timesheets.md) is implemented. Next: **16B availability and patient requests**.

## Corrections and reviewed timesheets · Phase 8.2B1

Open **My timesheets** to propose missed-punch/missing-shift corrections, acknowledge approved changes and submit a fixed period. **Timekeeping review** provides independent manager approval/rejection, returns/reopening and administrator delegation without granting clinical permissions. Original punches remain unchanged; approved intervals update effective totals, and frozen prior approvals remain visible. See [review workflow and boundaries](docs/reviewed-timesheets.md). Next: **16B availability and patient requests**.

### Pay categories and non-worked time (8.2B2)

Open **My timesheets → Pay categories & time off** or `/pay-time` to request holiday, sick, PTO or unpaid hours, review decisions and acknowledge approved changes. Managers use `/timekeeping/pay-time` to adopt editable demo categories, configure holiday calendars/eligibility and independently review entries. Holiday work and premium designations stay separate from time off and never duplicate worked hours. Approved timesheets preserve their source and category versions. See [pay-time workflow and limits](docs/pay-time.md). Next: **16B availability and patient requests**.

### Weekly overtime and pay-hour policy (8.2B3)

Managers use `/timekeeping/pay-time` to assign versioned employer/workweek rules, review employee eligibility, select employer clinics and classify recorded breaks. Employees see weekly progress and warnings in My time clock and policy details at `/pay-time`. Timesheet previews allocate regular/overtime hours using complete fixed 168-hour weeks, including hours outside a partial pay period. Approved evidence preserves policy/source versions and protects dependent weeks. Paid leave and premium designations remain separate. See [weekly overtime workflow and limits](docs/overtime.md). Next: **16B availability and patient requests**.

### Time reports and categorized exports (8.2C)

Managers open **Timekeeping review → Time reports & exports** (`/timekeeping/reports`) to compare scheduled, original recorded, effective and approved hours. Review up to 25 employees across 1–31 clinic dates, resolve exceptions and capture frozen employee/clinic category CSVs with source evidence and a checksum manifest. Complete classified approvals are required; revised approvals produce linked new export versions, while prior downloads retain their bytes. This is synthetic, provider-neutral hour evidence using internal identifiers; no payroll transmission or wage payment occurs. See [workflow and file contract](docs/timekeeping-exports.md). Next main delivery: **12C longitudinal measurements**; leave banks/accruals remain optional **8.2D**.

### Persistent problems and chart summary (12A)

Patient charts now include a **Problems** tab and an active-problem summary with encounter links. Optometrists explicitly promote signed diagnosis/assessment text or document a manual problem, review laterality/verification/status, and append attributed revisions or list reviews. Technicians have read-only visibility. Original encounters remain unchanged; problem changes appear in Activity, latest-update metadata and the patient record export. See [workflow and limits](docs/patient-problems.md). Next: **16B availability and patient requests**.

### Medication reconciliation and care plans (12B)

Patient charts now include **Medications & care** for structured reported/verified medication history, explicit reconciliation against the preserved narrative and clinician-authored follow-up plans. Optometrists explicitly create, update or keep linked clinical work; task and plan revisions save atomically and preserve conflicts/drafts. Clinical history, source text, review outcomes and task evidence remain attributed and export in record schema 7. This does not prescribe medication, infer follow-up intervals or book appointments. See [workflow and limits](docs/medications-care.md). Next: **16B availability and patient requests**.

### Longitudinal measurements (12C)

The patient chart's **Measurements** tab provides source-linked point plots, compatible two-observation differences and complete filtered CSV exports. Signed snapshots are the default; drafts are explicitly provisional. Eye, method/source, units, stage and cylinder convention stay separate. Missing values, uncertain timestamps, unsupported evidence and qualitative acuity remain explicit; no conversions or clinical interpretations are generated. The record ZIP includes `measurement-observations.json` alongside the unchanged schema-7 record. See [workflow, comparison rules and limits](docs/measurement-trends.md). Phase 12 is complete; next: **15B clinical document release and consent**.

### Prescription corrections (13A)

Final prescriptions now support attributed voids and reviewed replacements without changing original issued values or release evidence. Current, expired, superseded and voided states appear across the chart, prescription list, printed document and record export. Replacements require their own paper release; stale reviews, duplicate submissions and competing corrections are guarded. Existing checkout counts exclude prescriptions that cannot be released. See [workflow and safeguards](docs/prescription-corrections.md). Next: **16B availability and patient requests**.

### Contact lens fitting episodes (13B)

Open Contact lens fittings from an exam or the Prescriptions chart tab. The patient workspace records eye-specific trial versions, trial dispensing/handoffs and follow-up assessments with retained visit context, clinician attribution and entered-in-error history. Technicians can record trial handoffs; clinical changes remain optometrist-only. Trial records stay clearly distinct from final prescriptions in screen, print and export, and recommended follow-up dates link to tasks/scheduling without automatically booking. See [workflow and safeguards](docs/contact-lens-fittings.md). Next: **16B availability and patient requests**.

### Finalization and prescription release (13C)

Optometrists can review selected fitting trial versions and follow-up evidence, confirm final values and issue a source-linked final contact lens prescription. Staff have a searchable, paginated Prescription releases queue and a handoff view for printing and recording retained acknowledgment or refusal. Clinical and staff documents share validity/release status; printing and trial dispensing remain separate from delivery. Original fitting, signed exam, issued prescription and release records stay intact. See [workflow and safeguards](docs/prescription-finalization.md). Next: **16B availability and patient requests**.

### Optical dispensing and fulfillment (13D)

Optical orders now connect current final prescriptions to reviewed quotes, frame/lens/contact selections, stock and lot reservations, linked invoices, manual lab packets and delivery. Administrators can cancel issued orders, record full-order returns with explicit restocking, and create separately reviewed linked remake quotes. Paid returns leave unapplied patient credit; refunds remain separate. Known FIFO delivery costs and exact restocked-return reversals are available for administrator accounting review. See [workflow, safeguards and limits](docs/optical-dispensing.md). Phase 13 is complete for the scheduled baseline; next: **15B clinical document release and consent**.

### Clinical orders and manual results (14A)

Open Orders & results from the patient chart or an exam. Administrators maintain a versioned local test catalog; optometrists place patient/exam-bound orders, and clinical staff record manual text and verified clean-document receipts. Clinician-only entered-in-error and cancellation actions preserve original evidence. Receipt stays separate from review and patient notification; complete order/result history appears in Activity and the record export. See [workflow and safeguards](docs/clinical-orders.md). Next: **16B availability and patient requests**.

### Result review and patient follow-through (14B)

The clinical Results & follow-through inbox tracks current receipts, clinician acknowledgment, ownership/due dates and independent manual communication evidence. Failed attempts remain outstanding; new/corrected results require another review. Clinicians can explicitly create a linked task with acknowledgment, preserve contact corrections, reopen work or record an explained exception. Current workflow/task state and original evidence export together. See [workflow, permissions and limits](docs/order-follow-through.md). Next: **16B availability and patient requests**.

### Referrals and outside records (14C)

Clinicians can create patient/exam-bound referrals with preserved destinations and requested records. Clinical staff prepare selected clean documents and original signed exam PDFs with addenda, then separately record actual manual dispatch. Missing responses remain in the referral inbox; response review and patient/clinical follow-through reuse the existing order workflow. Clinician closure, exceptions/reopening and dispatch corrections retain original evidence. Packet creation sends nothing. See [workflow, privacy and limits](docs/referrals-outside-records.md). Phase 14 is complete for the scheduled baseline; next: **15B clinical document release and consent**.

### Adult intake and reconciliation (15A)

Adults with verified portal access can submit visit-linked/general health questionnaires and selected phone/email proposals. Original submissions and corrections remain intact; staff review each field against the current chart. Registration sees contact requests only, while clinical staff reconcile history through attributed native revisions. Contact acceptance requires verification and preserves portal reverification rules. Patient-visible progress excludes staff notes and unreleased chart values. See [workflow, privacy and limits](docs/adult-intake.md). Next: **16B availability and patient requests**.

### Clinical document release and consent (15B)

Open **Patient chart → Orders & results → Portal documents & consent** to review sources, prepare a curated visit summary or issued prescription copy, preview the patient-facing content and explicitly publish/withdraw it. Adults use **Portal → Documents & consent** for protected PDFs and exact versioned practice consent decisions. Administrators manage clinic-authored forms in **Practice settings → Clinical consent forms**; clinical staff review patient decisions through `/clinical-consents` without changing them or exposing private notes. Original PDFs, hashes, publication/withdrawal and consent/review/download evidence remain in staff record exports. No automatic chart publication, paper prescription handoff or external delivery is implied. See [workflow, access and limits](docs/clinical-release-consent.md). Next: **16B availability and patient requests**; dependent/proxy 15D remains deferred.

### Clinical conversations (15C)

Administrators adopt messaging availability, response expectations and urgent-use guidance in **Practice settings → Clinical messaging**. Verified adult patients use **Portal → Clinical messages**; clinical staff use **Work queues → Clinical messages** for unresolved conversations, routing, responsible staff and clinic-date follow-up. Technicians can coordinate privately; optometrists explicitly preview/publish replies and resolve answered conversations. Patient messages reopen review, stale drafts can refresh without losing text, and private notes never enter the patient projection. Original messages, guidance, published replies and private workflow history remain in staff record exports. Messaging starts disabled; no external alerts or automatic chart changes are introduced. See [workflow, permissions and limits](docs/clinical-conversations.md). **15A–15C are complete; 15D remains deferred.** Next scheduled main phase: **16B availability and patient requests**.

### Recalls and waitlists (16A)

Open **Schedule → Recalls & waitlist** or **Work queues → Recalls & waitlist**. Clinicians explicitly release a dated care-plan handoff while private clinical details remain restricted. Reception maintains patient availability, records actual contact attempts and reviews matches for a selected cancellation/manual opening. Booking requires patient acceptance and atomically creates or moves/confirms the appointment with retained recall evidence. Source changes and lost/changed bookings stay visible for review. Nothing is reserved or sent automatically, and booking does not complete clinical care. See [workflow, privacy and limits](docs/recalls-waitlists.md). Next priority: **16.1F all-surface review and sustainable refresh**; 16B resumes after Phase 16.1.
