import "../support/environment";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { scenario, entry, at } from "../../helpers/financial-fixture";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  if (process.argv[2] === "cleanup") {
    const r = await owner.membership.updateMany({
      where: { userId: "user-doctor", practiceId: { startsWith: "financial-demo-" } },
      data: { active: false },
    });
    console.log(JSON.stringify({ deactivated: r.count }));
  } else if (process.argv[2] === "later") {
    const invoice = await owner.billingInvoice.findUniqueOrThrow({
      where: { id: process.argv[3] },
    });
    await entry(
      owner,
      {
        ctx: {
          practiceId: invoice.practiceId,
          userId: "user-doctor",
          name: "Dr. Alex Morgan",
          timezone: "America/Boise",
        },
        day: "2026-06-15",
        patientId: invoice.patientId,
        invoiceId: invoice.id,
        patientLine: randomUUID(),
        insuranceLine: randomUUID(),
      },
      at("2026-06-16"),
      "PAYMENT",
      -1000,
      { method: "CASH" },
    );
    console.log(JSON.stringify({ recorded: true }));
  } else {
    const practice = await owner.practice.create({
      data: {
        id: "practice-zz-financial-demo-" + randomUUID(),
        name: "Synthetic financial reports " + Date.now(),
        address: "Synthetic",
        timezone: "America/Boise",
      },
    });
    await owner.membership.create({
      data: { userId: "user-doctor", practiceId: practice.id, roles: ["ADMIN", "OPTOMETRIST"] },
    });
    const f = await scenario(owner, {
      practiceId: practice.id,
      userId: "user-doctor",
      name: "Dr. Alex Morgan",
      timezone: practice.timezone,
    });
    console.log(
      JSON.stringify({
        practiceId: practice.id,
        practiceName: practice.name,
        invoiceId: f.invoiceId,
        patientId: f.patientId,
        day: f.day,
      }),
    );
  }
} finally {
  await owner.$disconnect();
}
