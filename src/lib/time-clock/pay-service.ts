import { z } from "zod";
import { reviewFields } from "./review-contract";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { formatInTimeZone } from "date-fns-tz";
import type { Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { hash } from "../accounting/sources";
import { change, changeTx, reviewAccess, assertUnlocked } from "./review-service";
import { timeReviewSource } from "./review-source";
import {
  categoryInput,
  holidayInput,
  payEntryInput,
  payDecisionInput,
  payInterval,
  payCodes,
} from "./pay-contract";
import { workingSegments, overlapMs, type PaySnapshot } from "./pay-source";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
async function eligibleUsers(tx: Tx, ctx: Context, ids: string[]) {
  if (!ids.length) return;
  if (
    (await tx.membership.count({
      where: {
        practiceId: ctx.practiceId,
        userId: { in: ids },
        active: true,
        user: { active: true },
      },
    })) !== ids.length
  )
    throw new Error("Choose eligible active employee accounts from this practice.");
}
export async function savePayCategory(ctx: Context, input: unknown) {
  const d = categoryInput.parse(input);
  return change(
    ctx,
    "PAY_CATEGORY",
    d,
    ctx.userId,
    async (tx, now) => {
      const old = await tx.timePayCategory.findFirst({
        where: { practiceId: ctx.practiceId, code: d.code },
        orderBy: { version: "desc" },
      });
      if ((old?.version || 0) !== d.version)
        throw new Error("Pay category changed. Reload before saving another version.");
      if (d.eligibility === "SELECTED" && !d.eligibleUserIds.length)
        throw new Error("Select at least one eligible employee, or choose all active employees.");
      if (d.eligibility === "ALL_ACTIVE" && d.eligibleUserIds.length)
        throw new Error("Clear selected employees when using all-active eligibility.");
      await eligibleUsers(tx, ctx, d.eligibleUserIds);
      const c = await tx.timePayCategory.create({
        data: {
          practiceId: ctx.practiceId,
          code: d.code,
          version: d.version + 1,
          name: d.name,
          payrollCode: d.payrollCode,
          active: d.active,
          eligibility: d.eligibility,
          eligibleUserIds: d.eligibleUserIds,
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
          createdAt: new Date(now),
        },
      });
      return { id: c.id, snapshot: { before: old, after: c } };
    },
    true,
  );
}
export async function saveHoliday(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveHolidayTx(tx, ctx, input));
}
export async function saveHolidayTx(tx: Tx, ctx: Context, input: unknown) {
  const d = holidayInput.parse(input);
  return changeTx(
    tx,
    ctx,
    "PAY_HOLIDAY",
    d,
    ctx.userId,
    async (tx, now) => {
      const old = await tx.timeHoliday.findFirst({
        where: { practiceId: ctx.practiceId, calendarCode: d.calendarCode, day: d.day },
        orderBy: { version: "desc" },
      });
      if ((old?.version || 0) !== d.version)
        throw new Error("Holiday calendar changed. Review its latest version.");
      if (old && old.timezone !== ctx.timezone)
        throw new Error("Restore this holiday's original practice timezone before revising it.");
      await eligibleUsers(tx, ctx, d.eligibleUserIds);
      const h = await tx.timeHoliday.create({
        data: {
          practiceId: ctx.practiceId,
          calendarCode: d.calendarCode,
          day: d.day,
          timezone: ctx.timezone,
          version: d.version + 1,
          name: d.name,
          active: d.active,
          defaultMinutes: d.defaultMinutes,
          eligibleUserIds: d.eligibleUserIds,
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
          createdAt: new Date(now),
        },
      });
      return { id: h.id, snapshot: { before: old, after: h } };
    },
    true,
  ).catch((e) => {
    if (
      e instanceof Error &&
      (e.message.includes("Reopen approved timesheets") ||
        e.message.includes("Reopen the approved timesheet"))
    )
      throw new Error(
        "Reopen approved timesheets affected by this holiday date before revising its calendar.",
      );
    throw e;
  });
}
export async function requestPayEntry(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => requestPayEntryTx(tx, ctx, input));
}
export async function requestPayEntryTx(tx: Tx, ctx: Context, input: unknown) {
  const d = payEntryInput.parse(input);
  return changeTx(tx, ctx, "PAY_REQUEST", d, d.userId, async (tx, now) => {
    const source = await timeReviewSource(tx, ctx.practiceId, d.userId, now),
      pay = source.pay;
    if (pay.basisFingerprint !== d.basisFingerprint)
      throw new Error(
        "Clock, pay configuration or approved entries changed. Refresh and review this request again.",
      );
    const previous = d.supersedesId ? pay.latest.find((e) => e.id === d.supersedesId) : null;
    if (d.supersedesId && !previous)
      throw new Error("Choose the latest approved entry or void for replacement.");
    const id = randomUUID();
    let data;
    if (d.mode === "VOID") {
      if (!previous || previous.voided)
        throw new Error("Choose a current approved credit or premium to void.");
      data = {
        categoryId: previous.categoryId,
        code: previous.code,
        day: previous.day,
        timezone: previous.timezone,
        startedAt: previous.startedAt,
        endedAt: previous.endedAt,
        minutes: previous.minutes,
        locationId: previous.locationId,
        locationName: previous.locationName,
        holidayId: previous.holidayId,
        leaveId: previous.leaveId,
        workedSourceKey: previous.workedSourceKey,
        configSnapshot: previous.configSnapshot,
      };
    } else {
      if (d.timezone !== ctx.timezone)
        throw new Error("Practice timezone changed. Reload before requesting time.");
      const category = pay.eligibleCategories.find((c) => c.id === d.categoryId);
      if (!category)
        throw new Error("Choose a current active category for which this employee is eligible.");
      if (!pay.profile?.locationIds.includes(d.locationId))
        throw new Error("Choose a location from the employee's eligible locations.");
      const location = await tx.location.findFirst({
        where: { practiceId: ctx.practiceId, id: d.locationId },
      });
      if (!location) throw new Error("Location unavailable.");
      const span = payInterval(
          d.startedAt,
          d.endedAt,
          d.timezone,
          formatInTimeZone(now, ctx.timezone, "yyyy-MM-dd"),
        ),
        needsHoliday = ["HOLIDAY", "HOLIDAY_WORK_PREMIUM"].includes(category.code),
        holiday = d.holidayId ? pay.eligibleHolidays.find((h) => h.id === d.holidayId) : null;
      if (
        needsHoliday
          ? !holiday || holiday.day !== span.day || holiday.timezone !== d.timezone
          : !!d.holidayId
      )
        throw new Error(
          "Holiday time and premiums require an eligible current holiday on this clinic date; other categories do not use a holiday.",
        );
      if (d.leaveId && !["SICK", "PTO", "UNPAID"].includes(category.code))
        throw new Error("Only sick, PTO or unpaid time can link a staffing leave request.");
      const leave = d.leaveId
        ? pay.leaves.find(
            (l) =>
              l.id === d.leaveId &&
              l.status === "APPROVED" &&
              l.startsAt <= span.startedAt &&
              l.endsAt >= span.endedAt,
          )
        : null;
      if (d.leaveId && !leave)
        throw new Error(
          "Choose an approved leave request for this employee that covers the whole entry.",
        );
      const worked =
        category.code === "HOLIDAY_WORK_PREMIUM"
          ? source.rows.find((r) => r.sourceKey === d.workedSourceKey && r.endedAt)
          : null;
      if (category.code === "HOLIDAY_WORK_PREMIUM" ? !worked : !!d.workedSourceKey)
        throw new Error(
          "Premium designations must reference completed worked time; other categories cannot reference a worked shift.",
        );
      const config: PaySnapshot = {
        category: {
          id: category.id,
          code: category.code,
          name: category.name,
          version: category.version,
          payrollCode: category.payrollCode,
        },
        holiday: holiday
          ? {
              id: holiday.id,
              calendarCode: holiday.calendarCode,
              day: holiday.day,
              name: holiday.name,
              timezone: holiday.timezone,
              version: holiday.version,
            }
          : null,
        leave: leave
          ? {
              id: leave.id,
              version: leave.version,
              status: leave.status,
              startsAt: leave.startsAt,
              endsAt: leave.endsAt,
            }
          : null,
        work: worked
          ? {
              sourceKey: worked.sourceKey,
              fingerprint: hash({
                sourceKey: worked.sourceKey,
                punches: worked.punches,
                correctionId: worked.correctionId,
              }),
            }
          : null,
      };
      data = {
        categoryId: category.id,
        code: category.code,
        ...span,
        timezone: d.timezone,
        locationId: location.id,
        locationName: location.name,
        holidayId: d.holidayId || null,
        leaveId: d.leaveId || null,
        workedSourceKey: d.workedSourceKey || null,
        configSnapshot: config,
      };
    }
    const e = await tx.timePayEntry.create({
      data: {
        ...data,
        id,
        practiceId: ctx.practiceId,
        userId: d.userId,
        groupId: previous?.groupId || id,
        supersedesId: previous?.id || null,
        voided: d.mode === "VOID",
        startedAt: new Date(data.startedAt),
        endedAt: new Date(data.endedAt),
        configSnapshot: json(data.configSnapshot),
        basisFingerprint: pay.basisFingerprint,
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        createdAt: new Date(now),
      },
    });
    return { id: e.id, snapshot: e };
  });
}
export async function decidePayEntry(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => decidePayEntryTx(tx, ctx, input));
}
export async function decidePayEntryTx(tx: Tx, ctx: Context, input: unknown) {
  const d = payDecisionInput.parse(input),
    target = await (async () => {
      await reviewAccess(tx, ctx, ctx.userId, ["APPROVED", "REJECTED"].includes(d.kind));
      const e = await tx.timePayEntry.findFirst({
        where: { practiceId: ctx.practiceId, id: d.entryId },
      });
      if (!e) throw new Error("Pay entry unavailable in your permitted employee history.");
      return e.userId;
    })();
  return changeTx(
    tx,
    ctx,
    "PAY_" + d.kind,
    d,
    target,
    async (tx, now) => {
      const source = await timeReviewSource(tx, ctx.practiceId, target, now),
        pay = source.pay,
        e = pay.entries.find((e) => e.id === d.entryId);
      if (!e) throw new Error("Pay entry unavailable.");
      if (["APPROVED", "REJECTED"].includes(d.kind) && ctx.userId === target)
        throw new Error("Another authorized manager must review your own pay time.");
      if (["ACKNOWLEDGED", "WITHDRAWN"].includes(d.kind) && ctx.userId !== target)
        throw new Error("Only the employee may withdraw or acknowledge pay time.");
      if (
        d.kind === "ACKNOWLEDGED"
          ? e.state !== "APPROVED" || e.acknowledged
          : e.state !== "REQUESTED"
      )
        throw new Error("Pay entry state changed. Refresh before recording another decision.");
      if (d.kind === "APPROVED") {
        if (e.basisFingerprint !== pay.basisFingerprint)
          throw new Error(
            "Clock, configuration, leave or approved entries changed after this request. Reject/withdraw it and propose fresh evidence.",
          );
        const current = pay.latest.find((a) => a.groupId === e.groupId);
        if ((current?.id || null) !== e.supersedesId)
          throw new Error("A newer approved revision already applies.");
        await assertUnlocked(tx, ctx, target, e.startedAt, e.endedAt);
        if (current) await assertUnlocked(tx, ctx, target, current.startedAt, current.endedAt);
        if (!e.voided) {
          if (!pay.eligibleCategories.some((c) => c.id === e.categoryId))
            throw new Error(
              "The employee is no longer eligible for the selected category version.",
            );
          if (e.holidayId && !pay.eligibleHolidays.some((h) => h.id === e.holidayId))
            throw new Error("Holiday eligibility changed.");
          if (e.code === "HOLIDAY_WORK_PREMIUM") {
            const row = source.rows.find((r) => r.sourceKey === e.workedSourceKey);
            if (
              !row ||
              !row.endedAt ||
              hash({
                sourceKey: row.sourceKey,
                punches: row.punches,
                correctionId: row.correctionId,
              }) !== e.configSnapshot.work?.fingerprint ||
              workingSegments(row, now).reduce(
                (n, s) => n + overlapMs(s.startsAt, s.endsAt, e.startedAt, e.endedAt),
                0,
              ) !==
                e.minutes * 60000
            )
              throw new Error(
                "The premium interval must be fully covered by the selected actual working time, excluding breaks.",
              );
          } else if (
            source.rows.some((r) => r.startedAt < e.endedAt && (r.endedAt || now) > e.startedAt)
          )
            throw new Error(
              "Non-worked time overlaps a recorded shift or break. Resolve the source before approving.",
            );
          if (
            pay.latest.some(
              (a) =>
                a.groupId !== e.groupId &&
                !a.voided &&
                (a.code === "HOLIDAY_WORK_PREMIUM") === (e.code === "HOLIDAY_WORK_PREMIUM") &&
                a.startedAt < e.endedAt &&
                a.endedAt > e.startedAt,
            )
          )
            throw new Error(
              "This time overlaps an approved category or premium. Replace or void the existing entry.",
            );
        }
      }
      const ev = await tx.timePayEvent.create({
        data: {
          practiceId: ctx.practiceId,
          userId: target,
          entryId: e.id,
          kind: d.kind,
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
          createdAt: new Date(now),
        },
      });
      return { id: e.id, snapshot: { event: ev, entry: e } };
    },
    ["APPROVED", "REJECTED"].includes(d.kind),
  );
}
export async function adoptPayCategories(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => adoptPayCategoriesTx(tx, ctx, input));
}
export async function adoptPayCategoriesTx(tx: Tx, ctx: Context, input: unknown) {
  const d = z.strictObject(reviewFields).parse(input);
  return changeTx(
    tx,
    ctx,
    "PAY_SETUP",
    d,
    ctx.userId,
    async (tx, now) => {
      if (await tx.timePayCategory.findFirst({ where: { practiceId: ctx.practiceId } }))
        throw new Error(
          "Pay categories already exist. Review individual category versions instead.",
        );
      const names: Record<string, string> = {
        HOLIDAY: "Holiday time off",
        SICK: "Sick time",
        PTO: "PTO / vacation",
        UNPAID: "Unpaid leave",
        HOLIDAY_WORK_PREMIUM: "Holiday work premium designation",
      };
      let id = "";
      for (const code of payCodes) {
        const c = await tx.timePayCategory.create({
          data: {
            practiceId: ctx.practiceId,
            code,
            version: 1,
            name: names[code],
            payrollCode: code,
            active: true,
            eligibility: "ALL_ACTIVE",
            eligibleUserIds: [],
            reason: d.reason,
            actorId: ctx.userId,
            actorName: ctx.name,
            createdAt: new Date(now),
          },
        });
        id ||= c.id;
      }
      return { id, snapshot: { method: "DEMO_CATEGORIES_ONLY", codes: payCodes } };
    },
    true,
  );
}
