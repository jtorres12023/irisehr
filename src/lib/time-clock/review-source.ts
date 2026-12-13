import { overtimeEvidence } from "./overtime-source";
import { payTimeSource, payPeriodEvidence } from "./pay-source";
import type { Tx } from "../db";
import { hash } from "../accounting/sources";
import { clinicWindow } from "../reporting/contract";
import { clockDurations, type Punch } from "./contract";
export type BreakInterval = { startsAt: string; endsAt: string };
export function correctionPunches(c: {
  id: string;
  startedAt: string;
  endedAt: string;
  breaks: BreakInterval[];
  actorName: string;
}): Punch[] {
  const events = [
    { kind: "CLOCK_IN", occurredAt: c.startedAt },
    ...c.breaks.flatMap((b) => [
      { kind: "BREAK_START", occurredAt: b.startsAt },
      { kind: "BREAK_END", occurredAt: b.endsAt },
    ]),
    { kind: "CLOCK_OUT", occurredAt: c.endedAt },
  ];
  return events.map((e, i) => ({
    ...e,
    id: `${c.id}:${i}`,
    sequence: i + 1,
    actorName: c.actorName,
  }));
}
function bounded<T>(rows: T[], limit = 1000) {
  if (rows.length > limit)
    throw new Error(
      "Timekeeping source exceeds the review limit; no partial evidence was calculated.",
    );
  return rows;
}
export async function timeReviewSource(tx: Tx, practiceId: string, userId: string, now: string) {
  const where = { practiceId, userId },
    sessions = bounded(
      await tx.timeClockSession.findMany({
        where,
        orderBy: [{ startedAt: "asc" }, { id: "asc" }],
        take: 1001,
      }),
    ),
    rawPunches = bounded(
      await tx.timeClockPunch.findMany({
        where,
        orderBy: [{ sessionId: "asc" }, { sequence: "asc" }],
        take: 5001,
      }),
      5000,
    ),
    requests = bounded(
      await tx.timeCorrection.findMany({
        where,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 1001,
      }),
    ),
    events = bounded(
      await tx.timeCorrectionEvent.findMany({
        where,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 5001,
      }),
      5000,
    );
  const corrections = requests.map((c) => ({
    ...c,
    startedAt: c.startedAt.toISOString(),
    endedAt: c.endedAt.toISOString(),
    createdAt: c.createdAt.toISOString(),
    breaks: c.breaks as BreakInterval[],
    events: events
      .filter((e) => e.correctionId === c.id)
      .map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
    state:
      events.find((e) => e.correctionId === c.id && e.kind !== "ACKNOWLEDGED")?.kind || "REQUESTED",
    acknowledged: events.some((e) => e.correctionId === c.id && e.kind === "ACKNOWLEDGED"),
  }));
  const approved = corrections.filter((c) => c.state === "APPROVED"),
    latest = approved.filter((c) => !approved.some((n) => n.supersedesId === c.id));
  if (new Set(latest.map((c) => c.sourceKey)).size !== latest.length)
    throw new Error("Correction revision history is inconsistent.");
  const rows = sessions.map((s) => {
    const c = latest.find((c) => c.sourceKey === `SESSION:${s.id}`),
      punches = rawPunches
        .filter((p) => p.sessionId === s.id)
        .map((p) => ({ ...p, occurredAt: p.occurredAt.toISOString() }));
    if (punches.length !== s.version) throw new Error("Original punch history is incomplete.");
    const effectivePunches = c ? correctionPunches(c) : punches,
      totals = clockDurations(effectivePunches, now);
    return {
      sourceKey: `SESSION:${s.id}`,
      sessionId: s.id,
      correctionId: c?.id || null,
      locationId: s.locationId,
      locationName: s.locationName,
      startedAt: c?.startedAt || s.startedAt.toISOString(),
      endedAt: c?.endedAt || s.endedAt?.toISOString() || null,
      timezone: c?.timezone || s.timezone,
      acknowledged: !c || c.acknowledged,
      punches: effectivePunches,
      originalPunches: punches,
      original: {
        ...s,
        startedAt: s.startedAt.toISOString(),
        lastPunchAt: s.lastPunchAt.toISOString(),
        endedAt: s.endedAt?.toISOString() || null,
      },
      ...totals,
      needsReview: !c && Date.parse(s.endedAt?.toISOString() || now) - +s.startedAt > 16 * 3600000,
    };
  });
  for (const c of latest.filter((c) => !c.sessionId)) {
    const punches = correctionPunches(c),
      totals = clockDurations(punches, now);
    rows.push({
      sourceKey: c.sourceKey,
      sessionId: "",
      correctionId: c.id,
      locationId: c.locationId,
      locationName: c.locationName,
      startedAt: c.startedAt,
      endedAt: c.endedAt,
      timezone: c.timezone,
      acknowledged: c.acknowledged,
      punches,
      originalPunches: [],
      original: null as never,
      ...totals,
      needsReview: false,
    });
  }
  rows.sort(
    (a, b) => a.startedAt.localeCompare(b.startedAt) || a.sourceKey.localeCompare(b.sourceKey),
  );
  const overlaps: { sourceKey: string; otherKey: string }[] = [];
  for (let i = 0; i < rows.length; i++)
    for (let j = i + 1; j < rows.length && rows[j].startedAt < (rows[i].endedAt || now); j++)
      overlaps.push({ sourceKey: rows[i].sourceKey, otherKey: rows[j].sourceKey });
  const basisFingerprint = hash({
    sessions,
    rawPunches,
    approved: latest.map((c) => ({
      id: c.id,
      sourceKey: c.sourceKey,
      supersedesId: c.supersedesId,
      startedAt: c.startedAt,
      endedAt: c.endedAt,
      breaks: c.breaks,
    })),
  });
  const pay = await payTimeSource(tx, practiceId, userId, { rows, basisFingerprint }, now);
  const policyRows = bounded(
    await tx.timePayPolicy.findMany({
      where: { practiceId, userId },
      orderBy: { version: "asc" },
      take: 1001,
    }),
  );
  const policies = policyRows.map((p) => ({
    ...p,
    effectiveAt: p.effectiveAt.toISOString(),
    anchorAt: p.anchorAt.toISOString(),
    createdAt: p.createdAt.toISOString(),
  }));
  return { rows, corrections, basisFingerprint, overlaps, pay, policies };
}
export type ReviewSource = Awaited<ReturnType<typeof timeReviewSource>>;
const touches = (start: string, end: string | null, from: string, to: string) =>
  start < to && (!end || end > from);
export function workedTimeEvidence(
  source: ReviewSource,
  practiceId: string,
  userId: string,
  from: string,
  through: string,
  timezone: string,
  now: string,
) {
  const window = clinicWindow(from, through, timezone);
  if (window.days > 31) throw new Error("Choose a timesheet period of 1–31 clinic dates.");
  if (window.start > now) throw new Error("Timesheet dates cannot be entirely in the future.");
  const rows = source.rows.filter((r) =>
      touches(r.startedAt, r.endedAt, window.start, window.endExclusive),
    ),
    corrections = source.corrections.filter(
      (c) =>
        touches(c.startedAt, c.endedAt, window.start, window.endExclusive) ||
        source.rows.some(
          (r) =>
            r.sourceKey === c.sourceKey &&
            touches(r.startedAt, r.endedAt, window.start, window.endExclusive),
        ),
    );
  const issues: { code: string; sourceKey: string; message: string }[] = [];
  for (const r of rows) {
    if (!r.endedAt)
      issues.push({
        code: "OPEN_SHIFT",
        sourceKey: r.sourceKey,
        message:
          "The shift is still open. Record its actual clock-out or resolve it through a reviewed correction.",
      });
    if (r.needsReview)
      issues.push({
        code: "LONG_SHIFT",
        sourceKey: r.sourceKey,
        message:
          "A shift exceeds 16 hours and needs an independently reviewed correction, even if its times are confirmed unchanged.",
      });
    if (!r.acknowledged)
      issues.push({
        code: "ACKNOWLEDGEMENT_REQUIRED",
        sourceKey: r.sourceKey,
        message: "The employee must acknowledge the approved correction.",
      });
  }
  for (const c of corrections.filter((c) => c.state === "REQUESTED"))
    issues.push({
      code: "PENDING_CORRECTION",
      sourceKey: c.sourceKey,
      message: "Resolve this correction request before submitting or approving the timesheet.",
    });
  for (const o of source.overlaps.filter(
    (o) =>
      rows.some((r) => r.sourceKey === o.sourceKey) || rows.some((r) => r.sourceKey === o.otherKey),
  ))
    issues.push({
      code: "OVERLAPPING_TIME",
      sourceKey: o.sourceKey,
      message:
        "Effective shift intervals overlap. Correct the conflicting source time before approval.",
    });
  const detail = rows.map((r) => {
      const t = clockDurations(r.punches, now, window.start, window.endExclusive);
      return { ...r, ...t };
    }),
    workMs = detail.reduce((n, r) => n + r.workMs, 0),
    breakMs = detail.reduce((n, r) => n + r.breakMs, 0);
  if (!Number.isSafeInteger(workMs) || !Number.isSafeInteger(breakMs))
    throw new Error("Timesheet totals exceed safe precision.");
  const pay = payPeriodEvidence(source.pay, source.rows, window.start, window.endExclusive, now);
  issues.push(...pay.issues);
  const overtime = overtimeEvidence(source, window.start, window.endExclusive, now);
  // Attendance-only review remains available without a payroll policy. Assigned rules must resolve exceptions.
  if (overtime.assigned) issues.push(...overtime.issues);
  const stable = {
    schemaVersion: 3,
    mode: "SYNTHETIC_LOCAL",
    practiceId,
    userId,
    window,
    rows: detail.map(({ workMs, breakMs, elapsedMs, ...r }) => ({
      ...r,
      workMs: r.endedAt ? workMs : null,
      breakMs: r.endedAt ? breakMs : null,
    })),
    corrections,
    pay,
    overtime,
    issues,
  };
  return { ...stable, workMs, breakMs, fingerprint: hash(stable) };
}
