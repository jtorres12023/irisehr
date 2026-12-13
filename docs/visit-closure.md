# Visit checkout and appointment exceptions

Phase 8C separates chart signing, patient departure, outstanding work and scheduling changes. Open **Visit checkout** from an exam or appointment detail, or **Review visit checkout** from Work queues. Calendar cards and Today link to **Appointment details & history**.

## Checkout and unfinished work

The operational checklist starts pending: follow-up scheduling, patient documents/prescription handoff, and billing handoff. Staff explicitly record addressed or not-needed items; not-needed items require an explanation. Keep notes operational and avoid clinical findings or payment amounts in this shared staff workspace.

Front desk, administrators and optometrists can save progress, complete checkout and reopen its checklist. Technicians have a read-only operational view. Current membership/role checks apply to every write. The summary exposes documentation outstanding, counts of open clinical/operational tasks and prescriptions without recorded release; it excludes clinical task titles/notes, chart findings and financial amounts.

Completing checkout requires review confirmation. Any pending checklist item, unsigned chart, open linked task or unreleased prescription requires a separate unfinished-work acknowledgment. Completion marks a linked active visit completed but leaves its chart, tasks, prescriptions and financial ledger untouched. A visit without an appointment can also have checkout records.

**Signing a chart no longer completes its appointment.** Signing remains a clinical action; checkout records departure explicitly. Earlier completed appointment statuses are preserved without fabricating checkout evidence. Reopening checkout does not undo recorded departure or reopen a signed chart.

Work queues independently paginate checkout review. Unrecorded/open checkout remains visible for active or signed visits; closed checkout also remains visible while its checklist, documentation, linked tasks or prescription-release work is unfinished. Acknowledging unfinished work does not hide or complete it. Signed-chart and task lists retain their own lifecycle and permissions.

Checkout changes retain versioned before/after records, the outstanding-work summary, actor, time, reason and acknowledgments. Source fingerprints protect against chart, demographics, billing, prescription-release or task changes. A closed record with later source changes keeps its earlier evidence and shows that current information changed. Staff may reopen for further review.

## No-shows and corrections

Appointment details provide explicit **Mark no-show** and **Correct no-show to scheduled** actions with a reason, review confirmation, expected version and idempotent request key.

A no-show requires a scheduled appointment whose start has passed and which has no encounter. Checked-in or started visits cannot be marked missed. Future appointments cannot be marked no-show. Correcting a mistaken no-show preserves the original event and rechecks overlap before restoring the booking. A late arrival can be corrected, checked in and started through the ordinary workflow.

Cancelled/no-show appointments do not occupy availability and cannot start an encounter or request new appointment eligibility. They remain in scheduling history. Existing prepared notification previews are suppressed on no-show/correction and are not restored automatically.

## Rescheduling

Choose **Find a new appointment time** from appointment details. The calendar keeps the patient fixed, preserves the source version while browsing, and reuses normal duration/provider/location selection, open-start suggestions and next-available search. The source appointment is excluded only from its validated rescheduling availability query.

Review the patient, provider, location and new time, and supply a rescheduling reason before saving. The server repeats future-time, active-provider, patient/location scope, working-hours, time-off, provider and patient conflict checks under the shared scheduling lock. Overlap checks span locations. Invalid/ambiguous local DST times are rejected.

Only unstarted scheduled, cancelled or no-show appointments can move. An appointment with any encounter retains its attendance/source association; create a separate booking when a new visit is needed. Concurrent attendance changes and encounter creation use the same schedule serialization. Stale source versions reject changes while retaining local edits.

A successful move keeps the appointment ID, appends the original and revised booking snapshots, clears old confirmation, and suppresses old notification previews. It creates no fresh notification or confirmation. Staff can record a new confirmation from the updated calendar. Started encounters, signed records and financial entries are not moved or rewritten.

## Revision history and exports

Every new appointment insert/update appends an immutable `AppointmentRevision`; the database advances its version, protecting status/confirmation actions from stale schedule views. History retains provider/location IDs, times, reason, attendance, confirmation and actor metadata. Historical snapshots present UTC instants in the practice timezone. Existing records received an explicitly labeled baseline snapshot; older audit history remains intact. Older zone-less UTC snapshot values are projected canonically without rewriting originals.

Patient Activity links scheduling/checkout changes to their detail pages. Authorized chart ZIP schema version 5 includes appointment revisions and `visitClosures` with immutable events; `appointmentRevisionTimeBasis` identifies UTC. Practice isolation and restrictive portal policies protect all new tables. The patient billing portal does not expose this staff workflow.

All development/verification uses synthetic records and local fixtures. No real notification, payment, device validation or controlled pilot is involved. Staffing/coverage (8.1) and timekeeping (8.2) remain separate roadmap work.
