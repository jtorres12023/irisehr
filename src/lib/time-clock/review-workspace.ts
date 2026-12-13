import { Prisma } from "@prisma/client";
import { formatInTimeZone } from "date-fns-tz";
import type { Context } from "../auth";
import { inPractice } from "../db";
import { shiftDay } from "../scheduling/calendar";
import { clockNow, ClockAccessError } from "./service";
import { reviewAccess } from "./review-service";
import { timeReviewSource, workedTimeEvidence } from "./review-source";
const page = (s?: string) => Math.min(100000, Math.max(1, Number(s) || 1)) | 0;
export async function timesheetWorkspace(
  ctx: Context,
  q: Record<string, string> = {},
  manager = false,
) {
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      const allowed = await reviewAccess(tx, ctx, ctx.userId, manager),
        now = (await clockNow(tx)).toISOString(),
        today = formatInTimeZone(now, ctx.timezone, "yyyy-MM-dd");
      if (!manager && q.employee && q.employee !== ctx.userId)
        throw new ClockAccessError("Use your own personal timesheet history.");
      const employees = manager
        ? await tx.staffProfile.findMany({
            where: { practiceId: ctx.practiceId, userId: { not: null } },
            select: { id: true, userId: true, displayName: true, active: true },
            orderBy: { displayName: "asc" },
            take: 501,
          })
        : [];
      if (employees.length > 500) throw new Error("Employee directory exceeds the review limit.");
      const userId = manager ? q.employee || employees[0]?.userId || ctx.userId : ctx.userId,
        profile = await tx.staffProfile.findFirst({
          where: { practiceId: ctx.practiceId, userId },
        });
      if (!profile) throw new Error("An employee-linked staff profile is required for timesheets.");
      const source = await timeReviewSource(tx, ctx.practiceId, userId, now),
        sheetPage = page(q.sheetPage),
        correctionPage = page(q.correctionPage),
        sourcePage = page(q.sourcePage),
        eventPage = page(q.eventPage),
        sheets = await tx.timeSheet.findMany({
          where: { practiceId: ctx.practiceId, userId },
          orderBy: [{ from: "desc" }, { id: "desc" }],
          skip: (sheetPage - 1) * 20,
          take: 20,
        }),
        selected = q.sheet
          ? await tx.timeSheet.findFirst({
              where: { practiceId: ctx.practiceId, userId, id: q.sheet },
            })
          : null;
      if (q.sheet && !selected)
        throw new Error("Timesheet unavailable in the selected employee's history.");
      let sheet = null;
      if (selected) {
        const events = await tx.timeSheetEvent.findMany({
          where: { practiceId: ctx.practiceId, sheetId: selected.id },
          orderBy: { version: "desc" },
          skip: (eventPage - 1) * 20,
          take: 20,
        });
        sheet = {
          ...selected,
          createdAt: selected.createdAt.toISOString(),
          updatedAt: selected.updatedAt.toISOString(),
          savedEvidence: selected.snapshot as unknown as ReturnType<typeof workedTimeEvidence>,
          events: events.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
          eventCount: await tx.timeSheetEvent.count({
            where: { practiceId: ctx.practiceId, sheetId: selected.id },
          }),
          current: workedTimeEvidence(
            source,
            ctx.practiceId,
            userId,
            selected.from,
            selected.through,
            selected.timezone,
            now,
          ),
        };
      }
      const corrections = [...source.corrections].reverse(),
        locations = await tx.location.findMany({
          where: { practiceId: ctx.practiceId, id: { in: profile.locationIds } },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
        grants =
          manager && ctx.roles.includes("ADMIN")
            ? await tx.membership.findMany({
                where: { practiceId: ctx.practiceId },
                select: {
                  userId: true,
                  timekeepingManager: true,
                  timekeepingVersion: true,
                  active: true,
                  user: { select: { name: true } },
                },
                orderBy: { userId: "asc" },
                take: 501,
              })
            : [];
      if (grants.length > 500)
        throw new Error("Manager access directory exceeds the review limit.");
      return {
        now,
        today,
        timezone: ctx.timezone,
        viewerId: ctx.userId,
        userId,
        employeeName: profile.displayName,
        manager,
        canManage: allowed,
        canGrant: ctx.roles.includes("ADMIN"),
        employees,
        locations,
        grants,
        defaultFrom: shiftDay(today, -7),
        defaultThrough: shiftDay(today, -1),
        basisFingerprint: source.basisFingerprint,
        sourcePage,
        sourceTotal: source.rows.length,
        rows: source.rows.slice((sourcePage - 1) * 20, sourcePage * 20),
        correctionPage,
        correctionCount: corrections.length,
        corrections: corrections.slice((correctionPage - 1) * 20, correctionPage * 20).map((c) => ({
          ...c,
          stale: c.state === "REQUESTED" && c.basisFingerprint !== source.basisFingerprint,
        })),
        sheetPage,
        sheetCount: await tx.timeSheet.count({ where: { practiceId: ctx.practiceId, userId } }),
        sheets: sheets.map((s) => ({
          ...s,
          createdAt: s.createdAt.toISOString(),
          updatedAt: s.updatedAt.toISOString(),
        })),
        eventPage,
        sheet,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type TimesheetWorkspace = Awaited<ReturnType<typeof timesheetWorkspace>>;
