import type { TimePayPolicy } from "@prisma/client";
import type { ReviewSource } from "./review-source";
import { payPeriodEvidence, overlapMs } from "./pay-source";
import { WEEK_MS, HOUR_MS, weekStart } from "./overtime-contract";
export type Policy = Omit<TimePayPolicy, "effectiveAt" | "anchorAt" | "createdAt"> & {
  effectiveAt: string;
  anchorAt: string;
  createdAt: string;
};
const iso = (n: number) => new Date(n).toISOString();
export function effectivePolicies(policies: Policy[]) {
  return policies
    .filter((p) => !policies.some((n) => n.effectiveAt === p.effectiveAt && n.version > p.version))
    .sort((a, b) => a.effectiveAt.localeCompare(b.effectiveAt));
}
export function overtimeEvidence(
  source: Pick<ReviewSource, "rows" | "corrections" | "overlaps" | "pay" | "policies">,
  from: string,
  to: string,
  now: string,
) {
  const policies = effectivePolicies(source.policies),
    start = Date.parse(from),
    end = Date.parse(to);
  const issues: { code: string; sourceKey: string; message: string }[] = [],
    warnings: string[] = [];
  const issue = (code: string, message: string, sourceKey = "PAY_POLICY") =>
    issues.push({ code, sourceKey, message });
  const assigned = policies.some(
    (p, i) =>
      Date.parse(p.effectiveAt) < end &&
      (!policies[i + 1] || Date.parse(policies[i + 1].effectiveAt) > start),
  );
  const weeks: {
    startsAt: string;
    endsAt: string;
    policy: Policy;
    elapsed: boolean;
    workMs: number;
    breakMs: number;
    paidBreakMs: number;
    eligibleMs: number;
    regularMs: number;
    overtimeMs: number;
    periodRegularMs: number;
    periodOvertimeMs: number;
    periodPaidBreakMs: number;
    rows: typeof source.rows;
    corrections: typeof source.corrections;
    pay: ReturnType<typeof payPeriodEvidence>;
    pieces: {
      sourceKey: string;
      locationId: string;
      kind: string;
      startsAt: string;
      endsAt: string;
      regularMs: number;
      overtimeMs: number;
      periodRegularMs: number;
      periodOvertimeMs: number;
    }[];
  }[] = [];
  let cursor = start;
  while (cursor < end) {
    const policy = policies.findLast((p) => Date.parse(p.effectiveAt) <= cursor);
    if (!policy) {
      issue(
        "POLICY_UNASSIGNED",
        "Assign and review an employer/workweek policy before payroll classification.",
      );
      const next = policies.find((p) => Date.parse(p.effectiveAt) > cursor);
      cursor = next ? Math.min(end, Date.parse(next.effectiveAt)) : end;
      continue;
    }
    const ws = weekStart(cursor, Date.parse(policy.anchorAt)),
      we = ws + WEEK_MS;
    const next = policies.find((p) => Date.parse(p.effectiveAt) > Date.parse(policy.effectiveAt));
    if (Date.parse(policy.effectiveAt) > ws || (next && Date.parse(next.effectiveAt) < we))
      issue(
        "POLICY_BOUNDARY",
        "A policy transition splits a fixed workweek. Review its effective boundary.",
      );
    if (!policy.scopeConfirmed)
      issue(
        "EMPLOYER_SCOPE",
        "Confirm that this practice contains all hours for this employee's employer; outside employment scope is unsupported.",
      );
    if (policy.eligibility === "UNKNOWN" || policy.eligibility === "UNSUPPORTED")
      issue(
        "ELIGIBILITY_REVIEW",
        "Review eligibility or resolve unsupported daily overtime, double-time or other applicable rules before approval.",
      );
    if (policy.breakTreatment === "UNREVIEWED")
      issue("BREAK_POLICY", "Review compensable treatment of recorded breaks before approval.");
    const rows = source.rows.filter(
      (r) => Date.parse(r.startedAt) < we && Date.parse(r.endedAt || now) > ws,
    );
    const corrections = source.corrections.filter(
      (c) =>
        (Date.parse(c.startedAt) < we && Date.parse(c.endedAt) > ws) ||
        rows.some((r) => r.sourceKey === c.sourceKey),
    );
    for (const r of rows) {
      if (!r.endedAt)
        issue(
          "WEEK_OPEN_SHIFT",
          "Resolve open time anywhere in this dependent workweek.",
          r.sourceKey,
        );
      if (r.needsReview)
        issue("WEEK_LONG_SHIFT", "Review the long shift in this dependent workweek.", r.sourceKey);
      if (!r.acknowledged)
        issue(
          "WEEK_ACKNOWLEDGEMENT",
          "Acknowledge corrections throughout this dependent workweek.",
          r.sourceKey,
        );
      if (!policy.locationIds.includes(r.locationId))
        issue(
          "LOCATION_SCOPE",
          "This workweek contains hours outside the reviewed employer/location scope.",
          r.sourceKey,
        );
    }
    for (const c of corrections.filter((c) => c.state === "REQUESTED"))
      issue(
        "WEEK_PENDING_CORRECTION",
        "Resolve pending corrections throughout this dependent workweek.",
        c.sourceKey,
      );
    for (const o of source.overlaps.filter((o) =>
      rows.some((r) => r.sourceKey === o.sourceKey || r.sourceKey === o.otherKey),
    ))
      issue(
        "WEEK_OVERLAP",
        "Resolve overlapping shifts throughout this dependent workweek.",
        o.sourceKey,
      );
    const pay = payPeriodEvidence(source.pay, source.rows, iso(ws), iso(we), now);
    issues.push(...pay.issues);
    if (we > Date.parse(now))
      issue(
        "WORKWEEK_INCOMPLETE",
        "This workweek is still in progress; final classification requires its complete source hours.",
      );
    const segments = rows
      .flatMap((r) =>
        r.punches.flatMap((p, i) => {
          if (!["CLOCK_IN", "BREAK_END", "BREAK_START"].includes(p.kind)) return [];
          const s = Math.max(ws, Date.parse(p.occurredAt)),
            e = Math.min(we, Date.parse(r.punches[i + 1]?.occurredAt || now));
          return e > s
            ? [
                {
                  sourceKey: r.sourceKey,
                  locationId: r.locationId,
                  kind: p.kind === "BREAK_START" ? "BREAK" : "WORK",
                  start: s,
                  end: e,
                },
              ]
            : [];
        }),
      )
      .sort((a, b) => a.start - b.start || a.sourceKey.localeCompare(b.sourceKey));
    let counted = 0,
      workMs = 0,
      breakMs = 0,
      paidBreakMs = 0,
      regularMs = 0,
      overtimeMs = 0;
    const pieces = segments.map((s) => {
      const ms = s.end - s.start,
        paid = s.kind === "WORK" || policy.breakTreatment === "PAID";
      if (s.kind === "WORK") workMs += ms;
      else breakMs += ms;
      if (s.kind === "BREAK" && paid) paidBreakMs += ms;
      const regular = paid
        ? policy.eligibility === "ELIGIBLE"
          ? Math.min(ms, Math.max(0, 40 * HOUR_MS - counted))
          : ms
        : 0;
      const overtime = paid ? ms - regular : 0;
      if (paid) counted += ms;
      regularMs += regular;
      overtimeMs += overtime;
      return {
        sourceKey: s.sourceKey,
        locationId: s.locationId,
        kind: s.kind,
        startsAt: iso(s.start),
        endsAt: iso(s.end),
        regularMs: regular,
        overtimeMs: overtime,
        periodRegularMs: regular ? overlapMs(iso(s.start), iso(s.start + regular), from, to) : 0,
        periodOvertimeMs: overtime ? overlapMs(iso(s.start + regular), iso(s.end), from, to) : 0,
      };
    });
    const eligibleMs = policy.eligibility === "ELIGIBLE" ? counted : 0;
    if (policy.eligibility === "ELIGIBLE" && eligibleMs >= policy.warningHours * HOUR_MS)
      warnings.push(
        `${iso(ws)}: ${eligibleMs >= 40 * HOUR_MS ? "40-hour threshold reached" : "Approaching 40-hour threshold"} (${(eligibleMs / HOUR_MS).toFixed(2)} eligible hours).`,
      );
    weeks.push({
      startsAt: iso(ws),
      endsAt: iso(we),
      policy,
      elapsed: we <= Date.parse(now),
      workMs,
      breakMs,
      paidBreakMs,
      eligibleMs,
      regularMs,
      overtimeMs,
      periodRegularMs: pieces.reduce((n, p) => n + p.periodRegularMs, 0),
      periodOvertimeMs: pieces.reduce((n, p) => n + p.periodOvertimeMs, 0),
      periodPaidBreakMs:
        policy.breakTreatment === "PAID"
          ? segments
              .filter((s) => s.kind === "BREAK")
              .reduce((n, s) => n + overlapMs(iso(s.start), iso(s.end), from, to), 0)
          : 0,
      rows,
      corrections,
      pay,
      pieces,
    });
    cursor = we;
    if (weeks.length > 8)
      throw new Error("Pay-hour calculation exceeds eight complete workweeks; narrow the period.");
  }
  const distinct = issues.filter(
    (x, i, a) => a.findIndex((y) => y.code === x.code && y.sourceKey === x.sourceKey) === i,
  );
  return {
    schemaVersion: 1,
    mode: "SYNTHETIC_WEEKLY_40",
    assigned,
    payrollReady: assigned && !distinct.length,
    includedCategories: ["ACTUAL_WORK", "POLICY_PAID_BREAKS"],
    excludedCategories: ["HOLIDAY", "SICK", "PTO", "UNPAID", "HOLIDAY_WORK_PREMIUM"],
    regularMs: assigned ? weeks.reduce((n, w) => n + w.periodRegularMs, 0) : null,
    overtimeMs: assigned ? weeks.reduce((n, w) => n + w.periodOvertimeMs, 0) : null,
    paidBreakMs: assigned ? weeks.reduce((n, w) => n + w.periodPaidBreakMs, 0) : null,
    issues: distinct,
    warnings,
    weeks,
  };
}
export type OvertimeEvidence = ReturnType<typeof overtimeEvidence>;
