import "../support/environment";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { problemFixture } from "../../helpers/problem-fixture";
import { saveFitting, fittingWorkspace } from "../../../src/lib/contact-lenses/service";
import { finalizeFitting } from "../../../src/lib/contact-lenses/finalization";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await problemFixture(owner);
  for (const c of [f.doctor, f.technician, f.desk])
    await owner.user.update({
      where: { id: c.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  const visit = (await fittingWorkspace(f.doctor, f.patientId)).encounters[0],
    base = {
      patientId: f.patientId,
      encounterId: visit.id,
      encounterVersion: visit.version,
      reason: "PRIVATE FITTING REASON",
      reviewed: true,
    };
  const r = await saveFitting(f.doctor, {
    ...base,
    episodeId: "",
    version: 0,
    kind: "OPEN",
    title: "Synthetic finalization fitting",
    operationKey: randomUUID(),
  });
  const eye = {
    sphere: "-1.00",
    cylinder: "",
    axis: "",
    add: "",
    brand: "Synthetic daily",
    baseCurve: "8.6",
    diameter: "14.2",
  };
  let version = 1;
  for (const side of ["OD", "OS"])
    await saveFitting(f.doctor, {
      ...base,
      episodeId: r.episodeId,
      version: version++,
      kind: "TRIAL",
      trialId: "",
      trialVersion: 0,
      fields: {
        ...eye,
        eye: side,
        design: "Daily",
        wearSchedule: "Daily",
        replacementSchedule: "Daily",
        notes: "PRIVATE FITTING NOTE",
        state: "ACTIVE",
      },
      operationKey: randomUUID(),
    });
  let episode = (await fittingWorkspace(f.doctor, f.patientId)).episodes.find(
    (e) => e.id === r.episodeId,
  )!;
  const od = episode.trials.find((t) => t.fields.eye === "OD")!,
    os = episode.trials.find((t) => t.fields.eye === "OS")!;
  const follow = await saveFitting(f.doctor, {
    ...base,
    episodeId: r.episodeId,
    version: version++,
    kind: "FOLLOW_UP",
    trialId: od.id,
    trialVersion: 1,
    seenOn: "2026-01-01",
    comfort: "GOOD",
    vision: "20/20",
    fit: "PRIVATE FITTING OBSERVATIONS",
    assessment: "PRIVATE FOLLOW-UP ASSESSMENT",
    outcome: "CONTINUE",
    nextFollowUpOn: "",
    operationKey: randomUUID(),
  });
  episode = (await fittingWorkspace(f.doctor, f.patientId)).episodes.find(
    (e) => e.id === r.episodeId,
  )!;
  let prescriptionId = "";
  if (process.argv[2] === "issued")
    prescriptionId = (
      await finalizeFitting(f.doctor, {
        patientId: f.patientId,
        episodeId: r.episodeId,
        episodeVersion: episode.version,
        basisFingerprint: episode.basisFingerprint,
        operationKey: randomUUID(),
        eyes: {
          OD: { trialId: od.id, trialVersion: 1, followUpId: follow.eventId, noFollowUpReason: "" },
          OS: {
            trialId: os.id,
            trialVersion: 1,
            followUpId: "",
            noFollowUpReason: "PRIVATE NO-FOLLOW-UP REASON",
          },
        },
        final: {
          expiresAt: "2030-01-01",
          medicalReason: "",
          parameters: { OD: eye, OS: eye, notes: "Final patient instructions" },
        },
        reason: "PRIVATE FINALIZATION REASON",
        adjustmentReason: "",
        reviewed: true,
      })
    ).prescriptionId;
  const patient = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  console.log(
    JSON.stringify({
      doctor: f.doctor.email,
      desk: f.desk.email,
      technician: f.technician.email,
      patientId: f.patientId,
      mrn: patient.mrn,
      episodeId: r.episodeId,
      od: od.id,
      os: os.id,
      followupId: follow.eventId,
      prescriptionId,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
