import "../support/environment";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { hashPassword } from "../../../src/lib/password";
import { patientSearchFixture } from "../../helpers/patient-search-fixture";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await patientSearchFixture(owner);
  for (const ctx of [f.desk, f.tech])
    await owner.user.update({
      where: { id: ctx.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  await owner.membership.create({
    data: { practiceId: f.otherPractice, userId: f.desk.userId, roles: ["FRONT_DESK"] },
  });
  const provider = await owner.user.create({
    data: { name: "Search provider", email: randomUUID() + "@iris.test", passwordHash: "unused" },
  });
  for (const practiceId of [f.practice, f.otherPractice]) {
    await owner.membership.create({
      data: { practiceId, userId: provider.id, roles: ["OPTOMETRIST"] },
    });
    await owner.location.create({
      data: { practiceId, name: "Search clinic", address: "Fictional" },
    });
  }
  console.log(
    JSON.stringify({
      desk: f.desk.email,
      tech: f.tech.email,
      practice: f.practice,
      otherPractice: f.otherPractice,
      jordan: f.jordan,
      foreign: f.foreignPatient,
    }),
  );
} finally {
  await owner.$disconnect();
}
