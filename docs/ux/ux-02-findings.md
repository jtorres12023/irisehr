# UX-02 findings and correction backlog

**Test:** Schedule an Existing Patient by Phone  
**Guide:** [UX-02 participant guide](ux-02-guide.md)  
**Session:** December 13, 2026, approximately 10:20–10:28 AM MST (America/Boise)  
**Environment:** Seeded demo, http://localhost:3002/  
**Account / practice:** Taylor Reed, front desk / Meadow Vision  
**Platform:** Chrome; viewport dimensions, browser version and build version were not supplied  
**Status:** Booking verified by the tester; UX02-001 implemented and technically verified in UX-C1C, participant retest pending. Other corrections remain open.

## Evidence and limits

This document records the supplied completed UX-02 report. The tester independently located and verified the saved appointment after booking. That verification is part of the reported user session; it is not a separate reproduction performed during this documentation task.

A brief source inspection supports the investigation notes below. Those notes are hypotheses, not confirmed root causes. No browser reproduction, database inspection, application correction or appointment modification was performed for this report. Screenshots and recordings were not supplied.

One appointment was created, with no observed duplicate or unrelated changes. The tester finished on Overview as Taylor Reed. Overall confidence in the saved booking was **5/5**. All five tasks were completed; Task C required a workaround. No slot conflict or rejection occurred, and the alternative provider/location was not needed. Those recovery paths remain untested. This session does not establish mobile usability or failure frequency across users.

## Saved appointment — retain for review

| Field                   | Tester-verified result                                                              |
| ----------------------- | ----------------------------------------------------------------------------------- |
| Patient                 | Emma Wilson                                                                         |
| Date of birth / MRN     | April 12, 1988 / MV-1001                                                            |
| Search window           | December 14–18, 2026                                                                |
| Provider / location     | Dr. Alex Morgan / Boise Downtown                                                    |
| Date                    | Monday, December 14, 2026                                                           |
| Start / end             | 9:00–9:30 AM, America/Boise (MST on this date)                                      |
| Visit reason / duration | Routine comprehensive eye exam / 30 minutes                                         |
| Phone confirmation      | Recorded                                                                            |
| Visit status            | Scheduled; not checked in                                                           |
| Email / text            | Neither selected; no messages sent                                                  |
| Outcome                 | One appointment created and independently verified by the tester                    |
| Record                  | [Appointment details](http://localhost:3002/appointments/cmxm49dcb0009tx1yeieb3ez3) |
| Appointment ID          | `cmxm49dcb0009tx1yeieb3ez3`                                                         |

The appointment remains saved for review. Do not cancel, duplicate, reschedule or change its timestamps as part of documenting or reproducing these findings. Use separate isolated test records for correction testing.

## Task results

Times are approximate and include observation; they are not instrumented task timings.

| Task                 | Outcome           | Approximate time | Ease (5 = easiest) | Main observation                                                                       |
| -------------------- | ----------------- | ---------------- | ------------------ | -------------------------------------------------------------------------------------- |
| A — Find booking     | Independent       | 1 minute         | 5/5                | New appointment was recognizable and opened the calendar with its booking form         |
| B — Identify patient | Independent       | 1 minute         | 5/5                | One matching result showed DOB, MRN and phone; no separate page or re-entry needed     |
| C — Compare openings | Workaround needed | 2 minutes        | 4/5                | Direct date entry did not take effect; Next period worked; patient/draft retained      |
| D — Review and book  | Independent       | 1 minute         | 4/5                | Saved once with clear feedback; compact review omitted end time and visit reason       |
| E — Verify result    | Independent       | 2 minutes        | 4/5                | Booking independently verified; history timestamps appeared inconsistent and unlabeled |

The tester compared December 14 at **9:00–9:30 AM** and **9:30–10:00 AM**, choosing the earlier opening. No patient or booking information required re-entry.

## Prioritized backlog

Priority follows [UX-01](ux-01-findings.md): **P1** undermines confidence in displayed state; **P2** affects routine workflow clarity/efficiency; **P3** is a design opportunity requiring broader validation. These are correction priorities, not production incident classifications. No booking blocker was established in this session.

| ID       | Priority | Finding                                                              | Evidence classification                                       | Status                           |
| -------- | -------- | -------------------------------------------------------------------- | ------------------------------------------------------------- | -------------------------------- |
| UX02-001 | P1       | Creation and confirmation history show inconsistent, unlabeled times | Reported timestamp discrepancy; cause unverified              | Implemented; user retest pending |
| UX02-002 | P2       | Final booking review lacks a complete caller readback                | Reported review gap, partly corroborated by source inspection | Open                             |
| UX02-003 | P2       | Direct schedule-date entry did not take effect                       | Single-run interaction problem; manual reproduction required  | Open — reproduce                 |
| UX02-004 | P3       | Unrelated navigation competes with booking controls                  | Repeated design feedback; linked to UX01-007                  | Open — shared follow-up          |

## UX02-001 — Reconcile and label appointment-history times

**Evidence:** Task E. The tester expanded creation history and saw **3:27:18 AM**, while the confirmation entry showed **10:27:18 AM on the same date**, without timezone labels. The reported booking session was approximately 10:20–10:28 AM MST.

**Impact:** A seven-hour unexplained difference reduces confidence in event chronology and attribution, despite confidence that the actual appointment time is correct. The appointment itself was verified as 9:00–9:30 AM on December 14; the report does not establish that its scheduled start/end are wrong.

**Requested correction:** Establish the actual time basis of each displayed event, then use consistent, explicit timezone presentation. Distinguish the appointment’s scheduled time from the time a staff action was recorded.

**Investigation notes:**

- Appointment revision headings and confirmation snapshot values currently use `toLocaleString` with a supplied clinic timezone, but no timezone label.
- Formatting alone may not explain a seven-hour difference: check the original stored values, serialization, event creation paths and database/session timezone assumptions.
- Compare the specific creation event and confirmation entry, not merely two similarly labeled timestamps elsewhere on the page.
- Do not assume either reported value is UTC or fix the symptom by blindly adding seven hours. Do not assume legitimately separate actions must share an identical timestamp.

**Acceptance criteria:**

- [x] Read-only investigation establishes the original values and time basis for the saved appointment’s creation and confirmation evidence.
- [x] Events from one booking operation form an understandable chronology; unexplained offset differences are resolved or explicitly documented.
- [x] History timestamps identify the clinic timezone, with an offset or date-appropriate abbreviation where useful.
- [x] A legitimately later confirmation still displays its actual later event time.
- [x] Changing the browser/system timezone does not silently change the chosen clinic-time display policy.
- [x] Test winter and summer dates; do not hard-code MST for a timezone that also observes MDT.
- [x] Stored event evidence remains intact. If a storage defect is found, define a reviewed correction strategy rather than silently rewriting historical audit rows.
- [x] Retest the saved record read-only, plus newly created isolated bookings, and confirm appointment start/end have not changed.

**Likely application points:** `src/app/(ehr)/appointments/[id]/page.tsx`; appointment confirmation/history presentation; revision creation and timestamp serialization paths; shared date formatting where appropriate.

## UX02-002 — Provide a complete final booking readback

**Evidence:** Task D. The compact review omitted the end time and visit reason, requiring the tester to inspect other fields or calculate the end. The requested improvement was a single complete review beside the save button.

**Source observation:** The current booking summary shows patient name, date, start time, duration, provider and location. It does not itself show DOB, end time, reason, timezone or confirmation/notification settings. Some of that information exists elsewhere in the form; this is a summary/discoverability gap, not evidence that it was missing from the saved appointment.

**Impact:** A phone-booking user must assemble the readback from several places. That adds effort and makes omissions harder to catch before saving.

**Requested correction:** Present one concise, complete review adjacent to Schedule appointment. Preserve the booking form and successful feedback rather than adding another mandatory dialog by default.

**Acceptance criteria:**

- [ ] Review includes patient name and DOB, provider, clinic, weekday/full date, start/end, clinic timezone, visit reason and duration.
- [ ] It identifies whether phone confirmation is selected and whether notification channels are selected; preview-only transport status stays explicit.
- [ ] Changing patient, provider, location, reason, duration or time updates the review correctly, or clearly invalidates an unavailable selection.
- [ ] Start/end are calculated from the same validated booking values used for saving; cross-date or DST cases do not produce a misleading readback.
- [ ] Scheduled, phone-confirmed, checked-in and message-delivered remain distinct concepts.
- [ ] The summary remains readable near the save action on desktop and mobile without excessive repetition.
- [ ] Single submission, clear Saving/success feedback and retained inputs on rejection remain intact.

**Likely application point:** `schedule-booking-summary` in `src/components/schedule-workspace.tsx`.

## UX02-003 — Reproduce direct date-entry behavior

**Evidence:** Task C. The tester entered December 14 in Schedule date, but the view remained on December 13. Next period successfully moved to December 14. The tester explicitly noted possible browser-interaction involvement and requested manual reproduction.

**Impact:** A date-navigation failure or unclear commit interaction can interrupt phone booking and force a workaround. The date of the saved appointment was independently verified correctly; this report does not establish a wrong-date booking.

**Requested investigation:** Reproduce with ordinary manual Chrome interaction before classifying this as a confirmed application defect. Determine whether the input did not commit, navigation failed, a state update reverted, or an interaction method did not match native date-input behavior.

**Source hypothesis:** Schedule date is a controlled `input[type=date]`. Valid `onChange` values immediately invoke calendar navigation. Investigate interaction between date editing, partial values, navigation and loading state; this observation alone does not identify a cause.

**Acceptance criteria:**

- [ ] Capture browser version, platform, initial view/date and exact entry/commit method during reproduction.
- [ ] Check native date-picker selection, supported keyboard entry, blur and Enter; document expected commit behavior.
- [ ] After an accepted date change, the input, URL, calendar heading and availability panel agree on the selected date.
- [ ] Rejected or incomplete input is handled understandably; a successful change is not silently reverted.
- [ ] Date navigation retains the selected patient and relevant draft details while clearly invalidating any no-longer-valid start time.
- [ ] Previous/Next navigation and day/week view switching continue to work.
- [ ] If not reproduced, retain the original observation with “not reproduced” evidence; do not claim a fix or dismiss the report as user error without support.

**Likely application point:** Schedule date control and `navigate` state handling in `src/components/schedule-workspace.tsx`.

## UX02-004 — Keep booking controls visually dominant

**Evidence:** Task A. Unrelated navigation added visual competition, although the starting action was recognizable and rated 5/5. Similar feedback appeared in UX01-007 during a clinician session; this session adds a front-desk perspective.

**Requested exploration:** Consider calmer grouping of secondary navigation while preserving clear patient search, calendar context and booking controls. Track the shared rail change under [UX01-007](ux-01-findings.md#ux01-007--reduce-administrative-navigation-competition) rather than implementing separate rail redesigns per test case.

**Acceptance criteria:**

- [ ] Booking entry, patient identity, date/provider/location scope and final review remain visually prominent.
- [ ] Authorized less-frequent destinations remain discoverable; role permissions do not change.
- [ ] Evaluate with both clinician and reception users before adopting a broad navigation change.
- [ ] Maintain keyboard and narrow-screen access.

## Preserve what worked

- New appointment was easy to find from Overview.
- Patient search offered a clear match with DOB, MRN and phone, without a separate identity-check page.
- Patient and booking information survived date navigation and comparison of candidate starts; no re-entry was needed.
- Availability visibly accounted for the selected 30-minute duration and patient.
- Provider/location scope was understandable.
- A single click produced Saving feedback and an explicit success message: “Appointment scheduled for Emma Wilson on Mon, Dec 14 at 9:00 AM.”
- The saved appointment was independently discoverable with correct provider, location, reason, start/end, Scheduled status and recorded confirmation.
- Phone confirmation did not imply check-in or message delivery; the tester understood the distinction.
- Returning to the December 13 Overview correctly excluded the December 14 booking from today’s empty queue.

## Correction and retest order

1. Investigate UX02-001 first: determine stored-versus-displayed time semantics before changing formatting or persistence.
2. Improve the final readback in UX02-002.
3. Reproduce and address UX02-003 with manual browser evidence and focused automated coverage where useful.
4. Carry UX02-004 into the existing cross-role navigation follow-up (UX01-007).

Use isolated test records for new bookings and recovery tests; retain Emma’s supplied saved record unchanged. Use focused checks per correction rather than a full regression after each item. Repeat UX-02 after the correction round, adding a narrow-screen pass. Slot conflict/rejection and alternative provider/location switching remain separate untested branches to cover in an isolated follow-up; do not describe them as defects found in this session.

## Retest record

| Finding  | Implemented change / reference                                                    | Investigation or test evidence                                                     | User retest result         | Status                           |
| -------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------- | -------------------------------- |
| UX02-001 | [UX-C1C](../timestamp-evidence.md); UTC defaults and separate historical evidence | 909 service tests, five browser scenarios, original row hashes / ZIP / live review | Pending participant retest | Implemented; user retest pending |
| UX02-002 | Pending                                                                           | Pending                                                                            | Pending                    | Open                             |
| UX02-003 | Pending                                                                           | Pending manual reproduction                                                        | Pending                    | Open — reproduce                 |
| UX02-004 | Shared follow-up with UX01-007                                                    | Cross-session qualitative feedback                                                 | Pending                    | Open                             |

Close a finding only after its correction criteria are met and evidence is linked. Keep reported behavior, source-level hypotheses, proposed corrections and verified outcomes separate.

## Subsequent evidence from UX-03

The [completed UX-03 session](ux-03-findings.md) on December 13 adds evidence from new-patient booking:

- **UX02-001:** Jordan Marlowe’s booking showed creation at 3:35:30 AM and confirmation at 10:35:30 AM without timezone labels, repeating the reported seven-hour difference. The underlying storage/display cause remains unverified; do not treat recurrence as a confirmed root cause or correction.
- **UX02-002:** The compact review again omitted DOB, end time and reason, requiring users to scan several fields. Apply the shared readback correction to both existing and newly created patient selections.
- **UX02-003:** UX-03 used date advancement and did not report a direct-entry retest. The original date-entry finding remains open for manual reproduction.

No UX-02 finding is closed by this additional report. Track shared corrections once and link evidence from both sessions.

## Investigation and shared implementation plan

See the [UX-01–UX-03 correction implementation plan](correction-implementation-plan.md), investigated December 13, 2026. It records independent browser/database evidence, shared correction packages, dependencies and focused acceptance checks. Investigation does not close these findings; application corrections remain planned. Original session observations above are preserved.

## UX-C1C implementation — December 13, 2026

The timestamp finding is implemented and technically verified, with participant retest pending. [Timestamp evidence documentation](../timestamp-evidence.md) explains the future UTC defaults, preservation baseline, source-hash-bound interpretation entries and explicit timezone display. Original event rows, booking intervals, signed PDFs and snapshots remain unchanged. The reported creation/confirmation discrepancy is resolved in presentation through separate investigated evidence; other unverified historical times are not guessed or bulk-shifted. Patient ZIPs include both originals and evidence. 909 service tests across 60 files and five distinct browser scenarios passed, with UTC/Boise sessions, winter/summer/DST and Tokyo-browser checks; live read-only review covered both original reported appointments and an unverified historical example. Original 172-domain-table fingerprints matched in both databases, and the final 175-table demo restored. See `.local/demo/review/ux-c1c/verification.json`. Repeat the original history-verification task before participant closure. Other findings remain tracked separately.
