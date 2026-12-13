import "../support/environment";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { problemFixture } from "../../helpers/problem-fixture";
import { saveFitting, fittingWorkspace } from "../../../src/lib/contact-lenses/service";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await problemFixture(owner);
  for (const c of [f.doctor, f.technician])
    await owner.user.update({
      where: { id: c.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  let episodeId = "";
  if (process.argv[2] === "seed") {
    const visit = (await fittingWorkspace(f.doctor, f.patientId)).encounters[0],
      base = {
        patientId: f.patientId,
        encounterId: visit.id,
        encounterVersion: visit.version,
        reason: "Synthetic fitting fixture",
        reviewed: true,
      };
    const r = await saveFitting(f.doctor, {
      ...base,
      operationKey: randomUUID(),
      kind: "OPEN",
      title: "Synthetic daily fitting",
      episodeId: "",
      version: 0,
    });
    episodeId = r.episodeId;
    await saveFitting(f.doctor, {
      ...base,
      operationKey: randomUUID(),
      kind: "TRIAL",
      episodeId,
      version: 1,
      trialId: "",
      trialVersion: 0,
      fields: {
        eye: "OD",
        brand: "Synthetic daily",
        sphere: "-1.00",
        cylinder: "",
        axis: "",
        add: "",
        baseCurve: "8.6",
        diameter: "14.2",
        design: "Soft daily",
        wearSchedule: "As reviewed",
        replacementSchedule: "Daily",
        notes: "Synthetic trial instructions",
        state: "ACTIVE",
      },
    });
  }
  console.log(
    JSON.stringify({
      doctor: f.doctor.email,
      technician: f.technician.email,
      patientId: f.patientId,
      encounterId: f.encounterId,
      episodeId,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
