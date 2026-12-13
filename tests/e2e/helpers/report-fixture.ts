import "../support/environment";
import "dotenv/config";
import { makeClient } from "../../../src/lib/client";
import { randomUUID } from "node:crypto";
import { todayKey } from "../../../src/lib/format";
import { clinicWindow } from "../../../src/lib/reporting/contract";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  if (process.argv[2] === "move") {
    const appt = await owner.appointment.findUniqueOrThrow({ where: { id: process.argv[3] } });
    await owner.appointment.update({
      where: { id: appt.id },
      data: {
        startsAt: new Date(+appt.startsAt + 86400000),
        endsAt: new Date(+appt.endsAt + 86400000),
        status: "CANCELLED",
        version: appt.version + 1,
      },
    });
    console.log(JSON.stringify({ moved: true }));
  } else {
    const day = todayKey("America/Boise"),
      window = clinicWindow(day, day, "America/Boise"),
      location = await owner.location.create({
        data: {
          practiceId: "practice-meadow",
          name: "Synthetic report scope " + randomUUID(),
          address: "Synthetic",
        },
      }),
      patient = await owner.patient.create({
        data: {
          practiceId: "practice-meadow",
          mrn: "REP-" + randomUUID(),
          firstName: "Synthetic",
          lastName: "Report fixture",
          dateOfBirth: new Date("1990-01-01"),
        },
      }),
      ids: string[] = [];
    for (let i = 0; i < 21; i++) {
      const startsAt = new Date(+new Date(window.start) + 3600000 + i * 60000),
        a = await owner.appointment.create({
          data: {
            practiceId: "practice-meadow",
            patientId: patient.id,
            locationId: location.id,
            providerId: "user-doctor",
            startsAt,
            endsAt: new Date(+startsAt + 30000),
            reason: "Synthetic report boundary fixture",
          },
        });
      ids.push(a.id);
    }
    await owner.encounter.create({
      data: {
        practiceId: "practice-meadow",
        patientId: patient.id,
        appointmentId: ids[0],
        providerId: "user-doctor",
        template: "COMPREHENSIVE",
        findings: {},
        createdAt: new Date(+new Date(window.start) + 3600000),
      },
    });
    console.log(
      JSON.stringify({
        day,
        locationId: location.id,
        locationName: location.name,
        appointmentId: ids[0],
      }),
    );
  }
} finally {
  await owner.$disconnect();
}
