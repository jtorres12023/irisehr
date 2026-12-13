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
import {
  saveInventoryReporting,
  inventoryReportingWorkspace,
  inventoryCsv,
  csvCell,
} from "../src/lib/inventory/reporting-service";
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
async function fixture(open = "10", destination = "0", unit = "frame") {
  const fields = {
      sku: "OPS-" + randomUUID(),
      name: "Synthetic counted item " + randomUUID(),
      category: "FRAMES",
      stockUnit: unit,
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
async function report(f: Awaited<ReturnType<typeof fixture>>, q: Record<string, string> = {}) {
  return inventoryReportingWorkspace(admin, { stock: f.a, ...q });
}
async function manage(f: Awaited<ReturnType<typeof fixture>>, input: Record<string, unknown>) {
  const w = await report(f);
  return saveInventoryReporting(admin, {
    sourceFingerprint: w.sourceFingerprint,
    reviewed: true,
    ...key(),
    ...input,
  });
}
async function policy(f: Awaited<ReturnType<typeof fixture>>, extra: Record<string, unknown> = {}) {
  return manage(f, {
    kind: "POLICY",
    stockId: f.a,
    version: 0,
    enabled: true,
    minimum: "10",
    target: "20",
    ...extra,
  });
}
async function lot(
  f: Awaited<ReturnType<typeof fixture>>,
  code = "LOT-" + randomUUID(),
  expiresOn = "",
) {
  return manage(f, { kind: "LOT", itemId: f.itemId, code, expiresOn });
}
async function allocate(
  f: Awaited<ReturnType<typeof fixture>>,
  lotId: string,
  quantity: string,
  direction = "ASSIGN",
  stockId = f.a,
) {
  return manage(f, { kind: "ALLOCATE", stockId, lotId, quantity, direction });
}
const csv = (f: Awaited<ReturnType<typeof fixture>>, observed = "8", lotId = "") =>
  `stock_id,sku,unit,location_id,observed,lot_id\n${f.a},${f.fields.sku},frame,${main},${observed},${lotId}\n`;
async function preview(f: Awaited<ReturnType<typeof fixture>>, text = csv(f)) {
  return saveInventoryReporting(admin, { kind: "PREVIEW", operationKey: randomUUID(), csv: text });
}
async function commit(id: string, extra: Record<string, unknown> = {}) {
  return saveInventoryReporting(admin, {
    kind: "COMMIT",
    previewId: id,
    reviewed: true,
    ...key(),
    ...extra,
  });
}
it("keeps unknown stock and disabled policies explicit, and suggests only at or below the minimum", async () => {
  const f = await fixture("10", "unknown");
  let w = await report(f);
  expect(w.selected).toMatchObject({ onHand: 10, suggested: 0, status: "unconfigured" });
  await policy(f);
  w = await report(f);
  expect(w.selected).toMatchObject({ suggested: 10, status: "reorder", position: 10 });
  const unknown = await report(f, { stock: f.b });
  expect(unknown.selected).toMatchObject({ onHand: null, suggested: 0, status: "unknown" });
  await policy(f, { version: 1, enabled: false });
  expect((await report(f)).selected?.suggested).toBe(0);
});
it("includes open purchase orders without counting them as stock and retains original policy revisions", async () => {
  const f = await fixture();
  await policy(f, { minimum: "15", target: "30" });
  const order = await savePurchasing(admin, {
    kind: "ORDER",
    version: 0,
    reference: "R-" + randomUUID(),
    supplierId,
    locationId: main,
    lines: [{ key: randomUUID(), stockId: f.a, quantity: "5", unitCost: "5.00" }],
    ...key(),
  });
  let w = await purchasingWorkspace(admin, { order: order.id });
  await savePurchasing(admin, {
    kind: "ORDER_STATE",
    orderId: order.id,
    version: w.selected!.version,
    sourceFingerprint: w.selected!.sourceFingerprint,
    action: "ISSUE",
    reviewed: true,
    remainderAcknowledged: false,
    ...key(),
  });
  expect((await report(f)).selected).toMatchObject({
    onHand: 10,
    onOrder: 5,
    position: 15,
    suggested: 15,
  });
  await policy(f, { version: 1, minimum: "12", target: "25" });
  expect(
    await owner.inventoryEvent.findMany({ where: { itemId: f.itemId, kind: "POLICY" } }),
  ).toHaveLength(2);
  await expect(policy(f, { version: 1 })).rejects.toThrow("policy changed");
  await expect(policy(f, { version: 2, minimum: "20", target: "19" })).rejects.toThrow("Target");
});
it("creates immutable normalized lots and attributes/release stock without changing physical quantities", async () => {
  const f = await fixture(),
    l = await lot(f, " lot-demo ");
  await allocate(f, l.id, "6");
  let w = await report(f);
  expect(w.selected).toMatchObject({ onHand: 10, unassigned: 4 });
  expect(w.selected!.lots[0]).toMatchObject({ code: "LOT-DEMO", quantity: 6, expiresOn: "" });
  await allocate(f, l.id, "2", "RELEASE");
  w = await report(f);
  expect(w.selected).toMatchObject({ onHand: 10, unassigned: 6 });
  expect(w.historyTotal).toBe(2);
  await expect(lot(f, "LOT-DEMO")).rejects.toThrow("already recorded");
  await expect(
    owner.inventoryLot.update({ where: { id: l.id }, data: { code: "rewrite" } }),
  ).rejects.toThrow();
  await expect(owner.inventoryLotMovement.deleteMany({ where: { lotId: l.id } })).rejects.toThrow();
});
it("rejects lot over-attribution, over-release, unknown openings and cross-item attribution", async () => {
  const f = await fixture("10", "unknown"),
    l = await lot(f);
  await allocate(f, l.id, "7");
  await expect(allocate(f, l.id, "4")).rejects.toThrow("Not enough");
  await expect(allocate(f, l.id, "8", "RELEASE")).rejects.toThrow("Not enough");
  await expect(allocate(f, l.id, "1", "ASSIGN", f.b)).rejects.toThrow("known opening");
  const other = await fixture();
  await expect(allocate(other, l.id, "1")).rejects.toThrow("matching lot");
  expect((await report(f)).selected).toMatchObject({ onHand: 10, unassigned: 3 });
});
it("requires explicit lot consumption and preserves lot quantities through transfers and reversals", async () => {
  const f = await fixture(),
    l = await lot(f);
  await allocate(f, l.id, "8");
  await expect(post(f, { kind: "DAMAGE", quantity: "3" })).rejects.toThrow("selected lot");
  const moved = await post(f, { kind: "TRANSFER", quantity: "5", destinationId: f.b, lotId: l.id });
  expect((await report(f)).selected).toMatchObject({ onHand: 5, unassigned: 2 });
  expect((await report(f, { stock: f.b })).selected!.lots[0].quantity).toBe(5);
  await post(f, { kind: "REVERSAL", originalId: moved.id });
  expect((await report(f)).selected!.lots[0].quantity).toBe(8);
  expect((await report(f, { stock: f.b })).selected!.lots[0].quantity).toBe(0);
  await post(f, { kind: "DAMAGE", quantity: "3", lotId: l.id });
  expect((await report(f)).selected).toMatchObject({ onHand: 7, unassigned: 2 });
  expect((await report(f)).selected!.lots[0].quantity).toBe(5);
});
it("blocks reversal when original attribution was consumed or reattributed", async () => {
  const f = await fixture(),
    l = await lot(f);
  const add = await post(f, {
    kind: "ADJUST",
    quantity: "2",
    direction: "ADD",
    relatedMovementId: "",
  });
  await allocate(f, l.id, "12");
  await expect(post(f, { kind: "REVERSAL", originalId: add.id })).rejects.toThrow("selected lot");
  await allocate(f, l.id, "2", "RELEASE");
  await post(f, { kind: "REVERSAL", originalId: add.id });
  expect((await report(f)).selected?.onHand).toBe(10);
});
it("excludes recorded expired quantities from replenishment while retaining unknown and soon-expiring stock", async () => {
  const f = await fixture(),
    today = todayKey(admin.timezone),
    expired = await lot(f, "EXPIRED", shiftDay(today, -1)),
    soon = await lot(f, "SOON", shiftDay(today, 30)),
    unknown = await lot(f, "UNKNOWN");
  await allocate(f, expired.id, "4");
  await allocate(f, soon.id, "3");
  await allocate(f, unknown.id, "1");
  await policy(f, { minimum: "6", target: "12" });
  const w = await report(f);
  expect(w.selected).toMatchObject({
    onHand: 10,
    expired: 4,
    expiring: 3,
    unassigned: 2,
    position: 6,
    suggested: 6,
  });
  expect((await report(f, { status: "expiry" })).rows.some((r) => r.stockId === f.a)).toBe(true);
});
it("reconciles complete signed ledger periods, including zero counts and unknown historical openings", async () => {
  const f = await fixture();
  await post(f, { kind: "DAMAGE", quantity: "3" });
  await post(f, { kind: "COUNT", observed: "7" });
  const today = todayKey(admin.timezone),
    w = await report(f, { from: today, through: today });
  expect(w.selected).toMatchObject({ before: 10, change: -3, closing: 7, onHand: 7 });
  expect(w.selected!.period.reduce((n, m) => n + m.quantity, 0)).toBe(-3);
  const earlier = await report(f, { from: "2019-01-01", through: "2019-12-31" });
  expect(earlier.rows.find((r) => r.stockId === f.a)?.closing).toBeNull();
  await expect(report(f, { from: shiftDay(today, 1) })).rejects.toThrow("interval");
});
it("previews valid counts without posting and commits an immutable batch once with idempotent retry", async () => {
  const f = await fixture(),
    p = await preview(f);
  expect(await quantity(f)).toBe(10);
  let w = await report(f, { preview: p.id });
  expect(w.preview?.rows[0]).toMatchObject({ book: 10, observed: "8", error: "" });
  const k = randomUUID(),
    c = await commit(p.id, { operationKey: k, reason: "Synthetic count file reviewed" });
  expect(await quantity(f)).toBe(8);
  expect(
    (await commit(p.id, { operationKey: k, reason: "Synthetic count file reviewed" })).id,
  ).toBe(c.id);
  await expect(commit(p.id)).rejects.toThrow("already posted");
  w = await report(f, { preview: p.id });
  expect(w.preview?.committed).toBe(true);
  expect(w.preview?.rows[0].book).toBe(10);
});
it("retains parse, header, unit, scope, missing-count and duplicate-row exceptions without posting any rows", async () => {
  const f = await fixture();
  for (const text of [
    '"broken',
    "bad,header\n1,2",
    csv(f, ""),
    csv(f).replace(",frame,", ",box,"),
    csv(f) + csv(f).split("\n")[1] + "\n",
    csv(f).replace(f.a, "other-practice"),
  ]) {
    const p = await preview(f, text),
      w = await report(f, { preview: p.id });
    expect(w.preview!.rows.some((r) => r.error)).toBe(true);
    await expect(commit(p.id)).rejects.toThrow("exception");
    expect(await quantity(f)).toBe(10);
  }
  const tooMany = csv(f) + Array(200).fill(csv(f).split("\n")[1]).join("\n");
  expect(
    (await report(f, { preview: (await preview(f, tooMany)).id })).preview!.rows[0].error,
  ).toContain("1–200");
});
it("posts multiple stock counts atomically and rejects stale previews after attribution or receiving", async () => {
  const f = await fixture(),
    g = await fixture(),
    text = csv(f) + csv(g, "6").split("\n")[1] + "\n",
    p = await preview(f, text);
  await commit(p.id);
  expect(await quantity(f)).toBe(8);
  expect(await quantity(g)).toBe(6);
  const stale = await preview(f),
    l = await lot(f);
  await allocate(f, l.id, "2");
  await expect(commit(stale.id)).rejects.toThrow("source changed");
  const staleDelivery = await preview(f);
  await delivery(f);
  await expect(commit(staleDelivery.id)).rejects.toThrow("source changed");
  expect(await quantity(f)).toBe(13);
});
it("validates count differences against the explicit lot and mirrors physical lot evidence on CSV commit", async () => {
  const f = await fixture(),
    l = await lot(f);
  await allocate(f, l.id, "8");
  const invalid = await preview(f, csv(f, "5"));
  expect((await report(f, { preview: invalid.id })).preview!.rows[0].error).toContain(
    "lot/unassigned",
  );
  const valid = await preview(f, csv(f, "5", l.id));
  await commit(valid.id);
  expect((await report(f)).selected).toMatchObject({ onHand: 5, unassigned: 2 });
  expect((await report(f)).selected!.lots[0].quantity).toBe(3);
});
it("serializes competing reviewed batches and preserves stale observations", async () => {
  const f = await fixture(),
    a = await preview(f, csv(f, "4")),
    b = await preview(f, csv(f, "3"));
  const results = await Promise.allSettled([commit(a.id), commit(b.id)]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect([3, 4]).toContain(await quantity(f));
  expect((await report(f, { preview: b.id })).preview!.rows[0].observed).toBe("3");
});
it("exports every filtered row with safe CSV text and complete reconciliation instead of only the current page", async () => {
  const f = await fixture(),
    text = await inventoryCsv(admin, { q: f.fields.sku }, "balances");
  expect(text).toContain('"current_on_hand"');
  expect(text).toContain('"10"');
  expect(text).not.toContain("unitCost");
  const template = await inventoryCsv(admin, { q: f.fields.sku }, "counts");
  expect(template).toContain('"observed","lot_id"');
  expect(template).toContain(f.a);
  expect(csvCell('  =SUM(A1)\n"x"')).toBe('"\'  =SUM(A1)\n""x"""');
  expect(csvCell(-3)).toBe('"-3"');
  const special = await fixture("10", "0", "+box");
  const safeTemplate = await inventoryCsv(
    admin,
    { q: special.fields.sku, location: main },
    "counts",
  );
  expect(safeTemplate).toContain('"\'+box"');
  const p = await preview(special, safeTemplate.replace(',"",""\r\n', ',"8",""\r\n'));
  expect((await report(special, { preview: p.id })).preview!.rows[0].error).toBe("");
  await commit(p.id);
  expect(await quantity(special)).toBe(8);

  const lots = await inventoryCsv(front, { q: f.fields.sku }, "lots");
  expect(lots).toContain("expires_on");
  await expect(inventoryCsv(front, {}, "counts")).rejects.toThrow();
  await expect(inventoryCsv(admin, {}, "bad")).rejects.toThrow();
});
it("denies management to readonly staff, inactive membership and other practices while allowing safe reports", async () => {
  const f = await fixture(),
    w = await report(f);
  expect((await inventoryReportingWorkspace(front)).manager).toBe(false);
  await expect(
    saveInventoryReporting(front, { kind: "PREVIEW", operationKey: randomUUID(), csv: csv(f) }),
  ).rejects.toThrow();
  await expect(
    saveInventoryReporting(other, {
      kind: "POLICY",
      stockId: f.a,
      version: 0,
      enabled: true,
      minimum: "0",
      target: "1",
      sourceFingerprint: (await inventoryReportingWorkspace(other)).sourceFingerprint,
      reviewed: true,
      ...key(),
    }),
  ).rejects.toThrow("active stock");
  const p = await preview(f);
  expect((await inventoryReportingWorkspace(other, { preview: p.id })).preview).toBeNull();
  await expect(
    saveInventoryReporting(admin, {
      kind: "POLICY",
      stockId: f.a,
      version: 0,
      enabled: true,
      minimum: "0",
      target: "1",
      sourceFingerprint: w.sourceFingerprint,
      reviewed: false,
      ...key(),
    }),
  ).rejects.toThrow();
});
it("enforces tenant, portal, immutable preview and deferred lot-reconciliation constraints in the database", async () => {
  const f = await fixture(),
    l = await lot(f),
    p = await preview(f);
  await allocate(f, l.id, "8");
  await expect(
    owner.inventoryCountPreview.update({ where: { id: p.id }, data: { rows: [] } }),
  ).rejects.toThrow();
  const hidden = await inPractice(other.practiceId, (tx) =>
    tx.inventoryLot.findMany({ where: { id: l.id } }),
  );
  expect(hidden).toHaveLength(0);
  const portal = await inPractice(admin.practiceId, async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic-portal',true)`;
    return tx.inventoryLotMovement.findMany({ where: { lotId: l.id } });
  });
  expect(portal).toHaveLength(0);
  await expect(
    inPractice(admin.practiceId, (tx) =>
      tx.inventoryLotMovement.create({
        data: {
          practiceId: admin.practiceId,
          itemId: f.itemId,
          stockId: f.a,
          lotId: l.id,
          quantity: 3,
          reason: "Invalid over-allocation",
          actorId: admin.userId,
          actorName: admin.name,
          operationKey: randomUUID(),
          fingerprint: "x",
        },
      }),
    ),
  ).rejects.toThrow(/Lot quantities|Unassigned stock is reserved for optical orders/);
  expect((await report(f)).selected!.unassigned).toBe(2);
});
it("paginates lots and attribution history independently and keeps export totals complete", async () => {
  const f = await fixture("30");
  for (let i = 0; i < 21; i++) {
    const l = await lot(f, "PAGE-" + i);
    await allocate(f, l.id, "1");
  }
  let w = await report(f, { q: f.fields.sku });
  expect(w.lotTotal).toBe(21);
  expect(w.lots).toHaveLength(20);
  expect(w.historyTotal).toBe(21);
  expect(w.history).toHaveLength(20);
  w = await report(f, { q: f.fields.sku, lotPage: "2", historyPage: "2" });
  expect(w.lots).toHaveLength(1);
  expect(w.history).toHaveLength(1);
  expect(w.selected).toMatchObject({ onHand: 30, unassigned: 9 });
  expect(
    (await inventoryCsv(admin, { q: f.fields.sku }, "lots")).trim().split("\r\n"),
  ).toHaveLength(22);
});
it("deduplicates policy/lot/attribution requests, rejects changed keys and retains stale policy drafts", async () => {
  const f = await fixture(),
    source = (await report(f)).sourceFingerprint,
    k = key(),
    input = {
      kind: "POLICY",
      stockId: f.a,
      version: 0,
      enabled: true,
      minimum: "3",
      target: "10",
      reviewed: true,
      sourceFingerprint: source,
      ...k,
    };
  const saved = await saveInventoryReporting(admin, input);
  expect((await saveInventoryReporting(admin, input)).id).toBe(saved.id);
  await expect(saveInventoryReporting(admin, { ...input, target: "11" })).rejects.toThrow(
    "request key",
  );
  await expect(
    saveInventoryReporting(admin, { ...input, operationKey: randomUUID() }),
  ).rejects.toThrow("source changed");
  const l = await lot(f),
    a = {
      kind: "ALLOCATE",
      stockId: f.a,
      lotId: l.id,
      quantity: "2",
      direction: "ASSIGN",
      reviewed: true,
      sourceFingerprint: (await report(f)).sourceFingerprint,
      ...key(),
    };
  await saveInventoryReporting(admin, a);
  await saveInventoryReporting(admin, a);
  expect((await report(f)).selected).toMatchObject({ onHand: 10, unassigned: 8 });
});
it("revalidates membership before posting a preview and rejects practice-timezone source changes", async () => {
  const f = await fixture(),
    p = await preview(f);
  await expect(
    saveInventoryReporting(
      { ...admin, timezone: "Pacific/Kiritimati" },
      { kind: "COMMIT", previewId: p.id, reviewed: true, ...key() },
    ),
  ).rejects.toThrow("source changed");
  await owner.membership.update({
    where: { userId_practiceId: { userId: admin.userId, practiceId: admin.practiceId } },
    data: { active: false },
  });
  try {
    await expect(commit(p.id)).rejects.toThrow("access changed");
  } finally {
    await owner.membership.update({
      where: { userId_practiceId: { userId: admin.userId, practiceId: admin.practiceId } },
      data: { active: true },
    });
  }
  expect(await quantity(f)).toBe(10);
});
it("rolls back physical decrements that bypass service lot checks instead of allowing assigned stock to exceed on-hand", async () => {
  const f = await fixture(),
    l = await lot(f);
  await allocate(f, l.id, "8");
  const original = await post(f, { kind: "DAMAGE", quantity: "1" });
  const op = await owner.inventoryOperation.findUniqueOrThrow({ where: { id: original.id } }),
    move = await owner.inventoryMovement.findFirstOrThrow({ where: { operationId: original.id } }),
    id = randomUUID();
  await expect(
    inPractice(admin.practiceId, async (tx) => {
      await tx.inventoryOperation.create({
        data: {
          ...op,
          id,
          operationKey: randomUUID(),
          quantity: -2,
          snapshot: op.snapshot as Prisma.InputJsonValue,
        },
      });
      await tx.inventoryMovement.create({
        data: {
          ...move,
          id: randomUUID(),
          operationId: id,
          operationKey: randomUUID(),
          quantity: -2,
          itemSnapshot: move.itemSnapshot as Prisma.InputJsonValue,
        },
      });
    }),
  ).rejects.toThrow(/Lot quantities|Unassigned stock is reserved for optical orders/);
  expect((await report(f)).selected).toMatchObject({ onHand: 9, unassigned: 1 });
  expect(await owner.inventoryOperation.findUnique({ where: { id } })).toBeNull();
});
it("retains independently paginated import review history and exports all matching stock beyond one report page", async () => {
  const f = await fixture();
  const before = (await report(f)).importTotal;
  for (let i = 0; i < 21; i++) await preview(f, csv(f, String(i)));
  const w = await report(f),
    next = await report(f, { importPage: "2" });
  expect(w.importTotal).toBe(before + 21);
  expect(w.imports).toHaveLength(20);
  expect(next.imports.length).toBeGreaterThan(0);
  expect(next.imports[0].id).not.toBe(w.imports[0].id);
  const all = await inventoryReportingWorkspace(admin);
  expect(all.total).toBeGreaterThan(20);
  expect(all.rows).toHaveLength(20);
  const exported = await inventoryCsv(admin, {}, "balances");
  expect(exported.trim().split("\r\n")).toHaveLength(all.total + 1);
  expect((await inventoryReportingWorkspace(front)).imports).toHaveLength(0);
});
it("posts the advertised 200-row count limit atomically without truncating the review", async () => {
  const fs = [];
  for (let i = 0; i < 100; i++) fs.push(await fixture("0", "0"));
  const text =
    "stock_id,sku,unit,location_id,observed,lot_id\n" +
    fs
      .flatMap((f) => [
        `${f.a},${f.fields.sku},frame,${main},0,`,
        `${f.b},${f.fields.sku},frame,${second},0,`,
      ])
      .join("\n");
  const p = await preview(fs[0], text);
  expect((await report(fs[0], { preview: p.id })).preview!.rows).toHaveLength(200);
  await commit(p.id);
  const movements = await owner.inventoryOperation.findMany({
    where: { practiceId: admin.practiceId, reference: "CSV-" + p.id.toUpperCase() },
  });
  expect(movements).toHaveLength(200);
  expect(movements.every((m) => m.quantity === 0)).toBe(true);
}, 60000);
