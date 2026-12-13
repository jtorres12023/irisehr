# Phase 16.1F — Sample workflows, acceptance and maintenance

Implemented December 3, 2026. This completes the realistic-practice data round before **16B availability and patient requests**. Open [Sample workflows](http://localhost:3002/demo) in the isolated populated preview. Its footer link and Overview reminder appear only in the demo/test environment; the original application remains at http://127.0.0.1:3000.

## Walk through the practice

Use the [existing demo staff accounts](demo-practice-foundation.md). Links follow the selected practice and actual role permissions. Patient links resolve current IDs within that practice; switching to Riverbend does not expose Meadow's featured patients. Clinical descriptions are omitted for reception and administrative accounts. Technicians retain permitted chart access without financial or manager links. The guide grants no new permissions.

| Role          | Start with                                                    | Continue into                                                                                                                   |
| ------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Reception     | Sample clinic day, patient search/registration, work queues   | All five calendar views, insurance preparation, billing, optical orders, collections, prescription handoffs and recalls         |
| Clinician     | Twelve featured charts and their longitudinal history         | Draft/signed exams, measurements, fitting episodes, prescriptions, orders/results, referrals, intake, consent and conversations |
| Manager       | Published coverage, reviewed hours and the owned stock report | Catalog/receipts, valuation, accounting/reconciliation/period snapshots, payroll artifacts, settings and audit history          |
| Technician    | Own time clock/timesheets and clinical work queue             | Chart review, instrument inbox and permitted stock views                                                                        |
| Adult patient | Separate patient portal sign-in                               | Only that patient's released copies, intake, consent and conversations                                                          |

The guide lists twelve connected patient journeys, including delivered/ready/ordered/returned optical work, trial lenses, payer exceptions, a paper statement, open monitoring/referral work, pending intake and a valid waitlist booking. Clinical details remain separate from administrative descriptions. See [clinical stories](demo-clinical-stories.md) and [operational stories](demo-connected-operations.md) for precise source relationships and limits.

The content pass also simplifies registration and connection-setup wording, labels newly rendered prescription sheets as fictional practice records, and directs unavailable general workforce metrics to the implemented specialized time reports. Meaningful unknown, synthetic, simulator, unreviewed and unavailable indicators remain. Original signed/posted PDFs are never regenerated for cosmetic changes. Schedule now has one main landmark; stale inventory detail links return a not-found page.

## Dates stay honest

The pack's sample clinic day is **December 2, 2026**, in America/Boise. The guide shows today's real clinic date alongside it, with explicit links to the sample day and current week.

- Base appointment examples span December 2, 2026–March 1, 2027. Benjamin's later recall booking retains March 2, 2027.
- Published staffing examples cover November 30–December 13, 2026.
- Approved worked-time examples and the frozen export cover November 16–22; the next week's separate paid-time entries are not part of that export.
- Clinical effective dates retain historical meaning; actual import, signing, posting, authentication and audit clocks continue running.

An elapsed calendar window is explained in the guide and status output. An empty current day does not mean the sample failed to load. Existing history is never moved forward to make the dashboard look busy.

## Supported maintenance

Run from the project directory using its existing local environment. These commands derive the marked `iris_demo` target without switching `.env` or the original server.

```sh
npm run demo:status              # read-only dates, loaded packs and calendar coverage
npm run demo:verify              # read-only ownership and cross-domain controls; private JSON receipt
npm run demo:checkpoint          # consistent database archive, file manifest and attachment copies
npm run demo:verify-checkpoint   # hash files, restore into a new temporary database, compare all tables
```

`demo:verify` checks missing/changed owned records, balanced journals, historical visit dates, preserved signed evidence, nonnegative stock-ledger totals and the saved time-export structure. It returns a nonzero exit status when review is required. It preserves unknown/manual records and never repairs or adopts them. These captured checks are demo acceptance, not clinical or payroll certification.

Checkpoints live separately under `.local/demo/checkpoints/`, use the demo's `.local/demo/documents` attachment root and include a private archive/file manifest. Database-stored PDFs are inside the archive. Verification checks hashes, sizes, declared attachment integrity and database identity before restoring. It compares all captured table counts and content fingerprints. Only the newly created, marked temporary verification database is removed. No current source/demo database is restored over or reset. The latest complete checkpoint is selected; incomplete folders are preserved, while a corrupt complete checkpoint fails verification rather than silently falling back.

Original preservation commands remain distinct: `demo:baseline` / `demo:verify-baseline` use `.local/demo/baselines` and the original document root. Managed demo/test environments cannot accidentally use that source-backup path. Keep these private local archives and receipts out of version control; they are not a substitute for an off-machine backup service.

For a safe repeat load, preview the four existing packs first, then replay the unchanged pack versions:

```sh
npm run demo:load
npm run demo:catalog
npm run demo:clinical
npm run demo:operations
# After reviewing those previews:
npm run demo:load -- --apply
npm run demo:catalog -- --apply
npm run demo:clinical -- --apply
npm run demo:operations -- --apply
npm run demo:verify
```

Successful replay creates no domain rows or duplicate stock, payment, clinical or payroll history. Registered native advancements are checked through their immutable chains. Missing evidence, changed owned rows or authored-source drift block replay and require review; replay does not overwrite legitimate later staff work. Normal unclaimed sessions/audit events remain preserved.

For new dates, create future appointments, staffing and other work through their native workflows. A full reset, automatic redating and automated creation of a replacement snapshot are **unavailable**. A future pack/snapshot requires an explicit reviewed design and isolated target; changing `--anchor` is not a supported refresh of this loaded immutable practice.

## Acceptance coverage and deliberate limits

The broad acceptance suite is `tests/e2e/demo-acceptance.spec.ts`, using isolated `iris_e2e` on port 3001. It walks the role journeys above on desktop and representative reception/clinical journeys at 390px, checks client errors/overflow, original signed-PDF hashes, patient ZIP contents/chronology, invoice/statement/optical PDFs and inventory/period/payroll/report exports. Separate checks exercise tenant denial, technician export denial and portal separation. It does not run the full application regression or repeat every mutation previously tested in each domain.

Empty document/import queues are legitimate: no physical device upload, fabricated clean attachment scan or live connection is asserted. Payer outcomes and money remain local simulations; statements and packets do not imply external delivery. New receivables have current posting dates, so aging is current rather than artificially overdue. Bank reconciliation remains unavailable without a real statement source. Saved reports remain creator-scoped; unavailable general metrics are not invented zeroes. Adult-only portal examples do not implement dependent/proxy access.

Private evidence is recorded in `.local/demo/phase-16-1f-verification.json`, `.local/demo/review/acceptance-*`, `.local/demo/acceptance/`, checkpoint restore receipts and `.local/e2e/review/acceptance-surfaces.json`. The original database and its immutable records remain preserved. Feature expansion resumes with **16B**; hardware, live connections, readiness validation and controlled pilots retain their later roadmap positions.
