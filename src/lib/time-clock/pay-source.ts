import type { Tx } from "../db";
import { hash } from "../accounting/sources";
import { clinicWindow } from "../reporting/contract";
import type { Punch } from "./contract";
type WorkedRow = {
  sourceKey: string;
  startedAt: string;
  endedAt: string | null;
  punches: Punch[];
  correctionId: string | null;
};
import { payCodes } from "./pay-contract";
export type PaySnapshot = {
  category: { id: string; code: string; name: string; version: number; payrollCode: string };
  holiday: {
    id: string;
    calendarCode: string;
    day: string;
    name: string;
    timezone: string;
    version: number;
  } | null;
  leave: { id: string; version: number; status: string; startsAt: string; endsAt: string } | null;
  work: { sourceKey: string; fingerprint: string } | null;
};
const bounded = <T>(a: T[], limit = 1000) => {
  if (a.length > limit)
    throw new Error(
      "Pay-time evidence exceeds the review limit; no partial result was calculated.",
    );
  return a;
};
export function workingSegments(row: Pick<WorkedRow, "punches">, now: string) {
  const a: { startsAt: string; endsAt: string }[] = [];
  let start: string | null = null;
  for (const p of row.punches) {
    if (p.kind === "CLOCK_IN" || p.kind === "BREAK_END") start = p.occurredAt;
    else if (start) {
      a.push({ startsAt: start, endsAt: p.occurredAt });
      start = null;
    }
  }
  if (start) a.push({ startsAt: start, endsAt: now });
  return a;
}
export const intersects = (a: string, b: string, c: string, d: string) => a < d && b > c;
export const overlapMs = (a: string, b: string, c: string, d: string) =>
  Math.max(0, Math.min(Date.parse(b), Date.parse(d)) - Math.max(Date.parse(a), Date.parse(c)));
export async function payTimeSource(
  tx: Tx,
  practiceId: string,
  userId: string,
  worked: { rows: WorkedRow[]; basisFingerprint: string },
  now: string,
) {
  const where = { practiceId },
    categoriesAll = bounded(
      await tx.timePayCategory.findMany({
        where,
        orderBy: [{ code: "asc" }, { version: "desc" }],
        take: 5001,
      }),
      5000,
    ),
    categories = categoriesAll.filter((c, i, a) => a.findIndex((n) => n.code === c.code) === i),
    holidaysAll = bounded(
      await tx.timeHoliday.findMany({
        where,
        orderBy: [{ day: "asc" }, { calendarCode: "asc" }, { version: "desc" }],
        take: 1001,
      }),
    ),
    holidays = holidaysAll.filter(
      (c, i, a) => a.findIndex((n) => n.calendarCode === c.calendarCode && n.day === c.day) === i,
    ),
    raw = bounded(
      await tx.timePayEntry.findMany({
        where: { ...where, userId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 1001,
      }),
    ),
    events = bounded(
      await tx.timePayEvent.findMany({
        where: { ...where, userId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 5001,
      }),
      5000,
    ),
    profile = await tx.staffProfile.findFirst({ where: { ...where, userId } }),
    member = await tx.membership.findFirst({
      where: { ...where, userId },
      select: { active: true, user: { select: { active: true } } },
    }),
    leaves = profile
      ? bounded(
          await tx.staffLeave.findMany({
            where: { ...where, staffId: profile.id },
            select: { id: true, version: true, status: true, startsAt: true, endsAt: true },
            orderBy: { startsAt: "asc" },
            take: 1001,
          }),
        )
      : [];
  const entries = raw.map((e) => ({
      ...e,
      startedAt: e.startedAt.toISOString(),
      endedAt: e.endedAt.toISOString(),
      createdAt: e.createdAt.toISOString(),
      configSnapshot: e.configSnapshot as unknown as PaySnapshot,
      events: events
        .filter((x) => x.entryId === e.id)
        .map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })),
      state:
        events.find((x) => x.entryId === e.id && x.kind !== "ACKNOWLEDGED")?.kind || "REQUESTED",
      acknowledged: events.some((x) => x.entryId === e.id && x.kind === "ACKNOWLEDGED"),
    })),
    approved = entries.filter((e) => e.state === "APPROVED"),
    latest = approved.filter((e) => !approved.some((n) => n.supersedesId === e.id));
  if (new Set(latest.map((e) => e.groupId)).size !== latest.length)
    throw new Error("Pay entry revisions are inconsistent.");
  const employed = !!(profile?.active && member?.active && member.user.active),
    eligibleCategories = categories.filter(
      (c) =>
        c.active &&
        employed &&
        (c.eligibility === "ALL_ACTIVE" || c.eligibleUserIds.includes(userId)),
    ),
    recognizedHolidays = holidays.filter(
      (h) => h.active && (!h.eligibleUserIds.length || h.eligibleUserIds.includes(userId)),
    ),
    eligibleHolidays = employed ? recognizedHolidays : [];
  const issues: {
    code: string;
    entryId: string;
    message: string;
    startedAt: string;
    endedAt: string;
  }[] = [];
  for (const e of latest) {
    const add = (code: string, message: string) =>
      issues.push({ code, entryId: e.id, message, startedAt: e.startedAt, endedAt: e.endedAt });
    if (!e.acknowledged)
      add("PAY_ACK_REQUIRED", "The employee must acknowledge this approved entry or void.");
    if (e.voided) continue;
    if (e.code === "HOLIDAY_WORK_PREMIUM") {
      const row = worked.rows.find((r) => r.sourceKey === e.workedSourceKey);
      if (
        !row ||
        hash({ sourceKey: row.sourceKey, punches: row.punches, correctionId: row.correctionId }) !==
          e.configSnapshot.work?.fingerprint ||
        workingSegments(row, now).reduce(
          (n, s) => n + overlapMs(s.startsAt, s.endsAt, e.startedAt, e.endedAt),
          0,
        ) !==
          e.minutes * 60000
      )
        add(
          "HOLIDAY_WORK_CHANGED",
          "The holiday premium no longer matches the reviewed worked interval; replace or void the designation.",
        );
    } else if (
      worked.rows.some((r) => intersects(r.startedAt, r.endedAt || now, e.startedAt, e.endedAt))
    )
      add(
        "PAY_WORK_OVERLAP",
        "Non-worked time overlaps a recorded shift or break. Resolve the entry or clock correction.",
      );
    if (e.leaveId) {
      const l = leaves.find((l) => l.id === e.leaveId);
      if (
        !l ||
        l.status !== "APPROVED" ||
        l.version !== e.configSnapshot.leave?.version ||
        l.startsAt > new Date(e.startedAt) ||
        l.endsAt < new Date(e.endedAt)
      )
        add(
          "LINKED_LEAVE_CHANGED",
          "The linked staffing leave changed or is no longer approved; replace or void this entry.",
        );
    }
  }
  for (let i = 0; i < latest.length; i++)
    for (let j = i + 1; j < latest.length; j++) {
      const a = latest[i],
        b = latest[j];
      if (
        !a.voided &&
        !b.voided &&
        (a.code === "HOLIDAY_WORK_PREMIUM") === (b.code === "HOLIDAY_WORK_PREMIUM") &&
        intersects(a.startedAt, a.endedAt, b.startedAt, b.endedAt)
      )
        issues.push({
          code: "PAY_ENTRY_OVERLAP",
          entryId: a.id,
          message: "Approved pay categories or premium designations overlap.",
          startedAt: a.startedAt,
          endedAt: a.endedAt,
        });
    }
  return {
    categories,
    holidays,
    eligibleCategories,
    eligibleHolidays,
    recognizedHolidays,
    entries,
    latest,
    issues,
    leaves: leaves.map((l) => ({
      ...l,
      startsAt: l.startsAt.toISOString(),
      endsAt: l.endsAt.toISOString(),
    })),
    profile,
    employed,
    basisFingerprint: hash({
      worked: worked.basisFingerprint,
      categories,
      holidays,
      profile,
      member,
      leaves,
      latest: latest.map(({ events, acknowledged, ...e }) => e),
    }),
  };
}
export type PaySource = Awaited<ReturnType<typeof payTimeSource>>;
export function payPeriodEvidence(
  pay: PaySource,
  rows: WorkedRow[],
  from: string,
  to: string,
  now: string,
) {
  const groups = new Set(
      pay.entries.filter((e) => intersects(e.startedAt, e.endedAt, from, to)).map((e) => e.groupId),
    ),
    relevant = pay.entries.filter((e) => groups.has(e.groupId)),
    latest = pay.latest.filter((e) => intersects(e.startedAt, e.endedAt, from, to)),
    totals = Object.fromEntries(payCodes.map((c) => [c, 0])) as Record<
      (typeof payCodes)[number],
      number
    >;
  for (const e of latest.filter((e) => !e.voided))
    totals[e.code as (typeof payCodes)[number]] += overlapMs(e.startedAt, e.endedAt, from, to);
  const holidayWindows = pay.recognizedHolidays
    .map((h) => ({
      holiday: {
        id: h.id,
        calendarCode: h.calendarCode,
        day: h.day,
        name: h.name,
        timezone: h.timezone,
        version: h.version,
      },
      window: clinicWindow(h.day, h.day, h.timezone),
    }))
    .filter((h) => h.window.start < to && h.window.endExclusive > from);
  const holidaySegments = holidayWindows
      .map((h) => ({
        start: Math.max(Date.parse(from), Date.parse(h.window.start)),
        end: Math.min(Date.parse(to), Date.parse(h.window.endExclusive)),
      }))
      .sort((a, b) => a.start - b.start),
    merged: { start: number; end: number }[] = [];
  for (const s of holidaySegments) {
    const last = merged.at(-1);
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }
  let holidayWorkedMs = 0;
  for (const r of rows)
    for (const s of workingSegments(r, now))
      for (const h of merged)
        holidayWorkedMs += overlapMs(
          s.startsAt,
          s.endsAt,
          new Date(h.start).toISOString(),
          new Date(h.end).toISOString(),
        );
  const issues = pay.issues
    .filter((i) => relevant.some((e) => e.id === i.entryId))
    .map((i) => ({ code: i.code, sourceKey: i.entryId, message: i.message }));
  for (const e of relevant.filter((e) => e.state === "REQUESTED"))
    issues.push({
      code: "PENDING_PAY_ENTRY",
      sourceKey: e.id,
      message: "Resolve the pending pay entry or void before submitting/approving this period.",
    });
  return {
    entries: relevant,
    totals,
    paidNonWorkedMs: totals.HOLIDAY + totals.SICK + totals.PTO,
    unpaidNonWorkedMs: totals.UNPAID,
    holidayPremiumMs: totals.HOLIDAY_WORK_PREMIUM,
    holidayWorkedMs,
    holidays: holidayWindows.map((h) => h.holiday),
    issues,
    leaveBalances: "UNTRACKED" as const,
  };
}
