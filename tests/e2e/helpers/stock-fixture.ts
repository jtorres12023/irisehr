import "../support/environment";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import type { Context } from "../../../src/lib/auth";
import { saveInventory } from "../../../src/lib/inventory/service";
import { savePurchasing, purchasingWorkspace } from "../../../src/lib/inventory/purchasing-service";
import { todayKey } from "../../../src/lib/format";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
const ctx: Context = {
  userId: "user-doctor",
  name: "Dr. Alex Morgan",
  email: "doctor@iris.test",
  practiceId: "practice-meadow",
  practiceName: "Meadow Vision",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["ADMIN", "OPTOMETRIST"],
};
const key = () => ({ operationKey: randomUUID(), reason: "Synthetic browser stock preparation" });
let annex: string;
async function prepare() {
  annex = (
    await owner.location.create({
      data: {
        practiceId: ctx.practiceId,
        name: "Synthetic stock annex " + Date.now(),
        address: "Synthetic",
      },
    })
  ).id;
}

async function fixture(receive = false) {
  const item = await saveInventory(ctx, {
    kind: "ITEM",
    version: 0,
    item: {
      sku: "OPS-UI-" + randomUUID(),
      name: "Synthetic stock UI " + Date.now(),
      category: "FRAMES",
      stockUnit: "frame",
      manufacturer: "",
      model: "",
      variant: "",
      notes: "",
      active: true,
    },
    ...key(),
  });
  const stocks: string[] = [];
  for (const [locationId, quantity] of [
    ["practice-meadow-main", "10"],
    [annex, "0"],
  ]) {
    const s = await saveInventory(ctx, {
      kind: "LOCATION",
      itemId: item.itemId,
      itemVersion: 1,
      locationId,
      ...key(),
    });
    stocks.push(s.id);
    await saveInventory(ctx, {
      kind: "OPENING",
      itemId: item.itemId,
      itemVersion: 1,
      stockId: s.id,
      stockVersion: 1,
      quantity,
      effectiveOn: "2020-01-01",
      reviewed: true,
      ...key(),
    });
  }
  if (receive) {
    const supplier = await savePurchasing(ctx, {
      kind: "SUPPLIER",
      version: 0,
      code: "UI-" + randomUUID(),
      name: "Synthetic return vendor",
      contact: "",
      email: "",
      phone: "",
      address: "",
      notes: "",
      active: true,
      ...key(),
    });
    const order = await savePurchasing(ctx, {
      kind: "ORDER",
      version: 0,
      reference: "UI-" + randomUUID(),
      supplierId: supplier.id,
      locationId: "practice-meadow-main",
      lines: [{ key: randomUUID(), stockId: stocks[0], quantity: "5", unitCost: "1.00" }],
      ...key(),
    });
    let w = await purchasingWorkspace(ctx, { order: order.id });
    await savePurchasing(ctx, {
      kind: "ORDER_STATE",
      orderId: order.id,
      version: w.selected!.version,
      sourceFingerprint: w.selected!.sourceFingerprint,
      action: "ISSUE",
      reviewed: true,
      remainderAcknowledged: false,
      ...key(),
    });
    w = await purchasingWorkspace(ctx, { order: order.id });
    await savePurchasing(ctx, {
      kind: "RECEIVE",
      orderId: order.id,
      version: w.selected!.version,
      sourceFingerprint: w.selected!.sourceFingerprint,
      reference: "DELIVERY-" + randomUUID(),
      receivedOn: todayKey(ctx.timezone),
      lines: [{ orderLineId: w.selected!.lines[0].id, quantity: "5", unitCost: "1.00" }],
      reviewed: true,
      costChangesAcknowledged: false,
      ...key(),
    });
  }
  return {
    path: `/inventory/${item.itemId}`,
    a: stocks[0],
    b: stocks[1],
    sku: (await owner.inventoryItem.findUniqueOrThrow({ where: { id: item.itemId } })).sku,
  };
}

try {
  await prepare();
  console.log(JSON.stringify(await fixture(process.argv[2] === "receive")));
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
