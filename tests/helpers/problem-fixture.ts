import { randomUUID } from "node:crypto";
import type { PrismaClient, Role } from "@prisma/client";
import type { Context } from "../../src/lib/auth";
import {
  createPatient,
  startEncounter,
  saveEncounter,
  signEncounter,
} from "../../src/lib/services";
export async function problemFixture(owner: PrismaClient) {
  const p = await owner.practice.create({
      data: { name: "Synthetic problem practice", address: "Synthetic", timezone: "America/Boise" },
    }),
    users = {} as Record<"doctor" | "technician" | "desk", Context>;
  for (const [key, roles] of [
    ["doctor", ["OPTOMETRIST"]],
    ["technician", ["TECHNICIAN"]],
    ["desk", ["FRONT_DESK"]],
  ] as [keyof typeof users, Role[]][]) {
    const u = await owner.user.create({
      data: {
        email: randomUUID() + "@example.test",
        name: "Synthetic " + key,
        passwordHash: "unused",
      },
    });
    await owner.membership.create({ data: { practiceId: p.id, userId: u.id, roles } });
    users[key] = {
      userId: u.id,
      name: u.name,
      email: u.email,
      roles,
      practiceId: p.id,
      practiceName: p.name,
      address: p.address,
      timezone: p.timezone,
    };
  }
  const patient = await createPatient(users.doctor, {
    firstName: "Synthetic",
    lastName: "Problems",
    dateOfBirth: "1990-01-02",
    phone: "",
    email: "",
    guardian: "",
    insurance: "",
    allergies: "Unknown",
    medications: "Not reviewed",
    medicalHistory: "Legacy history preserved",
    ocularHistory: "Legacy ocular history",
  });
  const encounter = await startEncounter(users.doctor, {
      patientId: patient.id,
      template: "COMPREHENSIVE",
    }),
    v = await saveEncounter(
      users.doctor,
      encounter.id,
      encounter.version,
      {
        complaint: "Synthetic visit",
        assessment: "Synthetic bilateral dry eye assessment",
        plan: "Synthetic documented plan",
        measuredAt: new Date().toISOString(),
      },
      "Synthetic dry eye diagnosis",
      "",
    );
  await signEncounter(users.doctor, encounter.id, v);
  return { ...users, patientId: patient.id, encounterId: encounter.id };
}
