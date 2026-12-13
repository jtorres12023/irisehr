# Time reports and categorized exports — Phase 8.2C

## Review and capture

Authorized timekeeping managers open **Timekeeping review → Time reports & exports** (`/timekeeping/reports`). Choose 1–31 clinic dates and up to 25 explicitly selected employees. Inactive linked staff remain selectable for historical review. This workspace uses timekeeping-manager authority; ordinary staff and patient portal sessions cannot view reports or download artifacts. No patient-chart or financial permission is granted by delegation.

Review scheduled coverage, original recorded work, effective corrected work and approved work separately. Recorded coverage includes published roster assignments and ad-hoc coverage; draft rosters never supply attendance. Missing schedule evidence is **unavailable**, rather than assumed zero. Overlapping duties use a union of scheduled intervals for the employee comparison and produce a warning. Location comparisons retain their own intervals, so overlapping cross-clinic duties need review before summing planned coverage. Original missing clock-outs remain unresolved even when a reviewed correction supplies effective/approved hours. Corrected time does not overwrite original punches.

The report shows employee and clinic regular/overtime totals, policy-paid breaks, holiday time off, sick, PTO, unpaid leave, holiday work and premium designations. Differences between effective time, recorded schedules and approved work are visible. Exceptions identify the affected employee and link to their timesheet review. Selecting another date/employee selection invalidates the preview. Failed/stale capture preserves its reason and acknowledgement; unsaved navigation asks before discarding edits.

Capture requires **whole approved timesheets covering every selected instant without gaps or overlap**, including reviewed zero-hour dates. It never silently exports only approved employees or clips a timesheet to omit unapproved dates. Report previews can display partial periods, but their export remains blocked until the selection includes complete approvals. Timesheets need schema-3, complete weekly classification and source fingerprints matching current evidence. Legacy/unclassified approvals, reopened/draft/submitted periods, pending source changes, missing dates and unresolved policy/category conflicts block capture. Employee and clinic category sums reconcile before the batch is saved.

## Frozen files

A reviewed capture creates an immutable export ID, group ID, version, actor, reason, period, timezone, employee selection and source fingerprint, plus exact approval-event/version references. The artifact bundle contains:

| File             | Purpose                                                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `categories.csv` | Employee/clinic category allocations, source IDs, interval instants, original category mapping and policy versions, and approval references |
| `comparison.csv` | Employee total and clinic rows separating observed schedules, original work, effective work, approved work/breaks and category controls     |
| `evidence.json`  | Frozen comparison, approval snapshots, original/effective source lineage, complete workweek policies and allocation evidence                |
| `manifest.json`  | Export/revision identity and SHA-256/UTF-8 byte counts for the other three files                                                            |

The ZIP also contains the manifest itself. Individual files are available from the saved capture. CSV string cells are quoted and protected against spreadsheet formula interpretation. UTF-8 names, embedded quotes and multiline text are preserved. `duration_ms` and other millisecond totals are authoritative; decimal-hour fields are presentation rounded to eight decimal places. No punch rounding occurs. The comparison CSV has an `ALL_CLINICS` employee-total row followed by clinic-detail rows; do not sum those two levels together.

`REGULAR` and `OVERTIME` include compensable actual work plus reviewed paid breaks. The `component` distinguishes work from break allocations. Their sum reconciles to approved work plus policy-paid breaks. Paid non-worked holiday/sick/PTO remain separate. `UNPAID` does not increase paid-category hours. `HOLIDAY_WORKED` is informational; `HOLIDAY_WORK_PREMIUM` is a designation, not an extra set of paid hours or a dollar premium. Historical pay-entry export codes and category versions are retained even after future mapping edits.

This is **provider-neutral synthetic hour evidence**. Employee and clinic IDs are internal stable identifiers; `REGULAR`/`OVERTIME` are format-v1 codes, while leave/premium codes use the approved category mapping. A future provider adapter must map these identifiers and categories to its own upload contract. No file claims wages have been paid or that a payroll provider has accepted it.

## Repeat downloads and revisions

Download retrieves the stored files rather than recalculating live sources. Repeated downloads preserve identical bytes and deterministic ZIP metadata and record an attributed access audit. Later schedule changes, category edits, reopening or reapproval cannot rewrite an old artifact. A saved capture indicates when an included sheet version is no longer the current approval, and links to newer export versions when present.

To revise a batch, reopen affected timesheets, resolve changes, obtain employee submission and independent manager approval, then review **the original employee/date/timezone selection**. Capture a new version with a reason. The new version links to its predecessor; old versions remain downloadable. An unchanged source cannot create a duplicate capture, and retried identical operation keys return the same result. Competing captures serialize. A different export group cannot include overlapping employee instants, preventing accidental duplicate batches. Batch regrouping, cancellation/retirement and provider import reconciliation remain future extensions.

## Implementation and limits

Migration 46 adds manager-private immutable export records and source links, fixed selection/revision/overlap guards, exact classified-approval checks and deferred full-date-coverage requirements. Links cannot later be appended outside the original frozen evidence. Capture serializes with pay-time, selected employee clocks and staffing changes. Membership/manager authority is rechecked. Portal and tenant policies apply to artifacts as well as UI. Existing source limits remain; this delivery also bounds the employee directory at 500, selected employees at 25, date range at 31 dates, per-employee assignments at 1,000, intersecting sheets at 100, approval events at 5,000, overlapping export candidates at 1,000, allocation rows at 25,000 and total frozen files at 25 MiB. Oversized sources fail explicitly. Export history paginates at 20 versions.

No original clinical, financial, stock or time source is changed by capture. There is no payroll transmission, wage/tax/payment calculation, accounting posting, automatic leave credit or bank/accrual balance. Optional **8.2D** adds leave banks and accrual policies when specified. **8.2C completes the scheduled timekeeping baseline; the next main roadmap delivery is 13A, prescription correction safeguards.** Live payroll integrations, readiness validation, physical devices and controlled pilots retain their later phases.
