import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { Context } from "../../src/lib/auth";
import { saveInventory } from "../../src/lib/inventory/service";
import { savePurchasing, purchasingWorkspace } from "../../src/lib/inventory/purchasing-service";
import {
  saveStockOperation,
  stockOperationsWorkspace,
} from "../../src/lib/inventory/operations-service";
import { todayKey } from "../../src/lib/format";
export const reviewedCost = () => ({
  operationKey: randomUUID(),
  reason: "Synthetic reviewed inventory cost evidence",
  reviewed: true,
});
const key = () => ({ operationKey: randomUUID(), reason: "Synthetic inventory fixture" });
export async function costFixture(owner: PrismaClient, ctx: Context, opening = "10") {
  const item = await saveInventory(ctx, {
    kind: "ITEM",
    version: 0,
    item: {
      sku: "COST-" + randomUUID(),
      name: "Synthetic valuation frames",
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
  const locations: string[] = [];
  for (const [name, quantity] of [
    ["Main", opening],
    ["Annex", "0"],
  ]) {
    const l = await owner.location.create({
      data: { practiceId: ctx.practiceId, name, address: "Synthetic" },
    });
    locations.push(l.id);
    const s = await saveInventory(ctx, {
      kind: "LOCATION",
      itemId: item.itemId,
      itemVersion: 1,
      locationId: l.id,
      ...key(),
    });
    stocks.push(s.id);
    await saveInventory(ctx, {
      kind: "OPENING",
      reviewed: true,
      itemId: item.itemId,
      itemVersion: 1,
      stockId: s.id,
      stockVersion: 1,
      quantity,
      effectiveOn: todayKey(ctx.timezone),
      ...key(),
    });
  }
  const supplier = await savePurchasing(ctx, {
    kind: "SUPPLIER",
    version: 0,
    code: "COST-" + randomUUID(),
    name: "Synthetic cost supplier",
    contact: "",
    email: "",
    phone: "",
    address: "",
    notes: "",
    active: true,
    ...key(),
  });
  const op = async (input: Record<string, unknown>, stockId = stocks[0]) => {
    const w = await stockOperationsWorkspace(ctx, item.itemId, { stock: stockId });
    return saveStockOperation(ctx, {
      reviewed: true,
      itemId: item.itemId,
      stockId,
      date: w.date,
      sourceFingerprint: w.sourceFingerprint,
      reference: "",
      ...key(),
      ...input,
    });
  };
  const receive = async (qty = "5", cost = "5.00") => {
    const order = await savePurchasing(ctx, {
      kind: "ORDER",
      version: 0,
      reference: "PO-" + randomUUID(),
      supplierId: supplier.id,
      locationId: locations[0],
      lines: [{ key: randomUUID(), stockId: stocks[0], quantity: qty, unitCost: cost }],
      ...key(),
    });
    let w = await purchasingWorkspace(ctx, { order: order.id });
    await savePurchasing(ctx, {
      kind: "ORDER_STATE",
      reviewed: true,
      orderId: order.id,
      version: w.selected!.version,
      action: "ISSUE",
      sourceFingerprint: w.selected!.sourceFingerprint,
      remainderAcknowledged: true,
      ...key(),
    });
    w = await purchasingWorkspace(ctx, { order: order.id });
    const r = await savePurchasing(ctx, {
      kind: "RECEIVE",
      reviewed: true,
      orderId: order.id,
      version: w.selected!.version,
      sourceFingerprint: w.selected!.sourceFingerprint,
      reference: "PACK-" + randomUUID(),
      receivedOn: todayKey(ctx.timezone),
      lines: [{ orderLineId: w.selected!.lines[0].id, quantity: qty, unitCost: cost }],
      costChangesAcknowledged: false,
      ...key(),
    });
    return {
      id: r.id,
      receiptLineId: (
        await owner.inventoryReceiptLine.findFirstOrThrow({ where: { receiptId: r.id } })
      ).id,
    };
  };
  return { itemId: item.itemId, stocks, op, receive };
}
