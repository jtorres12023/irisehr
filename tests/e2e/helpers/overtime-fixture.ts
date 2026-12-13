import "../support/environment";
import "dotenv/config";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { WEEK_MS, HOUR_MS, weekStart } from "../../../src/lib/time-clock/overtime-contract";
import { createTimeSheet } from "../../../src/lib/time-clock/review-service";
import {
  reviewedTimeFixture,
  recordedTimeShift,
  timeReview,
} from "../../helpers/timekeeping-fixture";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await reviewedTimeFixture(owner);
  for (const ctx of [f.employee, f.manager])
    await owner.user.update({
      where: { id: ctx.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  const anchor = weekStart(Date.now(), Date.parse("1970-01-05T00:00:00Z")) - 2 * WEEK_MS;
  for (let i = 0; i < 5; i++)
    await recordedTimeShift(
      owner,
      f.employee,
      f.locationId,
      new Date(anchor + i * 24 * HOUR_MS + 9 * HOUR_MS),
      new Date(anchor + i * 24 * HOUR_MS + 18 * HOUR_MS),
    );
  // The fifth clinic date still starts after 36 earlier hours, despite its one-day sheet.
  const day = new Date(anchor + 4 * 24 * HOUR_MS).toISOString().slice(0, 10);
  const s = await createTimeSheet(f.employee, {
    ...timeReview(),
    userId: f.employee.userId,
    from: day,
    through: day,
  });
  console.log(
    JSON.stringify({
      employee: f.employee.email,
      manager: f.manager.email,
      employeeId: f.employee.userId,
      anchor: new Date(anchor).toISOString(),
      sheetId: s.id,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
