import { overtimeEvidence } from "./overtime-source";
import { WEEK_MS, weekStart } from "./overtime-contract";
import { Prisma } from "@prisma/client";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import type { Context } from "../auth";
import { inPractice } from "../db";
import { shiftDay } from "../scheduling/calendar";
import { clockNow, ClockAccessError } from "./service";
import { reviewAccess } from "./review-service";
import { timeReviewSource } from "./review-source";
const page = (s?: string) => Math.min(100000, Math.max(1, Number(s) || 1)) | 0;
export async function payTimeWorkspace(
  ctx: Context,
  q: Record<string, string> = {},
  manager = false,
) {
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      const canManage = await reviewAccess(tx, ctx, ctx.userId, manager),
        now = (await clockNow(tx)).toISOString(),
        today = formatInTimeZone(now, ctx.timezone, "yyyy-MM-dd");
      if (!manager && q.employee && q.employee !== ctx.userId)
        throw new ClockAccessError("Use your personal pay-time history.");
      const employees = manager
        ? await tx.staffProfile.findMany({
            where: { practiceId: ctx.practiceId, userId: { not: null } },
            select: { id: true, userId: true, displayName: true, active: true },
            orderBy: { displayName: "asc" },
            take: 501,
          })
        : [];
      if (employees.length > 500) throw new Error("Employee directory exceeds the review limit.");
      const userId = manager
          ? q.employee ||
            employees.find((e) => e.userId !== ctx.userId)?.userId ||
            employees[0]?.userId ||
            ctx.userId
          : ctx.userId,
        source = await timeReviewSource(tx, ctx.practiceId, userId, now),
        p = source.pay;
      if (!p.profile) throw new Error("A linked staff profile is required.");
      const locations = await tx.location.findMany({
          where: { practiceId: ctx.practiceId, id: { in: p.profile.locationIds } },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
        entryPage = page(q.page),
        holidayPage = page(q.holidayPage),
        history = [...p.entries].reverse(),
        holidays = manager ? p.holidays : p.eligibleHolidays;
      const policyLocations = manager
        ? await tx.location.findMany({
            where: { practiceId: ctx.practiceId },
            select: { id: true, name: true },
            orderBy: { name: "asc" },
            take: 501,
          })
        : [];
      if (policyLocations.length > 500)
        throw new Error("Employer location list exceeds the review limit.");
      const weekDay = new Date(today + "T00:00:00Z").getUTCDay();
      const policyDefaultAnchor = fromZonedTime(
        shiftDay(today, -((weekDay + 6) % 7)) + "T00:00:00",
        ctx.timezone,
      ).toISOString();
      const currentPolicy = [...source.policies]
        .reverse()
        .filter((p) => p.effectiveAt <= now)
        .sort((a, b) => b.effectiveAt.localeCompare(a.effectiveAt) || b.version - a.version)[0];
      const currentStart = currentPolicy
        ? weekStart(Date.parse(now), Date.parse(currentPolicy.anchorAt))
        : Date.parse(policyDefaultAnchor);
      return {
        practiceName: ctx.practiceName,
        policies: source.policies,
        policyLocations,
        policyDefaultAnchor,
        currentOvertime: overtimeEvidence(
          source,
          new Date(currentStart).toISOString(),
          new Date(currentStart + WEEK_MS).toISOString(),
          now,
        ),
        viewerId: ctx.userId,
        userId,
        employeeName: p.profile.displayName,
        manager,
        canManage,
        employees,
        now,
        today,
        defaultDay: shiftDay(today, -1),
        timezone: ctx.timezone,
        locations,
        entryPage,
        entryCount: history.length,
        entries: history.slice((entryPage - 1) * 20, entryPage * 20).map((e) => ({
          ...e,
          stale: e.state === "REQUESTED" && e.basisFingerprint !== p.basisFingerprint,
        })),
        latest: p.latest,
        issues: p.issues,
        basisFingerprint: p.basisFingerprint,
        eligibleCategories: p.eligibleCategories.map((c) => ({
          id: c.id,
          code: c.code,
          name: c.name,
          version: c.version,
          payrollCode: c.payrollCode,
        })),
        eligibleHolidays: p.eligibleHolidays.map((h) => ({
          id: h.id,
          calendarCode: h.calendarCode,
          day: h.day,
          name: h.name,
          defaultMinutes: h.defaultMinutes,
          version: h.version,
        })),
        categories: manager
          ? p.categories.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() }))
          : [],
        holidayPage,
        holidayCount: holidays.length,
        holidays: holidays.slice((holidayPage - 1) * 20, holidayPage * 20).map((h) => ({
          id: h.id,
          calendarCode: h.calendarCode,
          day: h.day,
          name: h.name,
          active: h.active,
          defaultMinutes: h.defaultMinutes,
          version: h.version,
          actorName: h.actorName,
          createdAt: h.createdAt.toISOString(),
          reason: manager ? h.reason : "",
          ...(manager ? { eligibleUserIds: h.eligibleUserIds } : { eligibleUserIds: [] }),
        })),
        leaves: p.leaves.filter((l) => l.status === "APPROVED"),
        worked: source.rows
          .filter((r) => r.endedAt)
          .map((r) => ({
            sourceKey: r.sourceKey,
            startedAt: r.startedAt,
            endedAt: r.endedAt!,
            locationName: r.locationName,
          })),
        leaveBalances: "UNTRACKED",
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type PayTimeWorkspace = Awaited<ReturnType<typeof payTimeWorkspace>>;
