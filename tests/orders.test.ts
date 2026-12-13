import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { makeClient } from "../src/lib/client";
import { hash } from "../src/lib/accounting/sources";
import { db, inPractice } from "../src/lib/db";
import { orderFixture } from "./helpers/order-fixture";
import {
  orderDocumentEvidence,
  saveOrderCatalog,
  createClinicalOrder,
  mutateClinicalOrder,
  clinicalOrderWorkspace,
  orderAccess,
  orderRecordTx,
  orderCatalogWorkspace,
} from "../src/lib/orders/service";
import { storeDocument, documentPath } from "../src/lib/documents";
import { patientActivity, latestPatientChange } from "../src/lib/patient-activity";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
type F = Awaited<ReturnType<typeof orderFixture>>;
async function state(f: F, id: string) {
  return (await clinicalOrderWorkspace(f.doctor, f.patientId, { order: id })).selected!;
}
async function command(f: F, id: string) {
  const s = await state(f, id);
  return {
    patientId: f.patientId,
    orderId: id,
    version: s.order.version,
    basisFingerprint: s.basisFingerprint,
    ...f.review(),
  };
}
async function receive(f: F, id: string, extra: Record<string, unknown> = {}) {
  const doc = extra.documentId
    ? await owner.document.findUnique({ where: { id: String(extra.documentId) } })
    : null;
  return {
    ...(await command(f, id)),
    title: "Synthetic outside test report",
    text: "  Original qualitative result: not assessed / raw evidence\n  Retained indentation\n",
    sourceLabel: "Synthetic manual result source",
    observedOn: "",
    documentId: "",
    documentBasis: doc ? hash(orderDocumentEvidence(doc)) : "",
    ...extra,
  };
}
async function attachment(f: F, clean = true) {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const bytes = await pdf.save(),
    d = await storeDocument(
      f.doctor,
      f.patientId,
      new File([new Uint8Array(bytes)], "Synthetic report.pdf", { type: "application/pdf" }),
    );
  if (clean) await owner.document.update({ where: { id: d.id }, data: { status: "CLEAN" } });
  return { ...d, status: clean ? "CLEAN" : d.status };
}
it("places an exam-bound order with immutable catalog/context without altering signed evidence", async () => {
  const f = await orderFixture(owner),
    before = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } }),
    r = await createClinicalOrder(f.doctor, f.input),
    s = await state(f, r.id);
  expect(s.order.status).toBe("OPEN");
  expect(s.events).toHaveLength(1);
  expect(s.order.data).toMatchObject({
    encounter: { id: f.encounterId, version: before.version, status: "SIGNED" },
    catalog: { id: f.catalogId },
    instructions: f.input.instructions,
  });
  expect(await owner.encounter.findUnique({ where: { id: f.encounterId } })).toEqual(before);
});
it("supports explicit patient-level orders and rejects fake encounter versions", async () => {
  const f = await orderFixture(owner);
  await expect(createClinicalOrder(f.doctor, { ...f.input, encounterVersion: 0 })).rejects.toThrow(
    /reviewed version/,
  );
  const q = await createClinicalOrder(f.doctor, {
    ...f.input,
    encounterId: "",
    encounterVersion: 0,
  });
  expect((await state(f, q.id)).order.encounterId).toBeNull();
});
it("rejects wrong-patient and foreign encounter and order associations", async () => {
  const f = await orderFixture(owner),
    other = await orderFixture(owner);
  await expect(
    createClinicalOrder(f.doctor, { ...f.input, encounterId: other.encounterId }),
  ).rejects.toThrow(/Encounter/);
  const q = await createClinicalOrder(f.doctor, f.input);
  await expect(
    clinicalOrderWorkspace(f.doctor, other.patientId, { order: q.id }),
  ).rejects.toThrow();
  await expect(
    mutateClinicalOrder(f.doctor, "RESULT_ADDED", {
      ...(await receive(f, q.id)),
      patientId: other.patientId,
    }),
  ).rejects.toThrow();
});
it("retains order catalog snapshots after catalog revisions and requires current active definitions", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input),
    c = (await orderCatalogWorkspace(f.doctor)).current[0];
  await saveOrderCatalog(f.doctor, {
    ...f.catalogInput,
    catalogId: c.catalogId,
    version: c.version,
    name: "Renamed synthetic test",
    active: false,
    ...f.review(),
  });
  expect((await state(f, q.id)).order.data).toMatchObject({
    catalog: { name: "Synthetic visual field" },
  });
  await expect(createClinicalOrder(f.doctor, { ...f.input, ...f.review() })).rejects.toThrow(
    /changed or is inactive/,
  );
  await expect(saveOrderCatalog(f.doctor, { ...f.catalogInput, ...f.review() })).rejects.toThrow(
    /already exists/,
  );
});
it("preserves exact manual results and never marks a receipt reviewed or notified", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input),
    r = await receive(f, q.id);
  await mutateClinicalOrder(f.technician, "RESULT_ADDED", r);
  const s = await state(f, q.id);
  expect(s.order.status).toBe("RESULTS_RECEIVED");
  expect(s.results[0]).toMatchObject({ text: r.text, actorId: f.technician.userId });
  expect(s.events[1].snapshot).toMatchObject({
    before: { status: "OPEN" },
    after: { status: "RESULTS_RECEIVED" },
    result: { text: r.text },
  });
  expect(await owner.workTask.count({ where: { practiceId: f.doctor.practiceId } })).toBe(0);
});
it("links only verified clean clinical attachments and retains exact metadata", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input),
    d = await attachment(f);
  await mutateClinicalOrder(
    f.technician,
    "RESULT_ADDED",
    await receive(f, q.id, { text: "", documentId: d.id }),
  );
  const s = await state(f, q.id);
  expect(s.results[0].documentSnapshot).toMatchObject({
    id: d.id,
    sha256: d.sha256,
    status: "CLEAN",
    category: "CLINICAL",
  });
  expect(s.documents[0].id).toBe(d.id);
});
it("rejects quarantined/rejected and wrong-patient documents atomically", async () => {
  const f = await orderFixture(owner),
    other = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input),
    d = await attachment(f, false),
    foreign = await attachment(other);
  for (const documentId of [d.id, foreign.id])
    await expect(
      mutateClinicalOrder(f.doctor, "RESULT_ADDED", await receive(f, q.id, { documentId })),
    ).rejects.toThrow(/clean clinical document/);
  await owner.document.update({ where: { id: d.id }, data: { status: "REJECTED" } });
  await expect(
    mutateClinicalOrder(f.doctor, "RESULT_ADDED", await receive(f, q.id, { documentId: d.id })),
  ).rejects.toThrow(/clean clinical document/);
  expect((await state(f, q.id)).results).toHaveLength(0);
});
it("refuses tampered document bytes without creating receipt evidence", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input),
    d = await attachment(f);
  await writeFile(documentPath(d.storageKey), "tampered synthetic file");
  await expect(
    mutateClinicalOrder(f.doctor, "RESULT_ADDED", await receive(f, q.id, { documentId: d.id })),
  ).rejects.toThrow(/integrity/);
  expect((await state(f, q.id)).events).toHaveLength(1);
});
it("retains linked result evidence if a document later becomes unavailable", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input),
    d = await attachment(f);
  await mutateClinicalOrder(f.doctor, "RESULT_ADDED", await receive(f, q.id, { documentId: d.id }));
  await owner.document.update({ where: { id: d.id }, data: { status: "REJECTED" } });
  const s = await state(f, q.id);
  expect(s.results[0].documentSnapshot).toMatchObject({ status: "CLEAN" });
  expect(s.documents[0].status).toBe("REJECTED");
  expect(s.order.status).toBe("RESULTS_RECEIVED");
});
it("requires clinician result correction and retains original results and attribution", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input);
  await mutateClinicalOrder(f.technician, "RESULT_ADDED", await receive(f, q.id));
  const s = await state(f, q.id),
    input = { ...(await command(f, q.id)), resultId: s.results[0].id };
  await expect(mutateClinicalOrder(f.technician, "RESULT_VOIDED", input)).rejects.toThrow(/role/);
  await mutateClinicalOrder(f.doctor, "RESULT_VOIDED", input);
  const after = await state(f, q.id);
  expect(after.order.status).toBe("OPEN");
  expect(after.results[0]).toEqual(s.results[0]);
  expect(after.voided).toEqual([s.results[0].id]);
  await expect(
    mutateClinicalOrder(f.doctor, "RESULT_VOIDED", {
      ...(await command(f, q.id)),
      resultId: s.results[0].id,
    }),
  ).rejects.toThrow(/current result/);
});
it("does not erase other active receipts when one result is corrected", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input);
  for (let i = 0; i < 2; i++)
    await mutateClinicalOrder(
      f.doctor,
      "RESULT_ADDED",
      await receive(f, q.id, { title: `Synthetic receipt ${i}` }),
    );
  const s = await state(f, q.id);
  await mutateClinicalOrder(f.doctor, "RESULT_VOIDED", {
    ...(await command(f, q.id)),
    resultId: s.results[0].id,
  });
  expect((await state(f, q.id)).order.status).toBe("RESULTS_RECEIVED");
});
it("cancels with original results/history retained and rejects subsequent mutation", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input);
  await mutateClinicalOrder(f.technician, "RESULT_ADDED", await receive(f, q.id));
  await mutateClinicalOrder(f.doctor, "CANCELLED", await command(f, q.id));
  const s = await state(f, q.id);
  expect(s.order.status).toBe("CANCELLED");
  expect(s.results).toHaveLength(1);
  expect(s.events.map((e) => e.kind)).toEqual(["CREATED", "RESULT_ADDED", "CANCELLED"]);
  await expect(
    mutateClinicalOrder(f.doctor, "RESULT_ADDED", await receive(f, q.id)),
  ).rejects.toThrow(/Cancelled/);
});
it("replays actor-scoped retries and rejects changed retry contents", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input);
  expect(await createClinicalOrder(f.doctor, f.input)).toEqual(q);
  await expect(
    createClinicalOrder(f.doctor, { ...f.input, indication: "Changed indication" }),
  ).rejects.toThrow(/Retry key/);
  const r = await receive(f, q.id);
  await mutateClinicalOrder(f.technician, "RESULT_ADDED", r);
  await mutateClinicalOrder(f.technician, "RESULT_ADDED", r);
  expect((await state(f, q.id)).results).toHaveLength(1);
  await expect(
    mutateClinicalOrder(f.technician, "RESULT_ADDED", { ...r, text: "Changed" }),
  ).rejects.toThrow(/Retry key/);
});
it("serializes competing receipts and keeps stale reviews from applying", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input),
    a = await receive(f, q.id),
    b = await receive(f, q.id);
  const results = await Promise.allSettled([
    mutateClinicalOrder(f.technician, "RESULT_ADDED", a),
    mutateClinicalOrder(f.doctor, "RESULT_ADDED", b),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect((await state(f, q.id)).results).toHaveLength(1);
});
it("checks actual clinical/administrator roles, revoked membership, tenant and portal scope", async () => {
  const f = await orderFixture(owner);
  await expect(createClinicalOrder(f.technician, f.input)).rejects.toThrow(/role/);
  await expect(saveOrderCatalog(f.technician, f.catalogInput)).rejects.toThrow(/role/);
  await expect(clinicalOrderWorkspace(f.desk, f.patientId)).rejects.toThrow(/role/);
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${f.patientId},true)`;
      await orderAccess(tx, f.doctor);
    }),
  ).rejects.toThrow(/portal/);
  await owner.membership.update({
    where: { userId_practiceId: { userId: f.doctor.userId, practiceId: f.doctor.practiceId } },
    data: { active: false },
  });
  await expect(createClinicalOrder(f.doctor, f.input)).rejects.toThrow(/access changed/);
});
it("rejects empty/future-dated results and missing external destinations", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input);
  await expect(
    mutateClinicalOrder(f.doctor, "RESULT_ADDED", await receive(f, q.id, { text: "" })),
  ).rejects.toThrow();
  await expect(
    mutateClinicalOrder(
      f.doctor,
      "RESULT_ADDED",
      await receive(f, q.id, { observedOn: "2099-01-01" }),
    ),
  ).rejects.toThrow(/future/);
  const c = await saveOrderCatalog(f.doctor, {
    ...f.catalogInput,
    code: "OUTSIDE",
    kind: "EXTERNAL_TEST",
    ...f.review(),
  });
  await expect(
    createClinicalOrder(f.doctor, { ...f.input, catalogVersionId: c.id, ...f.review() }),
  ).rejects.toThrow(/destination/);
});
it("protects direct database mutations, history and atomic event evidence", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input),
    s = await state(f, q.id);
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await orderAccess(tx, f.doctor);
      await tx.clinicalOrder.update({
        where: { id: q.id },
        data: { version: { increment: 1 }, status: "RESULTS_RECEIVED" },
      });
    }),
  ).rejects.toThrow(/event evidence/);
  await expect(
    owner.clinicalOrderEvent.update({ where: { id: s.events[0].id }, data: { reason: "Rewrite" } }),
  ).rejects.toThrow();
  await expect(
    owner.clinicalOrderCatalogVersion.delete({ where: { id: f.catalogId } }),
  ).rejects.toThrow();
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await orderAccess(tx, f.doctor);
      await tx.clinicalOrder.update({
        where: { id: q.id },
        data: { version: { increment: 1 }, data: { fake: true } },
      });
    }),
  ).rejects.toThrow(/Preserve original/);
});
it("exports complete order/result/cancellation evidence and attributes Activity without read drift", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input);
  await mutateClinicalOrder(f.technician, "RESULT_ADDED", await receive(f, q.id));
  const before = await inPractice(f.doctor.practiceId, (tx) =>
    latestPatientChange(tx, f.doctor.practiceId, f.patientId),
  );
  await state(f, q.id);
  const after = await inPractice(f.doctor.practiceId, (tx) =>
    latestPatientChange(tx, f.doctor.practiceId, f.patientId),
  );
  expect(after).toEqual(before);
  const activity = await patientActivity(f.doctor, f.patientId, "changes");
  expect(
    activity.items.some(
      (e) => e.action === "CLINICAL_ORDER_RESULT_ADDED" && e.href?.includes("/orders?order="),
    ),
  ).toBe(true);
  await mutateClinicalOrder(f.doctor, "CANCELLED", await command(f, q.id));
  const record = await inPractice(f.doctor.practiceId, (tx) =>
    orderRecordTx(tx, f.doctor, f.patientId),
  );
  expect(record.orders[0].status).toBe("CANCELLED");
  expect(record.events).toHaveLength(3);
  expect(record.results).toHaveLength(1);
  expect(record.schemaVersion).toBe(1);
});

it("rejects another patient's exam and clean document inside the same practice", async () => {
  const f = await orderFixture(owner),
    p = await owner.patient.create({
      data: {
        practiceId: f.doctor.practiceId,
        mrn: randomUUID(),
        firstName: "Synthetic",
        lastName: "Other patient",
        dateOfBirth: new Date("1980-01-01"),
      },
    });
  const { startEncounter } = await import("../src/lib/services");
  const e = await startEncounter(f.doctor, { patientId: p.id, template: "COMPREHENSIVE" });
  await expect(
    createClinicalOrder(f.doctor, { ...f.input, encounterId: e.id, encounterVersion: e.version }),
  ).rejects.toThrow(/Encounter/);
  const q = await createClinicalOrder(f.doctor, f.input),
    d = await attachment({ ...f, patientId: p.id });
  await expect(
    mutateClinicalOrder(f.doctor, "RESULT_ADDED", await receive(f, q.id, { documentId: d.id })),
  ).rejects.toThrow(/belonging to this patient/);
  const s = await state(f, q.id);
  expect(s.results).toHaveLength(0);
  expect(s.order.version).toBe(1);
});
it("pins the selected document evidence and rejects metadata substitutions after review", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input),
    d = await attachment(f),
    r = await receive(f, q.id, { documentId: d.id });
  await owner.document.update({
    where: { id: d.id },
    data: { name: "Changed synthetic document name.pdf" },
  });
  await expect(mutateClinicalOrder(f.doctor, "RESULT_ADDED", r)).rejects.toThrow(
    /Selected document evidence changed/,
  );
  expect((await state(f, q.id)).results).toHaveLength(0);
});
it("rejects direct result links to another patient and immutable result rewrites", async () => {
  const f = await orderFixture(owner),
    q = await createClinicalOrder(f.doctor, f.input),
    d = await attachment(f),
    p = await owner.patient.create({
      data: {
        practiceId: f.doctor.practiceId,
        mrn: randomUUID(),
        firstName: "Synthetic",
        lastName: "Wrong result patient",
        dateOfBirth: new Date("1980-01-01"),
      },
    });
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await orderAccess(tx, f.doctor);
      await tx.clinicalOrderResult.create({
        data: {
          practiceId: f.doctor.practiceId,
          patientId: p.id,
          orderId: q.id,
          eventId: randomUUID(),
          title: "Forged receipt",
          text: "Original data",
          sourceLabel: "Synthetic source",
          observedOn: "",
          documentId: d.id,
          documentSnapshot: orderDocumentEvidence(d),
          actorId: f.doctor.userId,
          actorName: f.doctor.name,
        },
      });
    }),
  ).rejects.toThrow(/patient/);
  await mutateClinicalOrder(f.doctor, "RESULT_ADDED", await receive(f, q.id));
  const s = await state(f, q.id);
  await expect(
    owner.clinicalOrderResult.update({
      where: { id: s.results[0].id },
      data: { text: "Rewrite original" },
    }),
  ).rejects.toThrow();
});
it("preserves explicit older visit context beyond the recent exam selector", async () => {
  const f = await orderFixture(owner);
  const { startEncounter } = await import("../src/lib/services");
  const e = await startEncounter(f.doctor, { patientId: f.patientId, template: "COMPREHENSIVE" });
  await owner.encounter.update({
    where: { id: e.id },
    data: { createdAt: new Date("2020-01-01") },
  });
  for (let i = 0; i < 101; i++)
    await owner.encounter.create({
      data: {
        practiceId: f.doctor.practiceId,
        patientId: f.patientId,
        providerId: f.doctor.userId,
        template: "COMPREHENSIVE",
        findings: {},
        diagnosis: "",
      },
    });
  const w = await clinicalOrderWorkspace(f.doctor, f.patientId, { encounter: e.id });
  expect(w.initialEncounter).toBe(e.id);
  expect(w.encounters.some((n) => n.id === e.id)).toBe(true);
});
