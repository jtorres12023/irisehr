import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { createPatient, updatePatientDetails } from "../src/lib/services";
import { detailsFromPatient } from "../src/lib/patient-details";
import { patientActivity } from "../src/lib/patient-activity";
import { blankPolicy } from "../src/lib/insurance/contract";
import * as b from "../src/lib/billing/service";
import * as s from "../src/lib/collections/service";
import {
  ageInvoice,
  ageBucket,
  collectionSummary,
  type AgingEntry,
  type TaskView,
} from "../src/lib/collections/contract";
import { shiftDay } from "../src/lib/scheduling/calendar";
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL),
  ctx: Context = {
    userId: `collections-${suffix}`,
    name: "Synthetic Collections Doctor",
    email: `${suffix}@example.test`,
    practiceId: `collections-${suffix}`,
    practiceName: "Collections Test",
    address: "Synthetic",
    timezone: "America/Boise",
    roles: ["ADMIN", "OPTOMETRIST"],
  },
  staff = { ...ctx, roles: ["FRONT_DESK"] as Context["roles"] },
  tech = { ...ctx, roles: ["TECHNICIAN"] as Context["roles"] };
let serviceId: string, scheduleId: string;
const address = { line1: "100 Synthetic Street", city: "Boise", state: "ID", postalCode: "83701" };
const policy = {
  ...blankPolicy,
  payerName: "Synthetic Payer",
  payerId: "SYNTHETIC-ONLY",
  planName: "Synthetic Plan",
  memberId: "SYN-0001",
  effectiveFrom: "2026-01-01",
  effectiveThrough: "2026-12-31",
};
beforeAll(async () => {
  await owner.user.create({
    data: { id: ctx.userId, name: ctx.name, email: ctx.email, passwordHash: "unused" },
  });
  await owner.practice.create({
    data: { id: ctx.practiceId, name: ctx.practiceName, address: ctx.address },
  });
  await owner.membership.create({
    data: { practiceId: ctx.practiceId, userId: ctx.userId, roles: ctx.roles },
  });
  serviceId = (
    await b.saveBillingService(ctx, {
      version: 0,
      code: "TEST",
      name: "Synthetic service",
      procedureCode: "TEST1",
      active: true,
    })
  ).id;
  scheduleId = (await b.createFeeSchedule(ctx, { name: "Synthetic Fees" })).id;
  await b.setFeeRate(ctx, {
    scheduleId,
    serviceId,
    version: 1,
    effectiveFrom: "2026-01-01",
    amount: "100.00",
  });
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});

async function fixture() {
  const p = await createPatient(ctx, {
      firstName: "Synthetic",
      lastName: randomUUID(),
      dateOfBirth: "1990-01-02",
      phone: "+12085550123",
      email: "synthetic@example.test",
      guardian: "",
      insurance: "",
      allergies: "Unknown",
      medications: "Unknown",
      medicalHistory: "",
      ocularHistory: "",
    }),
    invoiceId = (await b.createInvoiceDraft(staff, { patientId: p.id, createKey: randomUUID() }))
      .id;
  await b.saveInvoiceDraft(staff, {
    patientId: p.id,
    invoiceId,
    version: 1,
    feeScheduleId: scheduleId,
    lines: ["PATIENT", "INSURANCE_PENDING"].map((responsibility) => ({
      id: randomUUID(),
      serviceId,
      serviceDate: "2026-01-10",
      providerId: ctx.userId,
      units: 1,
      procedureCode: "TEST1",
      modifiers: "",
      responsibility,
    })),
    notes: "Internal note should not appear on a patient statement",
    responsibilityNote: "Synthetic confirmed patient and insurance responsibilities",
    reprice: false,
  });
  await b.reviewInvoice(staff, { patientId: p.id, invoiceId, version: 2, reviewed: true });
  await b.issueInvoice(staff, {
    patientId: p.id,
    invoiceId,
    version: 3,
    accountVersion: 0,
    operationKey: randomUUID(),
    confirmed: true,
  });
  return { patientId: p.id, invoiceId };
}
async function statement(patientId: string, extra = {}) {
  const w = await s.checkoutWorkspace(staff, patientId),
    input = {
      patientId,
      operationKey: randomUUID(),
      accountVersion: w.account.patient.billingVersion,
      collectionsVersion: w.patient.collectionsVersion,
      sourceFingerprint: w.sourceFingerprint,
      note: "Synthetic patient-facing note",
      reviewed: true,
      ...extra,
    };
  const result = await s.createStatement(staff, input);
  return { id: result.id, input };
}
async function task(f: Awaited<ReturnType<typeof fixture>>, kind = "PATIENT_FOLLOWUP", extra = {}) {
  const w = await s.checkoutWorkspace(staff, f.patientId);
  return s.saveCollectionTask(staff, {
    patientId: f.patientId,
    operationKey: randomUUID(),
    version: 0,
    collectionsVersion: w.patient.collectionsVersion,
    task: {
      invoiceId: f.invoiceId,
      kind,
      status: "OPEN",
      title: "Synthetic follow-up",
      note: "Synthetic agreement or follow-up evidence",
      dueOn: w.today,
      installment: kind === "PAYMENT_ARRANGEMENT" ? "25.00" : "",
      assigneeId: ctx.userId,
      ...extra,
    },
  });
}
async function preferences(
  patientId: string,
  emailConsent = "GRANTED",
  smsConsent = "UNKNOWN",
  extra = {},
) {
  const w = await s.checkoutWorkspace(staff, patientId);
  return s.saveBillingPreferences(staff, {
    patientId,
    operationKey: randomUUID(),
    version: w.preferences.version,
    demographicsVersion: w.patient.demographicsVersion,
    emailConsent,
    smsConsent,
    reference: "Synthetic explicit billing consent / revocation",
    recipientsVerified: true,
    ...extra,
  });
}
const entry = (id: string, amountMinor: number, createdAt: string, extra = {}): AgingEntry => ({
  id,
  invoiceId: "invoice",
  lineId: id,
  kind: "CHARGE",
  responsibility: "PATIENT",
  amountMinor,
  reversesId: null,
  createdAt,
  ...extra,
});
it("ages from responsibility postings rather than service dates, including clinic-day boundaries and restored adjustments", () => {
  const today = "2026-11-29",
    old = shiftDay(today, -100) + "T12:00Z",
    recent = shiftDay(today, -5) + "T12:00Z",
    entries = [
      entry("patient", 10000, old),
      entry("insurance", 10000, old, { responsibility: "INSURANCE_PENDING" }),
      entry("transfer", 2000, recent, { kind: "RESPONSIBILITY_TRANSFER" }),
      entry("out", -2000, recent, {
        lineId: "insurance",
        responsibility: "INSURANCE_PENDING",
        kind: "RESPONSIBILITY_TRANSFER",
      }),
      entry("adjust", -1000, recent, { lineId: null, kind: "ADJUSTMENT" }),
    ],
    allocations = [{ invoiceId: "invoice", sourceEntryId: "cash", amountMinor: 3000 }];
  let a = ageInvoice("invoice", entries, allocations, today, ctx.timezone);
  expect(a.patient).toEqual([2000, 0, 0, 6000]);
  expect(a.insurance).toEqual([0, 0, 0, 8000]);
  entries.push(
    entry("undo", 1000, recent, { lineId: null, kind: "REVERSAL", reversesId: "adjust" }),
  );
  a = ageInvoice("invoice", entries, allocations, today, ctx.timezone);
  expect(a.patient).toEqual([2000, 0, 0, 7000]);
  expect(ageBucket("2026-10-30T02:00Z", today, ctx.timezone)).toBe(1);
  for (const [days, bucket] of [
    [0, 0],
    [30, 0],
    [31, 1],
    [60, 1],
    [61, 2],
    [90, 2],
    [91, 3],
  ])
    expect(ageBucket(shiftDay(today, -days) + "T12:00Z", today, ctx.timezone)).toBe(bucket);
});
it("separates confirmed amounts, unapplied credit, insurance pending and statement controls without changing allocations", async () => {
  const f = await fixture();
  let w = await s.checkoutWorkspace(staff, f.patientId);
  expect(w.summary.requestedMinor).toBe(10000);
  expect(w.summary.insuranceMinor).toBe(10000);
  expect(w.summary.patientAging).toEqual([10000, 0, 0, 0]);
  await b.recordPayment(staff, {
    patientId: f.patientId,
    accountVersion: w.account.patient.billingVersion,
    operationKey: randomUUID(),
    amount: "40",
    method: "CASH",
    reference: "",
    note: "Internal cash note",
    received: true,
  });
  w = await s.checkoutWorkspace(staff, f.patientId);
  expect(w.summary.requestedMinor).toBe(6000);
  expect(w.summary.patientMinor).toBe(10000);
  expect(w.summary.creditOffsetMinor).toBe(4000);
  expect(w.account.allocations).toHaveLength(0);
  const st = await statement(f.patientId),
    view = await s.statementWorkspace(staff, st.id);
  expect(view.snapshot.summary.requestedMinor).toBe(6000);
  expect(JSON.stringify(view.snapshot)).not.toContain("Internal cash note");
  expect(JSON.stringify(view.snapshot)).not.toContain("Internal note should not appear");
});
it("holds disputed balances, honors dated installment caps, and keeps the financial ledger intact", async () => {
  const f = await fixture(),
    before = (await b.billingAccount(staff, f.patientId)).entries,
    arrangement = await task(f, "PAYMENT_ARRANGEMENT", { dueOn: "2099-01-01" });
  let w = await s.checkoutWorkspace(staff, f.patientId);
  expect(w.summary.requestedMinor).toBe(0);
  expect(w.summary.deferredMinor).toBe(10000);
  let t = w.tasks.find((t) => t.id === arrangement.id)!;
  await s.saveCollectionTask(staff, {
    patientId: f.patientId,
    operationKey: randomUUID(),
    taskId: t.id,
    version: t.version,
    collectionsVersion: w.patient.collectionsVersion,
    task: {
      invoiceId: f.invoiceId,
      kind: t.kind,
      status: "OPEN",
      title: t.title,
      note: t.note,
      dueOn: w.today,
      installment: "25.00",
      assigneeId: ctx.userId,
    },
  });
  w = await s.checkoutWorkspace(staff, f.patientId);
  expect(w.summary.requestedMinor).toBe(2500);
  expect(w.summary.deferredMinor).toBe(7500);
  await task(f, "DISPUTE");
  w = await s.checkoutWorkspace(staff, f.patientId);
  expect(w.summary.requestedMinor).toBe(0);
  expect(w.summary.heldMinor).toBe(10000);
  expect(w.summary.deferredMinor).toBe(0);
  expect((await b.billingAccount(staff, f.patientId)).entries).toEqual(before);
  await expect(task(f, "DISPUTE")).rejects.toThrow("already has");
});
it("rejects invalid installments, foreign invoices/assignees and stale task edits while preserving attributed history", async () => {
  const f = await fixture(),
    other = await fixture();
  await expect(task(f, "PAYMENT_ARRANGEMENT", { installment: "101" })).rejects.toThrow(
    "no greater",
  );
  await expect(task(f, "PAYMENT_ARRANGEMENT", { installment: "0" })).rejects.toThrow("positive");
  await expect(task(f, "DISPUTE", { invoiceId: other.invoiceId })).rejects.toThrow("this patient");
  await expect(task(f, "PATIENT_FOLLOWUP", { assigneeId: "unknown-user" })).rejects.toThrow(
    "active billing",
  );
  const result = await task(f),
    w = await s.checkoutWorkspace(staff, f.patientId),
    t = w.tasks.find((t) => t.id === result.id)!,
    input = {
      patientId: f.patientId,
      operationKey: randomUUID(),
      taskId: t.id,
      version: t.version,
      collectionsVersion: w.patient.collectionsVersion,
      task: {
        invoiceId: f.invoiceId,
        kind: t.kind,
        status: "IN_PROGRESS",
        title: t.title,
        note: "Synthetic updated task",
        dueOn: w.today,
        installment: "",
        assigneeId: ctx.userId,
      },
    };
  await s.saveCollectionTask(staff, input);
  await expect(
    s.saveCollectionTask(staff, { ...input, operationKey: randomUUID() }),
  ).rejects.toThrow("changed");
  const events = await owner.collectionEvent.findMany({ where: { taskId: t.id } });
  expect(events).toHaveLength(2);
  await expect(owner.collectionEvent.delete({ where: { id: events[0].id } })).rejects.toThrow();
});
it("records only attested past contact attempts, deduplicates retries, and does not infer consent or rewrite balances", async () => {
  const f = await fixture(),
    t = await task(f),
    w = await s.checkoutWorkspace(staff, f.patientId),
    input = {
      patientId: f.patientId,
      operationKey: randomUUID(),
      taskId: t.id,
      version: 1,
      method: "PHONE",
      outcome: "PROMISE_TO_PAY",
      occurredOn: w.today,
      note: "Synthetic patient promised to call back",
      occurred: true,
    };
  await s.recordContactAttempt(staff, input);
  await s.recordContactAttempt(staff, input);
  await expect(
    s.recordContactAttempt(staff, {
      ...input,
      operationKey: randomUUID(),
      version: 2,
      occurredOn: "2099-01-01",
    }),
  ).rejects.toThrow("future");
  await expect(
    s.recordContactAttempt(staff, {
      ...input,
      operationKey: randomUUID(),
      version: 2,
      occurred: false,
    }),
  ).rejects.toThrow();
  const current = await s.checkoutWorkspace(staff, f.patientId);
  expect(current.events.filter((e) => e.kind === "CONTACT_RECORDED")).toHaveLength(1);
  expect(current.preferences.data).toBeNull();
  expect(current.summary.patientMinor).toBe(w.summary.patientMinor);
});
it("issues one immutable PDF for repeated requests and rejects changed source/account state", async () => {
  const f = await fixture(),
    w = await s.checkoutWorkspace(staff, f.patientId),
    input = {
      patientId: f.patientId,
      operationKey: randomUUID(),
      accountVersion: w.account.patient.billingVersion,
      collectionsVersion: w.patient.collectionsVersion,
      sourceFingerprint: w.sourceFingerprint,
      note: "Synthetic original statement",
      reviewed: true,
    };
  const result = await Promise.all([
    s.createStatement(staff, input),
    s.createStatement(staff, input),
  ]);
  expect(result[0].id).toBe(result[1].id);
  const file = await s.statementFile(staff, result[0].id, "PDF");
  expect(Buffer.from(file.bytes!).subarray(0, 4).toString()).toBe("%PDF");
  await expect(s.createStatement(staff, { ...input, note: "Changed" })).rejects.toThrow(
    "different details",
  );
  await b.recordPayment(staff, {
    patientId: f.patientId,
    invoiceId: f.invoiceId,
    accountVersion: w.account.patient.billingVersion,
    operationKey: randomUUID(),
    amount: "10",
    method: "CASH",
    reference: "",
    note: "Synthetic later payment",
    received: true,
  });
  await expect(s.createStatement(staff, { ...input, operationKey: randomUUID() })).rejects.toThrow(
    "changed",
  );
  expect((await s.statementWorkspace(staff, result[0].id)).stale).toBe(true);
  expect(Buffer.from((await s.statementFile(staff, result[0].id, "PDF")).bytes!)).toEqual(
    Buffer.from(file.bytes!),
  );
  await expect(
    owner.billingStatement.update({
      where: { id: result[0].id },
      data: { snapshot: { spoof: true } },
    }),
  ).rejects.toThrow("immutable");
});
it("requires billing-specific consent and verified current destinations before preparing minimal notification previews", async () => {
  const f = await fixture(),
    st = await statement(f.patientId),
    prepare = {
      patientId: f.patientId,
      operationKey: randomUUID(),
      statementId: st.id,
      channel: "EMAIL",
      confirmed: true,
    };
  await expect(s.prepareStatementDelivery(staff, prepare)).rejects.toThrow("consent");
  await expect(
    preferences(f.patientId, "GRANTED", "UNKNOWN", { recipientsVerified: false }),
  ).rejects.toThrow("Explicitly verify");
  await preferences(f.patientId, "GRANTED", "GRANTED");
  const d = await s.prepareStatementDelivery(staff, prepare),
    view = await s.statementWorkspace(staff, st.id);
  expect(view.deliveries[0].status).toBe("PREPARED");
  expect(view.deliveries[0].body).not.toContain(view.snapshot.patient.lastName);
  expect(view.deliveries[0].body).not.toContain("100.00");
  const input = {
    patientId: f.patientId,
    operationKey: randomUUID(),
    deliveryId: d.id,
    confirmed: true,
  };
  await s.simulateStatementDelivery(staff, input);
  await s.simulateStatementDelivery(staff, input);
  const done = await s.statementWorkspace(staff, st.id);
  expect(done.deliveries[0].status).toBe("SIMULATED");
  expect(done.events.filter((e) => e.kind === "DELIVERY_SIMULATED")).toHaveLength(1);
});
it("blocks prepared notifications after revocation or account/control changes while retaining their original evidence", async () => {
  const f = await fixture();
  await preferences(f.patientId);
  const st = await statement(f.patientId),
    d = await s.prepareStatementDelivery(staff, {
      patientId: f.patientId,
      operationKey: randomUUID(),
      statementId: st.id,
      channel: "EMAIL",
      confirmed: true,
    });
  await preferences(f.patientId, "REVOKED");
  await s.simulateStatementDelivery(staff, {
    patientId: f.patientId,
    operationKey: randomUUID(),
    deliveryId: d.id,
    confirmed: true,
  });
  expect((await s.statementWorkspace(staff, st.id)).deliveries[0].status).toBe("BLOCKED");
  await preferences(f.patientId);
  const another = await s.prepareStatementDelivery(staff, {
    patientId: f.patientId,
    operationKey: randomUUID(),
    statementId: st.id,
    channel: "EMAIL",
    confirmed: true,
  });
  await task(f, "DISPUTE");
  await s.simulateStatementDelivery(staff, {
    patientId: f.patientId,
    operationKey: randomUUID(),
    deliveryId: another.id,
    confirmed: true,
  });
  const view = await s.statementWorkspace(staff, st.id);
  expect(view.stale).toBe(true);
  expect(view.deliveries.every((d) => d.status === "BLOCKED")).toBe(true);
  await expect(
    owner.statementDelivery.update({ where: { id: d.id }, data: { body: "changed" } }),
  ).rejects.toThrow("immutable");
});
it("invalidates prior recipient consent after contact/identity corrections and retains immutable preference evidence", async () => {
  const f = await fixture();
  await preferences(f.patientId);
  const p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  await updatePatientDetails(staff, f.patientId, p.demographicsVersion, {
    ...detailsFromPatient(p),
    email: "changed@example.test",
  });
  const st = await statement(f.patientId);
  await expect(
    s.prepareStatementDelivery(staff, {
      patientId: f.patientId,
      operationKey: randomUUID(),
      statementId: st.id,
      channel: "EMAIL",
      confirmed: true,
    }),
  ).rejects.toThrow("Reverify");
  await expect(
    preferences(f.patientId, "GRANTED", "UNKNOWN", { demographicsVersion: p.demographicsVersion }),
  ).rejects.toThrow("changed");
  await preferences(f.patientId);
  expect(
    (await s.checkoutWorkspace(staff, f.patientId)).events.filter(
      (e) => e.kind === "PREFERENCES_UPDATED",
    ),
  ).toHaveLength(2);
});
it("voids only statement metadata, preserves PDF bytes, and blocks prepared notifications", async () => {
  const f = await fixture();
  await preferences(f.patientId);
  const st = await statement(f.patientId),
    file = await s.statementFile(staff, st.id, "PDF"),
    d = await s.prepareStatementDelivery(staff, {
      patientId: f.patientId,
      operationKey: randomUUID(),
      statementId: st.id,
      channel: "EMAIL",
      confirmed: true,
    });
  await s.voidStatement(staff, {
    patientId: f.patientId,
    operationKey: randomUUID(),
    statementId: st.id,
    version: 1,
    reason: "Synthetic statement correction",
  });
  await s.simulateStatementDelivery(staff, {
    patientId: f.patientId,
    operationKey: randomUUID(),
    deliveryId: d.id,
    confirmed: true,
  });
  const view = await s.statementWorkspace(staff, st.id);
  expect(view.statement.status).toBe("VOID");
  expect(view.deliveries[0].status).toBe("BLOCKED");
  expect(Buffer.from((await s.statementFile(staff, st.id, "PDF")).bytes!)).toEqual(
    Buffer.from(file.bytes!),
  );
  expect((await b.billingAccount(staff, f.patientId)).totals.patientMinor).toBe(10000);
});
it("provides separate patient/insurance/hold task queues and scopes all financial sources by practice and role", async () => {
  const f = await fixture();
  await task(f, "DISPUTE");
  const w = await s.checkoutWorkspace(staff, f.patientId),
    q = await s.collectionsQueue(staff, w.patient.mrn, "holds");
  expect(q.rows.map((r) => r.patient.id)).toEqual([f.patientId]);
  expect(q.rows[0].tasks).toHaveLength(1);
  expect(
    (await s.collectionsQueue(staff, w.patient.mrn, "insurance")).rows[0].summary.insuranceMinor,
  ).toBe(10000);
  const st = await statement(f.patientId);
  await expect(s.checkoutWorkspace(tech, f.patientId)).rejects.toThrow("role");
  await expect(s.statementFile(tech, st.id, "PDF")).rejects.toThrow("role");
  await expect(s.collectionsQueue(tech)).rejects.toThrow("role");
  await expect(s.statementWorkspace({ ...staff, practiceId: "unrelated" }, st.id)).rejects.toThrow(
    "not found",
  );
  expect(
    await inPractice("unrelated", (tx) => tx.billingStatement.findMany({ where: { id: st.id } })),
  ).toEqual([]);
  expect(
    (await patientActivity(tech, f.patientId)).items.some(
      (e) =>
        e.action.startsWith("BILLING_COLLECTION_") ||
        e.action.startsWith("BILLING_STATEMENT_") ||
        e.action === "BILLING_CHECKOUT_VIEWED",
    ),
  ).toBe(false);
});
