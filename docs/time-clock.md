# Employee time clock · Phase 8.2A

Open **My time clock** in the sidebar, or from **Staff & coverage**. Use an individual employee login, select an eligible clinic location and choose **Clock in**. The current state becomes **Working**, with **Start break** and **Clock out** actions. During a break, **End break** resumes working; **Clock out & end break** explicitly ends both the recorded break and shift at that punch.

A shift preserves its original staff display name, location name and practice timezone. Its location stays fixed; clock out and start another shift to change locations. Breaks are recorded intervals, not a declaration that they are unpaid. Working time, break time, approved time and payroll payment remain separate concepts.

## Access and eligibility

A current active user and practice membership may view their own clock/history. Clocking in additionally requires an active staff profile permanently linked to that account, a current profile version and an eligible profile location. Administrators configure those links and eligible locations in the existing staff directory. Unlinked profiles cannot use an account clock. No staff-function assignment or published schedule is treated as attendance.

Personal timekeeping does not grant patient, clinical, billing, inventory, reporting or accounting permissions. A synthetic membership with no application roles may use its linked personal clock. Such accounts enter the clock after login and are redirected away from ordinary pages and export routes by the shared authenticated-context guard. Only the clock page/action, application shell and practice switch explicitly opt into clock-only access; the shell hides clinical navigation and patient search for those accounts. Existing roles retain their previous application access. Production account provisioning remains later readiness work.

Time tables enforce current-user, current-practice, active-account/membership and portal restrictions. An administrator's ordinary clock view does not expose another employee's history. General administrator audit access retains attributed action evidence; [8.2B1](reviewed-timesheets.md) adds a separate manager review workspace. History remains readable when a linked staff profile is retired, and an employee with active login membership may explicitly finish an existing shift. A new clock-in rechecks active employment and eligible locations.

## Timestamp and state integrity

Every punch uses the database server clock after obtaining a per-user transaction lock. Client timestamps, alternate employee identifiers and backdated punches are rejected. Stored instants use explicit UTC timestamps consistently with the application; the server query also converts explicitly to UTC, independently of the database connection timezone. Local display includes the preserved timezone and numeric offset. This avoids treating ambiguous daylight-saving wall times as actual durations.

The immutable punch sequence is **clock in → optional actual break intervals → clock out**. Every session state change requires its matching original punch in the same transaction. Original timestamps cannot be edited/deleted, closed shifts cannot be reopened by a clock action, and a version check rejects actions based on stale tabs. Unchanged request retries return the original result; altered details cannot reuse the same request key. Network failures preserve the retry identity so a repeated action does not invent another punch.

One person may have only one unresolved open shift across practices. An independently approved correction may release a missing clock-out while preserving its original punches. Switching practices or signing out does not clock out. If another practice holds an open shift, return there to finish it or request a correction. If access has been revoked, an authorized timekeeping manager can propose/review a correction without altering original punches; acknowledgement/approved-timesheet handling requires the employee's authorized access. There is no shared kiosk, biometric reader, badge terminal, GPS tracking or offline punch mode.

## Duration and history

Work and break duration use actual elapsed UTC milliseconds. The screen displays hours/minutes/seconds without changing stored precision. There is no automatic rounding, fabricated break, automatic deduction, automatic clock-out, statutory overtime or payroll calculation.

The top panel shows whole-shift work/break totals. **Today** clips recorded intervals to the current practice's clinic-day boundaries, including overnight and daylight-saving transitions. Display counters are provisional, advance locally and refresh from server evidence on focus and every minute. Server state remains authoritative for every action; the display is not the source of new timestamps.

A shift exceeding 16 elapsed hours is flagged for review, including after a later clock-out. This is a review cue rather than a maximum shift length or a claim that the record is wrong. Open shifts remain explicit; missing clock-outs are not guessed. [8.2B1](reviewed-timesheets.md) now supplies correction requests, manager review, employee acknowledgement and approved-timesheet reopening. Approved corrected intervals determine displayed totals; original punch history stays intact.

Personal history defaults to the last 14 clinic dates and accepts inclusive ranges of 1–366 days ending no later than today. It lists overlapping shifts and whole-shift totals, not partial totals for a date filter. History paginates 20 shifts at a time. **View punches** opens a complete original sequence with action, local timestamp/offset and actor. Location/name/timezone snapshots remain unchanged after directory edits. Dates spanning no recorded shifts show an empty result rather than invented attendance.

The prototype bounds cumulative employee/practice source history to 1,000 original sessions, 1,000 corrections and 5,000 punches/decision events. Oversized or inconsistent evidence fails without partial totals; narrowing displayed dates does not remove this cumulative bound. A larger-history adapter is needed beyond these limits.

## Delivery and following phases

Additive migrations 37–39 introduce `TimeClockSession` and immutable `TimeClockPunch`, private row-level policies, unique open-session protection, state/version/time guards, deferred attributed punch requirements and UTC storage. No prior financial, clinical or inventory source is rewritten, and no database reset is required. Seeded staff profiles make existing demo accounts usable without fabricating punches.

**8.2A, [8.2B1 reviewed worked time](reviewed-timesheets.md) and [8.2B2 pay categories](pay-time.md) are complete.** [8.2B3 weekly overtime](overtime.md) is complete. Next is 13A prescription correction safeguards. Employee/manager authority, correction evidence and approval state will remain separate from clinical permissions. Live payroll services, employment/timekeeping policy validation, hardware and controlled pilots retain their later roadmap positions. This build remains synthetic-only.

## Pay categories and planned overtime

The clock preserves original work and breaks. [8.2B2 pay categories](pay-time.md) now adds separately reviewed holiday, sick, PTO and unpaid entries without changing punches. [8.2B3 overtime and reviewed break treatment](overtime.md) is implemented; [8.2C](timekeeping-exports.md) exports approved categories. Optional **8.2D** adds leave banks, accruals, carryover and consumption controls. Holiday work, holiday time off and premium designations remain separate.
