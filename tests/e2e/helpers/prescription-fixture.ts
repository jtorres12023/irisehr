import "../support/environment";
import "dotenv/config";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { problemFixture } from "../../helpers/problem-fixture";
import { issuePrescription, releasePrescription } from "../../../src/lib/services";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await problemFixture(owner);
  for (const c of [f.doctor, f.technician])
    await owner.user.update({
      where: { id: c.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  const eye = {
    sphere: "-1.00",
    cylinder: "",
    axis: "",
    add: "",
    brand: "",
    baseCurve: "",
    diameter: "",
  };
  const rx = await issuePrescription(f.doctor, {
    patientId: f.patientId,
    kind: "SPECTACLE",
    expiresAt: "2030-01-01",
    medicalReason: "",
    parameters: { OD: eye, OS: eye, notes: "Preserve original instructions" },
  });
  if (process.argv[2] === "released")
    await releasePrescription(f.desk, rx.id, "ACKNOWLEDGED", "Synthetic signed receipt reference");
  console.log(
    JSON.stringify({
      doctor: f.doctor.email,
      technician: f.technician.email,
      patientId: f.patientId,
      rxId: rx.id,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
