import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { saveInventory, inventoryDetail } from "../src/lib/inventory/service";
import { savePurchasing, purchasingWorkspace } from "../src/lib/inventory/purchasing-service";
import { todayKey } from "../src/lib/format";
import { shiftDay } from "../src/lib/scheduling/calendar";
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const admin: Context = {
    userId: "purchase-admin-" + suffix,
    name: "Synthetic procurement manager",
    email: suffix + "@example.test",
    practiceId: "purchase-" + suffix,
    practiceName: "Synthetic",
    address: "Synthetic",
    timezone: "America/Boise",
    roles: ["ADMIN"],
  },
  front: Context = { ...admin, userId: "purchase-front-" + suffix, roles: ["FRONT_DESK"] },
  other = { ...admin, practiceId: "purchase-other-" + suffix };
const key = () => ({ operationKey: randomUUID(), reason: "Synthetic reviewed purchasing source" });
const supplierInput = (extra = {}) => ({
  kind: "SUPPLIER",
  version: 0,
  code: "SUP-" + randomUUID(),
  name: "Synthetic supplier " + randomUUID(),
  contact: "Private vendor contact",
  email: "vendor@example.test",
  phone: "+12085550123",
  address: "Synthetic supplier address",
  notes: "Private supplier terms",
  active: true,
  ...key(),
  ...extra,
});
let locationId: string, supplierId: string;
async function fixture(opening = true) {
  const fields = {
      sku: "ITEM-" + randomUUID(),
      name: "Synthetic ordered item " + randomUUID(),
      category: "FRAMES",
      stockUnit: "frame",
      manufacturer: "Synthetic",
      model: "Demo",
      variant: "Blue",
      notes: "",
      active: true,
    },
    i = await saveInventory(admin, { kind: "ITEM", version: 0, item: fields, ...key() }),
    s = await saveInventory(admin, {
      kind: "LOCATION",
      itemId: i.itemId,
      itemVersion: 1,
      locationId,
      ...key(),
    });
  if (opening)
    await saveInventory(admin, {
      kind: "OPENING",
      itemId: i.itemId,
      itemVersion: 1,
      stockId: s.id,
      stockVersion: 1,
      quantity: "2",
      effectiveOn: "2020-01-01",
      reviewed: true,
      ...key(),
    });
  return { itemId: i.itemId, stockId: s.id, fields };
}
async function order(f: Awaited<ReturnType<typeof fixture>>, extra = {}) {
  return savePurchasing(admin, {
    kind: "ORDER",
    version: 0,
    reference: "PO-" + randomUUID(),
    supplierId,
    locationId,
    lines: [{ key: randomUUID(), stockId: f.stockId, quantity: "10", unitCost: "12.34" }],
    ...key(),
    ...extra,
  });
}
async function state(orderId: string, action = "ISSUE", extra = {}) {
  const w = await purchasingWorkspace(admin, { order: orderId });
  return savePurchasing(admin, {
    kind: "ORDER_STATE",
    orderId,
    version: w.selected!.version,
    action,
    sourceFingerprint: w.selected!.sourceFingerprint,
    reviewed: true,
    remainderAcknowledged: true,
    ...key(),
    ...extra,
  });
}
async function receive(orderId: string, quantity = "3", extra = {}) {
  const w = await purchasingWorkspace(admin, { order: orderId });
  return savePurchasing(admin, {
    kind: "RECEIVE",
    orderId,
    version: w.selected!.version,
    reference: "SLIP-" + randomUUID(),
    receivedOn: "2020-01-02",
    sourceFingerprint: w.selected!.sourceFingerprint,
    reviewed: true,
    costChangesAcknowledged: false,
    lines: [{ orderLineId: w.selected!.lines[0].id, quantity, unitCost: "12.34" }],
    ...key(),
    ...extra,
  });
}
beforeAll(async () => {
  for (const practiceId of [admin.practiceId, other.practiceId])
    await owner.practice.create({
      data: { id: practiceId, name: "Synthetic purchasing", address: "Synthetic" },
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
  locationId = (
    await owner.location.create({
      data: { practiceId: admin.practiceId, name: "Main", address: "Synthetic" },
    })
  ).id;
  supplierId = (await savePurchasing(admin, supplierInput())).id;
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
it("maintains versioned suppliers, reserved codes and inactive controls", async () => {
  const d = supplierInput(),
    s = await savePurchasing(admin, d);
  expect(await savePurchasing(admin, d)).toEqual(s);
  await savePurchasing(admin, { ...d, id: s.id, version: 1, active: false, ...key() });
  await expect(savePurchasing(admin, { ...d, id: s.id, version: 1, ...key() })).rejects.toThrow(
    "changed",
  );
  await expect(
    savePurchasing(admin, supplierInput({ code: d.code.toLowerCase() })),
  ).rejects.toThrow("reserved");
  const f = await fixture();
  await expect(order(f, { supplierId: s.id })).rejects.toThrow("active supplier");
});
it("keeps drafts separate from stock and activates immutable order terms without a receipt", async () => {
  const f = await fixture(),
    o = await order(f);
  expect((await inventoryDetail(front, f.itemId)).stocks[0]).toMatchObject({
    quantity: 2,
    purchasing: { ordered: 0, received: 0, outstanding: 0 },
  });
  await state(o.id);
  const w = await purchasingWorkspace(admin, { order: o.id });
  expect(w.selected?.state).toBe("OPEN");
  expect(w.selected?.lines[0]).toMatchObject({
    ordered: 10,
    received: 0,
    outstanding: 10,
    unitCostMinor: 1234,
  });
  expect((await inventoryDetail(front, f.itemId)).stocks[0]).toMatchObject({
    quantity: 2,
    purchasing: { ordered: 10, received: 0, outstanding: 10 },
  });
  await expect(order(f, { id: o.id, version: 2 })).rejects.toThrow("cannot be edited");
});
it("posts partial and complete receipts with exact costs and one stock movement per received line", async () => {
  const f = await fixture(),
    o = await order(f);
  await state(o.id);
  await receive(o.id);
  let w = await purchasingWorkspace(admin, { order: o.id });
  expect(w.selected?.state).toBe("OPEN");
  expect(w.receipts[0].totalMinor).toBe(3702);
  expect(w.selected?.lines[0]).toMatchObject({ received: 3, outstanding: 7 });
  expect((await inventoryDetail(front, f.itemId)).stocks[0]).toMatchObject({
    quantity: 5,
    purchasing: { ordered: 10, received: 3, outstanding: 7 },
  });
  await receive(o.id, "7");
  w = await purchasingWorkspace(admin, { order: o.id });
  expect(w.selected?.state).toBe("RECEIVED");
  expect((await inventoryDetail(front, f.itemId)).stocks[0].quantity).toBe(12);
  expect(w.receiptCount).toBe(2);
});
it("deduplicates unchanged receipts and blocks duplicate delivery references across orders for one supplier", async () => {
  const f = await fixture(),
    o = await order(f);
  await state(o.id);
  const w = await purchasingWorkspace(admin, { order: o.id }),
    input = {
      kind: "RECEIVE",
      orderId: o.id,
      version: w.selected!.version,
      sourceFingerprint: w.selected!.sourceFingerprint,
      reference: "PACK-" + randomUUID(),
      receivedOn: "2020-01-02",
      reviewed: true,
      costChangesAcknowledged: false,
      lines: [{ orderLineId: w.selected!.lines[0].id, quantity: "3", unitCost: "12.34" }],
      ...key(),
    },
    r = await savePurchasing(admin, input);
  expect(await savePurchasing(admin, input)).toEqual(r);
  await expect(
    savePurchasing(admin, { ...input, lines: [{ ...input.lines[0], quantity: "4" }] }),
  ).rejects.toThrow("request key");
  await expect(receive(o.id, "3", { reference: input.reference.toLowerCase() })).rejects.toThrow(
    "already recorded",
  );
  expect((await inventoryDetail(front, f.itemId)).stocks[0].quantity).toBe(5);
  const next = await order(f);
  await state(next.id);
  await expect(receive(next.id, "1", { reference: input.reference })).rejects.toThrow(
    "already recorded",
  );
});
it("serializes competing receipts and rejects overreceiving and stale versions", async () => {
  const f = await fixture(),
    o = await order(f);
  await state(o.id);
  const results = await Promise.allSettled([receive(o.id, "7"), receive(o.id, "7")]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  await expect(receive(o.id, "4")).rejects.toThrow("outstanding");
  expect((await inventoryDetail(front, f.itemId)).stocks[0].quantity).toBe(9);
});
it("requires a reviewed opening and protects SKU/unit before the first receipt", async () => {
  const f = await fixture(false),
    o = await order(f);
  await state(o.id);
  await expect(receive(o.id)).rejects.toThrow("opening balance");
  expect((await inventoryDetail(front, f.itemId)).unitLocked).toBe(true);
  await expect(
    saveInventory(admin, {
      kind: "ITEM",
      id: f.itemId,
      version: 1,
      item: { ...f.fields, stockUnit: "pair" },
      ...key(),
    }),
  ).rejects.toThrow("fixed");
  await saveInventory(admin, {
    kind: "OPENING",
    itemId: f.itemId,
    itemVersion: 1,
    stockId: f.stockId,
    stockVersion: 1,
    quantity: "0",
    effectiveOn: "2020-01-01",
    reviewed: true,
    ...key(),
  });
  await receive(o.id);
  expect((await inventoryDetail(front, f.itemId)).stocks[0].quantity).toBe(3);
});
it("requires cost variance acknowledgment and preserves actual versus ordered cost", async () => {
  const f = await fixture(),
    o = await order(f);
  await state(o.id);
  let w = await purchasingWorkspace(admin, { order: o.id });
  const extra = {
    lines: [{ orderLineId: w.selected!.lines[0].id, quantity: "2", unitCost: "13.00" }],
  };
  await expect(receive(o.id, "2", extra)).rejects.toThrow("Acknowledge");
  await receive(o.id, "2", { ...extra, costChangesAcknowledged: true });
  w = await purchasingWorkspace(admin, { order: o.id });
  expect(w.selected!.lines[0].unitCostMinor).toBe(1234);
  expect(w.receipts[0].lines[0].unitCostMinor).toBe(1300);
  expect(w.receipts[0].totalMinor).toBe(2600);
});
it("cancels unreceived orders or closes partial remainders without erasing stock or receipts", async () => {
  const f = await fixture(),
    draft = await order(f);
  await state(draft.id, "CANCEL");
  await expect(state(draft.id)).rejects.toThrow("draft");
  const o = await order(f);
  await state(o.id);
  await receive(o.id);
  await expect(state(o.id, "CANCEL")).rejects.toThrow("close");
  await expect(state(o.id, "CLOSE", { remainderAcknowledged: false })).rejects.toThrow(
    "Acknowledge",
  );
  await state(o.id, "CLOSE");
  const w = await inventoryDetail(front, f.itemId);
  expect(w.stocks[0]).toMatchObject({
    quantity: 5,
    purchasing: { ordered: 10, received: 3, outstanding: 0 },
  });
  await expect(receive(o.id)).rejects.toThrow("open order");
});
it("invalidates reviewed activation/receipt after supplier, catalog or stock changes", async () => {
  const f = await fixture(),
    o = await order(f),
    w = await purchasingWorkspace(admin, { order: o.id });
  await saveInventory(admin, {
    kind: "ITEM",
    id: f.itemId,
    version: 1,
    item: { ...f.fields, name: "Changed source" },
    ...key(),
  });
  await expect(
    state(o.id, "ISSUE", { sourceFingerprint: w.selected!.sourceFingerprint }),
  ).rejects.toThrow("changed");
  await state(o.id);
  const old = await purchasingWorkspace(admin, { order: o.id });
  await saveInventory(admin, {
    kind: "ITEM",
    id: f.itemId,
    version: 2,
    item: { ...f.fields, name: "Changed again" },
    ...key(),
  });
  await expect(
    receive(o.id, "3", { sourceFingerprint: old.selected!.sourceFingerprint }),
  ).rejects.toThrow("changed");
});
it("keeps costs and supplier contact data out of staff inventory projections", async () => {
  const f = await fixture(),
    o = await order(f);
  await state(o.id);
  await receive(o.id);
  await expect(purchasingWorkspace(front)).rejects.toThrow("role");
  await expect(savePurchasing(front, supplierInput())).rejects.toThrow("role");
  const w = await inventoryDetail(front, f.itemId),
    serialized = JSON.stringify(w);
  for (const term of [
    "unitCostMinor",
    "issuedSnapshot",
    "Private vendor contact",
    "Private supplier terms",
    "totalMinor",
  ]) {
    expect(serialized).not.toContain(term);
  }
  expect(w.stocks[0].purchasing.received).toBe(3);
});
it("validates explicit review, received date, scoped stock and safe monetary limits", async () => {
  const f = await fixture();
  await expect(
    order(f, {
      lines: [{ key: randomUUID(), stockId: f.stockId, quantity: "1000000000", unitCost: "12.34" }],
    }),
  ).rejects.toThrow("total limit");
  const o = await order(f);
  await expect(state(o.id, "ISSUE", { reviewed: false })).rejects.toThrow();
  await state(o.id);
  await expect(
    receive(o.id, "1", { receivedOn: shiftDay(todayKey(admin.timezone), 1) }),
  ).rejects.toThrow("future");
  await expect(receive(o.id, "0")).rejects.toThrow();
  await expect(order(f, { locationId: "other-location" })).rejects.toThrow("location");
  await expect(purchasingWorkspace(other, { order: o.id })).rejects.toThrow("unavailable");
});
it("enforces immutable order/receipt history, movement linkage, tenant and portal policies", async () => {
  const f = await fixture(),
    o = await order(f);
  await state(o.id);
  await receive(o.id);
  const w = await purchasingWorkspace(admin, { order: o.id });
  await expect(
    owner.inventoryOrder.update({
      where: { id: o.id },
      data: { reference: "REWRITE", version: 4 },
    }),
  ).rejects.toThrow();
  await expect(
    owner.inventoryOrderLine.updateMany({ where: { orderId: o.id }, data: { quantity: 100 } }),
  ).rejects.toThrow();
  await expect(owner.inventoryReceipt.deleteMany({ where: { orderId: o.id } })).rejects.toThrow();
  await expect(
    owner.inventoryReceiptLine.updateMany({
      where: { receiptId: w.receipts[0].id },
      data: { quantity: 100 },
    }),
  ).rejects.toThrow();
  for (const table of [
    "InventorySupplier",
    "InventoryOrder",
    "InventoryOrderLine",
    "InventoryReceipt",
    "InventoryReceiptLine",
    "PurchasingEvent",
  ]) {
    expect(
      await inPractice(other.practiceId, (tx) =>
        tx.$queryRawUnsafe(`SELECT * FROM "${table}" WHERE "practiceId"='${admin.practiceId}'`),
      ),
    ).toEqual([]);
    expect(
      await inPractice(admin.practiceId, async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
        return tx.$queryRawUnsafe(`SELECT * FROM "${table}"`);
      }),
    ).toEqual([]);
  }
  await expect(
    inPractice(admin.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
      return tx.inventorySupplier.create({
        data: { practiceId: admin.practiceId, code: "PORTAL", name: "Portal", actorName: "Portal" },
      });
    }),
  ).rejects.toThrow();
  const receipt = await owner.inventoryReceipt.findFirstOrThrow({ where: { orderId: o.id } });
  await expect(
    owner.inventoryReceiptLine.create({
      data: {
        practiceId: admin.practiceId,
        receiptId: receipt.id,
        orderLineId: w.selected!.lines[0].id,
        quantity: 1,
        unitCostMinor: 1234,
      },
    }),
  ).rejects.toThrow();
});
it("paginates supplier, order, delivery and purchasing history independently", async () => {
  const f = await fixture(),
    o = await order(f, {
      lines: [{ key: randomUUID(), stockId: f.stockId, quantity: "25", unitCost: "0.00" }],
    });
  await state(o.id);
  for (let n = 0; n < 21; n++)
    await receive(o.id, "1", {
      lines: [
        {
          orderLineId: (await purchasingWorkspace(admin, { order: o.id })).selected!.lines[0].id,
          quantity: "1",
          unitCost: "0.00",
        },
      ],
    });
  for (let n = 0; n < 21; n++)
    await savePurchasing(admin, supplierInput({ name: "Paging suppliers " + n }));
  for (let n = 0; n < 21; n++)
    await order(f, { reference: "PAGING-" + suffix.slice(0, 8) + "-" + n });
  const a = await purchasingWorkspace(admin, {
      order: o.id,
      q: "Paging suppliers",
      orderQ: "PAGING-" + suffix.slice(0, 8),
    }),
    b = await purchasingWorkspace(admin, {
      order: o.id,
      q: "Paging suppliers",
      orderQ: "PAGING-" + suffix.slice(0, 8),
      supplierPage: "2",
      orderPage: "2",
      receiptPage: "2",
      historyPage: "2",
    });
  expect(a.suppliers).toHaveLength(20);
  expect(b.suppliers).toHaveLength(1);
  expect(a.orders).toHaveLength(20);
  expect(b.orders).toHaveLength(1);
  expect(a.receipts).toHaveLength(20);
  expect(b.receipts).toHaveLength(1);
  expect(b.history.length).toBeGreaterThan(0);
});
it("rolls back a multi-line receipt when one stock location lacks its opening, then receives all lines atomically", async () => {
  const a = await fixture(),
    b = await fixture(false),
    o = await order(a, {
      lines: [
        { key: randomUUID(), stockId: a.stockId, quantity: "4", unitCost: "12.34" },
        { key: randomUUID(), stockId: b.stockId, quantity: "4", unitCost: "12.34" },
      ],
    });
  await state(o.id);
  const w = await purchasingWorkspace(admin, { order: o.id }),
    lines = w.selected!.lines.map((l) => ({ orderLineId: l.id, quantity: "1", unitCost: "12.34" }));
  await expect(receive(o.id, "1", { lines })).rejects.toThrow("opening");
  expect((await purchasingWorkspace(admin, { order: o.id })).receiptCount).toBe(0);
  expect((await inventoryDetail(front, a.itemId)).stocks[0].quantity).toBe(2);
  await saveInventory(admin, {
    kind: "OPENING",
    itemId: b.itemId,
    itemVersion: 1,
    stockId: b.stockId,
    stockVersion: 1,
    quantity: "0",
    effectiveOn: "2020-01-01",
    reviewed: true,
    ...key(),
  });
  await receive(o.id, "1", { lines });
  expect((await inventoryDetail(front, a.itemId)).stocks[0].quantity).toBe(3);
  expect((await inventoryDetail(front, b.itemId)).stocks[0].quantity).toBe(1);
});
it("rejects receiving before an opening baseline and receipt lines without a matching movement", async () => {
  const f = await fixture(),
    o = await order(f);
  await state(o.id);
  await expect(receive(o.id, "1", { receivedOn: "2019-12-31" })).rejects.toThrow("precedes");
  const w = await purchasingWorkspace(admin, { order: o.id });
  await expect(
    owner.$transaction(async (tx) => {
      const r = await tx.inventoryReceipt.create({
        data: {
          practiceId: admin.practiceId,
          orderId: o.id,
          supplierId,
          reference: "ORPHAN-" + randomUUID(),
          receivedOn: new Date("2020-01-02T00:00Z"),
          reason: "Synthetic database boundary",
          actorId: admin.userId,
          actorName: admin.name,
          operationKey: randomUUID(),
        },
      });
      await tx.inventoryReceiptLine.create({
        data: {
          practiceId: admin.practiceId,
          receiptId: r.id,
          orderLineId: w.selected!.lines[0].id,
          quantity: 1,
          unitCostMinor: 1234,
        },
      });
    }),
  ).rejects.toThrow();
  expect((await purchasingWorkspace(admin, { order: o.id })).receiptCount).toBe(0);
});
