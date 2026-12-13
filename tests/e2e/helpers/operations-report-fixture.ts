import "../support/environment";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { localInstant } from "../../../src/lib/scheduling/calendar";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const practice = await owner.practice.create({
    data: {
      id: "practice-zz-ops-demo-" + randomUUID(),
      name: "Synthetic operational reports " + randomUUID(),
      address: "Synthetic",
      timezone: "America/Boise",
    },
  });
  for (const [userId, roles] of [
    ["user-doctor", ["ADMIN", "OPTOMETRIST"]],
    ["user-front", ["FRONT_DESK"]],
    ["user-tech", ["TECHNICIAN"]],
  ] as const) {
    await owner.membership.create({ data: { practiceId: practice.id, userId, roles: [...roles] } });
  }
  const location = await owner.location.create({
    data: { practiceId: practice.id, name: "Synthetic report location", address: "Synthetic" },
  });
  const day = "2026-06-15",
    at = (time: string) => localInstant(day + "T" + time, practice.timezone);
  const patient = await owner.patient.create({
    data: {
      practiceId: practice.id,
      mrn: randomUUID(),
      firstName: "Synthetic",
      lastName: "Operations report",
      dateOfBirth: new Date("1990-01-01"),
    },
  });
  await owner.scheduleHours.create({
    data: {
      practiceId: practice.id,
      providerId: "user-doctor",
      locationId: location.id,
      windows: [{ day: 1, start: "09:00", end: "17:00" }],
    },
  });
  await owner.appointment.create({
    data: {
      practiceId: practice.id,
      patientId: patient.id,
      providerId: "user-doctor",
      locationId: location.id,
      startsAt: at("09:00"),
      endsAt: at("10:00"),
      reason: "Synthetic utilization fixture",
    },
  });
  const missing = await owner.location.create({
    data: {
      practiceId: practice.id,
      name: "Synthetic missing configuration",
      address: "Synthetic",
    },
  });
  console.log(
    JSON.stringify({
      practiceId: practice.id,
      practiceName: practice.name,
      locationId: location.id,
      missingId: missing.id,
      day,
    }),
  );
} finally {
  await owner.$disconnect();
}
