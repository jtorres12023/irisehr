import "dotenv/config";
import { makeClient } from "../src/lib/client";
import { hashPassword } from "../src/lib/password";
import { saveEncounter, signEncounter } from "../src/lib/services";
import { db } from "../src/lib/db";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import type { Context } from "../src/lib/auth";

if (
  process.env.APP_MODE !== "synthetic" ||
  !process.env.SEED_PASSWORD ||
  process.env.SEED_PASSWORD.length < 12
)
  throw new Error("Seeding requires synthetic mode and SEED_PASSWORD with at least 12 characters.");
const url = new URL(process.env.DIRECT_DATABASE_URL!);
if (!["localhost", "127.0.0.1"].includes(url.hostname))
  throw new Error("The development seed only supports a local database.");
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
const passwordHash = hashPassword(process.env.SEED_PASSWORD);
for (const [id, name, email] of [
  ["user-doctor", "Dr. Alex Morgan", "doctor@iris.test"],
  ["user-tech", "Jamie Lee", "tech@iris.test"],
  ["user-front", "Taylor Reed", "frontdesk@iris.test"],
])
  await owner.user.upsert({ where: { id }, update: {}, create: { id, name, email, passwordHash } });

for (const [id, name, address] of [
  ["practice-meadow", "Meadow Vision", "100 Example Lane, Boise, ID 83702"],
  ["practice-river", "Riverbend Eye Care", "200 Fictional Avenue, Meridian, ID 83642"],
]) {
  await owner.practice.upsert({ where: { id }, update: {}, create: { id, name, address } });
  await owner.location.upsert({
    where: { id: `${id}-main` },
    update: {},
    create: { id: `${id}-main`, practiceId: id, name: "Main office", address },
  });
  await owner.deviceConnection.upsert({
    where: { id: `${id}-simulator` },
    update: {},
    create: {
      id: `${id}-simulator`,
      practiceId: id,
      name: "Iris simulated refractor",
      manufacturer: "Iris",
      model: "Reference simulator v1",
      kind: "SIMULATOR",
    },
  });
  await owner.membership.upsert({
    where: { userId_practiceId: { userId: "user-doctor", practiceId: id } },
    update: {},
    create: { userId: "user-doctor", practiceId: id, roles: ["ADMIN", "OPTOMETRIST"] },
  });
}
for (const [userId, role] of [
  ["user-tech", "TECHNICIAN"],
  ["user-front", "FRONT_DESK"],
] as const)
  await owner.membership.upsert({
    where: { userId_practiceId: { userId, practiceId: "practice-meadow" } },
    update: {},
    create: { userId, practiceId: "practice-meadow", roles: [role] },
  });

const patients = [
  [
    "patient-emma",
    "Emma",
    "Wilson",
    "1988-04-12",
    "(208) 555-0101",
    "Penicillin — rash",
    "Annual comprehensive exam",
  ],
  [
    "patient-james",
    "James",
    "Carter",
    "1972-09-23",
    "(208) 555-0102",
    "No known drug allergies — patient reported",
    "Contact lens follow-up",
  ],
  [
    "patient-sophia",
    "Sophia",
    "Chen",
    "1995-02-17",
    "(208) 555-0103",
    "Unknown — not reviewed",
    "Comprehensive eye exam",
  ],
  [
    "patient-oliver",
    "Oliver",
    "Brooks",
    "1965-11-05",
    "(208) 555-0104",
    "Sulfa — patient reported",
    "Blurred distance vision",
  ],
  [
    "patient-ava",
    "Ava",
    "Patel",
    "2001-06-30",
    "(208) 555-0105",
    "No known drug allergies — patient reported",
    "Contact lens fitting",
  ],
  [
    "patient-lucas",
    "Lucas",
    "Rivera",
    "1980-08-14",
    "(208) 555-0106",
    "Unknown — not reviewed",
    "Annual comprehensive exam",
  ],
  [
    "patient-mia",
    "Mia",
    "Anderson",
    "1990-12-03",
    "(208) 555-0107",
    "No known drug allergies — patient reported",
    "Routine examination",
  ],
];
for (const [i, [id, firstName, lastName, dob, phone, allergies]] of patients.entries())
  await owner.patient.upsert({
    where: { id },
    update: {},
    create: {
      id,
      practiceId: "practice-meadow",
      mrn: `MV-${String(1001 + i)}`,
      firstName,
      lastName,
      dateOfBirth: new Date(dob + "T00:00:00Z"),
      phone,
      email: `${firstName.toLowerCase()}@example.test`,
      allergies,
      medications: "None reported — synthetic history",
      medicalHistory: "Synthetic patient. No significant history reported.",
      ocularHistory: "Previous spectacle wearer. No ocular surgery reported.",
      insurance: "Example Vision Plan — synthetic",
    },
  });
await owner.patient.upsert({
  where: { id: "patient-other-practice" },
  update: {},
  create: {
    id: "patient-other-practice",
    practiceId: "practice-river",
    mrn: "RB-1001",
    firstName: "Noah",
    lastName: "Bennett",
    dateOfBirth: new Date("1984-05-20T00:00:00Z"),
    allergies: "Unknown — not reviewed",
  },
});

const today = formatInTimeZone(new Date(), "America/Boise", "yyyy-MM-dd");
for (const [i, p] of patients.slice(0, 6).entries()) {
  const startsAt = fromZonedTime(
    `${today}T${["08:30", "09:15", "10:00", "10:45", "13:00", "14:00"][i]}:00`,
    "America/Boise",
  );
  await owner.appointment.upsert({
    where: { id: `appointment-${today}-${i}` },
    update: {},
    create: {
      id: `appointment-${today}-${i}`,
      practiceId: "practice-meadow",
      patientId: p[0],
      providerId: "user-doctor",
      locationId: "practice-meadow-main",
      startsAt,
      endsAt: new Date(startsAt.getTime() + 30 * 60000),
      reason: p[6],
      status: i < 2 ? "CHECKED_IN" : "SCHEDULED",
    },
  });
}
const ctx: Context = {
  userId: "user-doctor",
  name: "Dr. Alex Morgan",
  email: "doctor@iris.test",
  practiceId: "practice-meadow",
  practiceName: "Meadow Vision",
  address: "100 Example Lane, Boise, ID 83702",
  timezone: "America/Boise",
  roles: ["ADMIN", "OPTOMETRIST"],
};
if (!(await owner.encounter.findUnique({ where: { id: "encounter-emma-prior" } }))) {
  await owner.encounter.create({
    data: {
      id: "encounter-emma-prior",
      practiceId: ctx.practiceId,
      patientId: "patient-emma",
      providerId: ctx.userId,
      template: "COMPREHENSIVE",
      findings: {},
      createdAt: new Date(Date.now() - 365 * 86400000),
    },
  });
  const version = await saveEncounter(
    ctx,
    "encounter-emma-prior",
    1,
    {
      complaint: "Annual eye exam; mild distance blur with current glasses.",
      history: "No flashes, floaters, pain, or diplopia reported. Synthetic case.",
      vaDistanceOD: "20/25",
      vaDistanceOS: "20/25",
      sphereOD: "-1.25",
      sphereOS: "-1.50",
      cylinderOD: "-0.50",
      cylinderOS: "-0.25",
      axisOD: "180",
      axisOS: "175",
      iopOD: "15",
      iopOS: "16",
      iopMethod: "Goldmann applanation",
      measuredAt: new Date(Date.now() - 365 * 86400000).toISOString(),
      assessment: "Myopia with astigmatism, bilateral. Synthetic demonstration only.",
      plan: "Updated spectacle correction discussed. Routine follow-up in one year; sooner for new symptoms.",
      dilation: "Deferred in this synthetic case.",
      pupilsOD: "Not assessed",
      pupilsOS: "Not assessed",
    },
    "H52.13 — Myopia, bilateral",
    "92014 — clinician selected, synthetic",
  );
  await signEncounter(ctx, "encounter-emma-prior", version);
}
for (const [id, patientId, template] of [
  ["encounter-emma-draft", "patient-emma", "COMPREHENSIVE"],
  ["encounter-james-draft", "patient-james", "CONTACT_LENS"],
])
  await owner.encounter.upsert({
    where: { id },
    update: {},
    create: {
      id,
      practiceId: ctx.practiceId,
      patientId,
      providerId: ctx.userId,
      template,
      findings: {
        complaint: "Annual review — synthetic demonstration.",
        measuredAt: new Date().toISOString(),
      },
    },
  });
console.log(
  "Synthetic fixtures ready. Accounts: doctor@iris.test, tech@iris.test, frontdesk@iris.test. Password is SEED_PASSWORD from your local .env. Existing records were not overwritten.",
);
// Synthetic staff directory defaults; preserve all manager edits on repeat seeding.
for (const practiceId of ["practice-meadow", "practice-river"]) {
  for (const name of [
    "Check-in",
    "Pretesting",
    "Checkout",
    "Optical",
    "Billing",
    "Office management",
    "Optometrist",
  ])
    await owner.staffFunction.upsert({
      where: { practiceId_name: { practiceId, name } },
      update: {},
      create: { practiceId, name, actorName: "Synthetic demo seed" },
    });
  for (const [userId, functionName] of [
    ["user-doctor", "Optometrist"],
    ...(practiceId === "practice-meadow"
      ? [
          ["user-tech", "Pretesting"],
          ["user-front", "Check-in"],
        ]
      : []),
  ]) {
    const member = await owner.membership.findUnique({
      where: { userId_practiceId: { userId, practiceId } },
      include: { user: true },
    });
    const duty = await owner.staffFunction.findUnique({
      where: { practiceId_name: { practiceId, name: functionName } },
    });
    if (member && duty)
      await owner.staffProfile.upsert({
        where: { practiceId_userId: { practiceId, userId } },
        update: {},
        create: {
          practiceId,
          userId,
          displayName: member.user.name,
          functionIds: [duty.id],
          locationIds: [practiceId + "-main"],
          actorName: "Synthetic demo seed",
        },
      });
  }
}
await owner.$disconnect();

await db.$disconnect();
