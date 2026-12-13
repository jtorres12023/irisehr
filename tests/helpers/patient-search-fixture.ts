import { randomUUID } from "node:crypto";
import type { PrismaClient, Role } from "@prisma/client";
import type { Context } from "../../src/lib/auth";

export async function patientSearchFixture(owner: PrismaClient) {
  const practice = await owner.practice.create({
    data: { name: "Patient search practice", address: "Fictional", timezone: "America/Boise" },
  });
  const otherPractice = await owner.practice.create({
    data: { name: "Other search practice", address: "Fictional", timezone: "America/Boise" },
  });
  const contexts = {} as Record<"desk" | "tech" | "clock", Context>;
  for (const [key, roles] of [
    ["desk", ["FRONT_DESK"]],
    ["tech", ["TECHNICIAN"]],
    ["clock", []],
  ] as [keyof typeof contexts, Role[]][]) {
    const user = await owner.user.create({
      data: { name: `Search ${key}`, email: randomUUID() + "@iris.test", passwordHash: "unused" },
    });
    await owner.membership.create({ data: { practiceId: practice.id, userId: user.id, roles } });
    contexts[key] = {
      userId: user.id,
      name: user.name,
      email: user.email,
      roles,
      practiceId: practice.id,
      practiceName: practice.name,
      address: practice.address,
      timezone: practice.timezone,
    };
  }
  const create = (
    firstName: string,
    lastName: string,
    mrn: string,
    extra: Record<string, string> = {},
  ) =>
    owner.patient.create({
      data: {
        practiceId: practice.id,
        firstName,
        lastName,
        mrn,
        dateOfBirth: new Date("1992-08-19T00:00:00Z"),
        phone: "",
        ...extra,
      },
    });
  const jordan = await create("Jordan", "Marlowe", "C1B-JORDAN", {
    phone: "+1 (208) 555-0146",
    email: "jordan@example.test",
  });
  const complex = await create("Mary Jane", "O'Neil-Smith", "C1B-MARY");
  const multipart = await create("Ana María", "de la Cruz", "C1B-ANA");
  await create("Jordan", "Archer", "C1B-ARCHER");
  await create("Jamie", "Marlowe", "C1B-JAMIE");
  await create("Taylor", "Othername", "C1B-TAYLOR");
  const literal = await create("Literal", "Percent%_Name", "REF_%");
  const foreign = await owner.patient.create({
    data: {
      practiceId: otherPractice.id,
      firstName: "Jordan",
      lastName: "Marlowe",
      mrn: jordan.mrn,
      dateOfBirth: jordan.dateOfBirth,
      phone: jordan.phone,
    },
  });
  await owner.patient.createMany({
    data: Array.from({ length: 26 }, (_, i) => ({
      practiceId: practice.id,
      firstName: "Same",
      lastName: "Pagination",
      mrn: `C1B-PAGE-${i}`,
      dateOfBirth: new Date("1980-01-02T00:00:00Z"),
    })),
  });
  return {
    ...contexts,
    practice: practice.id,
    otherPractice: otherPractice.id,
    jordan: jordan.id,
    foreignPatient: foreign.id,
    complex: complex.id,
    multipart: multipart.id,
    literal: literal.id,
  };
}
