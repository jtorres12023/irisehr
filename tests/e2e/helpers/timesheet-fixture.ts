import "../support/environment";
import "dotenv/config";
import { makeClient } from "../../../src/lib/client";
import { hashPassword } from "../../../src/lib/password";
import { reviewedTimeFixture, recordedTimeShift } from "../../helpers/timekeeping-fixture";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await reviewedTimeFixture(owner);
  for (const ctx of [f.employee, f.manager, f.admin])
    await owner.user.update({
      where: { id: ctx.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  const session = await recordedTimeShift(
    owner,
    f.employee,
    f.locationId,
    f.start,
    process.argv[2] === "closed" ? f.end : undefined,
  );
  console.log(
    JSON.stringify({
      employee: f.employee.email,
      manager: f.manager.email,
      employeeId: f.employee.userId,
      managerId: f.manager.userId,
      day: f.day,
      sessionId: session.id,
      locationId: f.locationId,
    }),
  );
} finally {
  await owner.$disconnect();
}
