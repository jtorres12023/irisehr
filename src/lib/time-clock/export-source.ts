import type { Context } from "../auth";
import type { Tx } from "../db";
import { hash } from "../accounting/sources";
import { clinicWindow } from "../reporting/contract";
import { shiftDay } from "../scheduling/calendar";
import { clockDurations } from "./contract";
import { timeReviewSource, workedTimeEvidence } from "./review-source";
import { overlapMs } from "./pay-source";
import type { TimeReportInput } from "./export-contract";
type Evidence = ReturnType<typeof workedTimeEvidence>;
export type CategoryRow = {
  userId: string;
  employeeName: string;
  locationId: string;
  locationName: string;
  sheetId: string;
  sheetVersion: number;
  approvalEventId: string;
  sheetFingerprint: string;
  sourceKey: string;
  entryId: string;
  category: string;
  payrollCode: string;
  categoryVersion: number | null;
  policyId: string;
  policyVersion: number | null;
  component: string;
  treatment: string;
  startsAt: string;
  endsAt: string;
  durationMs: number;
};
export type ApprovedSheet = {
  id: string;
  userId: string;
  version: number;
  approvalEventId: string;
  fingerprint: string;
  from: string;
  through: string;
  timezone: string;
  approvedAt: string;
  approvedBy: string;
  evidence: Evidence;
};
const iso = (n: number) => new Date(n).toISOString();
function bounded<T>(a: T[], n: number) {
  if (a.length > n)
    throw new Error("Time report source exceeds its limit; no partial report was calculated.");
  return a;
}
function unionMs(spans: { start: number; end: number }[]) {
  const sorted = spans.filter((s) => s.end > s.start).sort((a, b) => a.start - b.start);
  let end = -Infinity,
    total = 0;
  for (const s of sorted) {
    total += Math.max(0, s.end - Math.max(s.start, end));
    end = Math.max(end, s.end);
  }
  return total;
}
export function approvedCategoryRows(
  sheet: ApprovedSheet,
  employeeName: string,
  from: string,
  to: string,
): CategoryRow[] {
  const e = sheet.evidence,
    start = Math.max(Date.parse(from), Date.parse(e.window.start)),
    end = Math.min(Date.parse(to), Date.parse(e.window.endExclusive));
  if (end <= start || e.schemaVersion !== 3 || !e.overtime?.payrollReady) return [];
  const rows: CategoryRow[] = [],
    base = {
      userId: sheet.userId,
      employeeName,
      sheetId: sheet.id,
      sheetVersion: sheet.version,
      approvalEventId: sheet.approvalEventId,
      sheetFingerprint: sheet.fingerprint,
    };
  function add(
    d: Omit<CategoryRow, keyof typeof base | "durationMs" | "startsAt" | "endsAt">,
    a: number,
    b: number,
  ) {
    a = Math.max(a, start);
    b = Math.min(b, end);
    if (b > a) rows.push({ ...base, ...d, startsAt: iso(a), endsAt: iso(b), durationMs: b - a });
  }
  for (const week of e.overtime.weeks)
    for (const p of week.pieces) {
      const a = Date.parse(p.startsAt),
        b = Date.parse(p.endsAt),
        locationName =
          week.rows.find((r) => r.sourceKey === p.sourceKey)?.locationName || p.locationId;
      const d = {
        locationId: p.locationId,
        locationName,
        sourceKey: p.sourceKey,
        entryId: "",
        categoryVersion: null,
        policyId: week.policy.id,
        policyVersion: week.policy.version,
        component: p.kind,
        treatment: "COMPENSABLE",
      };
      if (p.regularMs)
        add({ ...d, category: "REGULAR", payrollCode: "REGULAR" }, a, a + p.regularMs);
      if (p.overtimeMs)
        add({ ...d, category: "OVERTIME", payrollCode: "OVERTIME" }, a + p.regularMs, b);
      if (p.kind === "WORK") {
        const holidays = e.pay.holidays
          .map((h) => clinicWindow(h.day, h.day, h.timezone))
          .map((w) => ({
            start: Math.max(a, Date.parse(w.start), start),
            end: Math.min(b, Date.parse(w.endExclusive), end),
          }))
          .filter((w) => w.end > w.start)
          .sort((a, b) => a.start - b.start);
        let cursor = -Infinity;
        for (const h of holidays) {
          const s = Math.max(cursor, h.start);
          if (h.end > s)
            add(
              {
                ...d,
                category: "HOLIDAY_WORKED",
                payrollCode: "HOLIDAY_WORKED",
                treatment: "INFORMATIONAL",
              },
              s,
              h.end,
            );
          cursor = Math.max(cursor, h.end);
        }
      }
    }
  const approved = e.pay.entries.filter((p) => p.state === "APPROVED"),
    latest = approved.filter((p) => !approved.some((n) => n.supersedesId === p.id));
  for (const p of latest.filter((p) => !p.voided))
    add(
      {
        locationId: p.locationId,
        locationName: p.locationName,
        sourceKey: p.workedSourceKey || `PAY:${p.id}`,
        entryId: p.id,
        category: p.code,
        payrollCode: p.configSnapshot.category.payrollCode,
        categoryVersion: p.configSnapshot.category.version,
        policyId: "",
        policyVersion: null,
        component: "PAY_ENTRY",
        treatment:
          p.code === "HOLIDAY_WORK_PREMIUM"
            ? "DESIGNATION"
            : p.code === "UNPAID"
              ? "UNPAID"
              : "PAID_NON_WORKED",
      },
      Date.parse(p.startedAt),
      Date.parse(p.endedAt),
    );
  return rows;
}
export function categoryTotals(rows: CategoryRow[]) {
  const sum = (fn: (r: CategoryRow) => boolean) =>
    rows.filter(fn).reduce((n, r) => n + r.durationMs, 0);
  const regularMs = sum((r) => r.category === "REGULAR"),
    overtimeMs = sum((r) => r.category === "OVERTIME"),
    paidNonWorkedMs = sum((r) => r.treatment === "PAID_NON_WORKED");
  return {
    regularMs,
    overtimeMs,
    paidBreakMs: sum((r) => r.component === "BREAK" && r.treatment === "COMPENSABLE"),
    paidNonWorkedMs,
    holidayMs: sum((r) => r.category === "HOLIDAY"),
    sickMs: sum((r) => r.category === "SICK"),
    ptoMs: sum((r) => r.category === "PTO"),
    unpaidMs: sum((r) => r.category === "UNPAID"),
    premiumMs: sum((r) => r.category === "HOLIDAY_WORK_PREMIUM"),
    holidayWorkedMs: sum((r) => r.category === "HOLIDAY_WORKED"),
    paidCategoryMs: regularMs + overtimeMs + paidNonWorkedMs,
  };
}
export async function timeReportSource(tx: Tx, ctx: Context, d: TimeReportInput, now: string) {
  if (d.timezone !== ctx.timezone)
    throw new Error("Practice timezone changed. Reload the report selection.");
  const window = clinicWindow(d.from, d.through, d.timezone);
  if (window.days > 31) throw new Error("Choose 1–31 clinic dates for a time report.");
  if (window.start > now) throw new Error("Choose a report beginning no later than today.");
  const selectionKey = hash({
    from: d.from,
    through: d.through,
    timezone: d.timezone,
    employeeIds: d.employeeIds,
  });
  const blockers: { userId: string; code: string; message: string }[] = [],
    warnings: string[] = [];
  const block = (userId: string, code: string, message: string) =>
    blockers.push({ userId, code, message });
  const profiles = await tx.staffProfile.findMany({
    where: { practiceId: ctx.practiceId, userId: { in: d.employeeIds } },
    orderBy: { userId: "asc" },
  });
  if (profiles.length !== d.employeeIds.length)
    throw new Error("Choose employees linked to this practice's staff directory.");
  const approvedSheets: ApprovedSheet[] = [],
    categoryRows: CategoryRow[] = [];
  const employees = [];
  for (const userId of d.employeeIds) {
    const profile = profiles.find((p) => p.userId === userId)!;
    const source = await timeReviewSource(tx, ctx.practiceId, userId, now);
    const effective = workedTimeEvidence(
      source,
      ctx.practiceId,
      userId,
      d.from,
      d.through,
      d.timezone,
      now,
    );
    if (effective.issues.length) for (const i of effective.issues) block(userId, i.code, i.message);
    const assignments = bounded(
      await tx.coverageAssignment.findMany({
        where: {
          practiceId: ctx.practiceId,
          staffId: profile.id,
          startsAt: { lt: new Date(window.endExclusive) },
          endsAt: { gt: new Date(window.start) },
        },
        orderBy: [{ startsAt: "asc" }, { id: "asc" }],
        take: 1001,
      }),
      1000,
    ).map((a) => ({
      ...a,
      startsAt: a.startsAt.toISOString(),
      endsAt: a.endsAt.toISOString(),
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
    }));
    const sheets = bounded(
      await tx.timeSheet.findMany({
        where: {
          practiceId: ctx.practiceId,
          userId,
          from: { lte: shiftDay(d.through, 1) },
          through: { gte: shiftDay(d.from, -1) },
        },
        orderBy: [{ from: "asc" }, { id: "asc" }],
        take: 101,
      }),
      100,
    ).filter((s) => {
      const w = clinicWindow(s.from, s.through, s.timezone);
      return w.start < window.endExclusive && w.endExclusive > window.start;
    });
    const approvals = await tx.timeSheetEvent.findMany({
      where: {
        practiceId: ctx.practiceId,
        sheetId: { in: sheets.filter((s) => s.state === "APPROVED").map((s) => s.id) },
        kind: "APPROVE",
      },
      orderBy: { version: "asc" },
      take: 5001,
    });
    bounded(approvals, 5000);
    let coverage = window.start;
    const ownApproved: ApprovedSheet[] = [];
    for (const s of sheets) {
      const w = clinicWindow(s.from, s.through, s.timezone);
      if (s.state !== "APPROVED") {
        block(
          userId,
          "UNAPPROVED_PERIOD",
          `Timesheet ${s.from}–${s.through} is ${s.state.toLowerCase()}.`,
        );
        continue;
      }
      if (w.start !== coverage || w.endExclusive > window.endExclusive)
        block(
          userId,
          "APPROVAL_COVERAGE",
          "Select whole approved timesheets covering every clinic date without gaps or overlaps.",
        );
      coverage = w.endExclusive;
      const approval = approvals.find((a) => a.sheetId === s.id && a.version === s.version);
      const e = s.snapshot as unknown as Evidence;
      if (!approval || approval.fingerprint !== s.fingerprint || e.fingerprint !== s.fingerprint) {
        block(
          userId,
          "APPROVAL_EVIDENCE",
          "Approval history does not match its stored timesheet evidence.",
        );
        continue;
      }
      const saved = {
        id: s.id,
        userId,
        version: s.version,
        approvalEventId: approval.id,
        fingerprint: s.fingerprint,
        from: s.from,
        through: s.through,
        timezone: s.timezone,
        approvedAt: approval.createdAt.toISOString(),
        approvedBy: approval.actorName,
        evidence: e,
      };
      ownApproved.push(saved);
      approvedSheets.push(saved);
      if (e.schemaVersion !== 3 || !e.overtime?.payrollReady) {
        block(
          userId,
          "UNCLASSIFIED_APPROVAL",
          "Return/reopen and review a complete policy classification before categorized export.",
        );
        continue;
      }
      const fresh = workedTimeEvidence(
        source,
        ctx.practiceId,
        userId,
        s.from,
        s.through,
        s.timezone,
        now,
      );
      if (fresh.fingerprint !== s.fingerprint || fresh.issues.length)
        block(
          userId,
          "STALE_APPROVAL",
          "Approved sources changed. Reopen and obtain fresh employee submission and manager approval.",
        );
      categoryRows.push(
        ...approvedCategoryRows(saved, profile.displayName, window.start, window.endExclusive),
      );
    }
    if (coverage !== window.endExclusive || !sheets.length)
      block(
        userId,
        "MISSING_APPROVAL",
        "Every selected date needs an approved timesheet, including reviewed zero-hour dates.",
      );
    const ownRows = categoryRows.filter((r) => r.userId === userId),
      totals = categoryTotals(ownRows);
    const locations = new Map<
      string,
      {
        locationId: string;
        locationName: string;
        scheduledObservedMs: number;
        recordedClosedWorkMs: number;
        recordedWorkMs: number | null;
        effectiveClosedWorkMs: number;
        effectiveWorkMs: number | null;
        approvedWorkMs: number;
        approvedBreakMs: number;
        classified: boolean;
        categories: ReturnType<typeof categoryTotals>;
      }
    >();
    function loc(id: string, name: string) {
      if (!locations.has(id))
        locations.set(id, {
          locationId: id,
          locationName: name,
          scheduledObservedMs: 0,
          recordedClosedWorkMs: 0,
          recordedWorkMs: 0,
          effectiveClosedWorkMs: 0,
          effectiveWorkMs: 0,
          approvedWorkMs: 0,
          approvedBreakMs: 0,
          classified: true,
          categories: categoryTotals([]),
        });
      return locations.get(id)!;
    }
    const scheduled = assignments.filter((a) => !a.cancelled),
      spans = scheduled.map((a) => ({
        start: Math.max(Date.parse(a.startsAt), Date.parse(window.start)),
        end: Math.min(Date.parse(a.endsAt), Date.parse(window.endExclusive)),
      }));
    for (const id of new Set(scheduled.map((a) => a.locationId))) {
      const name =
        source.rows.find((r) => r.locationId === id)?.locationName ||
        (
          await tx.location.findFirst({
            where: { practiceId: ctx.practiceId, id },
            select: { name: true },
          })
        )?.name ||
        id;
      loc(id, name).scheduledObservedMs = unionMs(
        scheduled
          .filter((a) => a.locationId === id)
          .map((a) => ({
            start: Math.max(Date.parse(a.startsAt), Date.parse(window.start)),
            end: Math.min(Date.parse(a.endsAt), Date.parse(window.endExclusive)),
          })),
      );
    }
    let rawUnresolved = false,
      effectiveUnresolved = false;
    for (const r of source.rows) {
      if (
        r.original &&
        r.original.startedAt < window.endExclusive &&
        (!r.original.endedAt || r.original.endedAt > window.start)
      ) {
        const l = loc(r.locationId, r.locationName);
        if (!r.original.endedAt) {
          rawUnresolved = true;
          l.recordedWorkMs = null;
        } else {
          const n = clockDurations(
            r.originalPunches,
            now,
            window.start,
            window.endExclusive,
          ).workMs;
          l.recordedClosedWorkMs += n;
          if (l.recordedWorkMs !== null) l.recordedWorkMs += n;
        }
      }
      if (r.startedAt < window.endExclusive && (!r.endedAt || r.endedAt > window.start)) {
        const l = loc(r.locationId, r.locationName);
        if (!r.endedAt) {
          effectiveUnresolved = true;
          l.effectiveWorkMs = null;
        } else {
          const n = clockDurations(r.punches, now, window.start, window.endExclusive).workMs;
          l.effectiveClosedWorkMs += n;
          if (l.effectiveWorkMs !== null) l.effectiveWorkMs += n;
        }
      }
    }
    for (const s of ownApproved) {
      for (const r of s.evidence.rows) {
        const l = loc(r.locationId, r.locationName),
          a = [window.start, s.evidence.window.start].sort().at(-1)!,
          b = [window.endExclusive, s.evidence.window.endExclusive].sort()[0];
        if (a >= b) continue;
        const t = clockDurations(r.punches, now, a, b);
        l.approvedWorkMs += t.workMs;
        l.approvedBreakMs += t.breakMs;
        if (s.evidence.schemaVersion !== 3 || !s.evidence.overtime?.payrollReady)
          l.classified = false;
      }
    }
    for (const r of ownRows) loc(r.locationId, r.locationName);
    const locationRows = [...locations.values()]
      .sort((a, b) => a.locationId.localeCompare(b.locationId))
      .map((l) => ({
        ...l,
        categories: categoryTotals(ownRows.filter((r) => r.locationId === l.locationId)),
      }));
    const approvedWorkMs = locationRows.reduce((n, l) => n + l.approvedWorkMs, 0),
      approvedBreakMs = locationRows.reduce((n, l) => n + l.approvedBreakMs, 0);
    const classified =
      ownApproved.length > 0 &&
      ownApproved.every((s) => s.evidence.schemaVersion === 3 && s.evidence.overtime?.payrollReady);
    if (classified) {
      if (totals.regularMs + totals.overtimeMs !== approvedWorkMs + totals.paidBreakMs)
        block(
          userId,
          "WORK_RECONCILIATION",
          "Regular plus overtime does not reconcile to approved work plus paid breaks.",
        );
      const expected = {
        holidayMs: 0,
        sickMs: 0,
        ptoMs: 0,
        unpaidMs: 0,
        premiumMs: 0,
        holidayWorkedMs: 0,
        paidBreakMs: 0,
      };
      for (const s of ownApproved)
        if (
          s.evidence.window.start >= window.start &&
          s.evidence.window.endExclusive <= window.endExclusive
        ) {
          expected.holidayMs += s.evidence.pay.totals.HOLIDAY;
          expected.sickMs += s.evidence.pay.totals.SICK;
          expected.ptoMs += s.evidence.pay.totals.PTO;
          expected.unpaidMs += s.evidence.pay.totals.UNPAID;
          expected.premiumMs += s.evidence.pay.holidayPremiumMs;
          expected.holidayWorkedMs += s.evidence.pay.holidayWorkedMs;
          expected.paidBreakMs += s.evidence.overtime.paidBreakMs || 0;
        }
      if (
        ownApproved.every(
          (s) =>
            s.evidence.window.start >= window.start &&
            s.evidence.window.endExclusive <= window.endExclusive,
        )
      )
        for (const k of Object.keys(expected) as (keyof typeof expected)[])
          if (expected[k] !== totals[k])
            block(
              userId,
              "CATEGORY_RECONCILIATION",
              `Exported ${k} does not reconcile to frozen approval totals.`,
            );
      for (const l of locationRows)
        if (
          l.categories.regularMs + l.categories.overtimeMs !==
          l.approvedWorkMs + l.categories.paidBreakMs
        )
          block(
            userId,
            "LOCATION_RECONCILIATION",
            `Category allocation does not reconcile for clinic ${l.locationName}.`,
          );
    }
    const overlap = spans.reduce((n, s) => n + s.end - s.start, 0) - unionMs(spans);
    if (overlap)
      warnings.push(
        `${profile.displayName}: scheduled assignments overlap; scheduled comparison uses their union, not summed duties.`,
      );
    const recordedClosedWorkMs = locationRows.reduce((n, l) => n + l.recordedClosedWorkMs, 0),
      effectiveClosedWorkMs = locationRows.reduce((n, l) => n + l.effectiveClosedWorkMs, 0);
    employees.push({
      userId,
      employeeName: profile.displayName,
      active: profile.active,
      scheduledMs: scheduled.length ? unionMs(spans) : null,
      scheduleStatus: scheduled.length ? "RECORDED_ASSIGNMENTS_ONLY" : "NO_RECORDED_SCHEDULE",
      recordedWorkMs: rawUnresolved ? null : recordedClosedWorkMs,
      recordedClosedWorkMs,
      effectiveWorkMs: effectiveUnresolved ? null : effectiveClosedWorkMs,
      effectiveClosedWorkMs,
      approvedWorkMs,
      approvedBreakMs,
      classified,
      categories: totals,
      locations: locationRows,
      assignments,
      timesheets: sheets.map((s) => ({
        id: s.id,
        from: s.from,
        through: s.through,
        timezone: s.timezone,
        state: s.state,
        version: s.version,
      })),
      sourceEvidence: effective,
    });
  }
  const latest = await tx.timePayrollExport.findFirst({
    where: { practiceId: ctx.practiceId, selectionKey },
    orderBy: { version: "desc" },
  });
  const other = await tx.timePayrollExport.findMany({
    where: {
      practiceId: ctx.practiceId,
      employeeIds: { hasSome: d.employeeIds },
      groupId: { not: latest?.groupId || "" },
      from: { lte: shiftDay(d.through, 1) },
      through: { gte: shiftDay(d.from, -1) },
    },
    select: { id: true, groupId: true, from: true, through: true, timezone: true },
    take: 1001,
  });
  bounded(other, 1000);
  if (
    other.some((x) => {
      const w = clinicWindow(x.from, x.through, x.timezone);
      return w.start < window.endExclusive && w.endExclusive > window.start;
    })
  )
    block(
      "BATCH",
      "DUPLICATE_BATCH",
      "Employee dates already belong to another export batch. Revise the original employee/date selection.",
    );
  if (window.endExclusive > now)
    block(
      "BATCH",
      "DATES_IN_PROGRESS",
      "Only elapsed clinic dates can be captured for payroll export.",
    );
  if (categoryRows.length > 25000)
    throw new Error(
      "Category allocations exceed the 25,000-row export limit; reduce the selection.",
    );
  const stable = {
    schemaVersion: 1,
    mode: "SYNTHETIC_HOURS_ONLY",
    formatVersion: 1,
    practiceId: ctx.practiceId,
    practiceName: ctx.practiceName,
    window,
    selectionKey,
    employeeIds: d.employeeIds,
    employees,
    categoryRows,
    approvedSheets,
    blockers,
    warnings,
    ready: blockers.length === 0,
  };
  const fingerprint = hash(stable);
  return {
    ...stable,
    fingerprint,
    latest: latest
      ? {
          id: latest.id,
          groupId: latest.groupId,
          version: latest.version,
          fingerprint: latest.fingerprint,
          createdAt: latest.createdAt.toISOString(),
        }
      : null,
    previewFingerprint: hash({ fingerprint, latestId: latest?.id || null }),
  };
}
export type TimeReport = Awaited<ReturnType<typeof timeReportSource>>;

// Browser views show controls and totals; complete private source evidence stays in the frozen artifact.
export function timeReportView(report: TimeReport) {
  const { categoryRows, approvedSheets, employees, ...rest } = report;
  return {
    ...rest,
    categoryRowCount: categoryRows.length,
    approvedSheets: approvedSheets.map(({ evidence, ...s }) => s),
    employees: employees.map(({ sourceEvidence, assignments, ...e }) => ({
      ...e,
      sourceCount: sourceEvidence.rows.length,
      assignmentCount: assignments.length,
    })),
  };
}
export type TimeReportView = ReturnType<typeof timeReportView>;
