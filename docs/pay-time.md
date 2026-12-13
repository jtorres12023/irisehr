# Pay categories and non-worked time — Phase 8.2B2

## Workflow

Employees open `/pay-time` from My timesheets. Administrators and explicitly delegated timekeeping managers open `/timekeeping/pay-time`, choose an employee and review the same evidence. Delegation does not grant patient-chart or financial access; inactive accounts/memberships and portal sessions cannot use this workflow.

A manager explicitly adopts the editable demo categories: holiday time off, sick, PTO/vacation, unpaid time and holiday-work premium. Each category has an append-only name, payroll mapping, active state and all-active or selected-employee eligibility. Changes affect new proposals; previously approved entries retain their original mapping versions. These codes prepare for later exports and do not execute payroll.

Managers configure versioned holiday calendars, clinic dates, timezone, eligibility and suggested minutes. Suggestions never create hours automatically. Holiday time off and premium proposals reference a recognized holiday. Actual holiday work is calculated separately from completed, effective work segments; overlapping holiday definitions do not duplicate that work.

An employee or manager proposes a dated interval with a location and reason. Another authorized manager approves or rejects it; authors cannot approve their own proposals. Employees acknowledge approved additions, replacements and voids before submitting affected timesheets. Pending proposals can be withdrawn. Corrections append a replacement or void with full lineage rather than deleting an original entry. Moving an entry to another date still requires acknowledgement for the original period.

Sick, PTO and unpaid entries can optionally link the employee's approved staffing leave request when it covers the whole interval. The link stores IDs, dates, status and version, without copying private leave reasons. Scheduling leave alone never creates paid time. A later linked-leave change becomes a review exception; changes affecting an approved timesheet require reopening it first.

## Hours and conflicts

Worked time, paid non-worked time, unpaid non-worked time, holiday work and holiday-premium designations remain separate. Premium designation selects completed work and covers only actual work segments, excluding breaks. It does not add another set of worked hours or calculate a monetary premium. Recorded breaks still await B3 compensation policy.

Non-worked credits cannot overlap an effective shift or its breaks. Duplicate credits and overlapping premium designations require resolution. Real clocking remains available when a previously approved credit conflicts with new attendance; the conflict then blocks timesheet review until corrected. Changed work evidence invalidates a linked premium proposal. Approval rechecks fresh source evidence, current permissions and protected periods under shared locks.

Entries use positive whole minutes, a single clinic date and at most 24 elapsed hours, within 366 days of today. Local times reject nonexistent or ambiguous DST inputs; explicit offsets can identify ambiguous instants. Actual clock evidence retains elapsed milliseconds. Leave balances are **untracked**, never assumed zero or available.

## Evidence and limits

B2 introduced snapshot schema 2; [B3](overtime.md) now extends it to schema 3 with frozen weekly classification. Pay evidence retains entry/category/holiday versions, approval and acknowledgement history, separate totals and unresolved issues. Submitted and approved snapshots remain frozen. Existing schema-1 approvals are preserved; a previously submitted schema-1 period may need return and resubmission to capture the new evidence. Reopening never erases a prior approval. Current category mapping edits do not silently rewrite historical hours.

Migrations 42–43 add immutable category/holiday revisions, pay proposals/events, scoped row policies, independent-review guards, actual-work coverage checks and linked-leave/approved-period protection. Original punches, clinical records and financial/inventory amounts are unchanged. Employee lists are bounded at 500; per-employee evidence bounds are 5,000 category revisions, 1,000 holiday revisions, 1,000 entries, 5,000 pay events and 1,000 linked leave records. Oversized evidence fails explicitly instead of returning incomplete totals. Entry and holiday lists paginate at 20 records.

This is a synthetic-data workflow. Weekly overtime and reviewed break classification are implemented in [8.2B3](overtime.md); [8.2C categorized exports](timekeeping-exports.md) is implemented; leave banks/accruals remain optional **8.2D**. Wage rates, gross/net pay, taxes, payment execution, live payroll integrations and employment-policy validation are not included in B2.
