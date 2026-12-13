import "../support/environment";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { todayKey } from "../../../src/lib/format";
import { financialFixture, entry, at } from "../../helpers/financial-fixture";
import { saveAccountingAccount, accountSnapshot } from "../../../src/lib/accounting/service";
import type { Context } from "../../../src/lib/auth";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  if (process.argv[2] === "rename") {
    const practice = await owner.practice.findUniqueOrThrow({ where: { id: process.argv[3] } });
    const a = await owner.accountingAccount.findFirstOrThrow({
      where: { practiceId: practice.id, code: "4000" },
    });
    const ctx: Context = {
      userId: "user-doctor",
      name: "Synthetic concurrent manager",
      email: "doctor@iris.test",
      practiceId: practice.id,
      practiceName: practice.name,
      timezone: practice.timezone,
      address: practice.address,
      roles: ["ADMIN", "OPTOMETRIST"],
    };
    await saveAccountingAccount(ctx, {
      ...accountSnapshot(a),
      active: a.active,
      name: "Synthetic concurrently renamed revenue",
      operationKey: randomUUID(),
      reviewed: true,
      reason: "Synthetic concurrent account review",
    });
    console.log(JSON.stringify({ changed: true }));
  } else {
    const practice = await owner.practice.create({
      data: {
        id: "practice-zz-account-demo-" + randomUUID(),
        name: "Synthetic accounting " + randomUUID(),
        address: "Synthetic",
        timezone: "America/Boise",
      },
    });
    for (const [userId, roles] of [
      ["user-doctor", ["ADMIN", "OPTOMETRIST"]],
      ["user-front", ["FRONT_DESK"]],
      ["user-tech", ["TECHNICIAN"]],
    ] as const)
      await owner.membership.create({
        data: { practiceId: practice.id, userId, roles: [...roles] },
      });
    const day = todayKey(practice.timezone),
      ctx = {
        practiceId: practice.id,
        userId: "user-doctor",
        name: "Synthetic accountant",
        timezone: practice.timezone,
      };
    const f = await financialFixture(owner, ctx, day),
      e = await entry(owner, f, at(day, 9), "CHARGE", 10000, {
        invoiceId: f.invoiceId,
        responsibility: "PATIENT",
      });
    console.log(
      JSON.stringify({
        practiceId: practice.id,
        practiceName: practice.name,
        operationId: e.operationId,
        entryId: e.id,
        invoiceId: f.invoiceId,
        day,
      }),
    );
  }
} finally {
  await owner.$disconnect();
}
