# Staff directory and daily coverage · Phase 8.1A

Open **Staff & coverage** in the sidebar. Today includes a compact summary linked to the board. Coverage uses the practice timezone. Filter by date, location or My coverage; cancelled assignments are hidden unless requested. The staff directory supports name search, inactive employment and independent pagination. Coverage and change history each have their own pages.

## Staff and permissions

Administrators manage work display names, active employment, eligible job functions and locations. Profiles may represent staff without an application account. An optional link to an existing active practice account enables My coverage and Your staff profile. The account link is permanent; it cannot be repurposed for another person. Duplicate links and accounts from another practice are rejected.

All active practice staff can see operational names, functions, locations and coverage. Only administrators receive the account picker and change reasons/history. No personal contact details, compensation, leave reasons or other HR records are collected. Being an optometrist or front-desk user alone does not grant staff management. Existing login membership, active account and role checks remain authoritative. Changing employment or a job function never grants or revokes login or clinical permissions.

Configurable starter duties are Check-in, Pretesting, Checkout, Optical, Billing, Office management and Optometrist. Job functions describe work rather than application roles. Administrators may create, rename or retire them. The synthetic seed adds editable profiles for the existing demo accounts and preserves existing edits when repeated. No coverage or attendance is fabricated.

## Manual daily assignments

Assign one staff member to one duty and location for a local start/end interval, up to 24 hours. Split a shift into adjacent intervals for different duties or locations. Only active staff eligible for that duty and location can receive coverage. Approved leave and recorded unavailability now block new manual assignments. Published roster assignments must be edited through the weekly planner. Linked accounts must remain active. The service rejects overlapping assignments for the same person across all duties and locations, including concurrent requests. Ambiguous and nonexistent daylight-saving times are rejected for explicit correction. Overnight intervals appear on both relevant clinic dates.

Edit or cancel an existing assignment with an explanation. Cancellation keeps the original record and history. Restoring an assignment repeats eligibility and overlap checks. After employment, account, duty or location eligibility changes, existing affected assignments remain visible with a needs-review label. No appointment is moved, blocked or cancelled. Staff must explicitly correct or cancel coverage; unfinished patient tasks are preserved.

“No active assignment recorded” lists duties with no eligible assignment anywhere in the selected day and location selection. It considers the complete roster, including records beyond the first page. It does not claim that each hour is covered, establish staffing ratios, or imply someone is present or available. Team and My coverage use the same operational coverage model; My coverage filters by the linked account.

## Change integrity

Every management change requires a reason, current version and unique request key. An unchanged retry returns the original result; a changed request cannot reuse the key. A practice-wide transaction lock serializes competing edits and overlap checks. Immutable events record before/after details, actor, reason and time in the same transaction as the change. Profiles, job functions and assignments cannot be deleted or updated without advancing their version; linked profile identity is protected in the database. The history UI displays readable changes and paginates independently. New tables use practice row isolation and explicitly deny patient-portal access.

Failed saves retain local drafts; unsaved navigation prompts before discarding edits. A stale version requires reloading and reconciling with the current record. Source state is checked on the server for every write, regardless of which controls are visible.

## Following phases

[8.1B](shift-planning.md) implements shift templates, weekly draft/published rosters, availability and leave requests/approval. [8.1C](coverage-handoffs.md) implements provider-team duties, break coverage, attributed open-work reassignment and configurable coverage targets. [Personal employee timekeeping (8.2A)](time-clock.md) is implemented after inventory, reporting and accounting; [8.2B1 reviewed worked time](reviewed-timesheets.md) now adds corrections, independent review, employee acknowledgement and frozen timesheet approvals. Active profiles linked to individual accounts and eligible locations enable clock-in independently of clinical roles. Manual assignments remain distinct from published roster assignments; neither is a clock event.
