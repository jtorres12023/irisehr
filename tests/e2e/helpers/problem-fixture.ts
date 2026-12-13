import "../support/environment";
import "dotenv/config";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { problemFixture } from "../../helpers/problem-fixture";
import { savePatientProblem } from "../../../src/lib/problems/service";
import { randomUUID } from "node:crypto";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await problemFixture(owner);
  for (const ctx of [f.doctor, f.technician])
    await owner.user.update({
      where: { id: ctx.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  if (process.argv[2] === "seed")
    await savePatientProblem(f.doctor, {
      operationKey: randomUUID(),
      reason: "Synthetic initial persistent problem",
      reviewed: true,
      patientId: f.patientId,
      problemId: "",
      version: 0,
      sourceEncounterId: "",
      sourceField: "MANUAL",
      sourceFingerprint: "",
      reviewEncounterId: "",
      fields: {
        label: "Synthetic dry eye",
        code: "",
        eye: "OU",
        status: "ACTIVE",
        verification: "CONFIRMED",
        onsetOn: "",
        resolvedOn: "",
        notes: "",
      },
    });
  console.log(
    JSON.stringify({
      doctor: f.doctor.email,
      technician: f.technician.email,
      patientId: f.patientId,
      encounterId: f.encounterId,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
