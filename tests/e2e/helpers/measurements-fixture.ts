import "../support/environment";
import "dotenv/config";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { problemFixture } from "../../helpers/problem-fixture";
import { startEncounter, saveEncounter, signEncounter } from "../../../src/lib/services";
import type { Context } from "../../../src/lib/auth";
import type { Findings } from "../../../src/lib/clinical";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  if (process.argv[2] === "change") {
    const e = await owner.encounter.findUniqueOrThrow({ where: { id: process.argv[3] } }),
      p = await owner.practice.findUniqueOrThrow({ where: { id: e.practiceId } }),
      u = await owner.user.findUniqueOrThrow({ where: { id: e.providerId } });
    const ctx: Context = {
      userId: u.id,
      name: u.name,
      email: u.email,
      practiceId: p.id,
      practiceName: p.name,
      address: p.address,
      timezone: p.timezone,
      roles: ["OPTOMETRIST"],
    };
    await saveEncounter(
      ctx,
      e.id,
      e.version,
      { ...(e.findings as Findings), iopOD: "21" },
      e.diagnosis,
      e.procedureCodes,
    );
    console.log(JSON.stringify({ changed: true }));
  } else {
    const f = await problemFixture(owner);
    for (const c of [f.doctor, f.technician, f.desk])
      await owner.user.update({
        where: { id: c.userId },
        data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
      });
    let draftId = "";
    for (const [value, method, measuredAt, signed] of [
      ["14", "Goldmann", "2025-01-02T16:00:00Z", true],
      ["16", "Goldmann", "2026-01-02T16:00:00Z", true],
      ["20", "Tono-Pen", "2026-02-02T16:00:00Z", true],
      ["19", "Goldmann", "2026-03-02T16:00:00Z", false],
    ] as const) {
      const e = await startEncounter(f.doctor, {
          patientId: f.patientId,
          template: "COMPREHENSIVE",
        }),
        v = await saveEncounter(
          f.doctor,
          e.id,
          e.version,
          {
            complaint: "Synthetic review",
            assessment: "Synthetic assessment",
            plan: "Synthetic plan",
            measuredAt,
            iopOD: value,
            iopOS: "Not assessed",
            iopMethod: method,
            vaDistanceOD: "20/25",
            cylinderConvention: "MINUS",
            sphereOD: "−1.25",
            cylinderOD: "-0.50",
            axisOD: "180",
          },
          "",
          "",
        );
      if (signed) await signEncounter(f.doctor, e.id, v);
      else draftId = e.id;
    }
    console.log(
      JSON.stringify({
        doctor: f.doctor.email,
        technician: f.technician.email,
        desk: f.desk.email,
        patientId: f.patientId,
        draftId,
      }),
    );
  }
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
