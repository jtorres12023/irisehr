# UX-01 findings and correction backlog

**Test:** Understand the Workday  
**Session date:** December 13, 2026 (America/Boise)  
**Environment:** Seeded demo, http://localhost:3002/  
**Account / practice:** Dr. Alex Morgan / Meadow Vision  
**Surface:** Overview, with chart, coverage-board and historical-calendar navigation  
**Platform:** Logged-in Chrome, desktop; viewport dimensions and build version were not supplied  
**Status:** UX01-001, UX01-003 and UX01-005 implemented and technically verified in UX-C1A; participant retest pending. Other corrections remain open.

## Evidence and limits

This report translates the supplied UX-01 results into a correction backlog. Observations below are reported by the tester; they have not been independently reproduced during this documentation task. A brief source inspection informs the implementation notes, which are hypotheses rather than confirmed causes.

The supplied text references a screenshot of stale filter selections, but no screenshot was included in the attachment. Attach it to finding UX01-001 if available. Do not treat the text reference as visual verification.

All six tasks were completed independently; Task C required a workaround. No records were edited, patients checked in, or exams started according to the report. The session ended on Overview with all providers and locations selected and coverage collapsed. Overall confidence was **4/5**.

This is one desktop session. It does not establish frequency across users, mobile usability, or behavior on a populated current day. The December 13 queue was empty; the populated historical calendar was reviewed separately on December 2.

## Task results

| Task                   | Outcome                      | Approximate time            | Ease (5 = easiest) | Main observation                                                                         |
| ---------------------- | ---------------------------- | --------------------------- | ------------------ | ---------------------------------------------------------------------------------------- |
| A — First impression   | Independent                  | 30 seconds                  | 4/5                | Daily purpose was clear; extensive navigation competed with work                         |
| B — Patient workload   | Independent                  | 1 minute                    | 5/5                | Empty day was convincing; zero counts and scope could be more explicit                   |
| C — Narrow and restore | Independent, with workaround | 2 minutes plus reproduction | 2/5                | Clear filters reset results and URL but left dropdown selections stale; reproduced twice |
| D — Unfinished work    | Independent                  | 1 minute                    | 4/5                | Visit/edit dates and cross-date scope were clear; return context could improve           |
| E — Staffing           | Independent                  | 2 minutes                   | 3/5                | Generic coverage alert did not explain six unassigned duties versus zero warnings        |
| F — Sample workday     | Independent                  | 1 minute                    | 4/5                | Historical date was clear; sample-day access and date transitions needed explanation     |

## Prioritized backlog

Priority describes correction order for this UX round, not a production incident classification. **P1:** behavior undermines confidence in the displayed state. **P2:** routine workflow clarity or efficiency. **P3:** design opportunity needing further validation. No task was completely blocked in this session.

| ID       | Priority | Finding                                                                   | Classification                           | Status                           |
| -------- | -------- | ------------------------------------------------------------------------- | ---------------------------------------- | -------------------------------- |
| UX01-001 | P1       | Clear filters leaves stale provider/location selections                   | Reported reproducible defect             | Implemented; user retest pending |
| UX01-002 | P1       | Coverage review alert does not explain its reason or destination          | Reported trust/interpretation problem    | Open                             |
| UX01-003 | P2       | Unapplied filter changes are not clearly distinguished from applied scope | Improvement suggested during Task C      | Implemented; user retest pending |
| UX01-004 | P2       | Sample-day discovery and frozen/current-date wording cause uncertainty    | Reported discoverability/context problem | Open                             |
| UX01-005 | P2       | Empty queue lacks an explicit zero count with its scope                   | Clarity improvement                      | Implemented; user retest pending |
| UX01-006 | P2       | Returning from a chart loses useful Overview context                      | Workflow improvement                     | Open                             |
| UX01-007 | P3       | Extensive administrative navigation competes with daily work              | Design opportunity                       | Open                             |
| UX01-008 | P3       | Staffing context could be easier to reach from the queue                  | Design opportunity                       | Open                             |

## UX01-001 — Clear filters leaves stale selections

**Evidence:** Task C. The tester selected “My patients · Dr. Alex Morgan” and “Boise Downtown,” then applied them. Clear filters removed URL parameters and restored the unfiltered empty-state message, but both dropdowns continued showing the previous selections. This was reproduced twice. Manually choosing All providers and All locations and applying them resolved the inconsistency.

**Impact:** The controls contradict the displayed results. A user can misinterpret the visible patient scope or accidentally reapply filters they believed were cleared.

**Requested correction:** Synchronize the visible filter values with the applied URL state after clearing and navigation.

**Implementation hypothesis:** Overview currently uses `defaultValue` for both selects and a Next.js Link to `/` for Clear filters. Retained uncontrolled DOM state during client navigation is a plausible cause. Confirm through reproduction before choosing controlled inputs, remounting, or another synchronization approach.

**Acceptance criteria:**

- [x] Apply provider-only, location-only and combined filters; clear each through the actual Clear filters link.
- [x] Both controls immediately show All providers / All locations without a page reload.
- [x] URL, controls, summary count, empty-state wording and calendar link agree on scope.
- [x] Browser Back and Forward restore controls and results consistently.
- [x] Applying immediately after clearing does not resurrect the previous filters.
- [x] Verify on an isolated populated current-day fixture as well as an empty day; an empty queue alone cannot establish correct patient inclusion.
- [x] Verify keyboard operation and narrow-screen behavior.

**Likely application points:** `src/app/(ehr)/page.tsx`; any filter component extracted from it; `tests/e2e/overview.spec.ts`.

## UX01-002 — Coverage alert and destination tell different stories

**Evidence:** Task E. Overview showed “Coverage needs review.” Expanded coverage showed zero planned assignments and six unassigned duties. The coverage board showed zero coverage warnings, no recorded shifts, and unknown sufficiency without an active target. The tester could not determine which condition required attention.

**Impact:** A generic alert can imply a staffing shortfall that has not actually been established, and its destination does not clearly resolve the question it raises.

**Requested correction:** Show the actual reason for review and route to the matching information for the same date. Keep unassigned duties, target-based coverage warnings, break issues, planned assignments and recorded attendance distinct.

**Implementation note:** Overview currently triggers the generic shortcut when the sum of coverage warnings, break issues and unassigned duties is nonzero. These are different conditions; combining them explains the generic label but does not establish whether all six duties require action on this particular Sunday.

**Acceptance criteria:**

- [ ] Identify which specific condition triggered the shortcut; use reason-specific wording and counts.
- [ ] Distinguish “6 unassigned duties” from “6 coverage gaps.” Do not equate them without an applicable rule or target.
- [ ] Preserve “sufficiency unknown” when no active target supports an assessment; zero warnings must not imply adequate staffing.
- [ ] Carry the clinic date into the destination and expose or highlight the relevant duties/issues.
- [ ] The destination explains the same condition and count shown on Overview.
- [ ] Keep planned assignments separate from attendance evidence.
- [ ] Check no-target/no-roster, actual target gap, break issue and fully assigned scenarios.

**Likely application points:** Overview coverage shortcut; staffing workspace summaries; coverage-board presentation.

## UX01-003 — Pending filter choices need clearer feedback

**Evidence:** In Task C, the tester suggested showing pending changes before Apply. This is a proposed improvement, separate from the reproduced Clear filters defect.

**Impact:** A user may read the visible selections as the applied scope even before submitting them.

**Requested correction:** Make the distinction between selected-but-unapplied values and the currently displayed queue understandable. Retain an explicit Apply model unless subsequent testing supports a change.

**Acceptance criteria:**

- [x] Changing a selection before Apply does not silently change the displayed result scope.
- [x] A concise pending-change cue explains that Apply is required; it is accessible without relying on color.
- [x] Applied scope remains identifiable while choices are pending.
- [x] Applying or clearing removes the pending state once controls and results agree.
- [x] Browser navigation and practice changes do not leave stale pending indicators.

## UX01-004 — Sample-day access and date context need clarification

**Evidence:** Task F used the footer’s View sample clinic day link to reach Schedule for December 2, 2026. The date heading was clear. Returning to Overview changed to December 13. The tester was uncertain about “Frozen 2026-12-02” wording alongside an advancing Today date and found the explicit sample-day link too low on the page.

**Impact:** A reviewer can confuse a frozen sample dataset with a frozen application clock, or expect a historical calendar date to persist on Today.

**Requested correction:** Add a compact, explicit sample-day link near the demo’s empty queue and explain the date model in plain language. Label the historical sample view without changing real date behavior.

**Acceptance criteria:**

- [ ] In the demo empty state, expose “View sample day — Dec 2, 2026,” derived from the loaded sample anchor rather than hard-coded presentation text.
- [ ] Indicate that the destination is the historical sample calendar.
- [ ] Replace or explain “Frozen” so it describes sample records, not Today’s clock.
- [ ] Returning to Overview clearly means returning to the current clinic day; do not silently make Today historical.
- [ ] Keep sample guidance limited to demo environments and visually secondary to routine patient work.
- [ ] Do not redate appointments, clinical records, approvals or posted financial evidence.

## UX01-005 — Show zero appointments with explicit scope

**Evidence:** Task B. “No appointments scheduled” and “No appointments today” were convincing, but the tester requested an explicit zero with the active scope. Zero checked-in/in-progress counts were inferred from the empty queue.

**Requested correction:** Make the zero-appointment summary explicit while preserving the distinction between an empty practice day and an empty filtered view.

**Acceptance criteria:**

- [x] Unfiltered empty state identifies “0 appointments” across all providers and locations for today.
- [x] Filtered empty state identifies “0 appointments” in the applied view and offers a clear reset.
- [x] Summary and queue remain consistent after applying and clearing filters.
- [x] Do not reintroduce a row of repetitive zero-valued status cards merely to address this copy issue.

## UX01-006 — Preserve return context from a chart

**Evidence:** Task D. Opening Lucas Rivera’s draft and returning through Overview navigation was straightforward, but did not retain a particular chart-list position. The tester proposed a contextual Back to Overview link preserving filters and position.

**Requested correction:** Provide a predictable contextual return for charts opened from Overview, preserving the originating applied filters and useful scroll/section context.

**Acceptance criteria:**

- [ ] Open a chart from a filtered Overview and return with the same valid filters and chart-list position or section restored.
- [ ] Browser Back remains usable.
- [ ] Direct chart links have a sensible fallback and do not imply a return context that never existed.
- [ ] Validate return destinations; do not introduce arbitrary external redirects or retain a prior practice’s patient context after a practice switch.
- [ ] Navigation does not silently discard unsaved chart work.

## UX01-007 — Reduce administrative navigation competition

**Evidence:** Task A and closing feedback. Extensive navigation drew attention away from daily work; administrative destinations were less relevant to this clinician workflow. No destination was identified as unnecessary for every role.

**Requested exploration:** Evaluate grouping secondary administrative destinations behind a clear expandable section while keeping frequent clinical work directly accessible. Validate with administrative and reception roles before adopting a general rail change.

**Acceptance criteria:**

- [ ] Daily clinician destinations are easy to scan and reach.
- [ ] Authorized administrative destinations remain discoverable and reachable.
- [ ] Grouping does not change permissions or conceal relevant role-specific work.
- [ ] Keyboard access, selected-page indication and mobile navigation remain clear.
- [ ] Compare with additional users; this single session does not justify removing destinations.

## UX01-008 — Bring useful staffing context closer to patient work

**Evidence:** Tasks A/E and closing feedback requested staffing nearer the queue and more prominent review reasons. The tester still understood the planned-versus-attendance distinction once expanded.

**Requested exploration:** Prefer a compact, reason-specific staffing summary near the queue, with details available on demand. Resolve UX01-002 before adding more alert prominence.

**Acceptance criteria:**

- [ ] Staff can find the applicable review reason without scrolling through the entire queue.
- [ ] A routine zero-assignment day does not become an unsupported urgent warning.
- [ ] Keep the patient queue primary; do not restore the previous large roster card above it by default.
- [ ] Preserve the distinction between planned assignments and actual attendance.
- [ ] Validate on a busy day and an empty day, on desktop and mobile.

## Preserve what worked

- The Overview’s purpose, selected practice and current date were understandable.
- Empty-day messaging inspired confidence.
- Unfinished charts remained correctly independent of queue filters, with that scope explained.
- Visit and edit dates were distinguishable; the historical visit was not mistaken for today’s work.
- Showing five of six charts was understandable with its explanation.
- The expanded staffing text distinguished planned assignments from attendance.
- The sample calendar’s historical date was clear.
- Read-only navigation did not require record changes.

## Correction and retest order

1. Fix UX01-001 and verify real client-side clear/back/forward behavior, including actual select values.
2. Resolve coverage semantics and destination consistency in UX01-002.
3. Address pending filter feedback, empty-count wording and demo date/sample discovery (003–005).
4. Improve chart return context (006), with unsaved-work safeguards intact.
5. Evaluate navigation/staffing prominence changes (007–008) with additional roles before expanding scope.

Use focused checks for each correction rather than a full application regression after every item. Repeat UX-01 as a user session after the correction round, including an empty current day, a populated isolated current day, narrow-screen access and a second relevant staff role. Keep native patient/clinical/financial records intact.

## Retest record

| Finding  | Implemented change / reference                                                     | Automated or manual evidence                                                       | User retest result              | Status                           |
| -------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------- | -------------------------------- |
| UX01-001 | [UX-C1A](correction-implementation-plan.md); controlled filters and explicit scope | Seven focused browser checks, TypeScript, formatting; seeded desktop/mobile review | Pending participant retest / C4 | Implemented; user retest pending |
| UX01-002 | Pending                                                                            | Pending                                                                            | Pending                         | Open                             |
| UX01-003 | [UX-C1A](correction-implementation-plan.md); controlled filters and explicit scope | Seven focused browser checks, TypeScript, formatting; seeded desktop/mobile review | Pending participant retest / C4 | Implemented; user retest pending |
| UX01-004 | Pending                                                                            | Pending                                                                            | Pending                         | Open                             |
| UX01-005 | [UX-C1A](correction-implementation-plan.md); controlled filters and explicit scope | Seven focused browser checks, TypeScript, formatting; seeded desktop/mobile review | Pending participant retest / C4 | Implemented; user retest pending |
| UX01-006 | Pending                                                                            | Pending                                                                            | Pending                         | Open                             |
| UX01-007 | Pending                                                                            | Pending                                                                            | Pending                         | Open                             |
| UX01-008 | Pending                                                                            | Pending                                                                            | Pending                         | Open                             |

Close a finding only after its correction criteria are met and evidence is linked. Keep reported observations, proposed solutions and verified outcomes distinct.

## Investigation and shared implementation plan

See the [UX-01–UX-03 correction implementation plan](correction-implementation-plan.md), investigated December 13, 2026. It records independent browser/database evidence, shared correction packages, dependencies and focused acceptance checks. UX-C1A now implements findings 001/003/005 with technical verification; participant closure is pending. Other application corrections remain planned. Original session observations above are preserved.

## UX-C1A technical verification — December 13, 2026

The original session report above remains unchanged as historical evidence. The controlled filter implementation fixes reproduced Clear-filter drift and adds pending-choice feedback and explicit zero/applied scope. Isolated browser checks exercise provider-only, location-only and combined scopes, actual control values, reapplying after Clear, Back/Forward with pending choices, practice switches, unavailable filters, empty/populated current days, calendar scope, clinical/reception role boundaries and keyboard/mobile operation. Existing native check-in and exam shortcuts still pass. Actual localhost:3002 reception/clinician reviews confirm Clear resets both selections and pending choices do not alter the displayed queue; no page errors or mobile document overflow occurred. Screenshots were reviewed. Private proof: `.local/demo/review/ux-c1a/verification.json` and adjacent live-review receipts/screenshots. No full regression or production rebuild was required. The participant should repeat Tasks B/C before findings are closed.
