import "../support/environment";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { problemFixture } from "../../helpers/problem-fixture";
import { hashPassword } from "../../../src/lib/password";
import { saveLongitudinalEntry } from "../../../src/lib/longitudinal/service";
import { todayKey } from "../../../src/lib/format";
import { shiftDay, localInstant } from "../../../src/lib/scheduling/calendar";
import { createAppointment, appointmentStatus } from "../../../src/lib/services";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await problemFixture(owner),
    location = await owner.location.create({
      data: {
        practiceId: f.doctor.practiceId,
        name: "Synthetic recall clinic",
        address: "Synthetic",
      },
    });
  for (const ctx of [f.doctor, f.technician, f.desk])
    await owner.user.update({
      where: { id: ctx.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  let day = shiftDay(todayKey(f.doctor.timezone), 3);
  while (new Date(day + "T12:00Z").getUTCDay() !== 1) day = shiftDay(day, 1);
  const plan = await saveLongitudinalEntry(f.doctor, {
    operationKey: randomUUID(),
    patientId: f.patientId,
    recordId: "",
    version: 0,
    kind: "CARE_PLAN",
    sourceEncounterId: "",
    sourceField: "MANUAL",
    sourceFingerprint: "",
    reason: "Synthetic clinical follow-up",
    reviewed: true,
    fields: {
      title: "Private clinical source title",
      description: "Private clinical details must stay out of reception worklists",
      status: "ACTIVE",
      followUpOn: day,
      relatedProblemId: "",
    },
    taskMode: "NONE",
    taskVersion: 0,
    assigneeId: "",
    taskStatus: "OPEN",
    priority: "ROUTINE",
  });
  let originalId = "",
    cancellationId = "";
  if (process.argv[2] === "move") {
    const original = await createAppointment(f.desk, {
        patientId: f.patientId,
        providerId: f.doctor.userId,
        locationId: location.id,
        startsAt: localInstant(shiftDay(day, 7) + "T10:00", f.doctor.timezone).toISOString(),
        duration: 30,
        reason: "Original scheduled appointment",
        confirmed: true,
      }),
      cancelled = await createAppointment(f.desk, {
        patientId: f.patientId,
        providerId: f.doctor.userId,
        locationId: location.id,
        startsAt: localInstant(day + "T09:00", f.doctor.timezone).toISOString(),
        duration: 30,
        reason: "Cancellation opening",
      });
    await appointmentStatus(f.desk, cancelled.id, "CANCELLED", 1);
    originalId = original.id;
    cancellationId = cancelled.id;
  }
  console.log(
    JSON.stringify({
      patientId: f.patientId,
      planId: plan.id,
      day,
      doctor: f.doctor.email,
      desk: f.desk.email,
      technician: f.technician.email,
      originalId,
      cancellationId,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
