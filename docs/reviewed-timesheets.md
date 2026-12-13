# Corrections and reviewed worked time · Phase 8.2B1

Employees open **My timesheets**, also linked from **My time clock**. Managers open **Timekeeping review**, select an employee and review their correction requests and submitted periods. This release approves recorded working/break intervals; it does not calculate payable categories, overtime, leave credits or wages.

## Independent manager access

Practice administrators have review access. From the review workspace, an administrator may grant/revoke delegated timekeeping-manager access with a reason, explicit review and current access version. Delegation is separate from clinical/financial roles: an active account with no application roles can manage timekeeping without receiving patient, inventory, billing, reporting or accounting permissions. Enabling delegation requires an active practice account; revocation is checked on the next request.

Managers may read the practice's linked employee time histories, including historical records for inactive profiles. Ordinary personal clock/history views remain personal even for administrators. The manager workspace is an explicit privileged surface. Employees cannot switch another person's identifier into their personal timesheet route. Every read/write rechecks active account/membership, current roles and portal restrictions.

A manager cannot approve/reject their own correction or approve/return/reopen their own timesheet. Another authorized manager must perform those actions. A manager may propose and approve a correction for another employee; employee acknowledgement is still independently recorded. Only the employee can acknowledge an approved correction or withdraw their own pending request.

## Correction proposals

Choose an existing shift or **Missing entire shift**, then enter the actual start/end, actual breaks, location and reason. Existing shifts retain their original location. Missing shifts require a location from the employee's linked profile. Corrected shifts must be complete, end no later than now and span at most 72 hours. Up to 20 ordered, non-overlapping break intervals may be supplied. Missing/nonexistent daylight-saving times are rejected; an advanced explicit-offset timestamp option distinguishes repeated local hours. No break is assumed automatically.

A request records the proposed interval, original evidence, requester, reason, recording time and source fingerprint. Requests do not change totals. A manager approves or rejects the immutable proposal; an employee may withdraw a pending request. A clock/source or approved-correction change since the proposal makes it stale. Reject/withdraw and submit fresh evidence rather than silently updating an old request. Approval rejects overlapping effective intervals or an outdated correction revision.

After approval, the employee acknowledges the exact immutable correction. Until acknowledgement, the corrected interval is visible but its timesheet cannot be submitted/approved. A replacement correction explicitly supersedes the current approved revision; earlier proposals, decisions and acknowledgements remain visible. A newly approved replacement needs its own acknowledgement.

Original punches and their timestamps are never edited or fabricated. When a missing clock-out is approved, its original session receives a derived resolution reference. The original working/break status, last punch and absent clock-out remain intact. The resolution releases the unique open-shift slot so the employee can clock in again. Later clock actions on that resolved original are rejected. Clock totals/history use the latest approved interval and label it as a correction; **Original punch history** still shows the real original sequence. Missing-whole-shift corrections have no invented physical clock records.

## Periods, submission and approval

Create a fixed period of 1–31 clinic dates ending no later than today. Periods for the same employee/practice cannot overlap, including drafts. Dates and timezone remain fixed; periods cannot be deleted. The initial states are:

**Draft → employee submission → independent manager approval**.

The employee reviews fresh evidence, acknowledges the action and submits with a reason. A manager independently previews fresh evidence before approving. An approval must retain the exact submitted source fingerprint and snapshot. If sources changed, return the period to Draft for a fresh employee submission. Only elapsed clinic dates can be approved; today's work is still open to new activity.

Submission/approval is blocked by:

- Open shifts or incomplete original punch evidence.
- Pending corrections affecting original or proposed period time.
- Approved corrections awaiting employee acknowledgement.
- Overlapping effective shift intervals.
- Original shifts exceeding 16 hours without an independently reviewed correction, including a correction confirming unchanged times.

A manager can return a submitted period or reopen an approved one with a reason. Reopening returns it to Draft without overwriting the old approval event. All review versions retain actor, reason, fingerprint and frozen source/total evidence. Approved periods resist new backdated clock sources and correction changes to their original/effective intervals. Reopen all affected approved periods before approving such a correction; unrelated later dates remain available for clocking.

## Time evidence and boundaries

Periods and manager visibility are practice-scoped. [B3](overtime.md) aggregates reviewed employer clinics within this practice and classifies complete workweeks; cross-practice aggregation remains unsupported. Working and break totals use exact elapsed UTC milliseconds clipped to the period's fixed clinic-day boundaries. Overnight/DST behavior follows the clock foundation. A break interval is recorded time, not an unpaid-break policy decision. Manager review does not transform recorded time into payroll payment or certify that a jurisdiction's compensation rules have been applied.

Raw sessions, original punches, latest approved correction revisions, pending requests, employee acknowledgements, overlap checks and period snapshots remain distinct. Source fingerprints are recomputed under the same per-user lock as clock actions. Idempotency keys protect unchanged retries; concurrent reviews cannot both approve stale source versions. Directory labels, original punches and prior frozen approvals remain preserved. Drafts survive rejected/stale actions and unsaved navigation warns before discarding them.

Employee sources, corrections, timesheets and period event history paginate independently at 20 records. Source review currently bounds each employee/practice to 1,000 original sessions, 1,000 correction requests and 5,000 punches/decision events. The manager directory/access list is bounded at 500. These cumulative bounds are not removed by narrowing a period; oversized evidence fails rather than producing partial totals. A larger-history adapter, period cancellation/retirement and broader HR workflows remain future extensions.

Additive migrations 40–41 add append-only review operations/proposals/decisions, versioned timesheets and immutable period events, delegated manager flags, derived open-shift resolution, private policies and database review/source guards. New metadata uses explicit UTC recording times. Existing clinical, financial and inventory sources are not rewritten. Shared clock-only authentication remains restricted to explicitly opted-in timekeeping surfaces and the application shell/practice switch.

**8.2B1 and [8.2B2 pay categories](pay-time.md) are complete.** New timesheet snapshots include pay-entry lineage, separate paid/unpaid non-worked hours, holiday-work/premium evidence and unresolved pay issues. Older approved snapshots remain frozen. [8.2B3 weekly overtime](overtime.md) is also complete: schema-3 snapshots retain complete dependent weeks, reviewed policies and regular/overtime allocations. [8.2C reports and categorized exports](timekeeping-exports.md) is complete. Next is **13A prescription correction safeguards**; leave banks remain optional 8.2D. This remains a synthetic-data prototype.
