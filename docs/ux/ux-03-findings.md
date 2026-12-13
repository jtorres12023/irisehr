# UX-03 findings and correction backlog

**Test:** Register and Schedule a New Patient  
**Guide:** [UX-03 participant guide](ux-03-guide.md)  
**Session:** December 13, 2026, approximately 10:30–10:40 AM MST (America/Boise)  
**Environment:** Seeded demo, http://localhost:3002/  
**Account / practice:** Taylor Reed, front desk / Meadow Vision  
**Platform:** Chrome; browser version, viewport dimensions and build version were not supplied  
**Status:** Patient and linked appointment verified by the tester; UX03-001/002 implemented and technically verified in UX-C1B/C1C, participant retests pending. Other corrections remain open.

## Evidence and limits

This report documents the supplied UX-03 results. The tester independently verified both saved records during that session. That verification is reported evidence, not a separate browser or database reproduction performed while writing this document.

A brief source inspection informs the investigation notes. It corroborates differences in search implementation and some presentation gaps, but does not establish all runtime causes. No application corrections or record changes were made during this documentation task.

All six tasks were completed. Task F required a surname-search workaround. Overall confidence in the verified patient and appointment was **5/5**. One new patient and one linked appointment were created; no unintended changes were observed. The tester returned to Overview as Taylor Reed with both records left saved.

The pasted report contains the labels “Open Jordan’s record” and “Open saved appointment,” but their URLs were not preserved. Do not invent patient or appointment IDs. Obtain those links when adding evidence; the MRN below provides a locator. No screenshots or recording were supplied.

Untested branches: duplicate warnings, validation-error recovery, rejected-slot recovery, alternate provider/location, actual interruption recovery, and invalidation of an already selected start after changing provider/location. Do not record these as passed or as defects established by this session. The session does not establish mobile usability or frequency across users.

## Saved records — retain for review

| Field                             | Tester-verified result                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Practice / staff                  | Meadow Vision / Taylor Reed, front desk                                                                                   |
| Patient                           | Jordan Marlowe                                                                                                            |
| Date of birth                     | August 19, 1992                                                                                                           |
| Phone                             | +12085550146                                                                                                              |
| Email                             | jordan.marlowe.ux03@example.test                                                                                          |
| MRN                               | `IR-FA83ADBE`                                                                                                             |
| Patient URL / ID                  | Not preserved in pasted report; request original link                                                                     |
| Search window                     | December 14–18, 2026                                                                                                      |
| Provider / location               | Dr. Priya Shah / Meridian Village; preferred combination                                                                  |
| Appointment                       | Monday, December 14, 2026, 1:30–2:00 PM, America/Boise (MST on this date)                                                 |
| Reason / duration                 | New-patient routine comprehensive eye exam / 30 minutes                                                                   |
| Phone confirmation / visit status | Recorded / Scheduled                                                                                                      |
| Notifications                     | Email and text unchecked; no messages sent                                                                                |
| Appointment URL / ID              | Not preserved in pasted report; request original link                                                                     |
| Duplicate observation             | Surname search returned one matching patient; selected calendar day showed one Jordan booking; not a whole-database audit |

Keep these records unchanged for review. Use separate isolated fixtures for registration, duplicate and booking-recovery tests; do not recreate Jordan or modify historical timestamps merely to reproduce a finding.

## Task results

Times are approximate and include observation; they are not instrumented measurements.

| Task                       | Outcome           | Approximate time | Ease (5 = easiest) | Main observation                                                                                      |
| -------------------------- | ----------------- | ---------------- | ------------------ | ----------------------------------------------------------------------------------------------------- |
| A — Find workflow          | Independent       | 1 minute         | 5/5                | Inline registration was available, but Overview did not advertise it                                  |
| B — Existing-record search | Independent       | 1 minute         | 5/5                | Loading and no-results feedback were distinct and understandable                                      |
| C — Register once          | Independent       | 2 minutes        | 4/5                | Created once and automatically selected; field requirements and separate-save feedback could improve  |
| D — Continue booking       | Independent       | 2 minutes        | 5/5                | Patient/draft retained across date/provider/location changes; end times missing from available starts |
| E — Review and save        | Independent       | 1 minute         | 4/5                | Specific success feedback; complete review required scanning several fields                           |
| F — Verify records         | Workaround needed | 2 minutes        | 3/5                | Full-name directory search missed Jordan; surname search worked; timestamp discrepancy recurred       |

The tester compared **1:30–2:00 PM** and **1:45–2:15 PM** on December 14, choosing the earlier opening. These were alternative starts for one booking, not simultaneous capacity. Provider/location changes happened before a start was selected, so selected-time invalidation was not tested.

## Prioritized backlog

Priorities match earlier reports: **P1** undermines confidence in displayed state or record retrieval; **P2** affects routine workflow clarity/efficiency; **P3** is a design opportunity needing further validation. These are correction priorities, not production incident classifications.

Shared findings add evidence to existing correction work rather than creating duplicate implementations.

| ID       | Priority | Finding                                                                   | Tracking / evidence                                          | Status                           |
| -------- | -------- | ------------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------- |
| UX03-001 | P1       | Full-name directory search misses a saved patient found by booking search | New; reported failure, source-level search mismatch observed | Implemented; user retest pending |
| UX03-002 | P1       | Creation and confirmation history use inconsistent, unlabeled times       | Shared correction: UX02-001; recurrence reported             | Implemented; user retest pending |
| UX03-003 | P2       | Compact booking review omits identity and appointment details             | Shared correction: UX02-002; recurrence reported             | Open                             |
| UX03-004 | P2       | Patient creation needs a distinct, persistent success state               | New; reported clarity gap                                    | Open                             |
| UX03-005 | P2       | Required and optional registration fields are not visibly distinguished   | New; reported presentation gap                               | Open                             |
| UX03-006 | P2       | Available-start choices omit calculated end times                         | New; reported efficiency gap                                 | Open                             |
| UX03-007 | P3       | Overview does not reveal that booking includes new-patient registration   | New; discoverability opportunity, not a blocker              | Open                             |

## UX03-001 — Make full-name search reliable across workflows

**Evidence:** Tasks B/F. Booking search for “Jordan Marlowe” returned no match before registration. After creation, independent directory search for the same full name returned zero results; searching “Marlowe” returned one matching record, whose identity/contact details were verified.

**Impact:** A saved patient can appear absent when searched naturally by full name. This adds repeated search effort and could encourage duplicate registration, although no duplicate was observed here.

**Source observation:** Directory search currently checks whether the entire query is contained in each individual first-name, last-name, MRN or phone field. Scheduling search splits names into tokens and matches them across name fields. This difference is consistent with the reported failure; confirm the runtime behavior on isolated records before closing the issue.

**Requested correction:** Establish consistent, documented name-search behavior across directory and booking workflows while retaining practice scoping and their existing role boundaries.

**Acceptance criteria:**

- [x] A saved test patient is found by full first/last name, surname alone and MRN in both applicable workflows.
- [x] Define and test supported surname-first/comma-separated, case and whitespace variations.
- [x] Test legitimate multi-part, hyphenated and apostrophized names; do not claim unsupported fuzzy/typo matching.
- [x] A query matching parts of two different people does not fabricate a combined identity match.
- [x] Existing phone/MRN matching and directory result counts/pagination remain useful.
- [x] New queries reset or validate page context so stale pagination does not produce a misleading empty result.
- [x] Searches remain practice-scoped and respect role permissions; reusing search logic does not grant booking access to read-only roles.
- [x] Retest Jordan read-only by full name and MRN after the fix; use isolated fixtures for registration/duplicate prevention.

**Likely application points:** `src/app/(ehr)/patients/page.tsx`; `findSchedulingPatients` in `src/lib/scheduling/service.ts`; any shared search helper introduced deliberately.

## UX03-002 — Repeated timestamp discrepancy

**Shared correction:** [UX02-001 — Reconcile and label appointment-history times](ux-02-findings.md#ux02-001--reconcile-and-label-appointment-history-times).

**New evidence:** Task F showed creation at **3:35:30 AM** and confirmation at **10:35:30 AM**, without timezone labels. UX-02 previously reported the same seven-hour difference at 3:27:18 AM versus 10:27:18 AM. This is recurring reported behavior across two bookings; it does not by itself establish which stored or displayed value is wrong.

**Acceptance additions:**

- [x] Investigate both reported bookings, obtaining Jordan’s missing record link before record-specific review.
- [x] Distinguish stored instants, serialization and display timezone; do not blindly add seven hours or rewrite audit history.
- [x] Apply UX02-001’s timezone, chronology, browser-timezone and winter/summer criteria to both existing-patient and newly registered-patient booking paths.
- [x] Confirm scheduled start/end remain unchanged: Jordan’s appointment was independently verified as 1:30–2:00 PM on December 14.

Keep implementation and shared retest evidence under UX02-001, with cross-links here.

## UX03-003 — Repeated incomplete final readback

**Shared correction:** [UX02-002 — Provide a complete final booking readback](ux-02-findings.md#ux02-002--provide-a-complete-final-booking-readback).

**New evidence:** Task E required scanning several fields because the compact review omitted DOB, end time and reason. The tester requested one complete summary beside Save. This recurs across existing-patient and new-patient booking.

**Acceptance additions:**

- [ ] Apply UX02-002’s complete review criteria to newly created and existing patient selections.
- [ ] The summary uses the actual newly created patient identity, including DOB and a useful record identifier, without requiring re-entry.
- [ ] Registration success is distinguishable from an appointment that is only drafted or already saved.
- [ ] Preserve the successful single-submit, disabled Saving state and specific appointment-success feedback.

Avoid adding separate competing summaries for each registration route; track the shared booking review under UX02-002.

## UX03-004 — Acknowledge patient creation separately from booking

**Evidence:** Task C. Creating displayed “Creating…”, closed the dialog and selected Jordan with the new MRN. There was no prominent separate Patient created message. The controls made the separate saves understandable, but the tester requested: “Patient created — IR-FA83ADBE; appointment not yet booked.”

**Impact:** Automatic selection is useful but subtle. A user may be unsure whether the patient was saved or whether an appointment also exists, particularly after interruption. Actual interruption recovery was not exercised.

**Requested correction:** Add a concise, accessible registration-success state identifying the new record and the fact that booking is still pending. Preserve automatic selection and do not require a redundant search.

**Acceptance criteria:**

- [ ] After successful creation, show the patient identity/MRN and explain that an appointment has not yet been booked.
- [ ] Success is accessible to assistive technology and persists long enough to support the next step.
- [ ] Selecting an existing patient does not incorrectly announce that a new one was created.
- [ ] Completing booking updates or replaces the pending-booking wording so it does not contradict appointment success.
- [ ] Leaving or cancelling an unfinished booking does not imply the saved patient was deleted; users can find and resume from the record without creating another.
- [ ] An ambiguous save response directs users to search before retrying; do not infer success or automatically repeat creation.
- [ ] Test actual interruption recovery separately rather than treating the reported Schedule visit link as proof it passed.

**Likely application points:** `src/components/scheduling-patient-picker.tsx`; parent booking feedback/state in `src/components/schedule-workspace.tsx`.

## UX03-005 — Label registration requirements before submission

**Evidence:** Task C. Visible labels did not clearly distinguish required from optional fields. No validation error occurred, so validation-error recovery was not evaluated.

**Source observation:** Name and DOB inputs and the prior-search attestation have required constraints; phone/email inputs are optional in the inline registration form. These HTML constraints do not substitute for visible explanation before submission.

**Acceptance criteria:**

- [ ] Visually identify required name/DOB fields and the required prior-search/identity attestation.
- [ ] Identify phone and email as optional for patient creation; separately explain any later channel-specific notification requirements.
- [ ] Do not rely on color alone or use an unexplained required-field symbol.
- [ ] Accessible labels and required states agree with actual client/server validation.
- [ ] Required-field or formatting errors preserve other entries and identify the corrective action.
- [ ] Do not require unsupported insurance or clinical history to complete the intended minimal registration workflow.

## UX03-006 — Show end times while comparing openings

**Evidence:** Task D. Available starts were understandable and reflected the selected patient and 30-minute duration, but the tester suggested including calculated end times on each choice. They compared overlapping alternative starts at 1:30 and 1:45 PM without reporting a capacity misunderstanding.

**Requested correction:** Make candidate time ranges easier to compare while preserving the distinction between possible starts and reserved appointments.

**Acceptance criteria:**

- [ ] Candidate choices expose start and end time derived from the selected duration, including an accessible name where compact presentation is necessary.
- [ ] Duration changes update or invalidate displayed choices and any selected time consistently.
- [ ] The availability panel clearly states clinic timezone and provider/location context.
- [ ] Overnight/DST-sensitive cases do not use misleading browser-local arithmetic.
- [ ] Retain “choices, not reserved holds” wording and server-side availability rechecking.
- [ ] Narrow-screen and dense calendar views remain scannable; do not require a verbose range label in every tiny cell if an accessible, discoverable alternative is clearer.

**Likely application points:** Available-start choices in `src/components/schedule-workspace.tsx`; shared duration/time formatting if introduced.

## UX03-007 — Make inline registration discoverable from Overview

**Evidence:** Task A. Overview → New appointment → New patient worked independently and was rated 5/5. The dialog clearly explained that registration would return to booking. The tester nevertheless suggested “Book appointment / register patient” because Overview did not reveal the combined capability.

**Requested exploration:** Evaluate a concise label or nearby hint that makes new-patient booking discoverable without weakening the clear primary appointment action. The suggested combined label is a candidate, not a validated requirement.

**Acceptance criteria:**

- [ ] A new user can discover both existing-patient booking and inline registration from the starting workflow.
- [ ] The primary action stays concise, visually prominent and usable on narrow screens.
- [ ] Registration and booking remain distinct saves; wording must not imply that opening or submitting registration has booked a visit.
- [ ] Preserve the successful dialog explanation, automatic patient selection and draft retention.
- [ ] Validate with additional reception users before adopting a broader Overview/navigation redesign.

## Preserve what worked

- Registration was available within booking, with a clear explanation of where the user would return.
- Loading and zero-result patient search states were explicit and distinguishable.
- One creation selected the new patient and MRN automatically; no repeated search or registration entry was needed.
- No unsupported insurance or clinical history was requested or invented.
- Patient and draft details survived date/provider/location navigation and candidate-time changes.
- Available starts were distinct from booked appointments and scoped to patient/duration/provider/location.
- Saving disabled the form, followed by specific success feedback and a confirmed calendar entry.
- Both records could be independently verified, with surname search as a workaround.
- Confirmation, Scheduled status and no message delivery were understood as separate facts.
- Tomorrow’s booking being absent from today’s Overview made sense.

## Correction and retest order

1. Resolve full-name directory retrieval (UX03-001) and investigate timestamp semantics through shared UX02-001.
2. Complete the shared booking review (UX02-002 / UX03-003).
3. Improve separate registration success and field-requirement visibility (004–005).
4. Improve candidate time ranges (006), then validate registration-entry discoverability (007).

Use focused checks for each change and repeat the new-patient journey on an isolated fresh identity. Include a narrow-screen pass. Keep Jordan’s saved records intact. Exercise duplicate prevention, validation/rejected-slot recovery, interruption recovery, alternate-provider switching and selected-time invalidation in controlled follow-ups; they were not exercised in this session.

UX-02’s direct-date-entry observation remains open for reproduction: this UX-03 report used date advancement and does not establish that direct entry was fixed, failed again or passed.

## Retest record

| Finding  | Implementation tracking                                                                      | Evidence / user retest                                                                             | Status                           |
| -------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------- |
| UX03-001 | [UX-C1B](correction-implementation-plan.md); shared search and consistent pagination/history | 16 service checks, 6 browser scenarios; seeded Jordan read-only review; participant retest pending | Implemented; user retest pending |
| UX03-002 | [UX-C1C](../timestamp-evidence.md); UTC defaults and separate historical evidence            | 909 service tests, five browser scenarios, original row hashes / ZIP / live review                 | Implemented; user retest pending |
| UX03-003 | Shared UX02-002                                                                              | Recurrence reported; correction pending                                                            | Open                             |
| UX03-004 | Pending                                                                                      | Pending                                                                                            | Open                             |
| UX03-005 | Pending                                                                                      | Pending                                                                                            | Open                             |
| UX03-006 | Pending                                                                                      | Pending                                                                                            | Open                             |
| UX03-007 | Pending design evaluation                                                                    | Pending                                                                                            | Open                             |

Close findings only after their criteria are met and evidence is linked. Keep reported observations, source inspection, hypotheses and verified correction outcomes distinct.

## Investigation and shared implementation plan

See the [UX-01–UX-03 correction implementation plan](correction-implementation-plan.md), investigated December 13, 2026. It records independent browser/database evidence, shared correction packages, dependencies and focused acceptance checks. Investigation does not close these findings; application corrections remain planned. Original session observations above are preserved.

## UX-C1B technical verification — December 13, 2026

The original session observations above remain historical evidence. UX03-001 is implemented using shared parameterized matching with separate directory/booking permissions and projections, stable per-patient ordering and literal wildcard handling. Directory queries/counts share a consistent snapshot; a changed search resets pagination and an out-of-range page is clamped. Search input state follows applied query/page/practice on navigation, including Back/Forward. Supported names include full, surname-first/comma, case/whitespace, multi-part, apostrophe and hyphen variants; no fuzzy matching or patient merging was added. Normalized phone matching supplements literal phone/MRN lookup, and DOB lookup remains booking-only.

Sixteen focused service checks and six distinct browser scenarios passed, including same-patient token matching, tenant boundaries, technician directory access without booking lookup, count/pagination/limits, audit count-only payloads and immediate retrieval of a newly registered isolated patient. TypeScript and formatting passed. Jordan’s existing seeded record `IR-FA83ADBE` was found read-only by full name, reversed name, case/spacing variant, MRN and phone; the booking search found the same identity. Desktop/mobile screenshots were reviewed, with no page errors or document overflow. Evidence: `.local/demo/review/ux-c1b/verification.json` and adjacent receipts/screenshots. No seeded patient/appointment changes, migration, full regression or production rebuild were required. Repeat UX-03 Task F and the existing-patient identification task before participant closure. Timestamp and final-readback findings remain open.

## UX-C1C implementation — December 13, 2026

The timestamp finding is implemented and technically verified, with participant retest pending. [Timestamp evidence documentation](../timestamp-evidence.md) explains the future UTC defaults, preservation baseline, source-hash-bound interpretation entries and explicit timezone display. Original event rows, booking intervals, signed PDFs and snapshots remain unchanged. The reported creation/confirmation discrepancy is resolved in presentation through separate investigated evidence; other unverified historical times are not guessed or bulk-shifted. Patient ZIPs include both originals and evidence. 909 service tests across 60 files and five distinct browser scenarios passed, with UTC/Boise sessions, winter/summer/DST and Tokyo-browser checks; live read-only review covered both original reported appointments and an unverified historical example. Original 172-domain-table fingerprints matched in both databases, and the final 175-table demo restored. See `.local/demo/review/ux-c1c/verification.json`. Repeat the original history-verification task before participant closure. Other findings remain tracked separately.
