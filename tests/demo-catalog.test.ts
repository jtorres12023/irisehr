import { it, expect, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { makeClient } from "../src/lib/client";
import type { Tx } from "../src/lib/db";
import { foundationBundle } from "../src/lib/demo/foundation-plan";
import { validateManifest } from "../src/lib/demo/manifest";
import { validateCatalog, catalogPlan, catalogItem } from "../src/lib/demo/catalog";
import { applyCatalogTx, inspectCatalogTx } from "../scripts/demo/load-catalog";
import { todayKey } from "../src/lib/format";
import { valuationEvidence } from "../src/lib/inventory/valuation-service";
const read = () => JSON.parse(readFileSync("demo/optical-catalog.v1.json", "utf8"));
const c = () => validateCatalog(read());
const base = () =>
  validateManifest(JSON.parse(readFileSync("demo/practice-pack.v1.1.json", "utf8")));
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(() => owner.$disconnect());
it("defines the verified product breadth and whole-pack units", () => {
  const x = c();
  expect(x.items).toHaveLength(180);
  expect(x.items.filter((i) => i.category === "CONTACT_LENSES")).toHaveLength(102);
  expect(x.items.filter((i) => i.parameters.purpose === "TRIAL")).toHaveLength(24);
  expect(x.items.filter((i) => i.category === "FRAMES")).toHaveLength(60);
  expect(
    new Set(x.items.filter((i) => i.category === "FRAMES").map((i) => i.manufacturer + i.model))
      .size,
  ).toBe(30);
  expect(
    new Set(x.items.filter((i) => i.category === "CONTACT_LENSES").map((i) => i.model)).size,
  ).toBe(12);
  expect(x.items.filter((i) => i.retailMinor !== null)).toHaveLength(156);
  for (const i of x.items) expect(catalogItem(x, i).notes).toMatch(/fictional/i);
});
it("rejects duplicate identities, missing evidence and unsupported parameters", () => {
  let x = read();
  x.items.push(x.items[0]);
  expect(() => validateCatalog(x)).toThrow();
  x = read();
  x.items[0].sourceIds = ["unknown"];
  expect(() => validateCatalog(x)).toThrow();
  x = read();
  x.items[0].parameters.baseCurve = 8.1;
  expect(() => validateCatalog(x)).toThrow();
  x = read();
  x.items[0].parameters.lensesPerPack = 30;
  expect(() => validateCatalog(x)).toThrow();
});
it("keeps retail and trials separate and does not invent frame dimensions or money precision", () => {
  let x = read();
  x.items.find((i: any) => i.parameters.purpose === "TRIAL").retailMinor = 0;
  expect(() => validateCatalog(x)).toThrow();
  x = read();
  x.items.find((i: any) => i.category === "FRAMES").parameters.bridgeMm = 18;
  expect(() => validateCatalog(x)).toThrow();
  x = read();
  x.items[0].costMinor = 12.5;
  expect(() => validateCatalog(x)).toThrow();
});
async function fixture(tx: Tx) {
  const m = base();
  m.packId = "unit-foundation-" + randomUUID();
  const b = foundationBundle(m, process.env);
  await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'");
  await tx.demoDataset.create({
    data: {
      id: b.plan.datasetId,
      packId: b.plan.packId,
      packVersion: b.plan.packVersion,
      snapshotId: b.plan.snapshotId,
      mode: b.plan.mode,
      anchorOn: new Date(b.plan.anchorOn),
      timezone: "America/Boise",
      manifestFingerprint: b.plan.manifestFingerprint,
      environmentFingerprint: b.plan.environmentFingerprint,
      manifest: JSON.parse(JSON.stringify(b.manifest)),
    },
  });
  for (const r of b.records.filter(
    (r) =>
      (r.table === "Practice" && r.key === "meadow-vision") ||
      (r.table === "Location" && ["boise", "meridian"].includes(r.key)),
  )) {
    if (r.table === "Practice")
      await tx.practice.create({ data: r.data as Prisma.PracticeUncheckedCreateInput });
    else await tx.location.create({ data: r.data as Prisma.LocationUncheckedCreateInput });
    const [row] = await tx.$queryRawUnsafe<{ hash: string }[]>(
      `SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS hash FROM "${r.table}" t WHERE id=$1`,
      r.data.id,
    );
    await tx.demoOwnedRecord.create({
      data: {
        datasetId: b.plan.datasetId,
        tableName: r.table,
        recordId: String(r.data.id),
        recordKey: { id: String(r.data.id) },
        scenarioKey: r.scenario,
        seedFingerprint: row.hash,
        sourceReferences: [],
      },
    });
  }
  const catalog = c();
  catalog.packId = "unit-catalog-" + randomUUID();
  const items = catalog.items;
  catalog.items = [
    items[0],
    items[1],
    items.find((i) => i.model === "MyDay daily disposable" && i.parameters.purpose === "RETAIL")!,
    items.find((i) => i.model === "Biofinity" && i.parameters.purpose === "RETAIL")!,
    items.find((i) => i.parameters.purpose === "TRIAL")!,
    ...items.filter((i) => i.category === "FRAMES").slice(0, 2),
    ...items.filter((i) => i.category === "SUPPLIES").slice(0, 2),
  ];
  const p = catalogPlan(catalog, b);
  return { b, catalog, p };
}
async function isolated(fn: (tx: Tx, f: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  const rollback = new Error("rollback-test");
  try {
    await owner.$transaction(
      async (tx) => {
        await fn(tx, await fixture(tx));
        throw rollback;
      },
      { timeout: 120000 },
    );
  } catch (error) {
    if (error !== rollback) throw error;
  }
}
it("previews an additive extension without writing catalog or prices", () =>
  isolated(async (tx, { catalog, p }) => {
    const before = await tx.inventoryItem.count();
    const result = await inspectCatalogTx(tx, catalog, p);
    expect(result.blocked).toBe(false);
    expect(result.alreadyLoaded).toBe(false);
    expect(await tx.inventoryItem.count()).toBe(before);
    expect(result.willOverwrite).toBe(false);
  }));
it("loads reconciled ledgers, prices, native history and ownership; replay creates nothing", () =>
  isolated(async (tx, { catalog, p }) => {
    const first = await applyCatalogTx(tx, catalog, p);
    expect(first.claimsCreated).toBeGreaterThan(100);
    const review = await inspectCatalogTx(tx, catalog, p);
    expect(review.blocked).toBe(false);
    expect(review.records.every((r) => r.status === "OWNED_UNCHANGED")).toBe(true);
    const replay = await applyCatalogTx(tx, catalog, p);
    expect(replay.created).toBe(0);
    expect(replay.claimsCreated).toBe(0);
    expect(await tx.inventoryItem.count({ where: { practiceId: p.practiceId } })).toBe(
      catalog.items.length,
    );
    expect(await tx.billingFeeRate.count({ where: { practiceId: p.practiceId } })).toBe(
      catalog.items.filter((i) => i.retailMinor !== null).length,
    );
    expect(await tx.inventoryStock.count({ where: { practiceId: p.practiceId } })).toBe(
      catalog.items.length * 2,
    );
    const ops = await tx.inventoryOperation.findMany({ where: { practiceId: p.practiceId } });
    expect(ops.map((o) => o.kind).sort()).toEqual(["COUNT", "DAMAGE", "RETURN", "TRANSFER"]);
    expect(await tx.billingInvoice.count({ where: { practiceId: p.practiceId } })).toBe(0);
    expect(await tx.opticalReservation.count({ where: { practiceId: p.practiceId } })).toBe(0);
    const moves = await tx.inventoryMovement.findMany({ where: { practiceId: p.practiceId } });
    expect(moves.filter((m) => m.kind === "OPENING").every((m) => m.quantity === 0)).toBe(true);
    const sum = new Map<string, number>();
    for (const m of moves) sum.set(m.stockId, (sum.get(m.stockId) || 0) + m.quantity);
    expect([...sum.values()].every((n) => n >= 0 && Number.isInteger(n))).toBe(true);
    expect(await tx.inventoryLot.count({ where: { practiceId: p.practiceId } })).toBe(2);
    const ctx = {
      userId: p.systemUserId,
      name: "Demo dataset importer",
      email: p.systemEmail,
      practiceId: p.practiceId,
      practiceName: "Meadow Vision",
      address: "",
      timezone: "America/Boise",
      roles: ["ADMIN"] as any,
    };
    const evidence = await valuationEvidence(tx, ctx, "2026-12-01", todayKey("America/Boise"));
    expect(evidence.issues).toEqual([]);
    expect(evidence.totalValueMinor).not.toBeNull();
  }));
it("preserves edited rows and blocks rather than overwriting them", () =>
  isolated(async (tx, { catalog, p }) => {
    await applyCatalogTx(tx, catalog, p);
    const item = await tx.inventoryItem.findFirstOrThrow({ where: { practiceId: p.practiceId } });
    await tx.inventoryItem.update({
      where: { id: item.id },
      data: {
        notes: "Manual review preserved",
        version: { increment: 1 },
        actorName: "Practice manager",
      },
    });
    const preview = await inspectCatalogTx(tx, catalog, p);
    expect(preview.blocked).toBe(true);
    expect(preview.records.some((r) => r.status === "CHANGED_PRESERVE")).toBe(true);
    await expect(applyCatalogTx(tx, catalog, p)).rejects.toThrow();
    expect((await tx.inventoryItem.findUniqueOrThrow({ where: { id: item.id } })).notes).toBe(
      "Manual review preserved",
    );
  }));
it("rejects unowned SKU conflicts and edited foundation dependencies", () =>
  isolated(async (tx, { catalog, p }) => {
    await tx.inventoryItem.create({
      data: {
        practiceId: p.practiceId,
        sku: catalog.items[0].sku,
        name: "Existing manual entry",
        category: "CONTACT_LENSES",
        stockUnit: "box",
        actorName: "Manager",
      },
    });
    expect((await inspectCatalogTx(tx, catalog, p)).blocked).toBe(true);
    await tx.practice.update({ where: { id: p.practiceId }, data: { name: "Edited practice" } });
    expect((await inspectCatalogTx(tx, catalog, p)).blockers).toContain(
      "A required practice/location is missing, edited or unowned.",
    );
  }));
it("fails atomically when a late service constraint rejects the import", () =>
  isolated(async (tx, { catalog, p }) => {
    await tx.$executeRawUnsafe("SAVEPOINT failed_catalog");
    const original = structuredClone(catalog);
    catalog.items.at(-1)!.costMinor = -1;
    await expect(applyCatalogTx(tx, catalog, p)).rejects.toThrow();
    await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT failed_catalog");
    expect(await tx.inventoryItem.count({ where: { practiceId: p.practiceId } })).toBe(0);
    expect(await tx.demoOwnedRecord.count({ where: { datasetId: p.datasetId } })).toBe(0);
    expect(await tx.demoDataset.findUnique({ where: { id: p.datasetId } })).toBeNull();
    expect((await inspectCatalogTx(tx, original, p)).blocked).toBe(false);
  }));
