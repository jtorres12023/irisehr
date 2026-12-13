import "../support/environment";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { hashPassword } from "../../../src/lib/password";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const p = await owner.practice.create({
      data: {
        id: "practice-zz-clock-demo-" + randomUUID(),
        name: "Synthetic time clock " + randomUUID(),
        timezone: "America/Boise",
        address: "Synthetic",
      },
    }),
    locations = [];
  for (const name of ["Main clinic", "Annex clinic"])
    locations.push(
      await owner.location.create({ data: { practiceId: p.id, name, address: "Synthetic" } }),
    );
  const clockOnly = process.argv[2] === "clock-only",
    id = clockOnly ? "clock-only-" + randomUUID() : "user-doctor",
    email = clockOnly ? `${id}@example.test` : "doctor@iris.test";
  if (clockOnly)
    await owner.user.create({
      data: {
        id,
        email,
        name: "Synthetic clock-only employee",
        passwordHash: hashPassword(process.env.SEED_PASSWORD!),
      },
    });
  await owner.membership.create({
    data: { practiceId: p.id, userId: id, roles: clockOnly ? [] : ["ADMIN", "OPTOMETRIST"] },
  });
  await owner.staffProfile.create({
    data: {
      practiceId: p.id,
      userId: id,
      displayName: "Synthetic clock employee",
      functionIds: [],
      locationIds: locations.map((l) => l.id),
      actorName: "Synthetic fixture",
    },
  });
  console.log(
    JSON.stringify({
      practiceId: p.id,
      practiceName: p.name,
      email,
      locationId: locations[0].id,
      secondLocation: locations[1].id,
    }),
  );
} finally {
  await owner.$disconnect();
}
