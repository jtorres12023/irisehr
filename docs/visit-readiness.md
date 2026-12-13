# Visit readiness and provider handoff

Phase 8B adds **Visit readiness** to an exam, linked readiness labels in the full unsigned-chart list, and minimal preparation labels in Today’s patient queue. It uses saved synthetic records and manual review; no physical instrument or live integration is required.

## Preparing a visit

The checklist starts with every item **Pending**: patient/encounter identity, history/allergies/medications, saved pretest measurements, and instrument review. Nothing is preselected as normal, completed from a device result, or copied into clinical findings.

Clinical staff can save preparation with a reason. Each item can be checked/done, pending, deferred or not needed. Deferred and not-needed items require an explanation. Identity must be checked/done before a handoff can be sent. The instrument inbox remains a separate review workspace: unassigned/pending inbox results are not automatically associated with an encounter by this checklist.

Save chart edits first. Sending requires explicit confirmation of the current patient, saved chart, checklist and open linked clinical tasks. Pending/deferred items and open linked tasks remain visible, and sending with any of them requires a separate acknowledgment. The handoff records the assigned encounter provider, sender, time, checklist and unresolved work; it creates no duplicate tasks and does not close existing tasks.

## States and ownership

| State                   | Meaning and allowed actions                                                                                                 |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Preparation not started | No saved preparation row; opening the page creates none                                                                     |
| Preparing               | Clinical staff can save or send preparation                                                                                 |
| Ready for provider      | A handoff is waiting for the assigned active optometrist; clinical staff can revise/resend or withdraw it                   |
| Needs recheck           | A waiting handoff has changed source information, a cancelled appointment or an unavailable provider; acceptance is blocked |
| Provider accepted       | The assigned optometrist explicitly accepted the current handoff, including any acknowledged unresolved work                |
| Chart signed            | The readiness page is read-only; the preserved preparation history remains available                                        |

Only the encounter’s assigned optometrist can accept a handoff or return an accepted handoff to preparation. Acceptance requires its own review confirmation and acknowledgment of any unresolved work. Editing waiting checklist values requires saving/sending a new preparation version before accepting it. An accepted checklist displays as a compact read-only summary until the provider returns it to preparation.

Technicians can prepare, send and withdraw waiting handoffs. Administrators without chart permission and front desk cannot read or modify the clinical checklist. Today’s front-desk view exposes only an operational label, never checklist notes, linked clinical task details or preparation history. Portal database transactions cannot access either readiness table.

## Source changes and recovery

The source fingerprint binds encounter/provider identity, saved chart version, patient demographic/history versions, appointment cancellation and active linked clinical task identities/versions. Changed chart/history, accepted refraction data, or added/changed/resolved linked work invalidates a waiting handoff. A fresh source review and resend are required before acceptance. An unavailable assigned optometrist or cancelled appointment also blocks sending/acceptance.

Changes after provider acceptance do not erase that acceptance or claim that the newer data was reviewed in the earlier event. The page identifies changed source information and preserves the original evidence; the assigned provider can return the visit for further preparation. Readiness is coordination metadata rather than a diagnosis or substitute for clinical review.

Stale preparation versions and stale source fingerprints reject the save while retaining local edits. Unchanged UUID retries return the original result; conflicting reuse is rejected. Unsaved-edit warnings protect navigation. Withdraw/return/revision events require reasons and retain previous handoffs instead of deleting them.

## Preserved evidence and boundaries

Mutable `VisitReadiness` state has version and source-identity guards. Append-only `ReadinessEvent` records preserve before/after state, source versions, open-task snapshots, unresolved items, confirmations, actor, time and reason. Complete history is paginated in 20-event pages. Practice isolation and restrictive portal policies apply to both tables.

Mutations serialize with chart signing and lock the current encounter/patient sources while checking them. Signing preserves the preparation record and events in `signedSnapshot.preparationHandoff`; it does not require a handoff to exist. Existing signing permissions and clinical requirements remain in force. Patient Activity links to the readiness page, and authorized chart ZIP exports add `readiness` with its preserved events to schema version 5.

Preparation actions do not fill exam fields, sign a chart, complete an appointment, resolve tasks, send notifications or move funds. [Phase 8C checkout](visit-closure.md) now records departure separately: chart signing no longer completes an appointment. Explicit checkout/no-show/rescheduling history is implemented; staffing and timekeeping remain Phases 8.1 and 8.2. Further source changes may make a waiting handoff stale immediately; every acceptance rechecks current sources.
