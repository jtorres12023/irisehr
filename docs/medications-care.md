# Medication reconciliation and care plans — Phase 12B

## Medication history

Open the patient chart's **Medications & care** tab. Optometrists can document and reconcile clinical entries; technicians have read-only chart visibility. Front-desk, administrative-only, timekeeping-only and portal sessions gain no clinical-list access. Current membership and role checks, patient/practice scoping and database clinical policies apply to reads, writes and record exports.

A medication history entry records a name and optional strength, dose as recorded, route, frequency, laterality, start/stop dates and notes. Reporting source distinguishes patient, caregiver, clinician and external records; verification distinguishes reported from clinician-verified evidence. These are **history entries, not prescriptions or medication orders**. No drug/dose lookup, dosage calculation, interaction checking, prescribing, pharmacy communication or automatic stopping is included.

Active and on-hold medications remain current entries; stopped and entered-in-error records retain history. Stop dates require stopped status, cannot precede a known start and cannot be future clinic dates. Missing details remain undocumented. Exact matching current name/strength/route/laterality combinations are blocked so the existing entry can be reconciled; this is a textual duplicate guard, not drug equivalence analysis.

Entries are documented manually or explicitly sourced from the medication narrative retained in a signed encounter. Selecting that source displays its exact text but does not populate drug names or convert narrative into active medications automatically. The original patient medication narrative, earlier signed snapshots and PDFs remain unchanged.

## Reconciliation

Review the original narrative alongside the structured current/on-hold list, explicitly acknowledge both and record a reason. Outcomes are **reconciled**, **confirmed no current medications**, or **unable to confirm**. Empty data never silently establishes none. Confirmed none is unavailable while active/on-hold entries remain. The outcome retains reviewer, time, original narrative snapshot and a fingerprint of that narrative and current medication revisions.

Changes to the structured list or original narrative invalidate current reconciliation. Historical reviews remain preserved. Uncertainty stays visible in the chart and summary; reconciliation does not change an entry's verification automatically or delete historical narrative. The UI displays the latest 20 reviews; the full bounded review history is retained in record export.

## Care plans and work

Clinicians enter a title, details, active/completed/cancelled/entered-in-error status, optional related persistent problem and an explicit follow-up clinic date. A plan can be manually documented or explicitly sourced from a signed encounter's plan text. Related problems and encounter sources must belong to the same patient and practice; a fresh link cannot use a problem entered in error. Existing affected links remain visible for review. No interval, appointment or task is inferred from the description or date.

A plan revision requires an explicit work choice:

- **No task**: retain the plan without creating work.
- **Create**: create one clinical task with the reviewed title/details, follow-up date, owner, priority and open status. An active plan and explicit date are required.
- **Update**: synchronize the existing clinical task using its reviewed current version, selected owner/status/priority and the plan's new title/details/date.
- **Keep unchanged**: record that the clinician reviewed the current task and deliberately left it as-is, even if the plan is completed/cancelled or its follow-up date changes.

Task updates for completed/cancelled plans must select completed/cancelled work. A plan marked entered in error can explicitly cancel its work or retain it unchanged. Plans never close tasks silently. Task creation/update and the clinical revision commit atomically using the existing work service and attributed event history. Invalid owners, incompatible task choices, stale versions or failed clinical writes leave both sides unchanged. Current task changes made independently through the work queue are displayed, and the next plan save must review the current task version. Tasks remain clinical; operational/foreign-patient tasks cannot be linked.

The clinical summary shows medication evidence status/current names and active care-plan dates/task links. This is documentation and operational follow-up; it does not book an appointment or send a notification.

## Evidence, drafts and limits

Clinical changes append immutable, numbered revisions with actor, reason, source snapshot and work choice/evidence. Original source identity and text remain fixed across corrections. Entered-in-error records are terminal; add a new entry if needed. Changes to descriptions, administration, status, dates or problem links remain visible in revision history and patient Activity. Reconciliation is classified separately as a review; clinical edits participate in the chart's latest-change stamp.

Only one medication/plan/reconciliation editor is active at a time. Switching with unsaved data asks before discarding it. Failed or stale saves retain the draft; unchanged operation retries return the saved revision without duplicate work. Per-patient locking and optimistic entry/task versions prevent competing edits from silently overwriting evidence.

Patient record export **schema 7** adds `medicationsCare`, including current entries, full clinical revisions/reconciliations, original narratives/source snapshots and linked current work. Prior revision task snapshots preserve what was reviewed then; current task state remains distinct. Original signed PDFs and medication/history narratives are not rewritten. Existing signed-document medication history remains its original narrative capture; this delivery's longitudinal evidence is separately attributed in the chart and export.

Migrations 49–51 add immutable clinical revisions/reconciliations, role/portal policies, patient-safe source/task links, historical-date/status/duplicate guards, exact signed source text and task-version evidence, and explicit work cancellation for erroneous plans. The shared chart mutation uses patient-row then clinical-list locks. Work creation/update executes inside that same transaction. No billing amount, stock quantity or attendance record is changed.

Bounds are 500 combined medication/care-plan entries, 5,000 clinical revisions, 100 recent signed encounters for source selection, 500 assignee memberships and 20 reconciliation reviews displayed. Complete reconciliation export is bounded at 5,000 reviews. Writes stop before exceeding entry/revision limits; oversized evidence fails rather than returning a partial clinical list.

**12B and [12C longitudinal measurements](measurement-trends.md) are complete. Next: 13A prescription correction safeguards.** Readiness, hardware, live service integrations and controlled pilots retain their later phases. This remains a synthetic-data application.
