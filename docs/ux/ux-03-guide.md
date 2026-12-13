# UX-03 — Register and Schedule a New Patient

**Participant guide · Written December 13, 2026 · America/Boise**

## Purpose

Evaluate whether a front-desk staff member can handle a new-patient phone call: check for an existing record, register the caller once, find an appropriate opening and verify the saved appointment without entering the same information repeatedly.

You do not need previous experience with this app or clinical expertise. Allow **20–30 minutes**. You are testing the app, not your own ability. Confusing labels, workarounds and unsuccessful attempts are useful findings.

Try the tasks without another guide or someone directing your clicks. If you cannot make progress after about two minutes, note the difficulty. Continue only with tasks that do not depend on the blocked step. Do not guess identity details or create extra records to force a successful result.

## Open the app

Open **[http://localhost:3002/login](http://localhost:3002/login)** using exactly `localhost`.

Sign in as:

- **Email:** `frontdesk@iris.test`
- **Password:** `ChangeMe-Synthetic-2026!`
- **Staff identity:** Taylor Reed, front desk
- **Practice:** Meadow Vision

If another staff member is signed in, sign out first. If a practice selector appears, choose Meadow Vision and select Switch practice if prompted. Start on **Overview**, whose main heading is Today.

If you cannot sign in, report the address and exact error message as a blocker.

## Test boundaries

All supplied identity and contact details are fictional. Do not enter real personal information.

**This test authorizes creating at most one new fictional patient and one appointment for that patient.** Do not edit existing patient information, override a duplicate warning, move or cancel existing appointments, check anyone in, start an exam, change clinic hours or delete records as cleanup.

Patient registration and appointment booking are separate saves. A created patient may remain even if you cancel an unfinished booking or no suitable opening exists. Record that outcome; do not create the patient again or assume that no appointment means no patient record was saved.

The app uses the actual current date. Its historical sample clinic day is December 2, 2026, but this task requires a **future** appointment. Do not book on a past sample date or change the application clock.

Leave email and text notification channels unselected. These currently prepare local previews rather than sending messages. Phone confirmation is distinct from message delivery, check-in and starting a visit.

## Caller scenario

Imagine the following conversation. The visit duration is supplied for this test; you do not need to determine a clinical scheduling protocol.

> “Hi, I’m Jordan Marlowe. I don’t think I’ve been to your practice before, and I’d like to arrange a routine eye exam. My date of birth is August 19, 1992. I’d prefer Dr. Priya Shah at Meridian Village on a weekday afternoon. Could you check whether I already have a record and help me book?”

Use these details exactly:

| Item                          | Fictional caller information / test requirement                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| First name                    | Jordan                                                                                                                    |
| Last name                     | Marlowe                                                                                                                   |
| Date of birth                 | August 19, 1992                                                                                                           |
| Phone                         | +1 208-555-0146; use `+12085550146` if an unformatted value is needed                                                     |
| Email                         | `jordan.marlowe.ux03@example.test`                                                                                        |
| Visit reason                  | New-patient routine comprehensive eye exam                                                                                |
| Duration                      | 30 minutes, supplied for this test                                                                                        |
| Preferred provider / location | Dr. Priya Shah / Meridian Village                                                                                         |
| Search window                 | Starting on the next weekday after the test day, consider the next five weekdays                                          |
| Preferred time                | Starts at or after 1:00 p.m. and finishes by 5:00 p.m., in clinic time                                                    |
| Alternative                   | If no preferred opening exists, the caller accepts Dr. Alex Morgan / Boise Downtown within the same date/time constraints |
| Phone confirmation            | The caller agrees after you read back the exact suitable opening                                                          |
| Email / text                  | Not requested for this test                                                                                               |
| Insurance / clinical history  | Not supplied; do not invent coverage, allergies, medications or other history                                             |

If performed on **Sunday, December 13, 2026**, the search window is **December 14–18, 2026**. If performed later, use the actual next five weekdays instead of dates that have passed. Provider/location working hours may differ; do not assume every combination is available every weekday.

If no suitable opening exists for either combination, leave any newly created patient in place and report “Patient registered; appointment not booked — no suitable opening.” Do not loosen the caller’s constraints without recording a different authorized scenario.

## Task A — Find the starting workflow

Starting on Overview, find how you would handle this call.

Before saving anything, assess:

- Can you find a sensible starting point without knowing the app’s navigation?
- Is it clear whether registration happens separately or within appointment booking?
- Can you identify the current practice and date?
- Is it apparent which information you need from the caller?

There is no required navigation route. Record the route you discover and any detours.

## Task B — Check for an existing record

Search for Jordan Marlowe before creating a patient. Compare any plausible results with the supplied date of birth and contact details.

A caller saying “I’m new” does not establish that no record exists.

- If there is no matching record, continue to registration.
- If the same fictional test identity already exists from an earlier run, **do not create another patient**. Verify the match, record its identifier and use it to continue only the remaining uncompleted tasks. Mark new registration as “Not exercised — record already exists.”
- If that existing record also has the same suitable test appointment, verify it read-only rather than creating another booking. Report which steps were not exercised in this run.
- If the match is uncertain or the app raises an unexplained duplicate warning, stop before creating or overriding anything. Report what you saw.

Record:

- What search terms did you try?
- Was “no results” distinguishable from loading or an error?
- Did the results provide enough identity information?
- Was it clear how to proceed when no matching patient was found?

The actual duplicate-warning branch may not occur. Do not deliberately create a duplicate just to trigger it; mark that branch untested if it is not encountered.

## Task C — Register the caller once

If no matching record exists, enter the supplied patient details and create one patient record.

If the app asks you to attest that you searched for an existing record, acknowledge it only after completing Task B. Leave unsupported optional information blank or unreviewed. Do not describe unknown clinical information as normal or mark it reviewed.

Observe:

- Which fields appear required, optional or unnecessary for this phone call?
- Are the date-of-birth, phone and email controls easy to use?
- Do validation messages explain how to correct a problem without losing other entries?
- Is it clear that saving creates a patient record rather than an appointment?
- Does a clear success state identify the newly created patient?
- Is the patient automatically available for booking, or must you search again?

Submit the patient creation once. If the response is ambiguous or interrupted, search for the patient before trying again. Do not repeatedly submit or invent a different spelling to bypass a possible duplicate.

If an unexpected required field cannot be answered from this guide, stop and record the requirement rather than fabricate an answer.

## Task D — Continue into appointment booking

Continue with the same patient and locate an opening within the caller’s constraints.

If possible, compare two suitable openings and choose the earlier one. If only one is available, use it and note the limitation. Use another calendar view if it helps; you do not need to exercise every view.

Assess whether:

- The correct patient stays selected while you move between dates, views or candidate times.
- Provider, location, visit reason and 30-minute duration remain understandable.
- Availability reflects the selected duration and patient.
- You can distinguish available starts from existing appointments.
- Changing provider/location clearly invalidates or updates a previously selected time.
- You need to re-enter any information already supplied during registration.

If the preferred combination has no suitable opening, use the caller’s stated alternative. Do not change hours or force an occupied start.

If you cannot complete booking, record whether the patient was already created and how you would resume later without creating another record.

## Task E — Review and book once

Before saving, read back the proposed booking as if the caller were still on the phone:

> “I can book Jordan Marlowe with [provider] at [location] on [weekday and date], from [start] to [end], for a 30-minute comprehensive eye exam. Is that correct?”

The fictional caller agrees to that exact suitable opening. Record phone confirmation if the workflow provides the option. Keep email and text unselected.

Verify the patient’s name and DOB, provider, location, date, start/end, duration, reason and confirmation settings, then save **one appointment**.

Record:

- Can you read back all necessary details from one place?
- Is the difference between registering a patient and saving the appointment clear?
- Does Saving feedback prevent uncertainty or repeated clicks?
- Is the final success message specific enough to trust?
- If the app rejects a start, does it preserve the patient and useful booking details?

If the result is uncertain, check for the appointment before trying to save again. Do not create a second booking to compensate for unclear feedback.

## Task F — Independently verify both records

Find the patient through patient search or the directory, and verify the saved appointment through the calendar or appointment details. Do not rely solely on the success message.

Confirm:

- A matching patient record exists with the supplied name, DOB, phone and email.
- You can identify the patient’s assigned record number (MRN) or record identifier.
- The appointment belongs to that same patient.
- Provider, location, weekday/date, start/end, reason and duration match the agreed opening.
- Phone confirmation is recorded as intended.
- The visit remains Scheduled, not checked in or in progress.
- No email or text was sent.
- Your searches do not reveal an unintended duplicate patient or duplicate booking. Report what you could actually verify; do not claim a whole-database duplicate audit.

Record both the patient-record URL/identifier and appointment-details URL/identifier. Leave the records saved for review.

Explain what you would tell the caller before ending the call. Return to Overview without changing the saved records. If the visit is on a future day, assess whether its absence from today’s queue makes sense.

## Report after each task

```text
Test date and approximate time:
Task:
Completed independently / Needed a workaround / Needed help / Could not complete / Not exercised:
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
Identity used: Jordan Marlowe / August 19, 1992
Existing-record search result:
Patient outcome: Created once / Reused an existing test record / Not created / Uncertain
Patient MRN / identifier / URL:
Patient details independently verified:
Duplicate warning: Not encountered / Encountered and stopped / Other outcome to explain

Search window used:
Provider / location, and reason if the alternative was used:
Appointment outcome: Booked once / Existing test booking verified / No suitable opening / Blocked / Uncertain
Appointment URL / identifier:
Date / start / end / clinic timezone:
Visit reason / duration:
Phone confirmation recorded: Yes / No / Unclear
Visit status:
Email or text sent: No / Unclear / Unexpected behavior to report
Any unintended changes or possible duplicate records/bookings:

Information I had to enter more than once:
Was it clear when the patient was saved versus when the appointment was saved?
Could I resume after an interruption without creating a duplicate?
Three biggest friction points:
One change that would make registration and scheduling faster:
One change that would make the outcome more trustworthy:
Overall confidence in the patient record and booking: 1–5
Branches not exercised, including duplicate-warning or rejected-slot recovery:
```

## Completion check

A successful first run creates one patient after an existing-record search, then one appointment linked to that patient, within the agreed future constraints. The tester independently verifies both records and can explain the difference between registration, booking, phone confirmation and message delivery.

A partial result is still useful: patient registered with no suitable appointment, an existing test identity safely reused, or a clearly documented blocker. Report the actual outcome and which tasks were not exercised. Do not force completion by creating duplicates, changing other records or inventing missing caller information.
