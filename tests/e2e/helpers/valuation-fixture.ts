import "../support/environment";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import type { Context } from "../../../src/lib/auth";
import { costFixture } from "../../helpers/valuation-fixture";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const p = await owner.practice.create({
    data: {
      id: "practice-zz-valuation-demo-" + randomUUID(),
      name: "Synthetic valuation " + randomUUID(),
      address: "Synthetic",
      timezone: "America/Boise",
    },
  });
  for (const [userId, roles] of [
    ["user-doctor", ["ADMIN", "OPTOMETRIST"]],
    ["user-front", ["FRONT_DESK"]],
  ] as const)
    await owner.membership.create({ data: { practiceId: p.id, userId, roles: [...roles] } });
  const ctx: Context = {
      userId: "user-doctor",
      name: "Synthetic cost manager",
      email: "doctor@iris.test",
      practiceId: p.id,
      practiceName: p.name,
      address: p.address,
      timezone: p.timezone,
      roles: ["ADMIN", "OPTOMETRIST"],
    },
    f = await costFixture(owner, ctx);
  console.log(
    JSON.stringify({
      practiceId: p.id,
      practiceName: p.name,
      itemId: f.itemId,
      stockId: f.stocks[0],
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
