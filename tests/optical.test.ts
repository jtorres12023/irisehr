import { inPractice } from "../src/lib/db";
import { correctPrescription } from "../src/lib/prescriptions/corrections";
import { prescriptionBasis, rxAccess } from "../src/lib/prescriptions/lifecycle";
import {
  opticalRecordTx,
  opticalList,
  opticalSource,
  opticalAccess,
  opticalQuoteOptions,
} from "../src/lib/optical/service";
import { opticalLabPacket } from "../src/lib/optical/packet";
import { saveStockOperation, stockOperationSource } from "../src/lib/inventory/operations-service";
import { stockEvidence } from "../src/lib/optical/stock";
import { recordPayment, billingAccount } from "../src/lib/billing/service";
import {
  initializeAccounting,
  previewAccounting,
  postAccounting,
} from "../src/lib/accounting/service";
import {
  adoptCostPolicy,
  previewValuation,
  saveCostBasis,
} from "../src/lib/inventory/valuation-service";
import { todayKey } from "../src/lib/format";
import { PDFDocument } from "pdf-lib";
import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db } from "../src/lib/db";
import { saveOpticalQuote, actOptical, opticalDetail } from "../src/lib/optical/service";
import { opticalFixture } from "./helpers/optical-fixture";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function action(
  f: Awaited<ReturnType<typeof opticalFixture>>,
  id: string,
  kind: string,
  restockLineIds: string[] = [],
) {
  const s = await opticalDetail(f.ctx, id);
  return actOptical(f.ctx, {
    id,
    version: s.order.version,
    basisFingerprint: s.basisFingerprint,
    kind,
    reference: "SYNTHETIC-REF",
    restockLineIds,
    operationKey: randomUUID(),
    reason: "Reviewed synthetic optical action",
    reviewed: true,
  });
}
it("quotes without sales, reserves on issue, consumes on delivery and restores exact stock on full return", async () => {
  const f = await opticalFixture(owner),
    quote = await saveOpticalQuote(f.desk, f.input);
  expect(await owner.billingEntry.count({ where: { practiceId: f.ctx.practiceId } })).toBe(0);
  await action(f, quote.id, "ISSUE");
  let s = await opticalDetail(f.desk, quote.id);
  expect(s.order.status).toBe("ORDERED");
  expect(s.stocks[0].onHand).toBe(5);
  expect(s.stocks[0].reserved).toBe(1);
  expect(s.invoice?.totalMinor).toBe(20000);
  await action(f, quote.id, "IN_LAB");
  await action(f, quote.id, "READY");
  await action(f, quote.id, "DELIVERED");
  s = await opticalDetail(f.desk, quote.id);
  expect(s.stocks[0].onHand).toBe(4);
  expect(s.stocks[0].reserved).toBe(0);
  await action(f, quote.id, "RETURN", [f.input.lines[0].id]);
  s = await opticalDetail(f.ctx, quote.id);
  expect(s.stocks[0].onHand).toBe(5);
  expect(s.invoice?.status).toBe("VOID");
});

async function command(f: Awaited<ReturnType<typeof opticalFixture>>, id: string, kind: string) {
  const s = await opticalDetail(f.ctx, id);
  return {
    id,
    version: s.order.version,
    basisFingerprint: s.basisFingerprint,
    kind,
    reference: "SYNTHETIC REF",
    restockLineIds: [],
    operationKey: randomUUID(),
    reason: "Synthetic reviewed action",
    reviewed: true,
  };
}
async function delivered(f: Awaited<ReturnType<typeof opticalFixture>>) {
  const q = await saveOpticalQuote(f.desk, f.input);
  await action(f, q.id, "ISSUE");
  await action(f, q.id, "READY");
  await action(f, q.id, "DELIVERED");
  return q.id;
}
it("supports front-desk fulfillment but reserves admin financial correction authority", async () => {
  const f = await opticalFixture(owner),
    q = await saveOpticalQuote(f.desk, f.input);
  await actOptical(f.desk, await command(f, q.id, "ISSUE"));
  await actOptical(f.desk, await command(f, q.id, "READY"));
  await actOptical(f.desk, await command(f, q.id, "DELIVERED"));
  await expect(actOptical(f.desk, await command(f, q.id, "RETURN"))).rejects.toThrow(
    /administrator/,
  );
});
it("prevents overselling across competing orders and releases reservations on cancellation", async () => {
  const f = await opticalFixture(owner, "1"),
    a = await saveOpticalQuote(f.desk, f.input),
    b = await saveOpticalQuote(f.desk, { ...f.input, operationKey: randomUUID() });
  const da = await command(f, a.id, "ISSUE"),
    db = await command(f, b.id, "ISSUE");
  const results = await Promise.allSettled([actOptical(f.ctx, da), actOptical(f.ctx, db)]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const winner = (await opticalDetail(f.ctx, a.id)).order.status === "ORDERED" ? a.id : b.id;
  await action(f, winner, "CANCEL");
  expect((await opticalDetail(f.ctx, winner)).stocks[0].available).toBe(1);
});
it("ordinary damage and count operations cannot consume reserved quantities", async () => {
  const f = await opticalFixture(owner, "1"),
    q = await saveOpticalQuote(f.desk, f.input);
  await action(f, q.id, "ISSUE");
  const s = await inPractice(f.ctx.practiceId, (tx) => stockOperationSource(tx, f.ctx, f.itemId));
  await expect(
    saveStockOperation(f.ctx, {
      kind: "DAMAGE",
      quantity: "1",
      itemId: f.itemId,
      stockId: f.stockId,
      date: todayKey(f.ctx.timezone),
      sourceFingerprint: s.fingerprint,
      reviewed: true,
      reason: "Synthetic removal conflicts with hold",
      reference: "",
      lotId: "",
      operationKey: randomUUID(),
    }),
  ).rejects.toThrow(/reserved/);
  expect((await opticalDetail(f.ctx, q.id)).stocks[0].onHand).toBe(1);
});
it("cancels quotes without any billing or stock effects", async () => {
  const f = await opticalFixture(owner),
    q = await saveOpticalQuote(f.desk, f.input);
  await actOptical(f.desk, await command(f, q.id, "CANCEL"));
  expect(await owner.billingOperation.count({ where: { practiceId: f.ctx.practiceId } })).toBe(0);
  expect(await owner.opticalReservation.count({ where: { orderId: q.id } })).toBe(0);
});
it("keeps returns non-restocked unless an administrator explicitly selects a delivered stock line", async () => {
  const f = await opticalFixture(owner),
    id = await delivered(f);
  await action(f, id, "RETURN");
  const s = await opticalDetail(f.ctx, id);
  expect(s.stocks[0].onHand).toBe(4);
  expect(s.invoice?.status).toBe("VOID");
  await expect(action(f, id, "RETURN")).rejects.toThrow(/not available/);
});
it("retains original sale and creates a separate editable warranty remake quote", async () => {
  const f = await opticalFixture(owner),
    id = await delivered(f),
    parent = await opticalDetail(f.ctx, id);
  const input = {
    ...f.input,
    remakeOfId: id,
    remakeVersion: parent.order.version,
    lines: f.input.lines.map((l) => ({ ...l, id: randomUUID(), serviceId: f.services[2] })),
    operationKey: randomUUID(),
  };
  const child = await saveOpticalQuote(f.desk, input);
  expect((await opticalDetail(f.ctx, child.id)).data.totalMinor).toBe(0);
  expect((await opticalDetail(f.ctx, id)).order.status).toBe("DELIVERED");
  await saveOpticalQuote(f.desk, {
    ...input,
    id: child.id,
    version: 1,
    remakeVersion: 0,
    operationKey: randomUUID(),
    notes: "Revised warranty details",
  });
  await action(f, child.id, "ISSUE");
  await action(f, child.id, "READY");
  await action(f, child.id, "DELIVERED");
  expect((await opticalDetail(f.ctx, child.id)).stocks[0].onHand).toBe(3);
});
it("replays command retries, rejects conflicting retries and preserves quote/issued history", async () => {
  const f = await opticalFixture(owner),
    q = await saveOpticalQuote(f.desk, f.input);
  expect(await saveOpticalQuote(f.desk, f.input)).toEqual(q);
  await expect(
    saveOpticalQuote(f.desk, { ...f.input, notes: "Conflicting retry" }),
  ).rejects.toThrow(/retry key/);
  const d = await command(f, q.id, "ISSUE");
  expect(await actOptical(f.ctx, d)).toEqual(await actOptical(f.ctx, d));
  expect(await owner.billingInvoice.count({ where: { practiceId: f.ctx.practiceId } })).toBe(1);
  await expect(
    saveOpticalQuote(f.desk, { ...f.input, id: q.id, version: 2, operationKey: randomUUID() }),
  ).rejects.toThrow(/issued/);
});
it("detects stale account or stock evidence without losing the order", async () => {
  const f = await opticalFixture(owner),
    q = await saveOpticalQuote(f.desk, f.input),
    old = await command(f, q.id, "ISSUE");
  const another = await saveOpticalQuote(f.desk, { ...f.input, operationKey: randomUUID() });
  await action(f, another.id, "ISSUE");
  await expect(actOptical(f.ctx, old)).rejects.toThrow(/changed/);
  expect((await opticalDetail(f.ctx, q.id)).order.status).toBe("QUOTE");
});
it("blocks issue, production packets and delivery after a prescription becomes invalid while allowing cancellation", async () => {
  const f = await opticalFixture(owner),
    q = await saveOpticalQuote(f.desk, f.input);
  await action(f, q.id, "ISSUE");
  const rx = await owner.prescription.findUniqueOrThrow({
    where: { id: f.prescriptionId },
    include: { release: true },
  });
  await correctPrescription(f.ctx, {
    prescriptionId: rx.id,
    basisFingerprint: prescriptionBasis(rx),
    operationKey: randomUUID(),
    kind: "VOID",
    reason: "Synthetic prescription correction",
    reviewed: true,
  });
  await expect(action(f, q.id, "READY")).rejects.toThrow(/no longer current/);
  await expect(opticalLabPacket(f.desk, q.id)).rejects.toThrow(/current prescription/);
  await action(f, q.id, "CANCEL");
});
it("exports a manual lab packet without financial prices and preserves the patient record", async () => {
  const f = await opticalFixture(owner),
    q = await saveOpticalQuote(f.desk, f.input);
  await expect(opticalLabPacket(f.desk, q.id)).rejects.toThrow();
  await action(f, q.id, "ISSUE");
  const bytes = await opticalLabPacket(f.desk, q.id);
  expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(0);
  const record = await inPractice(f.ctx.practiceId, (tx) =>
    opticalRecordTx(tx, f.ctx, f.patientId),
  );
  expect(record.orders).toHaveLength(1);
  expect(record.events).toHaveLength(2);
  expect(record.reservations).toHaveLength(1);
});
it("blocks technician/foreign/revoked/portal access and protects immutable evidence", async () => {
  const f = await opticalFixture(owner),
    q = await saveOpticalQuote(f.desk, f.input),
    other = await opticalFixture(owner);
  await expect(opticalDetail(f.technician, q.id)).rejects.toThrow();
  await expect(opticalDetail(other.desk, q.id)).rejects.toThrow(/not found/);
  await expect(
    inPractice(f.ctx.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${f.patientId},true)`;
      return opticalAccess(tx, f.ctx);
    }),
  ).rejects.toThrow(/Staff access/);
  const event = await owner.opticalEvent.findFirstOrThrow({ where: { orderId: q.id } });
  await expect(
    owner.opticalEvent.update({ where: { id: event.id }, data: { reason: "Silent rewrite" } }),
  ).rejects.toThrow();
  await owner.membership.update({
    where: { userId_practiceId: { userId: other.desk.userId, practiceId: other.ctx.practiceId } },
    data: { active: false },
  });
  await expect(opticalList(other.desk)).rejects.toThrow(/access changed/);
});
it("atomically rejects invalid returns and prevents general billing voids from orphaning reservations", async () => {
  const f = await opticalFixture(owner),
    q = await saveOpticalQuote(f.desk, f.input);
  await action(f, q.id, "ISSUE");
  const s = await opticalDetail(f.ctx, q.id);
  await expect(
    owner.billingInvoice.update({
      where: { id: s.invoice!.id },
      data: {
        status: "VOID",
        version: { increment: 1 },
        voidReason: "Unlinked invalid void",
        voidedAt: new Date(),
      },
    }),
  ).rejects.toThrow();
  expect((await opticalDetail(f.ctx, q.id)).stocks[0].reserved).toBe(1);
  await action(f, q.id, "READY");
  await action(f, q.id, "DELIVERED");
  await expect(action(f, q.id, "RETURN", [randomUUID()])).rejects.toThrow(/original delivered/);
  expect((await opticalDetail(f.ctx, q.id)).invoice?.status).toBe("ISSUED");
});
it("returns paid orders to unapplied patient credit without sending a cash or card refund", async () => {
  const f = await opticalFixture(owner),
    id = await delivered(f),
    s = await opticalDetail(f.ctx, id),
    p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  await recordPayment(f.desk, {
    patientId: f.patientId,
    invoiceId: s.invoice!.id,
    accountVersion: p.billingVersion,
    operationKey: randomUUID(),
    amount: "200.00",
    method: "CASH",
    reference: "",
    note: "Synthetic cash received",
    received: true,
  });
  await action(f, id, "RETURN");
  const account = await billingAccount(f.ctx, f.patientId);
  expect(account.totals).toEqual({
    patientMinor: 0,
    insuranceMinor: 0,
    creditMinor: 20000,
    netMinor: -20000,
  });
  expect((await opticalDetail(f.ctx, id)).invoice?.status).toBe("VOID");
});
it("recognizes known FIFO delivery cost and reverses the exact original journal on a restocked return", async () => {
  const f = await opticalFixture(owner),
    review = () => ({
      operationKey: randomUUID(),
      reason: "Synthetic reviewed accounting source",
      reviewed: true,
    });
  await initializeAccounting(f.ctx, review());
  await adoptCostPolicy(f.ctx, review());
  const range = { from: todayKey(f.ctx.timezone), through: todayKey(f.ctx.timezone) };
  let v = await previewValuation(f.ctx, range),
    opening = v.eligible.find((e) => e.stockId === f.stockId)!;
  await saveCostBasis(f.ctx, {
    ...review(),
    ...range,
    movementId: opening.movementId,
    version: 0,
    unitCost: "20.00",
    previewFingerprint: v.fingerprint,
  });
  const id = await delivered(f),
    s = await opticalDetail(f.ctx, id),
    event = s.events.find((e) => e.kind === "DELIVERED")!;
  const input = { sourceKind: "OPTICAL_EVENT" as const, sourceId: event.id },
    preview = await previewAccounting(f.ctx, input);
  expect(preview.issues).toEqual([]);
  expect(preview.debitMinor).toBe(2000);
  await postAccounting(f.ctx, { ...input, ...review(), previewFingerprint: preview.fingerprint });
  await action(f, id, "RETURN", [f.input.lines[0].id]);
  const returned = (await opticalDetail(f.ctx, id)).events.find((e) => e.kind === "RETURN")!;
  const reversal = await previewAccounting(f.ctx, {
    sourceKind: "OPTICAL_EVENT",
    sourceId: returned.id,
  });
  expect(reversal.issues).toEqual([]);
  expect(reversal.lines.every((l) => !!l.originalLineId)).toBe(true);
  await postAccounting(f.ctx, {
    sourceKind: "OPTICAL_EVENT",
    sourceId: returned.id,
    ...review(),
    previewFingerprint: reversal.fingerprint,
  });
  v = await previewValuation(f.ctx, range);
  expect(v.totalValueMinor).toBe(10000);
});
it("blocks accounting posting for unknown stock costs rather than treating them as zero", async () => {
  const f = await opticalFixture(owner);
  await initializeAccounting(f.ctx, {
    operationKey: randomUUID(),
    reason: "Synthetic account setup",
    reviewed: true,
  });
  const id = await delivered(f),
    event = (await opticalDetail(f.ctx, id)).events.find((e) => e.kind === "DELIVERED")!;
  const p = await previewAccounting(f.ctx, { sourceKind: "OPTICAL_EVENT", sourceId: event.id });
  expect(p.issues.join(" ")).toMatch(/unknown|cost policy/);
  await expect(
    postAccounting(f.ctx, {
      sourceKind: "OPTICAL_EVENT",
      sourceId: event.id,
      operationKey: randomUUID(),
      reason: "Cannot post unknown cost",
      reviewed: true,
      previewFingerprint: p.fingerprint,
    }),
  ).rejects.toThrow();
});
it("lists all quote states with patient search and supports source-aware quote choices", async () => {
  const f = await opticalFixture(owner),
    q = await saveOpticalQuote(f.desk, f.input),
    patient = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  const list = await opticalList(f.desk, { q: patient.mrn, state: "ALL" });
  expect(list.rows.map((r) => r.id)).toContain(q.id);
  const options = await opticalQuoteOptions(f.desk, f.patientId);
  expect(options.stocks[0].available).toBe(5);
  expect(options.prescriptions.some((r) => r.id === f.prescriptionId)).toBe(true);
});

it("reserves exact lots, protects held lots from reattribution, and rejects expired lots", async () => {
  const f = await opticalFixture(owner),
    review = () => ({
      operationKey: randomUUID(),
      reason: "Synthetic lot evidence",
      reviewed: true,
    });
  const { saveInventoryReporting, inventoryReportingWorkspace } =
    await import("../src/lib/inventory/reporting-service");
  await saveInventoryReporting(f.ctx, {
    kind: "LOT",
    itemId: f.itemId,
    code: "LOT-A",
    expiresOn: "2030-01-01",
    ...review(),
    sourceFingerprint: (await inventoryReportingWorkspace(f.ctx)).sourceFingerprint,
  });
  const lot = await owner.inventoryLot.findFirstOrThrow({
    where: { practiceId: f.ctx.practiceId, code: "LOT-A" },
  });
  await saveInventoryReporting(f.ctx, {
    kind: "ALLOCATE",
    stockId: f.stockId,
    lotId: lot.id,
    direction: "ASSIGN",
    quantity: "5",
    ...review(),
    sourceFingerprint: (await inventoryReportingWorkspace(f.ctx)).sourceFingerprint,
  });
  const q = await saveOpticalQuote(f.desk, {
    ...f.input,
    lines: f.input.lines.map((l, i) => (i === 0 ? { ...l, lotId: lot.id } : l)),
  });
  await action(f, q.id, "ISSUE");
  await expect(
    saveInventoryReporting(f.ctx, {
      kind: "ALLOCATE",
      stockId: f.stockId,
      lotId: lot.id,
      direction: "RELEASE",
      quantity: "5",
      ...review(),
      sourceFingerprint: (await inventoryReportingWorkspace(f.ctx)).sourceFingerprint,
    }),
  ).rejects.toThrow(/reserved/);
  await action(f, q.id, "READY");
  await action(f, q.id, "DELIVERED");
  await action(f, q.id, "RETURN", [f.input.lines[0].id]);
  expect((await opticalDetail(f.ctx, q.id)).stocks[0].bucket).toBe(5);
  await saveInventoryReporting(f.ctx, {
    kind: "LOT",
    itemId: f.itemId,
    code: "EXPIRED",
    expiresOn: "2020-01-01",
    ...review(),
    sourceFingerprint: (await inventoryReportingWorkspace(f.ctx)).sourceFingerprint,
  });
  const expired = await owner.inventoryLot.findFirstOrThrow({
    where: { practiceId: f.ctx.practiceId, code: "EXPIRED" },
  });
  const bad = await saveOpticalQuote(f.desk, {
    ...f.input,
    operationKey: randomUUID(),
    lines: f.input.lines.map((l, i) => (i === 0 ? { ...l, lotId: expired.id } : l)),
  });
  await expect(action(f, bad.id, "ISSUE")).rejects.toThrow(/expired/);
});
it("requires exact physical delivery evidence even for direct database transitions", async () => {
  const f = await opticalFixture(owner),
    q = await saveOpticalQuote(f.desk, f.input);
  await action(f, q.id, "ISSUE");
  await action(f, q.id, "READY");
  const { json } = await import("../src/lib/optical/stock");
  await expect(
    inPractice(f.ctx.practiceId, async (tx) => {
      await opticalAccess(tx, f.ctx);
      const before = await tx.opticalOrder.findUniqueOrThrow({ where: { id: q.id } }),
        eventId = randomUUID();
      const after = await tx.opticalOrder.update({
        where: { id: q.id },
        data: { status: "DELIVERED", version: { increment: 1 } },
      });
      await tx.opticalReservation.create({
        data: {
          practiceId: f.ctx.practiceId,
          orderId: q.id,
          eventId,
          lineId: f.input.lines[0].id,
          stockId: f.stockId,
          lotId: "",
          quantity: -1,
        },
      });
      await tx.opticalEvent.create({
        data: {
          id: eventId,
          practiceId: f.ctx.practiceId,
          patientId: f.patientId,
          orderId: q.id,
          version: after.version,
          kind: "DELIVERED",
          snapshot: json({
            before,
            after,
            effects: {
              stockOperationIds: [],
              stockOperations: [],
              restockLineIds: [],
              billingOperationId: null,
            },
          }),
          reason: "Invalid missing movement",
          reference: "FAKE",
          actorId: f.ctx.userId,
          actorName: f.ctx.name,
          operationKey: randomUUID(),
          fingerprint: "a".repeat(64),
        },
      });
    }),
  ).rejects.toThrow(/Optical stock effect|stock component/);
  expect((await opticalDetail(f.ctx, q.id)).stocks[0].reserved).toBe(1);
});
it("keeps optical financial Activity scoped and does not advance the clinical change stamp", async () => {
  const f = await opticalFixture(owner),
    { patientActivity, latestPatientChange } = await import("../src/lib/patient-activity");
  const before = await inPractice(f.ctx.practiceId, (tx) =>
    latestPatientChange(tx, f.ctx.practiceId, f.patientId),
  );
  const q = await saveOpticalQuote(f.desk, f.input);
  await action(f, q.id, "ISSUE");
  const visible = await patientActivity(f.ctx, f.patientId, "changes"),
    hidden = await patientActivity(f.technician, f.patientId, "changes");
  expect(
    visible.items.some((i) => i.action === "OPTICAL_ISSUE" && i.href?.includes("/optical/")),
  ).toBe(true);
  expect(hidden.items.some((i) => i.action.startsWith("OPTICAL_"))).toBe(false);
  expect(
    await inPractice(f.ctx.practiceId, (tx) =>
      latestPatientChange(tx, f.ctx.practiceId, f.patientId),
    ),
  ).toEqual(before);
});

it("fulfills contact lenses in selected box units without inferred lens conversion", async () => {
  const f = await opticalFixture(owner);
  const { saveInventory } = await import("../src/lib/inventory/service");
  const { issuePrescription } = await import("../src/lib/services");
  const item = await saveInventory(f.ctx, {
    kind: "ITEM",
    version: 0,
    operationKey: randomUUID(),
    reason: "Synthetic contact catalog",
    item: {
      sku: "CL-BOX",
      name: "Synthetic contact lens box",
      category: "CONTACT_LENSES",
      stockUnit: "box",
      manufacturer: "Synthetic",
      model: "Demo",
      variant: "OD -1.00 BC 8.6 DIA 14.2",
      notes: "Six lenses per box; no automatic conversion",
      active: true,
    },
  });
  const stock = await saveInventory(f.ctx, {
    kind: "LOCATION",
    itemId: item.id,
    itemVersion: 1,
    locationId: f.locationId,
    operationKey: randomUUID(),
    reason: "Synthetic box tracking",
  });
  await saveInventory(f.ctx, {
    kind: "OPENING",
    itemId: item.id,
    itemVersion: 1,
    stockId: stock.id,
    stockVersion: 1,
    quantity: "10",
    effectiveOn: todayKey(f.ctx.timezone),
    reviewed: true,
    operationKey: randomUUID(),
    reason: "Synthetic box opening",
  });
  const eye = {
    sphere: "-1.00",
    cylinder: "",
    axis: "",
    add: "",
    brand: "Synthetic Demo",
    baseCurve: "8.6",
    diameter: "14.2",
  };
  const rx = await issuePrescription(f.ctx, {
    patientId: f.patientId,
    kind: "CONTACT_LENS",
    expiresAt: "2030-01-01",
    medicalReason: "",
    parameters: { OD: eye, OS: eye, notes: "Final synthetic contacts" },
  });
  const input = {
    ...f.input,
    prescriptionId: rx.id,
    lines: [
      {
        ...f.input.lines[0],
        category: "CONTACT_LENS",
        eye: "OD",
        description: "Two OD boxes",
        stockId: stock.id,
        quantity: 2,
      },
    ],
  };
  await expect(
    saveOpticalQuote(f.ctx, { ...input, prescriptionId: f.prescriptionId }),
  ).rejects.toThrow(/prescription type/);
  const q = await saveOpticalQuote(f.ctx, input);
  await action(f, q.id, "ISSUE");
  expect((await opticalDetail(f.ctx, q.id)).stocks[0].bucketReserved).toBe(2);
  await action(f, q.id, "READY");
  await action(f, q.id, "DELIVERED");
  const s = await opticalDetail(f.ctx, q.id);
  expect(s.stocks[0].onHand).toBe(8);
  expect(s.stocks[0].item.stockUnit).toBe("box");
  expect(s.data.totalMinor).toBe(20000);
});
