# Contact lens fitting episodes — Phase 13B

Status: Complete for synthetic development. [13C clinician finalization and release follow-through](prescription-finalization.md) is now complete. Next: **13D optical dispensing and fulfillment**.

## Where to start

Open **Contact lens fittings** from an exam, or **Contact lens trial fittings** in the chart's Prescriptions tab. The workspace is patient-specific and keeps structured fitting evidence separate from the original encounter and final prescriptions.

An active practice optometrist can start a named episode, add trials, revise or discontinue them, record follow-up assessments, change episode status and mark mistaken handoff/follow-up records entered in error. Technicians can read the fitting history and record trial lens handoffs; they cannot change trial parameters or record clinician assessments. Front-desk/administrative users without clinical roles cannot read this clinical workspace. Current membership, active user, practice scope and portal restrictions are checked on each request and at the database boundary.

Every entry requires a linked visit, a record reason and explicit review. The visit selector offers the patient's most recent 100 encounters plus an explicitly opened older exam, validated against the same patient and practice. Both draft and signed visits may supply context; the recorded visit ID/version/status are retained. Adding a fitting entry never edits a signed exam, signed snapshot or preserved PDF. Existing free-text trial, fit and over-refraction notes stay in the original encounter and are not silently promoted.

## Trials and dispensing

Each trial belongs to **OD or OS**, with manufacturer/brand, sphere, optional cylinder/axis/add, positive base curve and diameter in mm, optional design/material, wear and replacement schedules, instructions and active/discontinued status. Eye identity is fixed for a trial. To correct an incorrectly chosen eye, discontinue that trial and add a separate trial for the intended eye. Multiple trials for an eye are supported and remain individually identified.

Revisions create a new version while retaining every prior version. No trial is a final prescription. Current cards show optical values prominently; optional design/schedule/instruction fields appear when recorded. Earlier trial parameters remain in Recorded details in the history.

**Record trial handoff** captures the exact active trial version, historical clinic date, number of individual lenses handed to the patient, instructions and actual staff attribution. A later trial revision does not relabel earlier handoff evidence. Discontinued trials cannot receive new handoffs or follow-up assessments.

This is a clinical trial dispensing log. It does not reduce stock, create a sale, produce an optical order or record final prescription release. Stock/order fulfillment follows in 13D; final prescription approval/release integration is available in [13C](prescription-finalization.md).

## Follow-up and episode status

Eye-specific follow-up entries retain their exact trial version, encounter context, seen date, comfort (including Not assessed), vision/acuity as entered, fit observations, optional over-refraction text, assessment, outcome and optional recommended next follow-up date. No acuity or over-refraction conversion is performed.

The assessment outcome (continue, change trial, discontinue or review needed) records clinician intent. It does not automatically revise/discontinue the trial. Use **Revise trial** for an explicit parameter/state change. Recommended dates are labelled **not booked**, with links to the existing task workspace and patient-aware schedule; no appointment, task or notification is created automatically.

Episode states are Open, Paused, Closed and Entered in error. Paused/closed episodes require explicit reopening before new trial/handoff/follow-up entries. Clinicians may correct existing handoff/follow-up evidence while paused or closed. Entered-in-error episodes are terminal and retain their complete history. Closing a fitting does not finalize or issue a prescription.

Incorrect handoff/follow-up entries can be marked entered in error with a new attributed event and reason. The original entry stays visible with its annotation, and the correction links back to it. This action does not return stock or alter the trial. Trial revisions and episode status changes are preserved through their own explicit workflows rather than being erased.

## Safeguards and retained evidence

All fitting changes are append-only `ContactLensEvent` records. Sequence checks and an episode lock reject stale/competing writes. Each event also holds its actual actor, UTC record time, immutable visit context, reviewed payload fingerprint and actor-scoped retry key. Unchanged retries return the original result; changed retry payloads are rejected. Event records reject update/delete.

Service checks, tenant/clinical-role database policies, same-patient encounter/root foreign keys and insert guards enforce clinician versus technician authority, episode identity/version, terminal/open state, trial eye/version, core optical validity and active trial references. Invalid operations roll back their event and audit together. A linked encounter is locked through the save and must match the reviewed version. Handoff/follow-up dates cannot be in the future; next follow-up cannot precede the recorded assessment date.

The client retains entered values on conflicts and guards unsaved navigation/editor switches. New actions wait until the saved version has refreshed, so consecutive eye entries do not start from an older episode version. After a stale review, cancel/discard or retain the draft for reference, then reload and review current evidence before saving again.

History initially displays the most recent 20 events for the selected episode; **Show earlier fitting records** reveals earlier entries. Read/export operations require complete evidence, with an explicit 5,000-event-per-patient bound. They fail rather than return truncated history. New writes are rejected when that bound is reached, while unchanged retries and existing complete history remain readable. Larger-history pagination/archive support would be required before exceeding this development bound.

Viewing history creates an access audit without changing the chart's last clinical change. Mutations appear as attributed chart Activity with a fitting-episode link, version and reason.

## Print, export and rollout

Screen and print carry **TRIAL FITTING RECORD — NOT A FINAL PRESCRIPTION**. Printing shows the selected episode's current trials and displayed history; it does not create a final prescription, receipt, acknowledgment or release event. All history is available in the record export even when the screen shows only its latest page.

The existing schema-7 patient `record.json` gains an additive, independently versioned `contactLensFittings` section (`schemaVersion: 1`). It includes trial-only classification, episode state, current trials, original trial revisions, dispensing/follow-up evidence, entered-in-error references, reasons, actual actors and retained visit context. It shares the repeatable-read capture of the original encounter and prescription source rows. Phase 13C additionally retains finalization records and a linked prescription/status summary per episode, without changing trial history. Existing signed PDFs and issued prescription/release evidence are unchanged.

Migrations **54–55** add the event table, same-patient links, unique event/episode/retry keys, clinical-role policies, immutable-event trigger and insert guards. The follow-up migration makes the visit-status comparison explicit for the database enum type. Apply migrations and regenerate Prisma; no reset or original data rewrite is required. Physical devices, live inventory fulfillment, prescribing approval, external notifications and controlled pilots are not prerequisites for this phase.
