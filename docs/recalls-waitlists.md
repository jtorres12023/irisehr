# Recall and waitlist work (16A)

Implemented December 2, 2026, in the synthetic local application. This turns clinician follow-up recommendations and patient availability preferences into reviewable scheduling work. It does not infer follow-up intervals, complete clinical care, reserve time or send messages.

## Start with a patient

Open **Schedule → Recalls & waitlist**, **Work queues → Recalls & waitlist**, or `/recalls`. The worklist provides patient/MRN/scheduling-label search, recall/waitlist and state filters, practice counts and 50-row pages. Open work includes source changes, lost/changed bookings, expired availability and an existing appointment requiring review. Counts separately show overdue recalls, contact follow-ups due and entries needing review.

Reception can find an existing patient by name, MRN, date of birth or phone, then open `/patients/[id]/recalls`. New patients use the existing Schedule registration workflow first. The patient chart also links this workspace without adding another chart tab.

## Clinician-approved recalls

A clinician first documents an active care plan with an explicit follow-up date under **Medications & care**. Its **Release follow-up to scheduling** link opens the recall workspace. The clinician explicitly selects the current plan, reviews its date, writes an operational scheduling label and handoff note, chooses preferences and releases the recall. This is a separate approval; care plans do not automatically become reception work or appointments.

Private care-plan titles/descriptions, source snapshots and task/encounter context stay in a separate clinical-only source table. Reception receives the approved scheduling label, follow-up date, availability and operational history, including the handoff note. The UI identifies these notes as visible to scheduling staff. No private clinical narrative is copied automatically. Technicians may inspect clinical sources but cannot publish a handoff or acquire booking permissions.

The source captures the exact immutable care-plan revision. A later edit, completion, cancellation, entered-in-error state or removal of its date flags the recall for clinical review and blocks new booking. A clinician must explicitly review and release a current active dated source; the old source remains preserved. Reception cannot change the clinician's date. Preference windows cannot start before it. Updating a source does not silently move an existing appointment; an appointment that no longer fits remains visible as changed booking work.

## Waitlist preferences and contact

Scheduling staff can create a waitlist request with earliest/latest clinic dates, acceptable weekdays and daily time window, visit length, optional provider/location preferences and an optional existing unstarted appointment to move. Blank provider/location means any eligible choice when staff inspect a particular opening. Existing scheduled waitlist appointments only match earlier starts; cancellation/missed-visit restoration retains the original appointment record.

Staff can update active preferences, record an actual manual phone/in-person/other contact attempt, and enter a next contact date. Outcomes distinguish reached, no answer, left message, declined and callback requested. Contact does not book, confirm, close a request, create a task, send an SMS/email or fulfill the care plan. A declined outcome remains visible until staff explicitly close or update the work. A callback date of today is due; an earlier date is overdue.

Closing/reopening records an attributed reason and preserves previous preferences, contacts, source and booking evidence. Reopening does not cancel an existing appointment. Canceled/no-show linked bookings return to visible **Booking lost** work. Outside changes to booked time/provider/location or a mismatch with refreshed preferences require review. Completed attendance does not automatically complete the clinical plan or task.

## Match an opening and confirm

Open `/recalls/openings`. Choose a future canceled appointment from the next 90 days, or enter a specific provider/location/start and opening length. This baseline matches the selected start; it does not search every provider/start automatically. A cancellation-bound search captures the current canceled appointment evidence and rejects later changes. Manual openings support other available blocks.

Suggestions match the patient's full visit duration, date/weekday/window and provider/location preferences; current provider hours (including the existing labeled demo defaults), time off across locations, provider/patient conflicts and existing-appointment eligibility are considered. Shorter visits can fit before a later occupied segment of a larger opening. Ambiguous/nonexistent local times are rejected by the existing calendar rules. Suggestions are ordered by follow-up/request date and then entry age; this is not clinical triage or a held slot.

Staff review the full request/contact history and explicitly attest that the patient accepts the time before booking. The server rechecks entry/source/contact/appointment versions, the cancellation evidence, preferences and native availability inside the booking transaction. New appointments or reviewed rescheduling, confirmation and the recall's **Booked** revision commit together. If any part fails, none of the new appointment/recall evidence commits. Existing rescheduling history, cleared/re-recorded confirmation and notification-preview suppression are preserved. No message is sent.

Successful booking returns to the patient work record. A stale/occupied/blocked opening cannot create a duplicate appointment; competing bookings serialize on the existing practice scheduling lock. Unchanged retries replay the saved result, while changed payloads cannot reuse an operation key. Failed saves retain entered text, and evidence refresh retains drafts while clearing approval. A booking does not mean the patient attended or the clinical recommendation was fulfilled.

## Access, provenance and limits

Existing read-schedule permissions allow operational worklist/history reads; existing scheduling permissions allow waitlist, preference, contact and booking changes. Only optometrists approve clinical recall sources. Actual active membership and practice are checked on each operation; portal sessions cannot read raw recall tables or source functions. Forced RLS and immutable source/revision/contact rows preserve tenant and clinical boundaries. Native booking and recall mutations acquire the schedule lock before patient locks.

Additive migrations **76–77** introduce operational revisions/contacts and a separate protected clinical source, source/version guards and exact native appointment links. Booking provenance uses the native appointment revision's transaction identity, avoiding dependence on older timestamp-default conventions. No existing timestamp or appointment history is rewritten. Existing booking/rescheduling/confirmation entry points delegate to transaction helpers, preserving their behavior while allowing atomic recall pairing.

Patient Activity links changes to the entry; read access is audited separately. Record schema 7 adds `recalls` schema 1 in the existing repeatable-read capture: original scheduling revisions/preferences, contact attempts, appointment links/snapshots, patient booking acceptance and clinical-only handoff provenance. Operational service exports omit clinical sources for nonclinical roles; the patient record archive retains its existing clinical-export restriction.

Bounds reject oversized data rather than silently truncate: 500 work entries per patient, 2,000 per practice capture, 1,000 revisions per selected entry, 1,000 contact attempts per entry, 5,000 patient revisions/contacts per export, 500 current clinical plan choices, 100 patient appointment choices, 100 future cancellation choices in the next 90 days and 5,000 overlapping appointments/time-off blocks per opening capture. Larger datasets require a later paging/scaling pass. Screens identify clinic timezone; stored timestamps remain UTC, and follow-up/preference dates are date-only.

See [verification](verification.md). **16A is complete; next is 16B availability and patient requests.** 16C reminder/outbox work and all live delivery remain later; no existing notification previews are sent or bulk-enabled.
