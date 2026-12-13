import "../support/environment";
import "dotenv/config";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { intakeFixture } from "../../helpers/intake-fixture";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await intakeFixture(owner);
  await owner.membership.updateMany({
    where: { practiceId: f.doctor.practiceId, userId: f.doctor.userId },
    data: { roles: ["ADMIN", "OPTOMETRIST"] },
  });
  for (const c of [f.doctor, f.technician, f.desk])
    await owner.user.update({
      where: { id: c.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  console.log(
    JSON.stringify({
      patientId: f.patientId,
      encounterId: f.encounterId,
      loginId: f.loginId,
      doctor: f.doctor.email,
      technician: f.technician.email,
      desk: f.desk.email,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
