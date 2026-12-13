# UX-01–UX-03 correction implementation plan

**Investigated:** December 13, 2026 (America/Boise)  
**Status:** UX-C1A–UX-C1C implemented and technically verified December 13, 2026; user retests pending. Remaining correction packages are planned.  
**Sources:** [UX-01 findings](ux-01-findings.md), [UX-02 findings](ux-02-findings.md), [UX-03 findings](ux-03-findings.md)  
**Recommended sequencing:** Deliver this correction round before further feature expansion. Phase 16B remains the next feature phase; existing roadmap numbers and deferred device/live-integration/pilot work are unchanged.

## Outcome

Make record scope, patient retrieval, event times and booking outcomes trustworthy before adding more workflow features. Preserve the successful single-submit booking, patient/draft retention, identity verification, role boundaries and immutable source evidence.

The three reports contain **19 finding entries representing 16 distinct concerns** after merging the repeated timestamp, booking-readback and navigation findings. This plan groups them into ten implementation packages, followed by one combined usability retest. Shared findings receive one implementation and linked evidence rather than duplicate fixes.

## Investigation performed

Investigation used the marked `iris_demo` database and localhost:3002. Database queries were read-only, including original values, schema defaults, current session timezone and a default-expression comparison. Browser probes changed view/filter state and performed normal sign-in/read operations; they did not create or edit patients, appointments, clinical records, staff assignments or financial records. Normal authentication/access audit records can be produced by those operations.

Private evidence is under `.local/demo/review/ux-corrections/`:

- `database.json`: original timestamp values, timezone settings, schema defaults, affected-default inventory and search predicate results.
- `browser.json`: browser filter, search, date-entry, history and coverage observations.
- `clear-filters.png`: independently reproduced stale dropdown state after clearing.
- Investigation scripts are retained locally for review; they are diagnostic tools, not new supported product commands.

No production-code change, migration, historical-record repair, test reset or application-wide regression was performed. Database metadata exposure is not a claim that all existing rows are defective.

### Confirmed behavior and likely causes

| Area                                      | Investigated result                                                                                                                                                                                                        | Implementation consequence                                                                                                    |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Overview filter clearing                  | Browser reproduced: URL returned to `/` and the queue became unfiltered while both dropdowns retained the prior provider/location                                                                                          | Replace uncontrolled default-only state with explicit applied/draft synchronization; fix browser navigation as well as Clear  |
| Patient directory search                  | Browser returned no Jordan record for `Jordan Marlowe`, then found MRN `IR-FA83ADBE` for `Marlowe`; SQL and source show whole-query matching against individual name fields                                                | Reuse a deliberate token-based name predicate across authorized workflows, preserving identity and tenant checks              |
| Appointment event times                   | Both supplied booking records store revision creation about seven hours behind UTC confirmation evidence; database/runtime sessions use America/Boise and the revision timestamp-without-zone default is CURRENT_TIMESTAMP | Correct future time-storage semantics, not merely labels; separate historical evidence treatment                              |
| Coverage shortcut                         | Browser shows generic Coverage needs review versus zero target warnings; source adds all active unassigned duties to target/break issue counts                                                                             | Separate informational unassigned-duty state from assessed coverage gaps and provide reason-specific destinations             |
| Direct schedule-date entry                | Playwright fill of `2026-12-14` followed by Tab updated the input and URL successfully                                                                                                                                     | Manual/native-picker and segmented keyboard reproduction remain required; do not declare the original report fixed or invalid |
| Booking review, registration, slot labels | Source confirms incomplete compact summary, no distinct patient-created status, unlabeled field optionality and start-only slot choices                                                                                    | Shared presentation work can address these without redesigning booking persistence                                            |
| Chart return/navigation                   | Source provides generic destinations and an existing unsaved-edit navigation guard; rail already has an Administration group but many operational links remain primary                                                     | Preserve guard behavior; solve return context narrowly and validate further grouping before a broad rail change               |

### Timestamp finding: confirmed storage convention mismatch

Appointment instant columns use a UTC convention in PostgreSQL `timestamp without time zone` fields. Revision snapshots explicitly add a UTC `Z` suffix. In contrast, `AppointmentRevision.createdAt` defaults to CURRENT_TIMESTAMP, which is cast to a timezone-less value using the session timezone. Both owner and runtime connections currently report America/Boise.

| Booking                              | Raw revision createdAt    | Raw confirmation / snapshot UTC | Observed separation |
| ------------------------------------ | ------------------------- | ------------------------------- | ------------------- |
| Emma — `cmxm49dcb0009tx1yeieb3ez3`   | `2026-12-13 10:27:18.711` | `2026-12-13T17:27:18.729Z`      | 7 hours + 18 ms     |
| Jordan — `cmxm4jwzf000mtx1yub0fljka` | `2026-12-13 10:35:30.735` | `2026-12-13T17:35:30.746Z`      | 7 hours + 11 ms     |

Read-only evaluation of the current local-default expression versus an explicit UTC expression also differed by 25,200 seconds. Treating the stored revision value as UTC and then displaying Boise time produces the reported 3:27/3:35 AM history. This establishes the mechanism for the reported discrepancy; it is not evidence that appointment start/end are wrong. The saved UTC appointment ranges correctly map to Emma’s 9:00–9:30 AM and Jordan’s 1:30–2:00 PM Boise bookings on December 14.

The metadata inventory found **106 similar default expressions across 104 tables**, including `createdAt`, `consentAt`, `termsEffectiveAt`, `receivedAt`, `issuedAt`, `releasedAt` and `recordedAt`. These need semantic classification. Some insertion paths explicitly supply UTC values, some events have different intended meaning, and historical database/session settings may differ. Do not apply a blanket seven-hour adjustment or a blind global backfill.

## Delivery sequence and finding coverage

Effort is relative: S = localized presentation/state work; M = shared behavior or multiple surfaces; L = cross-cutting persistence/evidence work. These are planning sizes, not delivery-time promises.

| Package | Scope / mapped findings                                                                   | Size | Dependency                                   |
| ------- | ----------------------------------------------------------------------------------------- | ---- | -------------------------------------------- |
| UX-C1A  | Applied filter state, pending choices, explicit zero/scope — UX01-001, UX01-003, UX01-005 | M    | None                                         |
| UX-C1B  | Consistent patient search — UX03-001                                                      | M    | None                                         |
| UX-C1C  | UTC storage, labeled history and historical evidence — UX02-001, UX03-002                 | L    | Baseline capture and timestamp audit gates   |
| UX-C2A  | Reason-specific staffing context — UX01-002, UX01-008                                     | M    | None; use C1A date/scope conventions         |
| UX-C2B  | Date-input interaction — UX02-003                                                         | S–M  | Manual reproduction gate                     |
| UX-C2C  | Complete booking review and candidate ranges — UX02-002, UX03-003, UX03-006               | M    | C1C formatting contract; coordinate with C2B |
| UX-C2D  | Registration success, required fields, entry guidance — UX03-004, UX03-005, UX03-007      | M    | Coordinate parent feedback with C2C          |
| UX-C2E  | Sample-day/date guidance — UX01-004                                                       | S    | C1A empty-state changes                      |
| UX-C3A  | Safe contextual chart return — UX01-006                                                   | M    | C1A applied-state contract                   |
| UX-C3B  | Cross-role navigation refinement — UX01-007, UX02-004                                     | M    | Validate design after C2 changes             |
| UX-C4   | Combined UX-01–UX-03 retest and closeout                                                  | M    | Delivered correction packages                |

C1A and C1B are short, high-value first deliveries. Investigate/contain C1C alongside this early work and complete its future-write and historical-display decisions before declaring the trust issues resolved. Do not delay a confirmed filter/search fix behind an unrelated rail redesign.

## UX-C1 — Correctness and trust

### C1A — One applied filter truth, explicit draft choices

**Implementation approach**

- Extract a small client filter component from Overview. Pass applied provider/location and a practice key from the server.
- Maintain controlled draft selections; synchronize them when applied search parameters or practice change. Keep URL/server-rendered results as the applied source of truth.
- Distinguish unsaved selection changes with a concise accessible “Apply to update the queue” cue; do not relabel existing results as though the draft choices were already applied.
- Clear resets visible controls and URL together, including during soft navigation and Back/Forward. Preserve explicit unavailable-filter empty states instead of silently broadening scope.
- Show explicit zero appointments and scope in the summary without reintroducing several zero-valued status cards.
- Retain the existing cross-date/location scope of unfinished charts; queue filters do not filter that work silently.

**Files:** Overview page; a focused filter component if extracted; `tests/e2e/overview.spec.ts`.

**Acceptance:** actual dropdown values, URL, count, queue and calendar link agree after provider-only/location-only/combined Apply, Clear, Back, Forward and practice switch. Test both a populated isolated day and an empty day. Keyboard controls and live announcements remain understandable.

**Test gap to correct:** the existing Overview test checks that Clear restores articles, but does not assert both dropdown values. Assert both DOM control values through the actual client-side link; a hard reload would mask the reported defect.

**C1A implementation evidence (December 13, 2026):** `OverviewFilters` now owns controlled draft selections and is keyed by selected practice plus applied provider/location. Apply/Clear use client navigation; clearing pending choices on an already unfiltered URL resets locally. Applied queue/count/calendar state stays server-derived. Pending choices and in-flight updates receive accessible feedback. Explicit count and provider/location scope appear even at zero. Seven focused isolated browser scenarios across `overview-filters.spec.ts` and `overview.spec.ts` passed, including actual select values, URL/calendar scope, Apply/Clear/reapply, Back/Forward, pending drafts, practice switching, empty/populated days, keyboard/mobile access and existing native check-in/exam actions. TypeScript and formatting passed. Actual seeded reception/clinician desktop/mobile reviews passed with no page errors or document overflow; private evidence is `.local/demo/review/ux-c1a/`. No migration or seeded patient/appointment modification was required. No full regression or production rebuild was run. UX01-001/003/005 are implemented, awaiting participant retest rather than marked closed.

### C1B — Patient search contract across directory and booking

**Implementation approach**

- Share name-token normalization/predicate construction where appropriate, not an entire booking-authorized endpoint. The directory must retain its own access rules.
- Support case/whitespace-normalized first/last and surname-first comma forms consistently. Match all tokens against the same patient’s name fields.
- Preserve literal MRN and supported phone search, practice scoping, appropriate selected fields and result limits. Keep differences such as DOB search explicit unless intentionally added to the directory.
- Reset or clamp pagination for a changed query and ensure count/results use the identical predicate. Keep raw names/contact search strings out of audit payloads.
- Do not add fuzzy identity selection, automatic merging or expanded role permissions as part of this fix.

**Files:** patient directory; scheduling search service; shared search helper if justified; focused search/service/browser tests.

**Acceptance:** Jordan is discoverable read-only by full name, surname and MRN after delivery. Isolated checks cover multi-part/hyphenated/apostrophized names, reversed/comma forms, no-results, pagination, same-patient token matching and cross-tenant exclusion. A new registration remains searchable without a second record.

**C1B implementation evidence (December 13, 2026):** A shared, parameterized patient predicate now matches all name tokens within one patient row, including surname-first/comma, case/whitespace, multi-part, hyphenated and apostrophized names. MRN and literal phone matching remain available; four or more digits also match normalized phone formatting. SQL wildcard characters are literal, not fuzzy operators. Directory and booking keep their separate authorization, selected fields and 25/20-result limits. DOB lookup and the two-character minimum remain booking-specific. Directory count and page rows share one predicate in a repeatable-read transaction, out-of-range pages clamp to valid results, and searches reset pagination. A controlled, applied-query/page/practice-keyed search form also fixes stale search-box text when using browser Back/Forward. Sixteen focused service checks passed across search and scheduling, plus six distinct browser scenarios across search and existing scheduling flows. TypeScript/formatting passed. The actual Jordan record (`IR-FA83ADBE`) was found read-only by full/reversed name, case/whitespace variant, MRN and phone; booking full-name lookup and desktop/mobile directory rendering were reviewed. Private evidence: `.local/demo/review/ux-c1b/`. No migration or seeded patient/appointment edits were needed. UX03-001 awaits participant retest; C1C timestamp work remains open.

### C1C — Future writes, then historical evidence

**C1C.1 — Preserve baseline and classify exposure**

- Capture a verified demo checkpoint before schema/default changes. Preserve the original development database, both UX bookings, signed/posted evidence and user-created rows.
- Use the private 106-column inventory to classify intended UTC instants versus any local/civil-time semantics and identify whether each write path supplies a value or relies on a default.
- Cover runtime Prisma pools, workers, owner/import tools and direct SQL writers. Record historical proof limits; a current session setting alone does not prove every older row’s original basis.

**C1C.2 — Fix future UTC writes and presentation**

- Use a new forward migration for reviewed UTC-instant defaults, starting with AppointmentRevision; preserve the transaction-time semantics with an explicit expression such as `(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')` where appropriate.
- Review explicit UTC connection initialization as defense in depth for shared pools/tools. Test any connection-level change as a cross-cutting behavior change; do not depend solely on one runtime client or change the whole local cluster timezone to hide the problem.
- Centralize a clinic-time event formatter with explicit timezone/offset and date-appropriate MST/MDT handling. Distinguish scheduled time, event time and raw UTC evidence.
- Keep existing timestamp column types in this correction round unless a separately reviewed conversion plan is necessary. A schema-wide timestamptz conversion is not a quick formatting fix.

**C1C.3 — Handle historical ambiguity without rewriting evidence**

- Future defaults and timezone labels alone do not repair existing malformed event instants. Make that limitation visible during the transition.
- For demonstrably affected records, design an append-only interpretation/correction annotation containing source record/version/hash, original value, documented time basis, interpreted UTC value, evidence, reason and attribution. Review how it appears in UI and exports before implementation.
- If original time basis cannot be established, retain and label the uncertainty; do not manufacture a corrected chronology.
- Do not edit immutable revision rows, regenerate signed PDFs, shift appointment start/end, bypass row guards, overwrite demo ownership fingerprints or silently repair user-created evidence.

**Acceptance:** new isolated booking/confirmation and later-confirmation events have correct, distinct instants under both UTC and Boise database sessions and a different browser timezone. Include summer/winter and daylight-saving boundaries. Existing original row hashes and PDFs remain unchanged. UI/export interpretation agrees and remains traceable. Shared-client/default changes receive one justified broader service verification boundary, not repeated full regressions after each UI slice.

**Gate:** C1C cannot be called fully complete while known historical times are still presented as unqualified accurate instants. If the evidence model needs a separate schema slice, track it explicitly rather than silently deferring the problem after a cosmetic label change.

**C1C implementation evidence (December 13, 2026):** See [timestamp storage, evidence, owner tooling and historical limits](../timestamp-evidence.md). Migration 81 explicitly normalizes 106 reviewed UTC defaults across 104 tables and adds immutable, tenant-protected policy/evidence metadata. Shared Prisma pools use UTC; direct SQL remains protected by explicit defaults. Original domain rows were not modified. Legacy fields have UNVERIFIED baselines, new inserts have UTC-contract source proofs, and the two reported creation events have separate source-hash-bound investigation interpretations. Appointment history and patient ZIPs preserve originals and distinguish those states. Other historical fields are not bulk-corrected; their basis remains unverified. The two reported gate cases are no longer presented as unqualified erroneous instants. Both pre-change databases were preserved/restored; all 172 original domain-table fingerprints matched afterward. A final 175-table demo checkpoint restored. 909 service tests / 60 files, five distinct browser scenarios, TypeScript, formatting and optimized build passed. Participant retest is pending; technical evidence is `.local/demo/review/ux-c1c/`.

## UX-C2 — Routine phone booking and workday clarity

### C2A — Explain staffing conditions and link to the same evidence

- Separate target-based gaps, break issues, active duties without assignments, and unknown sufficiency in the Overview summary contract.
- Current `unassigned` counts every active duty lacking a qualifying assignment, independently of a required target window. Do not translate that into “six staffing gaps” on a Sunday.
- Show concise reason-specific labels near patient work. Treat duties with no applicable staffing assessment as informational; preserve actual target warnings when justified.
- Include the explicit clinic date and validated location context in destinations. Link target/break issues to their sections on Coverage & handoffs; link unassigned duties to the dated staff/duty view, adding a focused destination if necessary.
- Keep details expandable and the patient queue primary. Planned assignments never establish actual attendance.

**Files:** Overview, staffing summary/capacity service, staff and coverage components as needed.

**Acceptance:** no-target/no-roster, actual gap, break issue and fully assigned fixtures produce matching reasons/counts at source and destination. “Unknown” is not “adequate.” No patient booking or staff assignment changes occur merely from opening a shortcut.

### C2B — Gate date-entry changes on reproduction

- Record Chrome version/platform and reproduce native-picker selection and segmented keyboard entry with blur/Enter, not only Playwright fill.
- The controlled date input currently navigates on every valid onChange value. Investigate intermediate edits, route updates and stale loading responses before changing the mechanism.
- If editing is interrupted/reverted, separate a local edit value from the committed calendar date and adopt a clear commit policy. Do not auto-navigate on a partially entered date or require users to guess whether it was accepted.
- If the original failure cannot be reproduced, retain that evidence status, document supported interaction and add focused acceptance coverage; do not claim an unidentified defect was fixed.

**Acceptance:** accepted date, URL, heading and availability agree; patient/draft retention and selected-start invalidation are explicit; previous/next and view changes still work. Invalid/partial entry is understandable. No historical booking is moved to prove this behavior.

### C2C — One complete booking readback and useful time ranges

- Make the compact review beside Save include identity/DOB/MRN, provider/location, weekday/full date, start/end, duration, reason and clinic timezone.
- Show separate phone-confirmation selection and notification preview/channel state; never imply a queued preview was delivered.
- Calculate end time from the same validated instant/duration contract used for booking. Share range formatting with candidate starts; retain compact accessible labels where calendar cells are small.
- Keep a single review, rather than adding another mandatory modal. Preserve server availability checks, draft retention, Saving feedback and one-save behavior.

**Acceptance:** both existing/new patient flows produce a correct spoken readback; changing relevant fields updates or invalidates it. Alternative starts are not simultaneous capacity or holds. Check cross-date/timezone boundaries, narrow screens, rejected-slot recovery and no duplicate creation after ambiguous feedback.

### C2D — Registration state, requirements and entry guidance

- Return a structured creation outcome from the picker to the booking parent, distinct from selecting an existing patient.
- Announce a persistent “Patient created — [MRN]. Appointment not yet booked.” state. Update it after successful booking, and clear it correctly when changing patient; do not mislabel reused records as newly created.
- Label required name/DOB/identity-search fields and optional phone/email visibly and accessibly, matching actual validation. Preserve minimal registration without invented clinical/insurance data.
- Explain the independent patient save if booking is abandoned or has no suitable slot. Resume by finding the existing record rather than creating another.
- Add concise Overview/booking entry guidance for new-patient registration. Evaluate wording; the tester’s long combined button label is a candidate, not a mandatory design.

**Acceptance:** one patient/one linked appointment, correct existing-selection messaging, no repeated entry, duplicate warning without override, retained fields on validation error, and actual interruption/resume behavior. No external email/text activation.

### C2E — Demo dates and sample discovery

- Add an explicit dated sample-day link beside the demo’s empty queue using the loaded anchor.
- Replace unexplained “Frozen” wording with “Sample records dated …; Today uses the current clinic date” or equivalent concise text.
- Identify the selected historical sample calendar as such. Returning to Today intentionally returns to the current clinic day.
- Keep this guidance demo-only and secondary; never shift original dates or make Overview’s Today silently historical.

**Acceptance:** a first-time reviewer distinguishes current day, sample date and historical clinical/posted timestamps; no demo messaging leaks into a non-demo environment.

## UX-C3 — Contextual navigation, then restrained rail refinement

### C3A — Return to Overview without losing context or edits

- Carry an allowlisted Overview origin context when opening a chart: applied filters, practice, target section/record and useful position.
- Keep transient scroll/position state per tab and practice; avoid storing patient data unnecessarily or restoring another practice’s context.
- Provide a contextual return only when a valid origin exists; direct chart URLs retain a sensible fallback. Browser Back remains functional.
- Preserve the encounter editor’s existing click/submit/beforeunload dirty-work guards. A new link must not bypass confirmation or discard unsaved edits silently.

**Acceptance:** filtered return, unchanged chart, unsaved edits with cancel/confirm, direct link, practice switch, expired/stale context, keyboard focus and mobile chart jump.

### C3B — Validate secondary navigation grouping

- Inspect the current rail rather than assuming it is ungrouped: Administration already groups Accounting, Audit and Settings; numerous operational/clinical links remain in the primary list.
- Keep Overview, Schedule, Patients and Work queues easy to reach. Consider calmer secondary groups based on real role tasks, with correct active-group expansion.
- Compare clinician-plus-admin, reception, technician, administrative and clock-only roles before adopting changes. Do not remove destinations or infer new permissions from duties.
- Keep account/practice controls reachable and preserve mobile drawer focus, keyboard access, selected-route feedback and unsaved-work handling.

**Acceptance:** each role can still find its existing workflows; reduced visual competition is observed in follow-up testing. No broad navigation rewrite is required just to close a copy/discoverability item in C2D.

## UX-C4 — Combined retest and closure

1. Re-run the relevant original tasks after each delivered package with focused tests, documenting actual control values and resulting records rather than screenshots alone.
2. At the round boundary, repeat UX-01–UX-03 end to end with an isolated populated current day, an empty day, an existing patient and a fresh fictional identity.
3. Add a 390px/keyboard pass and relevant role/tenant boundaries. Manually retest native date entry.
4. Read the original Emma/Jordan records without modification to confirm preserved start/end, identity and source evidence. Historical annotations, if added, must be distinguishable from originals.
5. Preserve reported successful behaviors. No actual messages, payer submissions, device actions or bank transfers are part of this correction round.
6. Update each findings report with implementation references, automated/manual evidence and user outcome; do not close a finding on source inspection alone.

### Verification policy

- No full regression after every subphase. Use affected service tests, focused browser scenarios and TypeScript/format checks appropriate to the change.
- Filter/search fixes: extend existing Overview and scheduling/directory cases, including literal select state and cross-tenant checks.
- Timezone/default/client changes: one broader affected-service boundary is justified because the same default pattern appears outside scheduling; determine scope from the semantic audit. Test alternate database session and browser timezones explicitly.
- Registration/review/date changes: test one-save behavior, selected-start invalidation, validation/rejection/interruption recovery and independent retrieval with isolated fixtures.
- Navigation: test role visibility, focus/Back/Forward, practice isolation and dirty-work protection.
- A migration/default change requires a reviewed checkpoint and preservation checks; low-impact copy changes do not justify repeating database restore verification.

## Implementation tracking

| Package       | State                                        | Evidence required before completion                                                         |
| ------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Investigation | Completed with a date-interaction limitation | Private browser/database receipts; manual native-entry reproduction still pending           |
| C1A           | Implemented; user retest pending             | DOM/URL/result synchronization and empty/populated-day checks                               |
| C1B           | Implemented; user retest pending             | Shared search contract, same-patient matching and tenant/role exclusion                     |
| C1C           | Implemented; user retest pending             | UTC future writes, reviewed legacy interpretation, unchanged source hashes, timezone checks |
| C2A           | Planned                                      | Reason/count/date agreement across staffing destinations                                    |
| C2B           | Planned — reproduce first                    | Native interaction evidence and clear accepted-date behavior                                |
| C2C           | Planned                                      | Complete readback/ranges and retained booking safeguards                                    |
| C2D           | Planned                                      | Distinct saves, visible requirements and interruption/duplicate handling                    |
| C2E           | Planned                                      | Demo/current-date clarity without redating                                                  |
| C3A           | Planned                                      | Context restoration with safe navigation and practice scope                                 |
| C3B           | Planned — validate design                    | Cross-role/keyboard/mobile usability evidence                                               |
| C4            | Planned                                      | Combined user retest and linked closure notes                                               |

**UX-C1A–UX-C1C are implemented and technically verified.** Recommended next implementation: **UX-C2A reason-specific staffing context**. The combined participant retest remains C4; no later correction package is implemented.
