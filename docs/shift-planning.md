# Shift planning and availability · Phase 8.1B

Open **Staff & coverage → Weekly shifts & leave**. The planner uses Monday-starting weeks and the practice timezone. The daily board and Today continue to show current manual and published coverage. Staff scheduling never changes patient appointment hours, moves appointments, completes work tasks or records attendance.

## Templates and weekly rosters

Administrators can maintain named shift templates with weekdays, duty, location and local start/end times. An end time earlier than the start means the following day. Applying a template copies shifts for a selected staff member into the current draft. Copied shifts can be edited or removed individually; later template changes do not rewrite existing drafts or published rosters. Retire a template to remove it from the apply picker while retaining its history.

Only administrators see drafts. Add custom shifts or apply a template, then save the draft with a reason. Conflicting drafts remain editable and show blockers during review. Staff see published revisions only. Saving a draft never changes daily coverage or an existing publication.

To publish, explicitly review the saved draft and give a publication reason. Publishing rechecks source state and rejects stale roster versions, changed coverage/availability/leave or practice timezone, inactive or ineligible staff, unavailable linked accounts, retired duties, duplicate/overlapping draft shifts and existing coverage conflicts across locations. Approved leave and recorded unavailability block publication. Pending leave requests require an acknowledgment. Ambiguous or nonexistent local times require correction; shifts last at most 24 elapsed hours, start within the selected week and may finish on the following Monday. A draft contains at most 200 shifts.

Publishing atomically adds or updates linked daily assignments and cancels removed ones. Existing manual coverage remains separate and is included in conflict checks. Published assignments must be edited through their roster, rather than independently on the daily board. Each revision retains its original work display names, duties, locations, shift times and publication timezone in an immutable snapshot. Legacy synthetic revisions without a recorded timezone remain labeled as such. Staff can view prior revisions through independently paginated history. A saved edit leaves the current published revision in force until another revision is explicitly published. Publishing an empty saved draft explicitly removes that roster's active coverage while retaining previous revisions and assignment history.

## Availability

Employees with a linked staff profile may maintain their own availability intervals; administrators may maintain them for any staff member, including staff without login accounts. An **Available preference** describes a known preference. Time outside such intervals remains unknown, rather than being treated as unavailable. **Unavailable** intervals block new manual coverage and roster publication; existing assignments remain visible and are flagged for review. Overlapping available/unavailable intervals are permitted, with unavailability taking precedence.

Availability records can be edited or cancelled with a reason. The planner lists intervals intersecting the selected week, including overnight intervals, and shows overlapping coverage counts. Availability is distinct from employment, published shifts and clocked attendance.

## Leave and absence

Employees can submit their own leave requests and withdraw pending requests. Administrators can submit requests on behalf of staff, approve or reject pending requests, and cancel approved leave. The statuses are **REQUESTED**, **APPROVED**, **REJECTED**, **WITHDRAWN** and **CANCELLED**. Requests are not silently treated as approved.

Original request dates and scheduling notes are immutable. Withdraw and submit a replacement if the requested dates or note need correction. Intervals may span up to 90 days. Keep notes to necessary scheduling information. Only the employee and administrators receive request notes, decision reasons and private change history. Colleagues may see operational coverage warnings, without leave notes or personal reasons.

Before a decision, explicitly review the current request and overlapping coverage. Approval affecting active assignments requires an additional acknowledgment. If coverage changes after review, the decision is rejected until it is reviewed again. Approval retains existing assignments and flags them on the weekly planner, daily board and Today summary. It does not silently cancel shifts or patient visits. Rejecting or withdrawing a request does not create an absence. Cancelling an approval ends its scheduling restriction while preserving the decision trail.

The requests list includes all dates so managers can act on future requests without finding the correct week first. Staff and status filters apply to that list. Availability, requests, publications and private history paginate independently.

## Coverage warnings and integrity

The daily and weekly views show assignments needing review after employment, linked account, duty/location eligibility, approved leave or unavailability changes. Pending leave remains distinguishable from an approved absence. The collapsed daily-duty summary evaluates complete current manual and published coverage across all locations, including assignments beyond displayed pages. It reports duties without any eligible assignment in each day; it does not assess hourly coverage, ratios or minimum staffing. Historical publication snapshots remain unchanged and are labeled separately from current warnings.

All writes revalidate practice membership and share the existing practice staffing transaction lock. Versioned requests, unique operation keys and immutable events provide stale-write protection and unchanged retry handling. Concurrent leave approval and publication either validate the current source or require a fresh review. Database protections preserve identities, leave request evidence, coverage-to-roster linkage, publication order and immutable revisions. New tables enforce practice isolation and explicitly deny patient-portal reads and writes. Unsaved navigation is guarded, and failed or stale saves retain local drafts. Reconcile stale edits after reloading the current source.

[8.1C](coverage-handoffs.md) implements provider-team duties, explicit break coverage, attributed work reassignment and configurable coverage targets. Accruals, payroll rules and timekeeping are outside 8.1B. Optional timekeeping remains Phase 8.2 after inventory, reporting and accounting.
