# Weekly overtime and pay-hour policy — Phase 8.2B3

## Assign and review a rule

Managers open **Timekeeping review → Leave & holiday time review** (`/timekeeping/pay-time`), select an employee and expand **Assign employee pay-hour policy**. Employees see their own policy and progress at `/pay-time`; My time clock shows eligible hours and approaching-threshold warnings when a policy is assigned.

Assignments are explicit, append-only and effective-dated. Review the employer name, all clinic locations belonging to that employment scope, eligibility, recorded-break treatment, warning threshold, timezone and workweek boundary. Confirm that all employment hours are contained within this practice and selected clinics. Cross-practice/employer aggregation is unsupported; leave scope unresolved if other hours cannot be included. Role/job title/salary never selects an exemption. Daily overtime, double-time or other unsupported rules must use the unresolved eligibility option.

The initial rule is a **synthetic weekly 40-hour classification**, not a universal compensation policy. Eligible actual work plus reviewed paid breaks accumulate chronologically within a fixed 168-hour week. The first 40 hours are regular; later eligible hours are overtime. Explicitly reviewed exemption classifies compensable hours as regular under this rule, without claiming overtime eligibility. Holiday/sick/PTO/unpaid credits and holiday-work premium designations remain separate and excluded from its counter. Actual holiday work remains actual work.

Recorded breaks are neither automatically deducted nor automatically paid. A manager must review whether **all recorded breaks count as compensable** or **all are non-compensable** under the selected rule. Mixed/conditional treatment is unsupported: keep that policy unresolved until a richer break policy exists. Do not alter accurate attendance to change compensation classification.

## Boundaries and source allocation

Enter anchor and effective start as explicit UTC/offset instants. Workweeks repeat at exactly 604,800 elapsed seconds. The timezone labels the rule for review; local wall-clock boundary hours may shift with daylight saving. An assignment starts at its anchor or another aligned weekly boundary. A later assignment must preserve complete earlier and later workweeks. Revising the same effective instant appends a new version rather than overwriting an existing record.

Calculations load complete workweeks even when a timesheet covers only part of one. Segments retain source key, clinic, actual-work/break identity and regular/overtime allocation. For example, 36 hours earlier in the week followed by nine hours in a Friday-only sheet yields **four regular plus five overtime hours** in that sheet. Weeks are not averaged, and counters do not restart at a pay-period or clinic boundary. Across weeks, cross-midnight sources and DST transitions are clipped by actual instants. No punch rounding is introduced.

Timesheet previews show selected-period totals with expandable whole-week evidence, original/effective shifts, correction/pay lineage, policy versions and allocation segments. Frozen schema-3 submissions/approvals retain the exact sources and reasons. Earlier schema-1/2 approvals remain preserved; older submitted periods may require return and fresh submission. Future policies outside the relevant weeks do not change historical evidence.

## Exceptions and protection

An assigned policy blocks submission/approval until all dependent weeks have elapsed and their sources are complete. Resolve open/long/overlapping shifts, pending corrections, employee acknowledgements, pay-entry conflicts, unreviewed eligibility/break treatment and unknown/out-of-scope employment hours throughout those weeks. Current-week clock progress is provisional and shown as of the last refresh; threshold warnings update when the workspace refreshes or a clock action saves.

Without an assigned policy, attendance-only timesheet review remains available. Payroll buckets are **unclassified**, rather than assumed zero, and the evidence explicitly remains unavailable for categorized export. A gap in an otherwise assigned period is a blocking policy exception. Later exports must require complete classification in addition to approved time.

Approved sheets protect **entire dependent workweeks**, including source dates outside the sheet itself. Reopen all affected approvals before changing work, approved corrections, pay entries, linked leave, holiday recognition or a policy that affects them. Reopening preserves prior immutable approvals. Policy/source changes after preview or submission require fresh review; employee and manager mutations serialize with existing clock/pay locks. Policy writes require fresh manager authority and an active linked employee account. Personal read access, tenant boundaries and portal restrictions remain enforced.

## Delivery and limits

Additive migrations 44–45 introduce private immutable policy assignments, boundary/version/location guards, complete-week dependency locks and reconciled classification submission checks. No original punch or clinical/financial/inventory amount is rewritten. Existing cumulative source limits remain; policy history is bounded at 1,000 revisions per employee/practice, clinic selection at 500, and one calculation at eight complete weeks. Oversized evidence fails explicitly.

No wage rate, monetary overtime premium, regular-rate adjustment, gross/net pay, tax, deduction, payment or live payroll provider is included. Leave banks remain untracked. **8.2B3 and [8.2C reports and categorized exports](timekeeping-exports.md) are complete.** Exports use approved, completely classified evidence. The next main roadmap delivery is 13A; leave banks/accruals remain optional 8.2D. Employer-policy/jurisdiction validation remains in the later readiness phase before live employee use.
