import "../support/environment";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { todayKey } from "../../../src/lib/format";
import type { Context } from "../../../src/lib/auth";
import { financialFixture, entry, allocate, at } from "../../helpers/financial-fixture";
import {
  initializeAccounting,
  previewAccounting,
  postAccounting,
  accountingWorkspace,
} from "../../../src/lib/accounting/service";
const owner = makeClient(process.env.DIRECT_DATABASE_URL),
  review = () => ({
    operationKey: randomUUID(),
    reason: "Synthetic reconciliation browser fixture",
    reviewed: true,
  });
try {
  const practice = await owner.practice.create({
    data: {
      id: "practice-zz-recon-demo-" + randomUUID(),
      name: "Synthetic reconciliation " + randomUUID(),
      address: "Synthetic",
      timezone: "America/Boise",
    },
  });
  for (const [userId, roles] of [
    ["user-doctor", ["ADMIN", "OPTOMETRIST"]],
    ["user-front", ["FRONT_DESK"]],
  ] as const)
    await owner.membership.create({ data: { practiceId: practice.id, userId, roles: [...roles] } });
  const ctx: Context = {
      userId: "user-doctor",
      name: "Synthetic accountant",
      email: "doctor@iris.test",
      practiceId: practice.id,
      practiceName: practice.name,
      address: practice.address,
      timezone: practice.timezone,
      roles: ["ADMIN", "OPTOMETRIST"],
    },
    day = todayKey(ctx.timezone),
    f = await financialFixture(owner, ctx, day);
  await initializeAccounting(ctx, review());
  const charge = await entry(owner, f, at(day, 9), "CHARGE", 10000, {
      invoiceId: f.invoiceId,
      responsibility: "PATIENT",
    }),
    payment = await entry(owner, f, at(day, 10), "PAYMENT", -10000, { method: "CASH" }),
    allocation = await allocate(owner, f, payment.id, 10000, at(day, 11));
  const post = async (id: string) => {
    const input = { sourceKind: "BILLING_OPERATION", sourceId: id },
      p = await previewAccounting(ctx, input);
    return postAccounting(ctx, { ...input, ...review(), previewFingerprint: p.fingerprint });
  };
  const j = await post(charge.operationId);
  await post(allocation.operationId);
  let receiptLineId = "";
  if (process.argv[2] !== "pending") {
    const r = await post(payment.operationId),
      line = await owner.accountingJournalLine.findFirstOrThrow({
        where: { journalId: r.id, debitMinor: { gt: 0n } },
      });
    receiptLineId = line.id;
  }
  const w = await accountingWorkspace(ctx),
    account = w.accounts.find((a) => a.code === "1010")!;
  console.log(
    JSON.stringify({
      practiceId: practice.id,
      practiceName: practice.name,
      day,
      accountId: account.id,
      receiptLineId,
      operationId: payment.operationId,
      journalId: j.id,
      transactionId: "BANK-" + randomUUID(),
    }),
  );
} finally {
  await owner.$disconnect();
}
