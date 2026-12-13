import type { PrismaClient } from "@prisma/client";
import { fromZonedTime } from "date-fns-tz";
import { todayKey } from "../../src/lib/format";
import { shiftDay } from "../../src/lib/scheduling/calendar";
import { saveOvertimePolicy } from "../../src/lib/time-clock/overtime-service";
import {
  createTimeSheet,
  previewTimeSheet,
  changeTimeSheet,
} from "../../src/lib/time-clock/review-service";
import { reviewedTimeFixture, recordedTimeShift, timeReview } from "./timekeeping-fixture";
export async function payrollFixture(
  owner: PrismaClient,
  options: { hours?: number[]; policy?: boolean; approve?: boolean } = {},
) {
  const f = await reviewedTimeFixture(owner),
    today = todayKey(f.employee.timezone),
    weekday = new Date(today + "T00:00:00Z").getUTCDay(),
    from = shiftDay(today, -((weekday + 6) % 7) - 14),
    through = shiftDay(from, 6),
    anchor = +fromZonedTime(from + "T00:00:00", f.employee.timezone);
  if (options.policy !== false)
    await saveOvertimePolicy(f.manager, {
      ...timeReview(),
      userId: f.employee.userId,
      version: 0,
      effectiveAt: new Date(anchor).toISOString(),
      anchorAt: new Date(anchor).toISOString(),
      timezone: f.employee.timezone,
      employerName: "Synthetic employer",
      scopeConfirmed: true,
      locationIds: [f.locationId],
      eligibility: "ELIGIBLE",
      breakTreatment: "UNPAID",
      warningHours: 36,
    });
  for (const [i, h] of (options.hours || [9, 9, 9, 9, 9]).entries())
    if (h)
      await recordedTimeShift(
        owner,
        f.employee,
        f.locationId,
        new Date(anchor + i * 86400000 + 9 * 3600000),
        new Date(anchor + i * 86400000 + (9 + h) * 3600000),
      );
  const sheet = await createTimeSheet(f.employee, {
    ...timeReview(),
    userId: f.employee.userId,
    from,
    through,
  });
  if (options.approve !== false) await approvePayrollSheet(f, sheet.id, 1);
  return { ...f, from, through, anchor, sheetId: sheet.id };
}
export async function approvePayrollSheet(
  f: Pick<Awaited<ReturnType<typeof reviewedTimeFixture>>, "employee" | "manager">,
  id: string,
  startVersion: number,
) {
  for (const [ctx, version, kind] of [
    [f.employee, startVersion, "SUBMIT"],
    [f.manager, startVersion + 1, "APPROVE"],
  ] as const) {
    const p = await previewTimeSheet(ctx, { sheetId: id, version });
    await changeTimeSheet(ctx, {
      ...timeReview(),
      sheetId: id,
      version,
      kind,
      previewFingerprint: p.fingerprint,
    });
  }
}
