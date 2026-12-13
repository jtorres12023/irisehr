import "../support/environment";
import "dotenv/config";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { intakeFixture } from "../../helpers/intake-fixture";
import { submitIntake } from "../../../src/lib/intake/service";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await intakeFixture(owner);
  for (const c of [f.doctor, f.technician, f.desk])
    await owner.user.update({
      where: { id: c.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  const historyId = process.argv[2] ? (await submitIntake(f.portal, f.history)).id : "",
    p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  console.log(
    JSON.stringify({
      patientId: f.patientId,
      mrn: p.mrn,
      appointmentId: f.appointmentId,
      loginId: f.loginId,
      doctor: f.doctor.email,
      technician: f.technician.email,
      desk: f.desk.email,
      historyId,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
