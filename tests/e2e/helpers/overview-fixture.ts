import "../support/environment";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { problemFixture } from "../../helpers/problem-fixture";
import { createAppointment, appointmentStatus, startEncounter } from "../../../src/lib/services";
import { todayKey } from "../../../src/lib/format";
import { localInstant } from "../../../src/lib/scheduling/calendar";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await problemFixture(owner);
  for (const c of [f.doctor, f.desk])
    await owner.user.update({
      where: { id: c.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  const other = await owner.user.create({
    data: {
      name: "Second overview clinician",
      email: randomUUID() + "@iris.test",
      passwordHash: "unused",
    },
  });
  await owner.membership.create({
    data: { userId: other.id, practiceId: f.doctor.practiceId, roles: ["OPTOMETRIST"] },
  });
  const clinics = await Promise.all(
    ["North clinic", "South clinic"].map((name) =>
      owner.location.create({
        data: { practiceId: f.doctor.practiceId, name, address: "Fictional" },
      }),
    ),
  );
  const key = todayKey(f.doctor.timezone),
    appointments = [];
  for (const [hour, providerId, locationId] of [
    [9, f.doctor.userId, clinics[0].id],
    [10, other.id, clinics[1].id],
    [11, f.doctor.userId, clinics[0].id],
    [13, other.id, clinics[1].id],
  ] as const) {
    appointments.push(
      await createAppointment(f.doctor, {
        patientId: f.patientId,
        providerId,
        locationId,
        startsAt: localInstant(
          key + `T${String(hour).padStart(2, "0")}:00`,
          f.doctor.timezone,
        ).toISOString(),
        duration: 30,
        reason: "Overview visit",
      }),
    );
  }
  await appointmentStatus(f.desk, appointments[0].id, "CHECKED_IN", appointments[0].version);
  await startEncounter(f.doctor, {
    patientId: f.patientId,
    appointmentId: appointments[1].id,
    template: "COMPREHENSIVE",
  });
  await appointmentStatus(f.desk, appointments[3].id, "CANCELLED", appointments[3].version);
  await startEncounter(f.doctor, { patientId: f.patientId, template: "COMPREHENSIVE" });
  const emptyPractice = await owner.practice.create({
    data: { name: "Empty overview practice", address: "Fictional", timezone: "America/Boise" },
  });
  await owner.membership.create({
    data: { practiceId: emptyPractice.id, userId: f.doctor.userId, roles: ["OPTOMETRIST"] },
  });
  const emptyClinic = await owner.location.create({
    data: { practiceId: emptyPractice.id, name: "Empty clinic", address: "Fictional" },
  });
  console.log(
    JSON.stringify({
      doctor: f.doctor.email,
      practice: f.doctor.practiceId,
      emptyPractice: emptyPractice.id,
      emptyClinic: emptyClinic.id,
      desk: f.desk.email,
      provider: f.doctor.userId,
      otherProvider: other.id,
      clinic: clinics[0].id,
      otherClinic: clinics[1].id,
      scheduled: appointments[2].id,
      checked: appointments[0].id,
      patient: f.patientId,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
