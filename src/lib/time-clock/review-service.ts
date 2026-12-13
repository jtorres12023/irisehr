import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { formatInTimeZone } from "date-fns-tz";
import { z } from "zod";
import { inPractice, type Tx } from "../db";
import { audit, type Context } from "../auth";
import { hash } from "../accounting/sources";
import { clockAccess, clockNow, ClockAccessError } from "./service";
import { timeReviewSource, workedTimeEvidence } from "./review-source";
import {
  reviewFields,
  correctionInput,
  decisionInput,
  sheetCreateInput,
  sheetChangeInput,
  correctedIntervals,
} from "./review-contract";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export async function reviewAccess(tx: Tx, ctx: Context, userId = ctx.userId, manager = false) {
  await clockAccess(tx, ctx);
  const m = await tx.membership.findFirstOrThrow({
      where: { practiceId: ctx.practiceId, userId: ctx.userId },
    }),
    allowed = m.timekeepingManager || m.roles.includes("ADMIN");
  if (manager || userId !== ctx.userId) {
    if (!allowed) throw new ClockAccessError("Independent timekeeping-manager access is required.");
    await tx.$executeRaw`SELECT set_config('app.timekeeping_manager_id',${ctx.userId},true)`;
  }
  return allowed;
}
export async function change(
  ctx: Context,
  kind: string,
  d: { operationKey: string; reason: string },
  userId: string,
  work: (tx: Tx, now: string) => Promise<{ id: string; snapshot: unknown }>,
  manager = false,
) {
  return inPractice(ctx.practiceId, (tx) => changeTx(tx, ctx, kind, d, userId, work, manager));
}
export async function changeTx(
  tx: Tx,
  ctx: Context,
  kind: string,
  d: { operationKey: string; reason: string },
  userId: string,
  work: (tx: Tx, now: string) => Promise<{ id: string; snapshot: unknown }>,
  manager = false,
) {
  return (async () => {
    await reviewAccess(tx, ctx, userId, manager);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":pay-time"}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"time-clock:" + userId}))`;
    await reviewAccess(tx, ctx, userId, manager);
    const fingerprint = hash({ kind, d }),
      old = await tx.timekeepingOperation.findUnique({
        where: {
          practiceId_actorId_operationKey: {
            practiceId: ctx.practiceId,
            actorId: ctx.userId,
            operationKey: d.operationKey,
          },
        },
      });
    if (old) {
      if (old.fingerprint !== fingerprint)
        throw new Error("This request key was used for different timekeeping details.");
      return old.result as { id: string };
    }
    const now = (await clockNow(tx)).toISOString(),
      r = await work(tx, now);
    await tx.timekeepingOperation.create({
      data: {
        practiceId: ctx.practiceId,
        actorId: ctx.userId,
        operationKey: d.operationKey,
        kind,
        fingerprint,
        result: { id: r.id },
        snapshot: json(r.snapshot),
        createdAt: new Date(now),
      },
    });
    await audit(tx, ctx, "TIMEKEEPING_" + kind, "Timekeeping", r.id, { reason: d.reason });
    return { id: r.id };
  })();
}
async function subject(tx: Tx, ctx: Context, userId: string) {
  const profile = await tx.staffProfile.findFirst({
      where: { practiceId: ctx.practiceId, userId },
    }),
    member = await tx.membership.findFirst({ where: { practiceId: ctx.practiceId, userId } });
  if (!profile || !member)
    throw new Error("Choose an employee linked to this practice's staff directory.");
  return profile;
}
export async function assertUnlocked(
  tx: Tx,
  ctx: Context,
  userId: string,
  startsAt: string,
  endsAt: string,
) {
  try {
    await tx.$executeRaw`SELECT time_sheet_open(${ctx.practiceId},${userId},${new Date(startsAt)},${new Date(endsAt)})`;
  } catch (e) {
    if (e instanceof Error && e.message.includes("Reopen the approved timesheet"))
      throw new Error("Reopen all affected approved timesheets before changing their source time.");
    throw e;
  }
}
export async function requestTimeCorrection(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => requestTimeCorrectionTx(tx, ctx, input));
}
export async function requestTimeCorrectionTx(tx: Tx, ctx: Context, input: unknown) {
  const d = correctionInput.parse(input);
  return changeTx(tx, ctx, "CORRECTION_REQUEST", d, d.userId, async (tx, now) => {
    const profile = await subject(tx, ctx, d.userId);
    if (d.timezone !== ctx.timezone)
      throw new Error("Practice timezone changed. Reload before proposing a correction.");
    const source = await timeReviewSource(tx, ctx.practiceId, d.userId, now);
    if (source.basisFingerprint !== d.basisFingerprint)
      throw new Error(
        "Clock time or approved corrections changed. Refresh and review before submitting this request.",
      );
    const previous = d.supersedesId
      ? source.corrections.find((c) => c.id === d.supersedesId && c.state === "APPROVED")
      : null;
    if (d.supersedesId && !previous)
      throw new Error("Choose an approved correction from this employee's history.");
    const original = d.sessionId ? source.rows.find((r) => r.sessionId === d.sessionId) : null;
    if (d.sessionId && !original) throw new Error("Original shift unavailable for this employee.");
    if (previous && original && previous.sourceKey !== original.sourceKey)
      throw new Error("The correction revision belongs to a different shift.");
    const latest = source.rows.find(
      (r) => r.sourceKey === (original?.sourceKey || previous?.sourceKey),
    );
    if ((latest?.correctionId || "") !== d.supersedesId)
      throw new Error("Review the latest approved correction before proposing its replacement.");
    const locationId = original?.locationId || previous?.locationId || d.locationId;
    if (
      locationId !== d.locationId ||
      (!original && !previous && !profile.locationIds.includes(locationId))
    )
      throw new Error(
        "Keep the original shift location, or choose an eligible location for a missing shift.",
      );
    const location = await tx.location.findFirst({
      where: { practiceId: ctx.practiceId, id: locationId },
    });
    if (!location) throw new Error("Location unavailable.");
    const id = randomUUID(),
      intervals = correctedIntervals(d, now),
      sourceKey = original?.sourceKey || previous?.sourceKey || `MISSING:${id}`;
    await tx.timeCorrection.create({
      data: {
        id,
        practiceId: ctx.practiceId,
        userId: d.userId,
        sourceKey,
        sessionId: d.sessionId || previous?.sessionId || null,
        supersedesId: d.supersedesId || null,
        locationId,
        locationName: original?.locationName || previous?.locationName || location.name,
        timezone: d.timezone,
        startedAt: new Date(intervals.startedAt),
        endedAt: new Date(intervals.endedAt),
        breaks: json(intervals.breaks),
        basisFingerprint: source.basisFingerprint,
        original: json(original || previous || { missingShift: true, profileId: profile.id }),
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        createdAt: new Date(now),
      },
    });
    return {
      id,
      snapshot: {
        sourceKey,
        proposal: intervals,
        original: original || previous || null,
        basisFingerprint: source.basisFingerprint,
      },
    };
  });
}
export async function decideTimeCorrection(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => decideTimeCorrectionTx(tx, ctx, input));
}
export async function decideTimeCorrectionTx(tx: Tx, ctx: Context, input: unknown) {
  const d = decisionInput.parse(input);
  return (async () => {
    await reviewAccess(tx, ctx, ctx.userId, ["APPROVED", "REJECTED"].includes(d.kind));
    const c = await tx.timeCorrection.findFirst({
      where: { practiceId: ctx.practiceId, id: d.correctionId },
    });
    if (!c) throw new Error("Correction unavailable in your permitted employee history.");
    return { userId: c.userId };
  })().then(({ userId }) =>
    changeTx(
      tx,
      ctx,
      "CORRECTION_" + d.kind,
      d,
      userId,
      async (tx, now) => {
        const source = await timeReviewSource(tx, ctx.practiceId, userId, now),
          c = source.corrections.find((c) => c.id === d.correctionId);
        if (!c) throw new Error("Correction unavailable.");
        if (["APPROVED", "REJECTED"].includes(d.kind) && ctx.userId === userId)
          throw new Error("Another authorized manager must review your own correction.");
        if (["WITHDRAWN", "ACKNOWLEDGED"].includes(d.kind) && ctx.userId !== userId)
          throw new Error("Only the employee may withdraw or acknowledge their correction.");
        if (
          d.kind === "ACKNOWLEDGED"
            ? c.state !== "APPROVED" || c.acknowledged
            : c.state !== "REQUESTED"
        )
          throw new Error(
            "Correction review state changed. Refresh before recording another decision.",
          );
        if (d.kind === "APPROVED") {
          if (c.basisFingerprint !== source.basisFingerprint)
            throw new Error(
              "Clock time or approved corrections changed after the request. Withdraw/reject it and propose a fresh correction.",
            );
          const before = source.rows.find((r) => r.sourceKey === c.sourceKey);
          if ((before?.correctionId || null) !== c.supersedesId)
            throw new Error("A newer approved correction already applies.");
          await assertUnlocked(tx, ctx, userId, c.startedAt, c.endedAt);
          if (before)
            await assertUnlocked(tx, ctx, userId, before.startedAt, before.endedAt || now);
          if (
            source.rows.some(
              (r) =>
                r.sourceKey !== c.sourceKey &&
                r.startedAt < c.endedAt &&
                (r.endedAt || now) > c.startedAt,
            )
          )
            throw new Error(
              "The proposed shift overlaps other effective time. Resolve that source first.",
            );
        }
        const event = await tx.timeCorrectionEvent.create({
          data: {
            practiceId: ctx.practiceId,
            userId,
            correctionId: c.id,
            kind: d.kind,
            reason: d.reason,
            actorId: ctx.userId,
            actorName: ctx.name,
            createdAt: new Date(now),
          },
        });
        if (d.kind === "APPROVED" && c.sessionId) {
          const s = await tx.timeClockSession.findFirst({
            where: { practiceId: ctx.practiceId, userId, id: c.sessionId },
          });
          if (s && !s.endedAt && !s.resolutionId)
            await tx.timeClockSession.update({ where: { id: s.id }, data: { resolutionId: c.id } });
        }
        return { id: c.id, snapshot: { event, beforeState: c.state, proposal: c } };
      },
      ["APPROVED", "REJECTED"].includes(d.kind),
    ),
  );
}
export async function createTimeSheet(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => createTimeSheetTx(tx, ctx, input));
}
export async function createTimeSheetTx(tx: Tx, ctx: Context, input: unknown) {
  const d = sheetCreateInput.parse(input);
  return changeTx(tx, ctx, "SHEET_CREATE", d, d.userId, async (tx, now) => {
    await subject(tx, ctx, d.userId);
    const source = await timeReviewSource(tx, ctx.practiceId, d.userId, now),
      p = workedTimeEvidence(
        source,
        ctx.practiceId,
        d.userId,
        d.from,
        d.through,
        ctx.timezone,
        now,
      );
    if (d.through > formatInTimeZone(now, ctx.timezone, "yyyy-MM-dd"))
      throw new Error("Timesheet end date cannot be in the future.");
    const sheet = await tx.timeSheet.create({
      data: {
        practiceId: ctx.practiceId,
        userId: d.userId,
        from: d.from,
        through: d.through,
        timezone: ctx.timezone,
        fingerprint: "",
        snapshot: {},
        actorId: ctx.userId,
        actorName: ctx.name,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
    });
    await tx.timeSheetEvent.create({
      data: {
        practiceId: ctx.practiceId,
        userId: d.userId,
        sheetId: sheet.id,
        version: 1,
        kind: "CREATE",
        fingerprint: "",
        snapshot: {},
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        createdAt: new Date(now),
      },
    });
    return { id: sheet.id, snapshot: { sheet, previewFingerprint: p.fingerprint } };
  });
}
export async function previewTimeSheet(ctx: Context, input: unknown) {
  const d = z
    .strictObject({ sheetId: z.string().min(1), version: z.number().int().positive() })
    .parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await reviewAccess(tx, ctx);
      let s = await tx.timeSheet.findFirst({
        where: { practiceId: ctx.practiceId, id: d.sheetId },
      });
      if (!s) {
        await reviewAccess(tx, ctx, ctx.userId, true);
        s = await tx.timeSheet.findFirst({ where: { practiceId: ctx.practiceId, id: d.sheetId } });
      }
      if (!s) throw new Error("Timesheet unavailable.");
      await reviewAccess(tx, ctx, s.userId);
      if (s.version !== d.version) throw new Error("Timesheet changed. Refresh before reviewing.");
      const now = (await clockNow(tx)).toISOString(),
        source = await timeReviewSource(tx, ctx.practiceId, s.userId, now);
      return workedTimeEvidence(
        source,
        ctx.practiceId,
        s.userId,
        s.from,
        s.through,
        s.timezone,
        now,
      );
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export async function changeTimeSheet(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => changeTimeSheetTx(tx, ctx, input));
}
export async function changeTimeSheetTx(tx: Tx, ctx: Context, input: unknown) {
  const d = sheetChangeInput.parse(input);
  const record = await (async () => {
    await reviewAccess(tx, ctx, ctx.userId, d.kind !== "SUBMIT");
    const s = await tx.timeSheet.findFirst({
      where: { practiceId: ctx.practiceId, id: d.sheetId },
    });
    if (!s) throw new Error("Timesheet unavailable.");
    return { userId: s.userId };
  })();
  return changeTx(
    tx,
    ctx,
    "SHEET_" + d.kind,
    d,
    record.userId,
    async (tx, now) => {
      const s = await tx.timeSheet.findFirst({
        where: { practiceId: ctx.practiceId, userId: record.userId, id: d.sheetId },
      });
      if (!s || s.version !== d.version)
        throw new Error("Timesheet version changed. Refresh before acting.");
      if (d.kind === "SUBMIT" && (s.userId !== ctx.userId || s.state !== "DRAFT"))
        throw new Error("Only the employee may submit their draft timesheet.");
      if (d.kind !== "SUBMIT" && s.userId === ctx.userId)
        throw new Error("An independent manager must review or reopen your own timesheet.");
      if (
        (d.kind === "APPROVE" && s.state !== "SUBMITTED") ||
        (d.kind === "RETURN" && s.state !== "SUBMITTED") ||
        (d.kind === "REOPEN" && s.state !== "APPROVED")
      )
        throw new Error("This action does not match the timesheet's current state.");
      let snapshot: Prisma.InputJsonValue = {},
        fingerprint = "";
      if (["SUBMIT", "APPROVE"].includes(d.kind)) {
        const source = await timeReviewSource(tx, ctx.practiceId, s.userId, now),
          p = workedTimeEvidence(
            source,
            ctx.practiceId,
            s.userId,
            s.from,
            s.through,
            s.timezone,
            now,
          );
        if (p.fingerprint !== d.previewFingerprint)
          throw new Error(
            "Time evidence changed after preview. Review it again before proceeding.",
          );
        if (p.issues.length)
          throw new Error(
            "Resolve open time, pending corrections, acknowledgements, overlaps and assigned workweek policy exceptions before submitting or approving.",
          );
        if (d.kind === "APPROVE" && s.fingerprint !== p.fingerprint)
          throw new Error(
            "The employee's submitted evidence changed. Return the timesheet for a fresh submission.",
          );
        if (d.kind === "APPROVE" && s.through >= formatInTimeZone(now, s.timezone, "yyyy-MM-dd"))
          throw new Error("Only elapsed clinic dates can be approved.");
        snapshot = json(p);
        fingerprint = p.fingerprint;
      }
      const state = d.kind === "SUBMIT" ? "SUBMITTED" : d.kind === "APPROVE" ? "APPROVED" : "DRAFT",
        updated = await tx.timeSheet.update({
          where: { id: s.id },
          data: {
            state,
            version: s.version + 1,
            fingerprint,
            snapshot,
            actorId: ctx.userId,
            actorName: ctx.name,
            updatedAt: new Date(now),
          },
        });
      await tx.timeSheetEvent.create({
        data: {
          practiceId: ctx.practiceId,
          userId: s.userId,
          sheetId: s.id,
          version: updated.version,
          kind: d.kind,
          fingerprint,
          snapshot,
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
          createdAt: new Date(now),
        },
      });
      return { id: s.id, snapshot: { before: s, after: updated } };
    },
    d.kind !== "SUBMIT",
  );
}
export async function grantTimekeepingManager(ctx: Context, input: unknown) {
  const d = z
    .strictObject({
      ...reviewFields,
      userId: z.string().min(1),
      version: z.number().int().positive(),
      enabled: z.boolean(),
    })
    .parse(input);
  return change(
    ctx,
    "MANAGER_GRANT",
    d,
    d.userId,
    async (tx) => {
      if (!ctx.roles.includes("ADMIN"))
        throw new ClockAccessError(
          "Only practice administrators may grant timekeeping-manager access.",
        );
      const m = await tx.membership.findFirst({
        where: { practiceId: ctx.practiceId, userId: d.userId },
      });
      if (!m || m.timekeepingVersion !== d.version)
        throw new Error("Timekeeping access changed. Refresh before editing.");
      if (
        d.enabled &&
        (!m.active || !(await tx.user.findFirst({ where: { id: d.userId, active: true } })))
      )
        throw new Error("Delegate manager access only to an active practice account.");
      const updated = await tx.membership.update({
        where: { id: m.id },
        data: { timekeepingManager: d.enabled, timekeepingVersion: m.timekeepingVersion + 1 },
      });
      return {
        id: m.id,
        snapshot: {
          before: { enabled: m.timekeepingManager, version: m.timekeepingVersion },
          after: { enabled: updated.timekeepingManager, version: updated.timekeepingVersion },
        },
      };
    },
    true,
  );
}
