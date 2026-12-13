import { it, expect, beforeAll, afterAll } from "vitest";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { saveInventory, inventoryWorkspace, inventoryDetail } from "../src/lib/inventory/service";
import { parseQuantity } from "../src/lib/inventory/contract";
import { todayKey } from "../src/lib/format";
import { shiftDay } from "../src/lib/scheduling/calendar";
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const admin: Context = {
  userId: "inv-admin-" + suffix,
  name: "Synthetic inventory manager",
  email: suffix + "@example.test",
  practiceId: "inv-" + suffix,
  practiceName: "Synthetic inventory",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["ADMIN"],
};
const tech: Context = { ...admin, userId: "inv-tech-" + suffix, roles: ["TECHNICIAN"] },
  front: Context = { ...admin, userId: "inv-front-" + suffix, roles: ["FRONT_DESK"] },
  doctor: Context = { ...admin, userId: "inv-doctor-" + suffix, roles: ["OPTOMETRIST"] },
  other = { ...admin, practiceId: "inv-other-" + suffix };
let locationId: string, otherLocation: string;
const key = () => ({ operationKey: randomUUID(), reason: "Synthetic reviewed inventory source" });
const fields = (extra = {}) => ({
  sku: "sku-" + randomUUID(),
  name: "Synthetic stock " + randomUUID(),
  category: "FRAMES",
  stockUnit: "frame",
  manufacturer: "Synthetic maker",
  model: "Demo model",
  variant: "Blue / 52-18",
  notes: "Synthetic catalog note",
  active: true,
  ...extra,
});
async function item(extra = {}) {
  const data = fields(extra),
    r = await saveInventory(admin, { kind: "ITEM", version: 0, item: data, ...key() });
  return { id: r.itemId, data };
}
async function stock(itemId: string, location = locationId, itemVersion = 1) {
  return saveInventory(admin, {
    kind: "LOCATION",
    itemId,
    itemVersion,
    locationId: location,
    ...key(),
  });
}
function opening(itemId: string, stockId: string, extra = {}) {
  return {
    kind: "OPENING",
    itemId,
    itemVersion: 1,
    stockId,
    stockVersion: 1,
    quantity: "12",
    effectiveOn: "2020-01-01",
    reviewed: true,
    ...key(),
    ...extra,
  };
}
beforeAll(async () => {
  for (const practiceId of [admin.practiceId, other.practiceId])
    await owner.practice.create({
      data: { id: practiceId, name: "Synthetic inventory", address: "Synthetic" },
    });
  for (const ctx of [admin, tech, front, doctor]) {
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
  otherLocation = (
    await owner.location.create({
      data: { practiceId: other.practiceId, name: "Other", address: "Synthetic" },
    })
  ).id;
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
it("creates normalized SKUs, categories, variants and explicit units without phantom stock", async () => {
  const i = await item({ sku: "  demo/frame-01  " }),
    w = await inventoryDetail(tech, i.id);
  expect(w.item.sku).toBe("DEMO/FRAME-01");
  expect(w.item.stockUnit).toBe("frame");
  expect(w.stocks).toEqual([]);
  expect(w.movementCount).toBe(0);
  expect(w.eventCount).toBe(1);
  expect(w.manager).toBe(false);
  for (const category of ["CONTACT_LENSES", "SUPPLIES", "OTHER"])
    await item({
      category,
      stockUnit: category === "CONTACT_LENSES" ? "box of 6 lenses" : "bottle",
    });
});
it("distinguishes unknown location stock from explicit zero and positive ledger quantities", async () => {
  const i = await item(),
    s = await stock(i.id);
  let w = await inventoryDetail(front, i.id);
  expect(w.stocks[0].quantity).toBeNull();
  expect(w.stocks[0].movementCount).toBe(0);
  await saveInventory(admin, opening(i.id, s.id, { quantity: "0" }));
  w = await inventoryDetail(front, i.id);
  expect(w.stocks[0].quantity).toBe(0);
  expect(w.stocks[0].movementCount).toBe(1);
  expect(w.unitLocked).toBe(true);
  expect(w.movements[0]).toMatchObject({
    quantity: 0,
    actorName: admin.name,
    effectiveOn: "2020-01-01",
  });
  const list = await inventoryWorkspace(front, { q: i.data.name });
  expect(list.items[0]).toMatchObject({ quantity: 0, unknownCount: 0 });
});
it("records whole multipack stock units without converting to individual lenses", async () => {
  const i = await item({ category: "CONTACT_LENSES", stockUnit: "box of 6 lenses" }),
    s = await stock(i.id);
  await saveInventory(admin, opening(i.id, s.id, { quantity: "3" }));
  const w = await inventoryDetail(tech, i.id);
  expect(w.stocks[0].quantity).toBe(3);
  expect(w.movements[0].stockUnit).toBe("box of 6 lenses");
  for (const value of ["-1", "1.5", "1e3", "", "01", "1,000", "1000000001"])
    expect(() => parseQuantity(value)).toThrow();
  expect(parseQuantity("1000000000")).toBe(1000000000);
});
it("deduplicates exact retries and rejects changed operation keys for all mutations", async () => {
  const input = { kind: "ITEM", version: 0, item: fields(), ...key() },
    a = await saveInventory(admin, input);
  expect(await saveInventory(admin, input)).toEqual(a);
  await expect(
    saveInventory(admin, { ...input, item: { ...input.item, name: "Changed" } }),
  ).rejects.toThrow("request key");
  const loc = { kind: "LOCATION", itemId: a.itemId, itemVersion: 1, locationId, ...key() },
    s = await saveInventory(admin, loc);
  expect(await saveInventory(admin, loc)).toEqual(s);
  const op = opening(a.itemId, s.id),
    r = await saveInventory(admin, op);
  expect(await saveInventory(admin, op)).toEqual(r);
  expect((await inventoryDetail(admin, a.itemId)).movementCount).toBe(1);
  await expect(saveInventory(admin, { ...op, quantity: "13" })).rejects.toThrow("request key");
});
it("rejects duplicate SKU variants including inactive records and conflicting case", async () => {
  const sku = "Reserved-" + randomUUID(),
    i = await item({ sku });
  await expect(item({ sku: sku.toUpperCase() })).rejects.toThrow("already");
  await saveInventory(admin, {
    kind: "ITEM",
    id: i.id,
    version: 1,
    item: { ...i.data, active: false },
    ...key(),
  });
  await expect(item({ sku: sku.toLowerCase() })).rejects.toThrow("inactive");
});
it("serializes duplicate stock setup and competing opening balances without double posting", async () => {
  const i = await item(),
    setups = await Promise.allSettled([stock(i.id), stock(i.id)]);
  expect(setups.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const s = (await inventoryDetail(admin, i.id)).stocks[0],
    results = await Promise.allSettled([
      saveInventory(admin, opening(i.id, s.id, { quantity: "10" })),
      saveInventory(admin, opening(i.id, s.id, { quantity: "15" })),
    ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const w = await inventoryDetail(admin, i.id);
  expect(w.movementCount).toBe(1);
  expect([10, 15]).toContain(w.stocks[0].quantity);
});
it("rejects stale catalog and source versions without overwriting changes", async () => {
  const i = await item(),
    s = await stock(i.id);
  await saveInventory(admin, {
    kind: "ITEM",
    id: i.id,
    version: 1,
    item: { ...i.data, name: "Reviewed item" },
    ...key(),
  });
  await expect(
    saveInventory(admin, { kind: "ITEM", id: i.id, version: 1, item: i.data, ...key() }),
  ).rejects.toThrow("changed");
  await expect(saveInventory(admin, opening(i.id, s.id))).rejects.toThrow("Catalog item changed");
  expect((await inventoryDetail(admin, i.id)).movementCount).toBe(0);
  await saveInventory(admin, opening(i.id, s.id, { itemVersion: 2 }));
  await expect(saveInventory(admin, opening(i.id, s.id, { itemVersion: 2 }))).rejects.toThrow(
    "Stock record changed",
  );
});
it("locks SKU and stock unit after any movement, including zero, while preserving descriptive history", async () => {
  const i = await item(),
    s = await stock(i.id);
  await saveInventory(admin, opening(i.id, s.id, { quantity: "0" }));
  for (const change of [{ sku: "OTHER-" + randomUUID() }, { stockUnit: "pair" }])
    await expect(
      saveInventory(admin, {
        kind: "ITEM",
        id: i.id,
        version: 1,
        item: { ...i.data, ...change },
        ...key(),
      }),
    ).rejects.toThrow("fixed");
  await saveInventory(admin, {
    kind: "ITEM",
    id: i.id,
    version: 1,
    item: { ...i.data, name: "Corrected display name" },
    ...key(),
  });
  const w = await inventoryDetail(admin, i.id);
  expect(w.item.name).toBe("Corrected display name");
  expect(w.movements[0].name).toBe(i.data.name);
  expect(w.movements[0].sku).toBe(i.data.sku.toUpperCase());
  expect(w.events[0].changes.some((c) => c.label === "Item name")).toBe(true);
  await expect(
    owner.inventoryItem.update({ where: { id: i.id }, data: { stockUnit: "pair", version: 3 } }),
  ).rejects.toThrow();
});
it("keeps inactive stock visible and rejects new stock postings until explicit reactivation", async () => {
  const i = await item(),
    s = await stock(i.id);
  await saveInventory(admin, opening(i.id, s.id));
  await saveInventory(admin, {
    kind: "ITEM",
    id: i.id,
    version: 1,
    item: { ...i.data, active: false },
    ...key(),
  });
  expect((await inventoryWorkspace(front, { q: i.data.name })).count).toBe(0);
  expect(
    (await inventoryWorkspace(front, { q: i.data.name, inactive: "yes" })).items[0].quantity,
  ).toBe(12);
  expect((await inventoryDetail(tech, i.id)).movements).toHaveLength(1);
  await expect(stock(i.id, locationId, 2)).rejects.toThrow("Reactivate");
});
it("checks explicit review, local effective date and source location before posting", async () => {
  const i = await item(),
    s = await stock(i.id);
  await expect(saveInventory(admin, opening(i.id, s.id, { reviewed: false }))).rejects.toThrow();
  await expect(
    saveInventory(
      admin,
      opening(i.id, s.id, { effectiveOn: shiftDay(todayKey(admin.timezone), 1) }),
    ),
  ).rejects.toThrow("future");
  await expect(stock(i.id, otherLocation)).rejects.toThrow("practice");
  const alien = await saveInventory(other, { kind: "ITEM", version: 0, item: fields(), ...key() });
  await expect(saveInventory(other, opening(alien.itemId, s.id))).rejects.toThrow("unavailable");
});
it("allows stock read access while restricting catalog and opening writes to administrators", async () => {
  const i = await item();
  for (const ctx of [tech, front, doctor]) {
    expect((await inventoryDetail(ctx, i.id)).manager).toBe(false);
    await expect(
      saveInventory(ctx, { kind: "ITEM", version: 0, item: fields(), ...key() }),
    ).rejects.toThrow("role");
  }
  await owner.membership.update({
    where: { userId_practiceId: { userId: tech.userId, practiceId: tech.practiceId } },
    data: { active: false },
  });
  await expect(inventoryWorkspace(tech)).rejects.toThrow("access changed");
  await owner.membership.update({
    where: { userId_practiceId: { userId: tech.userId, practiceId: tech.practiceId } },
    data: { active: true },
  });
});
it("isolates practice and portal reads and writes and keeps immutable movements/events", async () => {
  const i = await item(),
    s = await stock(i.id);
  await saveInventory(admin, opening(i.id, s.id));
  for (const table of ["InventoryItem", "InventoryStock", "InventoryMovement", "InventoryEvent"]) {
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
  await expect(inventoryDetail(other, i.id)).rejects.toThrow("unavailable");
  await expect(
    owner.inventoryMovement.updateMany({ where: { itemId: i.id }, data: { quantity: 100 } }),
  ).rejects.toThrow();
  await expect(owner.inventoryMovement.deleteMany({ where: { itemId: i.id } })).rejects.toThrow();
  await expect(
    owner.inventoryEvent.updateMany({ where: { itemId: i.id }, data: { reason: "Rewrite" } }),
  ).rejects.toThrow();
  await expect(
    owner.inventoryStock.update({
      where: { id: s.id },
      data: { version: 3, locationId: otherLocation },
    }),
  ).rejects.toThrow();
  await expect(owner.inventoryItem.delete({ where: { id: i.id } })).rejects.toThrow();
  await expect(
    inPractice(admin.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
      return tx.inventoryItem.create({
        data: {
          practiceId: admin.practiceId,
          sku: "PORTAL",
          name: "Portal item",
          stockUnit: "each",
          category: "OTHER",
          actorName: "Portal",
        },
      });
    }),
  ).rejects.toThrow();
});
it("rejects direct movement unit/source mismatches and a second opening at the database boundary", async () => {
  const i = await item(),
    s = await stock(i.id);
  await saveInventory(admin, opening(i.id, s.id));
  const original = await owner.inventoryMovement.findFirstOrThrow({ where: { stockId: s.id } });
  await expect(
    owner.inventoryMovement.create({
      data: {
        ...original,
        itemSnapshot: original.itemSnapshot as Prisma.InputJsonValue,
        id: randomUUID(),
        operationKey: randomUUID(),
        stockUnit: "wrong unit",
      },
    }),
  ).rejects.toThrow();
  await expect(
    owner.inventoryMovement.create({
      data: {
        ...original,
        itemSnapshot: original.itemSnapshot as Prisma.InputJsonValue,
        id: randomUUID(),
        operationKey: randomUUID(),
      },
    }),
  ).rejects.toThrow();
});
it("paginates complete locations, ledger, history and catalog independently and sums all recorded locations", async () => {
  const i = await item({ name: "Synthetic paged inventory" });
  for (let n = 0; n < 21; n++) {
    const l = await owner.location.create({
        data: { practiceId: admin.practiceId, name: "Stock location " + n, address: "Synthetic" },
      }),
      s = await stock(i.id, l.id);
    await saveInventory(admin, opening(i.id, s.id, { quantity: "1" }));
  }
  const a = await inventoryDetail(admin, i.id),
    b = await inventoryDetail(admin, i.id, { stockPage: "2", movementPage: "2", historyPage: "2" });
  expect(a.stockCount).toBe(21);
  expect(a.stocks).toHaveLength(20);
  expect(b.stocks).toHaveLength(1);
  expect(a.movementCount).toBe(21);
  expect(b.movements).toHaveLength(1);
  expect(a.eventCount).toBe(43);
  expect(b.events).toHaveLength(20);
  expect(a.movements.some((m) => b.movements.some((n) => n.id === m.id))).toBe(false);
  const catalog = await inventoryWorkspace(front, { q: "Synthetic paged inventory" });
  expect(catalog.items[0].quantity).toBe(21);
  for (let n = 0; n < 21; n++) await item({ name: "Paging catalog " + n });
  const first = await inventoryWorkspace(front, { q: "Paging catalog" }),
    second = await inventoryWorkspace(front, { q: "Paging catalog", page: "2" });
  expect(first.count).toBe(21);
  expect(first.items).toHaveLength(20);
  expect(second.items).toHaveLength(1);
  expect(second.items.some((i) => first.items.some((j) => j.id === i.id))).toBe(false);
});
it("filters SKU/category/location and does not sum unknown balances into a false total", async () => {
  const i = await item({ category: "CONTACT_LENSES", stockUnit: "box of 6 lenses" }),
    s = await stock(i.id),
    location = await owner.location.create({
      data: { practiceId: admin.practiceId, name: "Uncounted", address: "Synthetic" },
    });
  await stock(i.id, location.id);
  await saveInventory(admin, opening(i.id, s.id, { quantity: "3" }));
  const w = await inventoryWorkspace(front, {
    q: i.data.sku.toLowerCase(),
    category: "CONTACT_LENSES",
  });
  expect(w.items[0]).toMatchObject({ quantity: 3, unknownCount: 1, locationCount: 2 });
  expect(
    (await inventoryWorkspace(front, { q: i.data.sku, location: location.id })).items[0],
  ).toMatchObject({ quantity: null, unknownCount: 1 });
});
