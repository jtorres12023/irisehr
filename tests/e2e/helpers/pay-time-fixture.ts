import "../support/environment";
import "dotenv/config";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import {
  reviewedTimeFixture,
  recordedTimeShift,
  timeReview,
} from "../../helpers/timekeeping-fixture";
import { adoptPayCategories } from "../../../src/lib/time-clock/pay-service";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await reviewedTimeFixture(owner);
  for (const ctx of [f.employee, f.manager])
    await owner.user.update({
      where: { id: ctx.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  await recordedTimeShift(
    owner,
    f.employee,
    f.locationId,
    f.start,
    new Date(+f.start + 4 * 3600000),
  );
  if (process.argv[2] === "setup") await adoptPayCategories(f.manager, timeReview());
  console.log(
    JSON.stringify({
      employee: f.employee.email,
      manager: f.manager.email,
      employeeId: f.employee.userId,
      day: f.day,
      locationId: f.locationId,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
