# Work queues and task ownership

Phase 8A adds **Work queues** in the sidebar, patient work links on the chart/demographics view, and **Follow-up tasks** on an encounter. The overview links its short draft list to the full work queue. This phase uses synthetic records only.

## Finding work

**My work** shows tasks assigned to the current user and, for authorized clinicians, their draft encounters. **Team work** shows all tasks the current role may access and all authorized draft encounters. **Unassigned** shows tasks awaiting an owner; draft encounters already have a provider and do not appear as unassigned.

Tasks can be filtered by patient name/MRN, active/completed/cancelled/all status and overdue dates. Patient search supports name words in either order and limits selection suggestions to 20; use an MRN to narrow results. A selected patient scopes tasks, draft charts and the creation form. Clear that patient selection to find another record.

Tasks and unsigned charts each have independent 20-record pagination and total counts. Draft encounters are read directly from the existing encounter table, oldest first, without a recency cutoff or creating tasks. Task status/overdue filters do not hide draft charts. Due dates are clinic calendar dates; overdue means an active task with a date before the practice's current day. An overdue filter combined with a closed-only status returns no matches.

## Task scope and permissions

Every task belongs to a patient. Clinical tasks may optionally link an encounter belonging to that same patient; operational tasks cannot link encounters. Scope and source associations are immutable after creation.

Clinical tasks require chart permission and are visible to optometrists and technicians. Operational tasks are visible to authorized practice staff, including front desk and administrators. Keep clinical findings and treatment details in clinical tasks. A staff member with only an administrator role does not acquire chart access from the work queue.

Assignees must be active members with an active account and appropriate task permissions. Unassigned is an explicit choice. Tasks assigned to unavailable staff remain in Team work for reassignment rather than disappearing. Services recheck the current actor's practice membership/roles. Patient portal transactions are blocked from both task tables by restrictive database policies.

## Changes and history

New tasks start open and capture title, notes, assignee, due date, priority and source/reason. Staff can move them into progress, complete/cancel them, reassign them or reopen them. Each save requires a reason. Priority labels support staff triage; no external alert or notification transport is enabled.

Every mutation locks the patient, verifies the task version, and appends an immutable before/after event with actor, time and reason. UUID request keys protect unchanged retries; changed reuse is rejected. Competing edits reject the stale version while preserving the local form. Navigation warnings protect unsaved edits. Detail views expose the complete history through independent pagination and readable field changes.

Patient Activity links task changes/access to the task. Authorized chart ZIP exports add `workTasks` with preserved events to schema version 5. Exports capture each task and its events under the same patient lock used for mutation. Clinical and operational task data remains outside the patient billing portal. Existing billing collection tasks retain their independent lifecycle.

## Phase boundary

[Phase 8B readiness and handoff](visit-readiness.md) now adds preparation labels to the unsigned-chart list and an explicit preparation/acceptance workflow from each exam. [Phase 8C](visit-closure.md) adds independently paginated checkout review and preserved no-show/rescheduling history. [Staff directory and daily coverage (8.1A)](staffing.md) is implemented with a Today summary. [Shift planning, availability and leave (8.1B)](shift-planning.md) is also implemented. [Coverage and work handoffs (8.1C)](coverage-handoffs.md) now add reviewed batch reassignment while keeping unselected/unassigned work visible. Timekeeping (8.2) remains planned. Signing a chart does not close tasks. Creating or completing a task does not sign a chart, change the appointment, send a message or move funds.
