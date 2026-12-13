import "../support/environment";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { problemFixture } from "../../helpers/problem-fixture";
import { createAppointment } from "../../../src/lib/services";
import { investigateRevisionTimeTx } from "../../../src/lib/timestamp-evidence";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await problemFixture(owner);
  for (const c of [f.doctor, f.desk])
    await owner.user.update({
      where: { id: c.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  const admin = await owner.user.create({
    data: {
      name: "Timestamp administrator",
      email: randomUUID() + "@iris.test",
      passwordHash: hashPassword(process.env.SEED_PASSWORD!),
    },
  });
  await owner.membership.create({
    data: { practiceId: f.doctor.practiceId, userId: admin.id, roles: ["ADMIN"] },
  });
  const loc = await owner.location.create({
    data: { practiceId: f.doctor.practiceId, name: "Timestamp clinic", address: "Fictional" },
  });
  const first = await createAppointment(f.doctor, {
    patientId: f.patientId,
    providerId: f.doctor.userId,
    locationId: loc.id,
    startsAt: "2092-01-07T16:00:00Z",
    duration: 30,
    reason: "UTC contract browser case",
    confirmed: true,
  });
  const second = await createAppointment(f.doctor, {
    patientId: f.patientId,
    providerId: f.doctor.userId,
    locationId: loc.id,
    startsAt: "2092-01-07T17:00:00Z",
    duration: 30,
    reason: "Investigated provenance browser case",
    confirmed: true,
  });
  const r = await owner.appointmentRevision.findFirstOrThrow({
      where: { appointmentId: second.id },
    }),
    prior = await owner.timestampEvidence.findFirstOrThrow({
      where: { sourceTable: "AppointmentRevision", sourceRecordId: r.id },
      orderBy: { version: "desc" },
    });
  await owner.$transaction((tx) =>
    investigateRevisionTimeTx(
      tx,
      {
        operationKey: randomUUID(),
        practiceId: f.doctor.practiceId,
        revisionId: r.id,
        expectedSourceHash: prior.sourceHash,
        expectedPreviousId: prior.id,
        basisZone: "UTC",
        reason: "Isolated owner consistency investigation for browser validation",
        evidence:
          "The isolated source was created under the explicit UTC contract; this redundant interpretation verifies preserved provenance display without modifying original source records.",
        recordedBy: "Automated isolated browser fixture",
      },
      true,
    ),
  );
  console.log(
    JSON.stringify({
      doctor: f.doctor.email,
      desk: f.desk.email,
      admin: admin.email,
      patient: f.patientId,
      first: first.id,
      second: second.id,
      firstRevision: (
        await owner.appointmentRevision.findFirstOrThrow({ where: { appointmentId: first.id } })
      ).id,
      secondRevision: r.id,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
