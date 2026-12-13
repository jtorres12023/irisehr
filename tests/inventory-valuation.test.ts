import { shiftDay } from "../src/lib/scheduling/calendar";
import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { parse } from "csv-parse/sync";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { todayKey } from "../src/lib/format";
import {
  replayValuation,
  type CostMovement,
  type CostStock,
} from "../src/lib/inventory/valuation-engine";
import {
  adoptCostPolicy,
  previewValuation,
  saveCostBasis,
  captureValuation,
  valuationCsv,
  valuationWorkspace,
} from "../src/lib/inventory/valuation-service";
import {
  previewAccounting,
  postAccounting,
  initializeAccounting,
} from "../src/lib/accounting/service";
import {
  createAccountingPeriod,
  previewAccountingPeriod,
  captureAccountingPeriod,
} from "../src/lib/accounting/period-service";
import { costFixture, reviewedCost as review } from "./helpers/valuation-fixture";
const stocks: CostStock[] = [
  { id: "a", itemId: "i", sku: "SKU", name: "Synthetic", unit: "frame", location: "Main" },
  { id: "b", itemId: "i", sku: "SKU", name: "Synthetic", unit: "frame", location: "Annex" },
];
const m = (
  id: string,
  quantity: number,
  unitCostMinor: number | null,
  extra: Partial<CostMovement> = {},
): CostMovement => ({
  id,
  quantity,
  unitCostMinor,
  stockId: "a",
  itemId: "i",
  kind: "OPENING",
  recordedAt: `2026-06-${id.padStart(2, "0")}T12:00:00.000Z`,
  groupId: id,
  groupRecordedAt: `2026-06-${id.padStart(2, "0")}T12:00:00.000Z`,
  reversalOfId: null,
  costSourceId: "basis-" + id,
  ...extra,
});
it("consumes FIFO layers across receipt prices with exact cents and opening/activity controls", () => {
  const r = replayValuation(
    stocks.slice(0, 1),
    [m("1", 3, 101), m("2", 2, 202, { kind: "RECEIPT" }), m("3", -4, null, { kind: "DAMAGE" })],
    "2026-06-02T00:00:00.000Z",
  );
  expect(r.rows[0]).toMatchObject({
    openingQuantity: 3,
    openingKnownMinor: 303,
    quantity: 1,
    knownMinor: 202,
    knownChangeMinor: -101,
  });
  expect(r.events[1].valueMinor).toBe(-505);
  expect(r.events[1].costPieces).toHaveLength(2);
});
it("keeps unknown acquisition costs separate from known subtotal and explicit zero", () => {
  const r = replayValuation(
    stocks.slice(0, 1),
    [m("1", 4, null), m("2", 2, 0, { kind: "RECEIPT" }), m("3", -1, null, { kind: "DAMAGE" })],
    "2026-01-01",
  );
  expect(r.rows[0]).toMatchObject({
    quantity: 5,
    knownMinor: 0,
    unknownQuantity: 3,
    valueMinor: null,
  });
  expect(r.totalValueMinor).toBeNull();
  expect(r.events[2].valueMinor).toBeNull();
});
it("transfers consumed costs without creating cost and restores exact transfer legs", () => {
  const g = "2026-06-02T12:00:00.000Z",
    r = replayValuation(
      stocks,
      [
        m("1", 4, 125),
        m("1b", 0, 0, {
          stockId: "b",
          recordedAt: "2026-06-01T12:01:00.000Z",
          groupRecordedAt: "2026-06-01T12:01:00.000Z",
        }),
        m("2a", -2, null, { kind: "TRANSFER_OUT", groupId: "transfer", groupRecordedAt: g }),
        m("2b", 2, null, {
          stockId: "b",
          kind: "TRANSFER_IN",
          groupId: "transfer",
          groupRecordedAt: g,
        }),
        m("3a", 2, null, {
          kind: "REVERSAL",
          groupId: "reverse",
          groupRecordedAt: "2026-06-03T12:00:00.000Z",
          reversalOfId: "transfer",
        }),
        m("3b", -2, null, {
          stockId: "b",
          kind: "REVERSAL",
          groupId: "reverse",
          groupRecordedAt: "2026-06-03T12:00:00.000Z",
          reversalOfId: "transfer",
        }),
      ],
      "2026-01-01",
    );
  expect(r.rows.map((r) => r.valueMinor)).toEqual([500, 0]);
  expect(r.issues).toHaveLength(0);
  expect(r.totalValueMinor).toBe(500);
});
it("restores original consumed cost on damage reversal rather than using a newer receipt price", () => {
  const r = replayValuation(
    stocks.slice(0, 1),
    [
      m("1", 3, 100),
      m("2", -2, null, { kind: "DAMAGE" }),
      m("3", 2, 900, { kind: "RECEIPT" }),
      m("4", 2, null, { kind: "REVERSAL", reversalOfId: "2" }),
    ],
    "2026-01-01",
  );
  expect(r.rows[0].knownMinor).toBe(2100);
  expect(r.events[3].valueMinor).toBe(200);
});
it("discloses unknown cost when an incoming reversal's original layers were already consumed", () => {
  const r = replayValuation(
    stocks.slice(0, 1),
    [
      m("1", 0, 0),
      m("2", 3, 100, { kind: "ADJUST" }),
      m("3", 2, 900, { kind: "RECEIPT" }),
      m("4", -2, null, { kind: "DAMAGE" }),
      m("5", -3, null, { kind: "REVERSAL", reversalOfId: "2" }),
    ],
    "2026-01-01",
  );
  expect(r.issues.some((i) => i.code === "COST_SEQUENCE")).toBe(true);
  expect(r.events.at(-1)?.valueMinor).toBeNull();
  expect(r.totalValueMinor).toBeNull();
});
it("does not silently value stock without an opening and rejects unsafe totals", () => {
  expect(replayValuation(stocks, [], "2026-01-01").totalValueMinor).toBeNull();
  expect(() =>
    replayValuation(stocks.slice(0, 1), [m("1", 1000000000, 2147483647)], "2026-01-01"),
  ).toThrow(/exceeds/);
});
const owner = makeClient(process.env.DIRECT_DATABASE_URL),
  userId = "cost-admin-" + randomUUID(),
  frontId = "cost-front-" + randomUUID();
beforeAll(async () => {
  for (const id of [userId, frontId])
    await owner.user.create({
      data: {
        id,
        name: "Synthetic cost manager",
        email: id + "@example.test",
        passwordHash: "unused",
      },
    });
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function fixture(opening = "10") {
  const p = await owner.practice.create({
    data: {
      id: "cost-" + randomUUID(),
      name: "Synthetic cost practice",
      address: "Synthetic",
      timezone: "America/Boise",
    },
  });
  for (const [id, roles] of [
    [userId, ["ADMIN"]],
    [frontId, ["FRONT_DESK"]],
  ] as const)
    await owner.membership.create({ data: { practiceId: p.id, userId: id, roles: [...roles] } });
  const ctx: Context = {
      userId,
      name: "Synthetic cost manager",
      email: userId + "@example.test",
      practiceId: p.id,
      practiceName: p.name,
      address: p.address,
      timezone: p.timezone,
      roles: ["ADMIN"],
    },
    day = todayKey(ctx.timezone),
    range = { from: day, through: day };
  await adoptCostPolicy(ctx, review());
  return { ctx, range, ...(await costFixture(owner, ctx, opening)) };
}
type F = Awaited<ReturnType<typeof fixture>>;
async function basis(f: F, cost = "2.00") {
  const p = await previewValuation(f.ctx, f.range),
    e = p.eligible.find((e) => e.stockId === f.stocks[0])!;
  const d = {
    ...review(),
    ...f.range,
    movementId: e.movementId,
    version: e.version,
    unitCost: cost,
    previewFingerprint: p.fingerprint,
  };
  return { ...(await saveCostBasis(f.ctx, d)), d };
}
async function capture(f: F) {
  const p = await previewValuation(f.ctx, f.range),
    d = { ...f.range, ...review(), previewFingerprint: p.fingerprint };
  return { ...(await captureValuation(f.ctx, d)), p, d };
}
it("records reviewed opening cost, receipt prices, stock losses, transfers and returns through real workflows", async () => {
  const f = await fixture();
  await basis(f);
  const receipt = await f.receive("5", "5.00");
  await f.op({ kind: "DAMAGE", quantity: "3" });
  const transfer = await f.op({ kind: "TRANSFER", quantity: "4", destinationId: f.stocks[1] });
  let p = await previewValuation(f.ctx, f.range);
  expect(p.rows.find((r) => r.id === f.stocks[0])?.valueMinor).toBe(3100);
  expect(p.rows.find((r) => r.id === f.stocks[1])?.valueMinor).toBe(800);
  await f.op({ kind: "REVERSAL", originalId: transfer.id });
  await f.op({
    kind: "RETURN",
    receiptLineId: receipt.receiptLineId,
    quantity: "2",
    reference: "SYNTHETIC-RETURN",
  });
  p = await previewValuation(f.ctx, f.range);
  expect(p.totalValueMinor).toBe(3500);
  expect(p.cogsStatus).toBe("OPTICAL_DELIVERY_SOURCE_AVAILABLE");
  expect(p.receiptCostMinor).toBe(2500);
});
it("keeps immutable capture exports stable across cost corrections and supports request retries", async () => {
  const f = await fixture();
  const b = await basis(f);
  expect(await saveCostBasis(f.ctx, b.d)).toEqual({ id: b.id });
  const c = await capture(f),
    csv = await valuationCsv(f.ctx, c.id, "stocks");
  expect(await captureValuation(f.ctx, c.d)).toEqual({ id: c.id });
  await basis(f, "3.00");
  expect((await previewValuation(f.ctx, f.range)).totalValueMinor).toBe(3000);
  expect(await valuationCsv(f.ctx, c.id, "stocks")).toBe(csv);
  expect((await valuationWorkspace(f.ctx, { capture: c.id })).evidence.totalValueMinor).toBe(2000);
});
it("rejects stale cost/capture reviews and assigning costs to receipt or negative movements", async () => {
  const f = await fixture(),
    p = await previewValuation(f.ctx, f.range);
  await f.receive();
  await expect(
    captureValuation(f.ctx, { ...f.range, ...review(), previewFingerprint: p.fingerprint }),
  ).rejects.toThrow(/changed/);
  await expect(
    saveCostBasis(f.ctx, {
      ...f.range,
      ...review(),
      movementId: p.eligible[0].movementId,
      version: 0,
      unitCost: "1.00",
      previewFingerprint: p.fingerprint,
    }),
  ).rejects.toThrow(/changed/);
  const current = await previewValuation(f.ctx, f.range),
    receipt = await owner.inventoryMovement.findFirstOrThrow({
      where: { practiceId: f.ctx.practiceId, kind: "RECEIPT" },
    });
  await expect(
    saveCostBasis(f.ctx, {
      ...f.range,
      ...review(),
      movementId: receipt.id,
      version: 0,
      unitCost: "1.00",
      previewFingerprint: current.fingerprint,
    }),
  ).rejects.toThrow(/ineligible/);
});
it("keeps absent costs unknown and accepts explicit zero without changing physical stock", async () => {
  const f = await fixture();
  let p = await previewValuation(f.ctx, f.range);
  expect(p.totalValueMinor).toBeNull();
  expect(p.totalKnownMinor).toBe(0);
  await basis(f, "0.00");
  p = await previewValuation(f.ctx, f.range);
  expect(p.totalValueMinor).toBe(0);
  expect(p.rows.find((r) => r.id === f.stocks[0])?.quantity).toBe(10);
});
it("requires current administrator membership and isolates private cost evidence from tenants and portal", async () => {
  const f = await fixture(),
    other = await fixture(),
    c = await capture(f);
  await expect(
    previewValuation({ ...f.ctx, userId: frontId, roles: ["FRONT_DESK"] }, f.range),
  ).rejects.toThrow();
  await expect(valuationCsv(other.ctx, c.id, "stocks")).rejects.toThrow(/unavailable/);
  await inPractice(f.ctx.practiceId, async (tx) => {
    expect(await tx.inventoryCostBasis.count()).toBe(0);
    expect(await tx.inventoryValuationCapture.count()).toBe(0);
    await tx.$executeRaw`SELECT set_config('app.accounting_user_id',${userId},true)`;
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
    expect(await tx.inventoryCostPolicy.count()).toBe(0);
  });
  await owner.membership.update({
    where: { userId_practiceId: { userId, practiceId: f.ctx.practiceId } },
    data: { active: false },
  });
  await expect(valuationCsv(f.ctx, c.id, "stocks")).rejects.toThrow();
});
it("compares acquisition inputs with existing journals without posting valuation entries", async () => {
  const f = await fixture("0"),
    r = await f.receive("3", "12.34");
  await initializeAccounting(f.ctx, review());
  let p = await previewValuation(f.ctx, f.range);
  expect(p.unpostedAcquisitionMinor).toBe(3702);
  const d = { sourceKind: "INVENTORY_RECEIPT", sourceId: r.id },
    a = await previewAccounting(f.ctx, d);
  await postAccounting(f.ctx, { ...d, ...review(), previewFingerprint: a.fingerprint });
  p = await previewValuation(f.ctx, f.range);
  expect(p.journalAcquisitionMinor).toBe(3702);
  expect(p.unpostedAcquisitionMinor).toBe(0);
  expect(p.totalValueMinor).toBe(3702);
});
it("rejects mutation of policy, capture and original cost versions", async () => {
  const f = await fixture(),
    b = await basis(f),
    c = await capture(f);
  await expect(
    owner.inventoryCostBasis.update({ where: { id: b.id }, data: { unitCostMinor: 1 } }),
  ).rejects.toThrow();
  await expect(owner.inventoryValuationCapture.delete({ where: { id: c.id } })).rejects.toThrow();
  await expect(
    owner.inventoryCostPolicy.updateMany({
      where: { practiceId: f.ctx.practiceId },
      data: { method: "AVERAGE" },
    }),
  ).rejects.toThrow();
});
it("exports full selection and formula-safe text with source cost pieces and evidence metadata", async () => {
  const f = await fixture();
  await basis(f);
  await owner.inventoryItem.update({
    where: { id: f.itemId },
    data: { name: "=Synthetic spreadsheet text", version: 2 },
  });
  const c = await capture(f),
    rows = parse(await valuationCsv(f.ctx, c.id, "stocks"), { columns: true }) as Record<
      string,
      string
    >[];
  expect(rows).toHaveLength(2);
  expect(rows[0].name).toBe("'=Synthetic spreadsheet text");
  expect(rows[0].method).toBe("FIFO_RECORDED_V1");
  expect(await valuationCsv(f.ctx, c.id, "movements")).toContain("cost_pieces_json");
  const sourceRows = parse(await valuationCsv(f.ctx, c.id, "sources"), { columns: true }) as Record<
    string,
    string
  >[];
  expect(sourceRows).toHaveLength(c.p.costSources.length);
  expect(
    sourceRows.find(
      (r) => r.movement_id === c.p.eligible.find((e) => e.stockId === f.stocks[0])!.movementId,
    )?.unit_cost_minor,
  ).toBe("200");
  const summary = parse(await valuationCsv(f.ctx, c.id, "summary"), { columns: true }) as Record<
    string,
    string
  >[];
  expect(summary[0].complete_value_minor).toBe("2000");
});
it("prevents cost-basis changes to a closed source period through service and database paths", async () => {
  const f = await fixture();
  await initializeAccounting(f.ctx, review());
  const location = await owner.location.create({
      data: { practiceId: f.ctx.practiceId, name: "Historical cost source", address: "Synthetic" },
    }),
    stock = await owner.inventoryStock.create({
      data: {
        practiceId: f.ctx.practiceId,
        itemId: f.itemId,
        locationId: location.id,
        actorName: f.ctx.name,
        createdAt: new Date("2026-06-15T18:00:00Z"),
      },
    });
  const movement = await owner.inventoryMovement.create({
    data: {
      practiceId: f.ctx.practiceId,
      itemId: f.itemId,
      stockId: stock.id,
      locationId: location.id,
      kind: "OPENING",
      quantity: 3,
      stockUnit: "frame",
      itemSnapshot: {
        sku: (await owner.inventoryItem.findUniqueOrThrow({ where: { id: f.itemId } })).sku,
        stockUnit: "frame",
      },
      effectiveOn: new Date("2026-06-15"),
      reason: "Synthetic historical opening",
      actorId: userId,
      actorName: f.ctx.name,
      operationKey: randomUUID(),
      createdAt: new Date("2026-06-15T18:00:00Z"),
    },
  });
  const period = await createAccountingPeriod(f.ctx, {
      ...review(),
      name: "Synthetic historical cost period",
      from: "2026-06-15",
      through: "2026-06-15",
    }),
    p = await previewAccountingPeriod(f.ctx, { periodId: period.id, version: 1 });
  expect(p.blockers).toHaveLength(0);
  await captureAccountingPeriod(f.ctx, {
    ...review(),
    periodId: period.id,
    version: 1,
    kind: "CLOSE",
    previewFingerprint: p.fingerprint,
    acknowledgedExceptionKeys: p.waivableItems.map((e) => e.key),
  });
  const v = await previewValuation(f.ctx, f.range);
  await expect(
    saveCostBasis(f.ctx, {
      ...f.range,
      ...review(),
      movementId: movement.id,
      version: 0,
      unitCost: "1.00",
      previewFingerprint: v.fingerprint,
    }),
  ).rejects.toThrow(/closed/);
  await expect(
    owner.inventoryCostBasis.create({
      data: {
        practiceId: f.ctx.practiceId,
        movementId: movement.id,
        version: 1,
        unitCostMinor: 100,
        reason: "Synthetic blocked bypass",
        actorId: userId,
        actorName: f.ctx.name,
      },
    }),
  ).rejects.toThrow(/closed/);
});
it("serializes competing cost versions and requires a fresh review for the losing writer", async () => {
  const f = await fixture(),
    p = await previewValuation(f.ctx, f.range),
    e = p.eligible.find((e) => e.stockId === f.stocks[0])!,
    d = {
      ...f.range,
      movementId: e.movementId,
      version: 0,
      unitCost: "1.00",
      previewFingerprint: p.fingerprint,
    },
    results = await Promise.allSettled([
      saveCostBasis(f.ctx, { ...d, ...review() }),
      saveCostBasis(f.ctx, { ...d, ...review() }),
    ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(await owner.inventoryCostBasis.count({ where: { movementId: e.movementId } })).toBe(1);
});
it("uses recording cutoffs rather than backdated effective dates and preserves reviewed cost versions", async () => {
  const f = await fixture();
  await basis(f);
  const day = shiftDay(todayKey(f.ctx.timezone), -1);
  const p = await previewValuation(f.ctx, { from: day, through: day });
  expect(p.rows).toHaveLength(0);
  await basis(f, "4.00");
  const current = await previewValuation(f.ctx, f.range);
  expect(
    current.basisHistory.filter(
      (b) => b.movementId === current.eligible.find((e) => e.stockId === f.stocks[0])!.movementId,
    ),
  ).toHaveLength(2);
});
