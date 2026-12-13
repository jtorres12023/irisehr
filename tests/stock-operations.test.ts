import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { saveInventory, inventoryDetail } from "../src/lib/inventory/service";
import { savePurchasing, purchasingWorkspace } from "../src/lib/inventory/purchasing-service";
import {
  saveStockOperation,
  stockOperationsWorkspace,
} from "../src/lib/inventory/operations-service";
import { todayKey } from "../src/lib/format";
import { shiftDay } from "../src/lib/scheduling/calendar";
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const admin: Context = {
    userId: "ops-admin-" + suffix,
    name: "Synthetic stock manager",
    email: suffix + "@example.test",
    practiceId: "ops-" + suffix,
    practiceName: "Synthetic",
    address: "Synthetic",
    timezone: "America/Boise",
    roles: ["ADMIN"],
  },
  front: Context = { ...admin, userId: "ops-front-" + suffix, roles: ["FRONT_DESK"] },
  other = { ...admin, practiceId: "ops-other-" + suffix };
const key = () => ({ operationKey: randomUUID(), reason: "Synthetic reviewed stock operation" });
let main: string, second: string, supplierId: string;
async function fixture(open = "10", destination = "0") {
  const fields = {
      sku: "OPS-" + randomUUID(),
      name: "Synthetic counted item " + randomUUID(),
      category: "FRAMES",
      stockUnit: "frame",
      manufacturer: "Synthetic",
      model: "Demo",
      variant: "Blue",
      notes: "",
      active: true,
    },
    item = await saveInventory(admin, { kind: "ITEM", version: 0, item: fields, ...key() }),
    a = await saveInventory(admin, {
      kind: "LOCATION",
      itemId: item.itemId,
      itemVersion: 1,
      locationId: main,
      ...key(),
    }),
    b = await saveInventory(admin, {
      kind: "LOCATION",
      itemId: item.itemId,
      itemVersion: 1,
      locationId: second,
      ...key(),
    });
  for (const [id, q] of [
    [a.id, open],
    [b.id, destination],
  ])
    if (q !== "unknown")
      await saveInventory(admin, {
        kind: "OPENING",
        itemId: item.itemId,
        itemVersion: 1,
        stockId: id,
        stockVersion: 1,
        quantity: q,
        effectiveOn: "2020-01-01",
        reviewed: true,
        ...key(),
      });
  return { itemId: item.itemId, a: a.id, b: b.id, fields };
}
async function post(
  f: Awaited<ReturnType<typeof fixture>>,
  input: Record<string, unknown>,
  stockId = f.a,
) {
  const w = await stockOperationsWorkspace(admin, f.itemId, { stock: stockId });
  return saveStockOperation(admin, {
    itemId: f.itemId,
    stockId,
    date: w.date,
    sourceFingerprint: w.sourceFingerprint,
    reference: "",
    reviewed: true,
    ...key(),
    ...input,
  });
}
async function quantity(f: Awaited<ReturnType<typeof fixture>>, id = f.a) {
  return (await inventoryDetail(front, f.itemId)).stocks.find((s) => s.id === id)!.quantity;
}
async function delivery(f: Awaited<ReturnType<typeof fixture>>, qty = "5") {
  const o = await savePurchasing(admin, {
      kind: "ORDER",
      version: 0,
      reference: "PO-" + randomUUID(),
      supplierId,
      locationId: main,
      lines: [{ key: randomUUID(), stockId: f.a, quantity: qty, unitCost: "5.00" }],
      ...key(),
    }),
    w = await purchasingWorkspace(admin, { order: o.id });
  await savePurchasing(admin, {
    kind: "ORDER_STATE",
    orderId: o.id,
    version: w.selected!.version,
    sourceFingerprint: w.selected!.sourceFingerprint,
    action: "ISSUE",
    reviewed: true,
    remainderAcknowledged: false,
    ...key(),
  });
  const active = await purchasingWorkspace(admin, { order: o.id });
  await savePurchasing(admin, {
    kind: "RECEIVE",
    orderId: o.id,
    version: active.selected!.version,
    sourceFingerprint: active.selected!.sourceFingerprint,
    reference: "PACK-" + randomUUID(),
    receivedOn: todayKey(admin.timezone),
    lines: [{ orderLineId: active.selected!.lines[0].id, quantity: qty, unitCost: "5.00" }],
    costChangesAcknowledged: false,
    reviewed: true,
    ...key(),
  });
  return {
    orderId: o.id,
    receiptLineId: (await stockOperationsWorkspace(admin, f.itemId)).receipts[0].id,
  };
}
beforeAll(async () => {
  for (const practiceId of [admin.practiceId, other.practiceId])
    await owner.practice.create({
      data: { id: practiceId, name: "Synthetic stock operations", address: "Synthetic" },
    });
  for (const ctx of [admin, front]) {
    await owner.user.create({
      data: {
        id: ctx.userId,
        name: ctx.name,
        email: ctx.userId + "@example.test",
        passwordHash: "unused",
      },
    });
    await owner.membership.create({
      data: { practiceId: ctx.practiceId, userId: ctx.userId, roles: ctx.roles },
    });
  }
  await owner.membership.create({
    data: { practiceId: other.practiceId, userId: admin.userId, roles: admin.roles },
  });
  main = (
    await owner.location.create({
      data: { practiceId: admin.practiceId, name: "Main", address: "Synthetic" },
    })
  ).id;
  second = (
    await owner.location.create({
      data: { practiceId: admin.practiceId, name: "Second", address: "Synthetic" },
    })
  ).id;
  supplierId = (
    await savePurchasing(admin, {
      kind: "SUPPLIER",
      code: "SUP-" + suffix,
      name: "Synthetic supplier",
      contact: "Private contact",
      email: "",
      phone: "",
      address: "",
      notes: "",
      active: true,
      version: 0,
      ...key(),
    })
  ).id;
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
it("records cycle counts as book/observed evidence and signed differences including zero", async () => {
  const f = await fixture();
  await post(f, { kind: "COUNT", observed: "7" });
  expect(await quantity(f)).toBe(7);
  await post(f, { kind: "COUNT", observed: "7" });
  expect(await quantity(f)).toBe(7);
  const w = await stockOperationsWorkspace(admin, f.itemId);
  expect(w.historyCount).toBe(2);
  expect(w.operations[0]).toMatchObject({ bookQuantity: 7, observed: 7, quantity: 0 });
  expect(w.operations[1]).toMatchObject({ bookQuantity: 10, observed: 7, quantity: -3 });
  expect(
    (await owner.inventoryMovement.findFirstOrThrow({ where: { stockId: f.a, kind: "OPENING" } }))
      .quantity,
  ).toBe(10);
});
it("posts linked corrections and damage without rewriting original movements", async () => {
  const f = await fixture(),
    opening = await owner.inventoryMovement.findFirstOrThrow({
      where: { stockId: f.a, kind: "OPENING" },
    });
  await post(f, { kind: "ADJUST", direction: "ADD", quantity: "2", relatedMovementId: opening.id });
  await post(f, { kind: "DAMAGE", quantity: "3" });
  expect(await quantity(f)).toBe(9);
  expect(
    (await owner.inventoryMovement.findUniqueOrThrow({ where: { id: opening.id } })).quantity,
  ).toBe(10);
  await expect(
    post(f, { kind: "ADJUST", direction: "REMOVE", quantity: "10", relatedMovementId: "" }),
  ).rejects.toThrow("Not enough");
});
it("transfers conserve stock and require known destination openings for the same item", async () => {
  const f = await fixture(),
    t = await post(f, { kind: "TRANSFER", destinationId: f.b, quantity: "4" });
  expect(await quantity(f)).toBe(6);
  expect(await quantity(f, f.b)).toBe(4);
  const moves = await owner.inventoryMovement.findMany({ where: { operationId: t.id } });
  expect(moves).toHaveLength(2);
  expect(moves.reduce((n, m) => n + m.quantity, 0)).toBe(0);
  const unknown = await fixture("10", "unknown");
  await expect(
    post(unknown, { kind: "TRANSFER", destinationId: unknown.b, quantity: "2" }),
  ).rejects.toThrow("recorded opening");
  await expect(post(f, { kind: "TRANSFER", destinationId: f.a, quantity: "1" })).rejects.toThrow(
    "different location",
  );
  await expect(
    post(f, { kind: "TRANSFER", destinationId: unknown.b, quantity: "1" }),
  ).rejects.toThrow("different location");
});
it("fully compensates paired transfers once and rejects reversal if destination stock is depleted", async () => {
  const f = await fixture(),
    t = await post(f, { kind: "TRANSFER", destinationId: f.b, quantity: "4" });
  await post(f, { kind: "DAMAGE", quantity: "3" }, f.b);
  await expect(post(f, { kind: "REVERSAL", originalId: t.id })).rejects.toThrow("Not enough");
  await post(f, { kind: "ADJUST", direction: "ADD", quantity: "3", relatedMovementId: "" }, f.b);
  const reversal = await post(f, { kind: "REVERSAL", originalId: t.id });
  expect(await quantity(f)).toBe(10);
  expect(await quantity(f, f.b)).toBe(0);
  await expect(post(f, { kind: "REVERSAL", originalId: t.id })).rejects.toThrow("already reversed");
  await expect(post(f, { kind: "REVERSAL", originalId: reversal.id })).rejects.toThrow(
    "original operation",
  );
  expect(
    (await stockOperationsWorkspace(admin, f.itemId)).operations.find((o) => o.id === t.id)
      ?.reversedBy,
  ).toBe(reversal.id);
});
it("returns link to received deliveries, limit net returns and preserve purchase-order facts", async () => {
  const f = await fixture(),
    d = await delivery(f),
    r = await post(f, {
      kind: "RETURN",
      receiptLineId: d.receiptLineId,
      quantity: "3",
      reference: "RMA-" + randomUUID(),
    });
  expect(await quantity(f)).toBe(12);
  await expect(
    post(f, {
      kind: "RETURN",
      receiptLineId: d.receiptLineId,
      quantity: "3",
      reference: "RMA-" + randomUUID(),
    }),
  ).rejects.toThrow("remaining eligible");
  expect((await purchasingWorkspace(admin, { order: d.orderId })).selected?.lines[0]).toMatchObject(
    { received: 5, outstanding: 0 },
  );
  expect((await inventoryDetail(front, f.itemId)).stocks.find((s) => s.id === f.a)?.returned).toBe(
    3,
  );
  await post(f, { kind: "REVERSAL", originalId: r.id });
  expect((await stockOperationsWorkspace(admin, f.itemId)).receipts[0].eligible).toBe(5);
  await post(f, {
    kind: "RETURN",
    receiptLineId: d.receiptLineId,
    quantity: "5",
    reference: "RMA-" + randomUUID(),
  });
  expect(await quantity(f)).toBe(10);
});
it("permits traced supplier returns from a transferred location without returning more than delivered", async () => {
  const f = await fixture("0"),
    d = await delivery(f);
  await post(f, { kind: "TRANSFER", destinationId: f.b, quantity: "5" });
  await post(
    f,
    {
      kind: "RETURN",
      receiptLineId: d.receiptLineId,
      quantity: "4",
      reference: "RMA-" + randomUUID(),
    },
    f.b,
  );
  expect(await quantity(f, f.b)).toBe(1);
  await expect(
    post(
      f,
      {
        kind: "RETURN",
        receiptLineId: d.receiptLineId,
        quantity: "2",
        reference: "RMA-" + randomUUID(),
      },
      f.a,
    ),
  ).rejects.toThrow("remaining eligible");
});
it("rejects stale counts after receipts and does not overwrite the new ledger quantity", async () => {
  const f = await fixture(),
    w = await stockOperationsWorkspace(admin, f.itemId),
    old = {
      kind: "COUNT",
      itemId: f.itemId,
      stockId: f.a,
      date: w.date,
      sourceFingerprint: w.sourceFingerprint,
      observed: "7",
      reference: "",
      reviewed: true,
      ...key(),
    };
  await delivery(f);
  await expect(saveStockOperation(admin, old)).rejects.toThrow("changed");
  expect(await quantity(f)).toBe(15);
});
it("deduplicates unchanged requests and serializes competing decrements without negative balances", async () => {
  const f = await fixture(),
    w = await stockOperationsWorkspace(admin, f.itemId),
    input = {
      kind: "DAMAGE",
      itemId: f.itemId,
      stockId: f.a,
      date: w.date,
      sourceFingerprint: w.sourceFingerprint,
      quantity: "7",
      reference: "",
      reviewed: true,
      ...key(),
    },
    r = await Promise.allSettled([
      saveStockOperation(admin, input),
      saveStockOperation(admin, { ...input, ...key() }),
    ]);
  expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect(await saveStockOperation(admin, input)).toHaveProperty("id");
  await expect(saveStockOperation(admin, { ...input, quantity: "6" })).rejects.toThrow(
    "request key",
  );
  expect(await quantity(f)).toBe(3);
});
it("prevents duplicate return references across locations and keeps reversed references reserved", async () => {
  const f = await fixture(),
    d = await delivery(f),
    reference = "RMA-" + randomUUID(),
    r = await post(f, { kind: "RETURN", receiptLineId: d.receiptLineId, quantity: "1", reference });
  await post(f, { kind: "REVERSAL", originalId: r.id });
  await expect(
    post(f, {
      kind: "RETURN",
      receiptLineId: d.receiptLineId,
      quantity: "1",
      reference: reference.toLowerCase(),
    }),
  ).rejects.toThrow("already recorded");
});
it("validates scope, current clinic day, units and required review", async () => {
  const f = await fixture(),
    alien = await fixture();
  await expect(post(f, { kind: "COUNT", observed: "7", reviewed: false })).rejects.toThrow();
  await expect(
    post(f, { kind: "COUNT", observed: "7", date: shiftDay(todayKey(admin.timezone), -1) }),
  ).rejects.toThrow("Clinic date");
  await expect(post(f, { kind: "DAMAGE", quantity: "1.5" })).rejects.toThrow();
  await expect(
    post(f, {
      kind: "ADJUST",
      direction: "ADD",
      quantity: "1",
      relatedMovementId: (await inventoryDetail(admin, alien.itemId)).movements[0].id,
    }),
  ).rejects.toThrow("original movement");
  await expect(
    post(f, { kind: "RETURN", receiptLineId: "alien", quantity: "1", reference: "RMA-X" }),
  ).rejects.toThrow("received delivery");
  await expect(stockOperationsWorkspace(other, f.itemId)).rejects.toThrow("unavailable");
});
it("restricts operation management to current administrators and keeps staff ledger quantities readable", async () => {
  const f = await fixture();
  await expect(stockOperationsWorkspace(front, f.itemId)).rejects.toThrow("role");
  const w = await stockOperationsWorkspace(admin, f.itemId);
  await expect(
    saveStockOperation(front, {
      kind: "COUNT",
      itemId: f.itemId,
      stockId: f.a,
      date: w.date,
      sourceFingerprint: w.sourceFingerprint,
      observed: "7",
      reference: "",
      reviewed: true,
      ...key(),
    }),
  ).rejects.toThrow("role");
  await post(f, { kind: "DAMAGE", quantity: "1" });
  expect(await quantity(f)).toBe(9);
  await owner.membership.update({
    where: { userId_practiceId: { userId: admin.userId, practiceId: admin.practiceId } },
    data: { active: false },
  });
  await expect(stockOperationsWorkspace(admin, f.itemId)).rejects.toThrow("access changed");
  await owner.membership.update({
    where: { userId_practiceId: { userId: admin.userId, practiceId: admin.practiceId } },
    data: { active: true },
  });
});
it("keeps unknown openings distinct from zero and blocks inactive item operations", async () => {
  const f = await fixture("unknown");
  await expect(post(f, { kind: "COUNT", observed: "0" })).rejects.toThrow("recorded opening");
  const g = await fixture();
  await saveInventory(admin, {
    kind: "ITEM",
    id: g.itemId,
    version: 1,
    item: { ...g.fields, active: false },
    ...key(),
  });
  await expect(post(g, { kind: "DAMAGE", quantity: "1" })).rejects.toThrow("Reactivate");
});
it("enforces immutable operations, movement evidence, no partial transfer and portal/tenant restrictions", async () => {
  const f = await fixture(),
    t = await post(f, { kind: "TRANSFER", destinationId: f.b, quantity: "2" }),
    op = await owner.inventoryOperation.findUniqueOrThrow({ where: { id: t.id } });
  await expect(
    owner.inventoryOperation.update({ where: { id: t.id }, data: { reason: "Rewrite" } }),
  ).rejects.toThrow();
  await expect(owner.inventoryOperation.delete({ where: { id: t.id } })).rejects.toThrow();
  await expect(
    owner.inventoryMovement.updateMany({ where: { operationId: t.id }, data: { quantity: 0 } }),
  ).rejects.toThrow();
  expect(
    await inPractice(other.practiceId, (tx) =>
      tx.inventoryOperation.findMany({ where: { practiceId: admin.practiceId } }),
    ),
  ).toEqual([]);
  expect(
    await inPractice(admin.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
      return tx.inventoryOperation.findMany();
    }),
  ).toEqual([]);
  await expect(
    owner.$transaction(async (tx) => {
      const o = await tx.inventoryOperation.create({
        data: {
          ...op,
          id: randomUUID(),
          operationKey: randomUUID(),
          reference: null,
          snapshot: op.snapshot as Prisma.InputJsonValue,
        },
      });
      const original = await tx.inventoryMovement.findFirstOrThrow({
        where: { operationId: t.id, kind: "TRANSFER_OUT" },
      });
      await tx.inventoryMovement.create({
        data: {
          ...original,
          id: randomUUID(),
          operationId: o.id,
          operationKey: randomUUID(),
          itemSnapshot: original.itemSnapshot as Prisma.InputJsonValue,
        },
      });
    }),
  ).rejects.toThrow();
  await expect(
    inPractice(admin.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
      return tx.inventoryOperation.create({
        data: {
          ...op,
          id: randomUUID(),
          operationKey: randomUUID(),
          reference: null,
          snapshot: op.snapshot as Prisma.InputJsonValue,
        },
      });
    }),
  ).rejects.toThrow();
});
it("paginates full operation histories and preserves complete balances beyond displayed pages", async () => {
  const f = await fixture();
  for (let n = 0; n < 21; n++) await post(f, { kind: "COUNT", observed: "10" });
  const a = await stockOperationsWorkspace(admin, f.itemId),
    b = await stockOperationsWorkspace(admin, f.itemId, { historyPage: "2" });
  expect(a.historyCount).toBe(21);
  expect(a.operations).toHaveLength(20);
  expect(b.operations).toHaveLength(1);
  expect(a.operations.some((x) => b.operations.some((y) => y.id === x.id))).toBe(false);
  expect(await quantity(f)).toBe(10);
  expect((await inventoryDetail(front, f.itemId)).movementCount).toBe(23);
});
