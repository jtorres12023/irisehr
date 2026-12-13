import { overtimeEvidence } from "./overtime-source";
import { Prisma } from "@prisma/client";
import { formatInTimeZone } from "date-fns-tz";
import { z } from "zod";
import { audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { clinicWindow } from "../reporting/contract";
import { daySchema, shiftDay } from "../scheduling/calendar";
import { hash } from "../accounting/sources";
import { timeReviewSource } from "./review-source";
import { clockInput, clockDurations } from "./contract";
export class ClockAccessError extends Error {}
export async function clockAccess(tx: Tx, ctx: Context) {
  const m = await tx.membership.findFirst({
    where: { practiceId: ctx.practiceId, userId: ctx.userId, active: true, user: { active: true } },
  });
  if (!m || [...m.roles].sort().join() !== [...ctx.roles].sort().join())
    throw new ClockAccessError("Your practice access changed. Sign in again.");
  const portal = await tx.$queryRaw<
    { patient: string | null }[]
  >`SELECT NULLIF(current_setting('app.portal_patient_id',true),'') AS patient`;
  if (portal[0]?.patient)
    throw new ClockAccessError("Patient portal access does not include staff timekeeping.");
  await tx.$executeRaw`SELECT set_config('app.time_clock_user_id',${ctx.userId},true)`;
  const practice = await tx.practice.findUniqueOrThrow({ where: { id: ctx.practiceId } });
  if (practice.timezone !== ctx.timezone)
    throw new Error("Practice timezone changed. Reload the time clock before continuing.");
  return practice;
}
export async function clockNow(tx: Tx) {
  const rows = await tx.$queryRaw<
    { now: Date }[]
  >`SELECT date_trunc('milliseconds',clock_timestamp() AT TIME ZONE 'UTC') AS now`;
  return rows[0].now;
}
export async function punchClock(ctx: Context, input: unknown) {
  const d = clockInput.parse(input),
    fingerprint = hash(d);
  try {
    return await inPractice(ctx.practiceId, async (tx) => {
      await clockAccess(tx, ctx);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"time-clock:" + ctx.userId}))`;
      const old = await tx.timeClockPunch.findUnique({
        where: {
          practiceId_userId_operationKey: {
            practiceId: ctx.practiceId,
            userId: ctx.userId,
            operationKey: d.operationKey,
          },
        },
      });
      if (old) {
        if (old.fingerprint !== fingerprint)
          throw new Error("This clock request key was used for different details.");
        return { id: old.sessionId };
      }
      if (d.timezone !== ctx.timezone)
        throw new Error("Practice timezone changed. Reload before recording time.");
      const now = await clockNow(tx);
      let session;
      if (d.kind === "CLOCK_IN") {
        if (
          await tx.timeClockSession.findFirst({
            where: {
              practiceId: ctx.practiceId,
              userId: ctx.userId,
              endedAt: null,
              resolutionId: null,
            },
          })
        )
          throw new Error(
            "You already have an open shift. Refresh before recording another action.",
          );
        // Coordinate with staff-profile edits before validating current clock-in eligibility.
        await tx.$queryRaw`SELECT id FROM "StaffProfile" WHERE "practiceId"=${ctx.practiceId} AND "userId"=${ctx.userId} FOR SHARE`;
        const p = await tx.staffProfile.findFirst({
          where: {
            practiceId: ctx.practiceId,
            id: d.profileId,
            userId: ctx.userId,
            active: true,
            version: d.profileVersion,
          },
        });
        if (!p || !p.locationIds.includes(d.locationId))
          throw new Error(
            "Your staff profile or eligible locations changed. Reload before clocking in.",
          );
        const location = await tx.location.findFirst({
          where: { practiceId: ctx.practiceId, id: d.locationId },
        });
        if (!location) throw new Error("Choose an eligible clinic location.");
        session = await tx.timeClockSession.create({
          data: {
            practiceId: ctx.practiceId,
            userId: ctx.userId,
            staffId: p.id,
            staffName: p.displayName,
            locationId: location.id,
            locationName: location.name,
            timezone: ctx.timezone,
            startedAt: now,
            lastPunchAt: now,
          },
        });
      } else {
        const s = await tx.timeClockSession.findFirst({
          where: { practiceId: ctx.practiceId, userId: ctx.userId, id: d.sessionId },
        });
        if (!s || s.version !== d.version || s.status === "CLOSED" || s.resolutionId)
          throw new Error(
            "Your clock state changed in another tab. Refresh before recording another action.",
          );
        if (
          (d.kind === "BREAK_START" && s.status !== "WORKING") ||
          (d.kind === "BREAK_END" && s.status !== "BREAK")
        )
          throw new Error(
            "This action does not match your current clock state. Refresh and try again.",
          );
        if (now < s.lastPunchAt)
          throw new Error(
            "Server time precedes your last punch. No time was changed; retry after the clock is corrected.",
          );
        const status =
          d.kind === "CLOCK_OUT" ? "CLOSED" : d.kind === "BREAK_START" ? "BREAK" : "WORKING";
        session = await tx.timeClockSession.update({
          where: { id: s.id },
          data: {
            version: s.version + 1,
            status,
            lastPunchAt: now,
            ...(status === "CLOSED" ? { endedAt: now } : {}),
          },
        });
      }
      await tx.timeClockPunch.create({
        data: {
          practiceId: ctx.practiceId,
          userId: ctx.userId,
          sessionId: session.id,
          sequence: session.version,
          kind: d.kind,
          occurredAt: now,
          operationKey: d.operationKey,
          fingerprint,
          actorName: ctx.name,
        },
      });
      await audit(tx, ctx, "TIME_CLOCK_" + d.kind, "TimeClockSession", session.id, {
        version: session.version,
        locationId: session.locationId,
      });
      return { id: session.id };
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
      throw new Error(
        "A shift or punch is already recorded. Refresh, or return to the practice where you clocked in.",
      );
    throw e;
  }
}
const page = (s?: string) => Math.min(100000, Math.max(1, Number(s) || 1)) | 0;
export async function timeClockWorkspace(ctx: Context, q: Record<string, string> = {}) {
  const parsed = z
    .strictObject({
      from: daySchema.optional(),
      through: daySchema.optional(),
      page: z.string().optional(),
      shift: z.string().max(200).optional(),
    })
    .parse(q);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await clockAccess(tx, ctx);
      const now = await clockNow(tx),
        today = formatInTimeZone(now, ctx.timezone, "yyyy-MM-dd"),
        from = parsed.from || shiftDay(today, -13),
        through = parsed.through || today,
        window = clinicWindow(from, through, ctx.timezone);
      if (through > today) throw new Error("Choose a history range ending no later than today.");
      const userWhere = { practiceId: ctx.practiceId, userId: ctx.userId },
        profile = await tx.staffProfile.findFirst({ where: userWhere }),
        locations = profile?.active
          ? await tx.location.findMany({
              where: { practiceId: ctx.practiceId, id: { in: profile.locationIds } },
              select: { id: true, name: true },
              orderBy: { name: "asc" },
            })
          : [];
      const source = await timeReviewSource(tx, ctx.practiceId, ctx.userId, now.toISOString());
      const view = (r: (typeof source.rows)[number]) => ({
        ...(r.original || {
          userId: ctx.userId,
          practiceId: ctx.practiceId,
          staffId: profile?.id || "",
          staffName: profile?.displayName || ctx.name,
          locationId: r.locationId,
          locationName: r.locationName,
          timezone: r.timezone,
          version: 0,
          startedAt: r.startedAt,
          lastPunchAt: r.endedAt || r.startedAt,
          endedAt: r.endedAt,
          resolutionId: null,
          id: r.sourceKey,
        }),
        id: r.sessionId || r.sourceKey,
        startedAt: r.startedAt,
        endedAt: r.endedAt,
        lastPunchAt: r.endedAt || r.original?.lastPunchAt || r.startedAt,
        status: r.endedAt ? "CLOSED" : r.state,
        punches: r.originalPunches,
        workMs: r.workMs,
        breakMs: r.breakMs,
        elapsedMs: r.elapsedMs,
        state: r.state,
        needsReview: r.needsReview,
        correctionId: r.correctionId,
        acknowledged: r.acknowledged,
      });
      const current = source.rows.find((r) => !r.endedAt && !r.original?.resolutionId),
        currentPage = page(parsed.page),
        matching = source.rows
          .filter(
            (r) => r.startedAt < window.endExclusive && (!r.endedAt || r.endedAt > window.start),
          )
          .sort(
            (a, b) =>
              b.startedAt.localeCompare(a.startedAt) || b.sourceKey.localeCompare(a.sourceKey),
          ),
        selected = parsed.shift
          ? source.rows.find((r) => (r.sessionId || r.sourceKey) === parsed.shift)
          : null;
      if (parsed.shift && !selected)
        throw new Error("Shift is unavailable in your personal history.");
      const dayWindow = clinicWindow(today, today, ctx.timezone);
      let todayWorkMs = 0,
        todayBreakMs = 0;
      for (const r of source.rows.filter(
        (r) => r.startedAt < dayWindow.endExclusive && (!r.endedAt || r.endedAt > dayWindow.start),
      )) {
        const t = clockDurations(
          r.punches,
          now.toISOString(),
          dayWindow.start,
          dayWindow.endExclusive,
        );
        todayWorkMs += t.workMs;
        todayBreakMs += t.breakMs;
      }
      const weekProgress = overtimeEvidence(
        source,
        dayWindow.start,
        dayWindow.endExclusive,
        now.toISOString(),
      );
      return {
        overtimeProgress: {
          assigned: weekProgress.assigned,
          warnings: weekProgress.warnings,
          eligibleMs: weekProgress.weeks[0]?.eligibleMs ?? null,
          hasExceptions: weekProgress.issues.some((i) => i.code !== "WORKWEEK_INCOMPLETE"),
        },
        now: now.toISOString(),
        today,
        timezone: ctx.timezone,
        from,
        through,
        window,
        currentPage,
        historyCount: matching.length,
        current: current ? view(current) : null,
        history: matching.slice((currentPage - 1) * 20, currentPage * 20).map(view),
        selected: selected ? view(selected) : null,
        profile: profile
          ? {
              id: profile.id,
              version: profile.version,
              active: profile.active,
              displayName: profile.displayName,
            }
          : null,
        locations,
        todayWorkMs,
        todayBreakMs,
        unacknowledgedPayEntries: source.pay.latest.filter((e) => !e.acknowledged).length,
        unacknowledgedCorrections: source.rows.filter((r) => r.correctionId && !r.acknowledged)
          .length,
        todayWindow: dayWindow,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type TimeClockWorkspace = Awaited<ReturnType<typeof timeClockWorkspace>>;
