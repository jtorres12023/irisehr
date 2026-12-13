# Coverage, provider teams and work handoffs · Phase 8.1C

Open **Staff & coverage → Coverage & handoffs**. Today and the daily staff board show target-gap and break-review counts; Work queues links to open-work reassignment. Filter the coverage date and location separately from the work source and task type. Task selection is independent of the selected date: older open work remains available when shifts change.

## Duty and provider teams

Administrators can assign a recorded manual or published duty shift to an active optometrist, or leave it **Clinic-wide**. The duty, location and interval remain those of the source shift. Split shifts through the daily board or weekly planner if support changes partway through the day. Assignment describes operational support and does not grant chart permissions, change the provider calendar or transfer patient records. Inactive providers or ineligible source shifts are flagged for review. Team changes retain actor, reason, version and history.

## Break coverage

Record the source shift, local break start/end and optional relief shift. Breaks must start on the selected day, fit within eligible source coverage and last one minute to four hours. Local daylight-saving gaps and folds require correction. Relief must be a different person already scheduled for the same duty and location for the whole break, without approved leave or recorded unavailability. Add a manual shift or publish a roster shift for that person first if needed.

A person cannot take overlapping breaks, provide relief while on break, or cover overlapping breaks. If no relief is assigned, explicitly acknowledge the uncovered interval. Relief uses existing capacity and is counted once; choosing a relief shift does not create an additional person. The person taking a break is excluded from capacity during the break.

Edit or cancel with review and a reason. Source shift and the original person taking the break are immutable. A break cannot silently transfer to a new person when the source shift is reassigned; cancel and create a replacement. Relief person changes require explicit renewed review. Legacy synthetic records without captured person identity remain flagged until reviewed or cancelled. Cancellation retains original break times and relief details, including when source shifts have moved, been cancelled or become ineligible. Changes to shifts, employment, roles or availability retain breaks and expose review warnings instead of silently deleting them. A break does not pause work tasks or imply clocked attendance.

## Configurable coverage targets

Administrators configure weekday, duty, location, local opening/closing time and minimum people (1–20). Active windows for the same weekday/duty/location cannot overlap; adjacent windows are allowed. Split overnight targets across two days. Retire targets without deleting their history.

The engine evaluates exact intervals at shift, break, approved-leave and unavailability boundaries. It counts distinct eligible staff profiles from current manual and published coverage, then merges adjacent gaps with the same count. Partial absences reduce coverage only during the affected interval. Available-preference records do not imply unavailability outside their stated intervals. Invalid DST target times and inactive duties create configuration warnings rather than a false sufficiency result.

The target list and warnings paginate independently. Analysis includes the complete source, not just the first displayed page. Without an active target, staffing sufficiency is unknown. These are clinic-configured planning targets rather than actual attendance or enforced appointment capacity. Warnings never cancel, move or block patient appointments, edit provider hours, or change work ownership.

## Reassigning open work

Choose a linked staff profile, including an inactive outgoing employee, or **Unassigned** as the work source. Select operational or clinical tasks, review a recipient or Unassigned, and record a handoff reason. The UI displays 20 tasks per page; a service request supports up to 25 selected tasks. Unselected and unassigned work remains in the existing work queues.

Only open/in-progress tasks with the reviewed version and source owner can move. A batch is atomic: if one task has changed, completed or moved, none of the selection is reassigned. Task status, title, note, patient/encounter binding, due date and priority remain unchanged. Assigning work does not sign a chart, complete a task, mark departure, issue a prescription or send a message.

Existing application permissions apply. Staff may reassign operational work they can already access. Clinical reassignment requires clinical access even for administrators, and recipients must have the appropriate active practice membership plus an active account-linked staff profile. Staff without accounts can provide physical duty coverage but cannot own application work tasks. Recipient access is checked again after patient locks are acquired. Employment and shift changes never automatically transfer or close work.

Each task retains its attributed reassignment event in its existing protected history and patient activity/export workflow. Clinical task snapshots and handoff reasons stay in clinical work history; generic staffing events contain only a nonclinical summary. The coverage page omits task notes and private leave reasons.

## Integrity and permissions

Administrators manage teams, breaks and targets; other staff receive operational read views. Staffing writes share the practice staffing lock, and work batches also lock affected patients in stable order. Version checks, source fingerprints (including practice timezone, eligibility, shifts, availability and existing breaks), explicit review and unique request keys prevent stale writes and duplicate retries. Unchanged retries return the original result. Failed or stale saves retain local drafts. Controls wait for source refresh between sequential changes.

New records enforce practice isolation, immutable identities/version progression and portal read/write denial. Configuration and task histories paginate independently. Existing records, appointments, financial balances and signed documentation remain preserved. No time clock, payroll, external notification or physical device is involved.

Phase 8.1 is complete. [9A inventory catalog and stock ledger](inventory.md) is implemented. Next is **9B: purchasing and receiving**. Optional timekeeping remains 8.2 after inventory, reporting and accounting (Phases 9–11).
