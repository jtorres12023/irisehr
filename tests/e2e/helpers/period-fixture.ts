import "../support/environment";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { todayKey } from "../../../src/lib/format";
import { shiftDay } from "../../../src/lib/scheduling/calendar";
import type { Context } from "../../../src/lib/auth";
import { financialFixture, charges, at } from "../../helpers/financial-fixture";
import {
  initializeAccounting,
  previewAccounting,
  postAccounting,
} from "../../../src/lib/accounting/service";
const owner = makeClient(process.env.DIRECT_DATABASE_URL),
  review = () => ({
    operationKey: randomUUID(),
    reason: "Synthetic browser period fixture",
    reviewed: true,
  });
try {
  const p = await owner.practice.create({
    data: {
      id: "practice-zz-period-demo-" + randomUUID(),
      name: "Synthetic period " + randomUUID(),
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
      name: "Synthetic accountant",
      email: "doctor@iris.test",
      practiceId: p.id,
      practiceName: p.name,
      address: p.address,
      timezone: p.timezone,
      roles: ["ADMIN", "OPTOMETRIST"],
    },
    day = shiftDay(todayKey(ctx.timezone), -1),
    f = await financialFixture(owner, ctx, day);
  await initializeAccounting(ctx, review());
  const c = await charges(owner, f, at(day));
  for (const e of [c.p, c.i]) {
    const d = { sourceKind: "BILLING_OPERATION", sourceId: e.operationId },
      preview = await previewAccounting(ctx, d);
    await postAccounting(ctx, { ...d, ...review(), previewFingerprint: preview.fingerprint });
  }
  console.log(JSON.stringify({ practiceId: p.id, practiceName: p.name, day }));
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
