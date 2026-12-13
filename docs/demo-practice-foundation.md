# Phase 16.1B — practice, staff, patients and calendar

Implemented December 2, 2026. [16.1C](demo-optical-catalog.md) and [16.1D](demo-clinical-stories.md) are also complete; [16.1E](demo-connected-operations.md) is complete; next: **16.1F all-surface review and sustainable refresh**. The counts below describe B before these extensions. This phase populates the isolated `iris_demo` database. The original `.env`, database and presentation app on port 3000 are preserved.

## Review the new practice

Run `npm run demo:dev`, then open **http://localhost:3002**. The demo login automatically redirects `127.0.0.1:3002/login` to `localhost:3002/login`, preserving query parameters. Use `localhost` for the configured origin checks and to keep browser cookies separate from the original app at `127.0.0.1:3000`. The preview has its own `.next-demo` output and `.local/demo/documents` folder. The launcher refuses unmarked or empty/unloaded demo targets. It never seeds on startup or switches `.env`.

All accounts use the existing local `SEED_PASSWORD`; it is not stored in the manifest or printed in load receipts.

| Account               | Person          | Existing role / scope                                           |
| --------------------- | --------------- | --------------------------------------------------------------- |
| `doctor@iris.test`    | Dr. Alex Morgan | Optometrist + admin, Meadow and secondary Riverbend tenant      |
| `priya@iris.test`     | Dr. Priya Shah  | Optometrist                                                     |
| `tech@iris.test`      | Jamie Lee       | Technician                                                      |
| `elena@iris.test`     | Elena Vasquez   | Technician                                                      |
| `frontdesk@iris.test` | Taylor Reed     | Front desk                                                      |
| `marcus@iris.test`    | Marcus Chen     | Front desk                                                      |
| `optical@iris.test`   | Rachel Bennett  | Front desk operational access; no clinical signing              |
| `manager@iris.test`   | Melissa Grant   | Administrative only, timekeeping manager; no chart/signing role |
| `billing@iris.test`   | Owen Price      | Existing front-desk billing/insurance access                    |
| `samira@iris.test`    | Samira Patel    | Front desk, part-time optical/reception duties                  |

Duties describe staffing responsibilities and do not grant additional permissions. Only the two optometrists can sign clinical evidence. Alex retains the intentional combined clinician/admin role; Melissa demonstrates administrative access without clinical authority. The current role model does not have separate optician or billing-only authorization roles.

The footer identifies the fictional, frozen practice and links to its sample clinic day. Select Meadow Vision if the account has more than one practice. The original seed aliases remain usable in the original environment, independently of these accounts.

## What was loaded

| Data             | Scope                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Meadow Vision    | Boise Downtown and Meridian Village, fictional local addresses                                                                                                                  |
| Secondary tenant | Riverbend Eye Care, Eagle Office, four separate patients; no provider clinic hours/appointments invented there                                                                  |
| Staff            | 10 named accounts/profiles, scoped memberships and six operational duties                                                                                                       |
| Patients         | 80 Meadow profiles: 12 featured people from the plan plus 68 supporting names; four additional Riverbend profiles                                                               |
| Contact details  | Reserved `.test` emails and fictional 555-01xx phone numbers; recorded parent contact for the pediatric profile                                                                 |
| Provider hours   | Alex in Boise Monday–Friday; Priya in Meridian Monday–Thursday and Boise Friday; 9–12 and 1–5 windows; explicit empty hours for unsupported location combinations               |
| Appointments     | 190 dated bookings across the 90-day range beginning December 2, 2026; 20 on the sample weekday, two checked in and a later cancellation; visible openings remain               |
| Exceptions       | A provider meeting, lunch closures, part-time availability and fictional approved leave                                                                                         |
| Staffing         | Two published weeks from November 30, six editable shift templates, 119 coverage assignments, 19 technician/provider links, 10 reception lunch handoffs and 20 coverage targets |
| Attribution      | Importer-attributed staffing/audit evidence and immutable native appointment revisions; actual load/audit timestamps retained                                                   |

The B loader itself created no encounter history, signed exam, prescription, stock, insurance policy, financial posting, paid-time entry, actual attendance, message or notification. Those datasets belong to subsequent subphases. D has now added the authored histories and clinical work; B replay preserves those changes. One planned leave example leaves a visible pretesting target gap; it is not hidden by fabricated coverage.

The frozen anchor is **December 2, 2026**, and the app's clock remains real. On a later date, use the footer's sample-day link or select a calendar date. Availability correctly excludes past appointment starts; a completed clinic day will not offer elapsed slots. Calendar and staffing dates have different horizons: 90 days of appointments, two published staffing weeks. Staffing coverage is not an attendance record or a booking guarantee.

## Prepare, preview, load and verify

```sh
npm run demo:prepare
npm run demo:load                 # read-only preview, no domain writes
npm run demo:load -- --apply      # explicit atomic load of the prepared contract
npm run demo:check
npm run demo:dev
```

Default tooling now uses `demo/practice-pack.v1.1.json`, with source content in `src/lib/demo/foundation.ts`. The earlier contract-only 1.0 manifest/metadata is retained unchanged. The authored-content fingerprint rejects unreviewed content drift. B reservations are expanded for an explicitly selected date; preview/load must use the same mode/anchor as preparation.

```sh
# Preview a different chronology without changing the populated frozen snapshot:
npm run demo:plan -- --rolling --anchor=2027-03-15
```

A different populated snapshot cannot be silently installed beside the current one in `iris_demo`; preparation refuses adoption. Environment rotation/retirement/refresh are still future work. The authoring utility is not a refresh command: content edits need a deliberately reviewed new pack version.

The load transaction creates **698 directly planned rows and 190 native appointment-history rows**, with **888 ownership claims**. It validates clinic hours/blocks, appointment and staffing overlaps, absence conflicts, duty/location eligibility and lunch-relief relationships. Existing owned rows must match their original fingerprints. Changed, missing, unclaimed conflicting or foreign-owned IDs block the entire load; nothing is deleted or overwritten. Unrelated unknown/manual rows remain unclaimed and preserved. Credentials are initialized only for newly created accounts and are never reset on replay.

Native revision UUIDs are generated by the existing database trigger and recorded after insertion rather than predicted. A claim is permitted only for the exact initial revision/snapshot created in the same database transaction as its unchanged owned appointment and original ownership claim. Native metadata includes that parent/proof relationship. The first local load's trigger-default attribution is retained unchanged; its exact native rows were subsequently claimed using this transaction proof. New loads set explicit importer attribution before appointment insertion. No immutable history is rewritten to make it look cleaner.

Initial verification found zero unknown/unclaimed domain rows. Replaying the load inserted zero rows and created zero additional claims. Each preview/load saves a timestamped private receipt under `.local/demo/plans`; `demo:check` reports actual row integrity separately from the static reservations. Normal app use may add sessions/audit rows or change profiles/appointments, and those changes will be preserved. A later replay can therefore be blocked intentionally rather than restoring an earlier sample state.

## Verification and limitations

Focused loader/guard checks and browser scenarios cover deterministic identities, explicit chronology, atomic failure rollback, idempotence, native ownership, changed/missing/conflicting records, the populated roster/calendar, published staffing, separate tenants and reception booking a new caller. Browser review uses a namespaced copy of the authored pack in **`iris_e2e`**, never the presentation or demo dataset. The public demo command refuses automated-test contexts; test fixtures enter only through the managed runner's isolated connection guard.

No new database migration or external service is required for B. Product verification/stock loading, authored clinical histories and connected financial/reporting scenarios remain **C–E**, with the complete role-based content/visual review in **F**. See [dataset plan](realistic-demo-data.md) and [environment foundation](demo-data-foundation.md).
