import "../support/environment";
import "dotenv/config";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { problemFixture } from "../../helpers/problem-fixture";
import { saveLongitudinalEntry } from "../../../src/lib/longitudinal/service";
import { randomUUID } from "node:crypto";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await problemFixture(owner);
  for (const c of [f.doctor, f.technician])
    await owner.user.update({
      where: { id: c.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  if (process.argv[2] === "seed")
    await saveLongitudinalEntry(f.doctor, {
      operationKey: randomUUID(),
      patientId: f.patientId,
      kind: "MEDICATION",
      recordId: "",
      version: 0,
      reason: "Synthetic medication fixture",
      reviewed: true,
      sourceEncounterId: "",
      sourceField: "MANUAL",
      sourceFingerprint: "",
      fields: {
        name: "Synthetic medication",
        strength: "",
        dose: "",
        route: "",
        frequency: "",
        eye: "UNKNOWN",
        status: "ACTIVE",
        verification: "REPORTED",
        reportedBy: "PATIENT",
        startedOn: "",
        stoppedOn: "",
        notes: "",
      },
    });
  console.log(
    JSON.stringify({
      doctor: f.doctor.email,
      technician: f.technician.email,
      technicianId: f.technician.userId,
      patientId: f.patientId,
      encounterId: f.encounterId,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
