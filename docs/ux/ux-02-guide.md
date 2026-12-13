# UX-02 — Schedule an Existing Patient by Phone

**Participant guide · Written December 13, 2026 · America/Boise**

## Purpose

Evaluate whether a staff member can identify an existing patient, find an appropriate opening, book one appointment and explain the result while speaking with a caller.

You do not need previous experience with this app or clinical expertise. Allow **20–25 minutes**. You are testing the app, not your own ability. Confusing wording, unsuccessful attempts and workarounds are useful findings.

Try the tasks without another guide or someone pointing out the controls. Record where you hesitate. If you cannot make progress after about two minutes, note the difficulty; continue with another task only if it does not depend on the blocked step. Do not guess the patient’s identity or invent a successful booking.

## Open the app

Open **[http://localhost:3002/login](http://localhost:3002/login)**. Use `localhost` in the address.

Sign in as:

- **Email:** `frontdesk@iris.test`
- **Password:** `ChangeMe-Synthetic-2026!`
- **Staff identity:** Taylor Reed, front desk
- **Practice:** Meadow Vision

If another staff member is already signed in, sign out before using this account. If a practice selector is available, choose Meadow Vision and select Switch practice if prompted. Start on **Overview**, whose main heading is Today.

If you cannot sign in, record the address and exact error message and report the task as blocked.

## Test boundaries

All patient and practice information is fictional. Do not enter real personal information.

**This test authorizes saving one new fictional appointment.** Do not create a patient, change demographics, move or cancel existing appointments, check anyone in, start an exam, or change provider hours. Leave the new appointment in place for review and record its details; do not delete or cancel it as cleanup.

The app uses the actual current date. Its historical sample clinic day is December 2, 2026, but **this task requires a future appointment**. Do not book on the historical sample date or try to move the application clock.

Email and text features currently prepare local previews; they do not send messages. For this case, leave both notification channels unselected. Recording confirmation during a phone conversation is separate from sending a message, checking in or starting a visit.

If you believe a previous run already created this exact test booking, inspect and report it before creating anything else. Do not knowingly duplicate the same test request.

## Caller scenario

Imagine the following conversation. The supplied visit type and duration are test inputs; you do not need to make a clinical scheduling decision.

> “Hi, this is Emma Wilson. My date of birth is April 12, 1988. I’m already a patient at Meadow Vision. I’d like to book a routine comprehensive eye exam. I prefer Dr. Alex Morgan at Boise Downtown, on a weekday morning. What openings do you have?”

Use these details:

| Item               | Caller information / test requirement                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Patient            | Emma Wilson                                                                                                                |
| Date of birth      | April 12, 1988                                                                                                             |
| Visit              | Routine comprehensive eye exam                                                                                             |
| Duration           | 30 minutes, supplied for this test                                                                                         |
| Preferred provider | Dr. Alex Morgan                                                                                                            |
| Preferred location | Boise Downtown                                                                                                             |
| Search window      | Starting on the next weekday after the day you perform this test, consider the next five weekdays                          |
| Preferred time     | Appointment starts at or after 9:00 a.m. and finishes by noon, in clinic time                                              |
| Alternative        | If no preferred opening exists, the caller accepts Dr. Priya Shah at Meridian Village, with the same date/time constraints |
| Phone confirmation | After you read back a suitable opening, the caller agrees to that exact appointment                                        |
| Notifications      | The caller does not request email or text for this test                                                                    |

If performed on **Sunday, December 13, 2026**, the search window is **December 14–18, 2026**. If performed later, calculate the window from the actual test day rather than using dates that have passed.

If no suitable opening exists for either provider/location combination, stop before booking. Record the constraints and what the app told you; that is a valid result, not a reason to book an unsuitable time.

## Task A — Find the booking workflow

Starting on Overview, find where you would arrange an appointment while taking this call.

Before entering anything, note:

- Was the starting action easy to recognize?
- Did you understand how the appointment workflow relates to the calendar?
- Was the practice and date context clear?
- Did unrelated navigation compete with the task?

## Task B — Identify the existing patient

Find Emma Wilson and verify her date of birth against the caller’s information. Select the existing record rather than registering a new patient.

Record:

- How did you search?
- Did the results provide enough information to choose confidently?
- Was it clear that you selected an existing patient?
- Did you need to leave the booking workflow to verify her identity?
- Did returning or continuing retain your work?

If the available information does not match, do not guess or edit the record to make it match. Report the mismatch and stop before saving.

## Task C — Find and compare suitable openings

Find openings that meet the supplied visit length, provider, location, date and morning constraints.

If possible, compare **two suitable openings** before choosing the earlier one. If only one is available, use that one and record the limitation. Use another calendar view if it helps you compare dates; there is no requirement to try every view.

Check whether you can:

- Distinguish available starts from existing bookings.
- Understand how the 30-minute duration affects availability.
- Move between dates or views without losing Emma or the booking details.
- Tell which provider and location the displayed availability belongs to.
- Return to a previously considered opening without starting over.

An available start is a choice to book, not a temporary reservation. If availability changes before you save, describe how the app helps you recover.

If the preferred combination has no suitable opening, use the caller’s stated alternative. Note whether the switch resets a selected time or other details, and whether the explanation makes sense.

Do not select an occupied time just to force an error, override working hours, or change the supplied constraints to manufacture a successful result.

## Task D — Review and book once

Before saving, read back the booking as if the caller were still on the phone:

> “I can book Emma Wilson with [provider] at [location] on [weekday and date], from [start] to [end], for a 30-minute comprehensive eye exam. Is that correct?”

The fictional caller agrees to that exact suitable opening. Record the phone confirmation if the workflow provides that option. Leave email and text unselected.

Review the patient, provider, location, date, time, duration and reason, then save **one appointment**.

Observe:

- Was the final review easy to scan?
- Could you distinguish required information from optional information?
- Was it clear which control would save the booking?
- Did you get an understandable success or failure response?
- Did the app retain your entries if it rejected the booking?

If the response is ambiguous, verify whether the appointment exists before trying to submit again. Do not repeatedly click Save or create a second booking to compensate for unclear feedback.

## Task E — Verify and explain the result

Find the saved appointment independently in the calendar or patient’s appointment information. Open its details if needed.

Confirm and record:

- Patient name and the identity information used to verify the record.
- Provider and clinic location.
- Weekday, date, start/end time and duration.
- Visit reason.
- Whether phone confirmation was recorded.
- The appointment’s visit status; confirmation does not mean checked in.
- Whether any email or text was actually sent.
- The appointment-details URL or identifier, if available.

Explain what you would tell the caller before ending the call. Can you confidently distinguish a saved appointment, a phone-confirmed appointment and a delivered notification?

Return to Overview without changing the appointment. If the booking is for a future day, assess whether it is understandable that it does not appear in today’s queue.

## Report after each task

```text
Test date and approximate time:
Task:
Completed independently / Needed a workaround / Needed help / Could not complete:
Approximate time:
Ease: 1–5, where 1 is very difficult and 5 is very easy

What I tried:
Where I hesitated or got stuck:
What I expected:
What actually happened:
Suggested improvement:
Page address or screenshot, if useful:
```

## Final report

```text
Practice / staff account:
Patient identity verified: Yes / No
Search window used:
Preferred combination used, or reason for using the alternative:
Outcome: Booked once / No suitable opening / Blocked / Uncertain
Saved appointment URL or identifier:
Provider / location:
Date / start / end / clinic timezone:
Visit reason / duration:
Phone confirmation recorded: Yes / No / Unclear
Email or text sent: No / Unclear / Unexpected behavior to report
Any unintended changes or possible duplicate bookings:

Three biggest friction points:
Information I had to enter more than once:
Information I could not find:
One change that would make phone booking faster:
One change that would make booking more trustworthy:
Overall confidence that the appointment is correct: 1–5
```

If the task was blocked, explain the last successful step and what prevented the next one. Specific observations—such as “changing provider cleared my selected time without explaining why”—are more useful than a general rating alone.

## Completion check

A successful test ends with one appointment for the correct existing patient, within the agreed future date/time constraints, with the correct provider, location, visit duration and reason. The tester can locate the saved booking and explain confirmation and notification status. No unrelated records were changed.

A no-availability or blocked outcome is still useful UX evidence. Record it accurately; do not mark the booking complete merely because the form looked ready to save.
