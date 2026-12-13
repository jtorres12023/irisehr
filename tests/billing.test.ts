import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import {
  createPatient,
  startEncounter,
  saveEncounter,
  signEncounter,
  updatePatientDetails,
} from "../src/lib/services";
import { detailsFromPatient } from "../src/lib/patient-details";
import { patientActivity } from "../src/lib/patient-activity";
import {
  parseMoney,
  moneyInput,
  invoiceBalance,
  paymentAvailable,
} from "../src/lib/billing/contract";
import * as b from "../src/lib/billing/service";
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const ctx: Context = {
  userId: `billing-${suffix}`,
  name: "Synthetic Billing Doctor",
  email: `${suffix}@example.test`,
  practiceId: `billing-${suffix}`,
  practiceName: "Billing Test",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["ADMIN", "OPTOMETRIST"],
};
const staff = { ...ctx, roles: ["FRONT_DESK"] as Context["roles"] },
  tech = { ...ctx, roles: ["TECHNICIAN"] as Context["roles"] };
let patientId: string,
  otherPatientId: string,
  encounterId: string,
  serviceId: string,
  scheduleId: string,
  invoiceId: string,
  paymentId: string;
const account = () => b.billingAccount(staff, patientId);
const financial = async (extra = {}) => ({
  patientId,
  accountVersion: (await account()).patient.billingVersion,
  operationKey: randomUUID(),
  ...extra,
});
const line = (responsibility: "PATIENT" | "INSURANCE_PENDING" = "PATIENT", extra = {}) => ({
  id: randomUUID(),
  serviceId,
  serviceDate: "2026-01-10",
  providerId: ctx.userId,
  units: 1,
  procedureCode: "STAFF-REFERENCE",
  modifiers: "",
  responsibility,
  ...extra,
});
async function draft(lines = [line()], encounter?: string) {
  const { id } = await b.createInvoiceDraft(staff, {
    patientId,
    createKey: randomUUID(),
    ...(encounter ? { encounterId: encounter } : {}),
  });
  await b.saveInvoiceDraft(staff, {
    patientId,
    invoiceId: id,
    version: 1,
    feeScheduleId: scheduleId,
    lines,
    notes: "Synthetic invoice",
    responsibilityNote: "Explicit synthetic self-pay election / pending payer review",
    reprice: false,
  });
  return id;
}
async function issue(id: string) {
  let w = await b.invoiceWorkspace(staff, id);
  await b.reviewInvoice(staff, {
    patientId,
    invoiceId: id,
    version: w.invoice.version,
    reviewed: true,
  });
  w = await b.invoiceWorkspace(staff, id);
  const payload = await financial({ invoiceId: id, version: w.invoice.version, confirmed: true });
  await b.issueInvoice(staff, payload);
  return payload;
}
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
  const p = {
    firstName: "Synthetic",
    lastName: suffix,
    dateOfBirth: "1990-01-02",
    phone: "",
    email: "",
    guardian: "",
    insurance: "",
    allergies: "Unknown",
    medications: "Unknown",
    medicalHistory: "",
    ocularHistory: "",
  };
  patientId = (await createPatient(ctx, p)).id;
  otherPatientId = (await createPatient(ctx, { ...p, firstName: "Other" })).id;
  serviceId = (
    await b.saveBillingService(ctx, {
      version: 0,
      code: "LOCAL",
      name: "Synthetic service",
      procedureCode: "",
      active: true,
    })
  ).id;
  scheduleId = (await b.createFeeSchedule(ctx, { name: "Synthetic cash fees" })).id;
  await b.setFeeRate(ctx, {
    scheduleId,
    serviceId,
    version: 1,
    effectiveFrom: "2026-01-01",
    amount: "10.25",
  });
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
it("parses USD exactly and rejects ambiguous, negative, fractional-cent and excessive inputs", () => {
  expect(parseMoney("0.29")).toBe(29);
  expect(parseMoney("10000000.00")).toBe(1_000_000_000);
  expect(moneyInput(1025)).toBe("10.25");
  for (const v of ["-1", "1e3", "0.001", "1,000", "10000000.01", "NaN", ""])
    expect(() => parseMoney(v)).toThrow();
});
it("keeps signing clinical only and derives a minimal signed-visit charge queue", async () => {
  const visit = await startEncounter(ctx, { patientId, template: "COMPREHENSIVE" });
  encounterId = visit.id;
  await saveEncounter(
    ctx,
    visit.id,
    1,
    {
      measuredAt: new Date().toISOString(),
      complaint: "Synthetic",
      assessment: "Synthetic assessment",
      plan: "Synthetic plan",
      sphereOD: "-1.00",
    },
    "Synthetic diagnosis",
    "Synthetic procedure text",
  );
  await signEncounter(ctx, visit.id, 2);
  expect((await account()).entries).toHaveLength(0);
  const queue = await b.billingDashboard(staff);
  const handoff = queue.visits.find((v) => v.id === visit.id)!;
  expect(handoff.procedureCodes).toBe("Synthetic procedure text");
  expect(handoff).not.toHaveProperty("findings");
  expect(
    (await b.createInvoiceDraft(staff, { patientId, encounterId, createKey: randomUUID() })).id,
  ).toBe(
    (await b.createInvoiceDraft(staff, { patientId, encounterId, createKey: randomUUID() })).id,
  );
});
it("versions date-effective prices, retains saved prices until an explicit refresh, and rejects stale saves", async () => {
  invoiceId = await draft([line(), line("INSURANCE_PENDING")], encounterId);
  let w = await b.invoiceWorkspace(staff, invoiceId);
  expect(w.invoice.totalMinor).toBe(2050);
  await b.setFeeRate(ctx, {
    scheduleId,
    serviceId,
    version: 2,
    effectiveFrom: "2026-01-01",
    amount: "12.35",
  });
  await b.setFeeRate(ctx, {
    scheduleId,
    serviceId,
    version: 3,
    effectiveFrom: "2026-02-01",
    amount: "20.00",
  });
  const save = {
    patientId,
    invoiceId,
    version: w.invoice.version,
    feeScheduleId: scheduleId,
    lines: w.invoice.data.lines.map(
      ({
        id,
        serviceId,
        serviceDate,
        providerId,
        units,
        procedureCode,
        modifiers,
        responsibility,
      }) => ({
        id,
        serviceId,
        serviceDate,
        providerId,
        units,
        procedureCode,
        modifiers,
        responsibility,
      }),
    ),
    notes: "Updated note",
    responsibilityNote: w.invoice.data.responsibilityNote,
    reprice: false,
  };
  await b.saveInvoiceDraft(staff, save);
  await expect(b.saveInvoiceDraft(staff, save)).rejects.toThrow("changed");
  w = await b.invoiceWorkspace(staff, invoiceId);
  expect(w.invoice.totalMinor).toBe(2050);
  await b.saveInvoiceDraft(staff, { ...save, version: w.invoice.version, reprice: true });
  w = await b.invoiceWorkspace(staff, invoiceId);
  expect(w.invoice.totalMinor).toBe(2470);
  expect(w.invoice.data.lines[0].unitPriceMinor).toBe(1235);
  const catalog = await b.billingCatalog(staff);
  expect(catalog.rates).toHaveLength(3);
  await expect(
    owner.billingFeeRate.update({ where: { id: catalog.rates[0].id }, data: { amountMinor: 0 } }),
  ).rejects.toThrow();
  await expect(
    b.setFeeRate(ctx, {
      scheduleId,
      serviceId,
      version: 1,
      effectiveFrom: "2026-01-01",
      amount: "1",
    }),
  ).rejects.toThrow("changed");
});
it("requires responsibility review, rejects future service dates, and leaves drafts unposted", async () => {
  const id = await draft([line("PATIENT", { responsibility: "UNASSIGNED" })]);
  await expect(
    b.reviewInvoice(staff, { patientId, invoiceId: id, version: 2, reviewed: true }),
  ).rejects.toThrow("responsibility");
  await expect(
    b.issueInvoice(staff, await financial({ invoiceId: id, version: 2, confirmed: true })),
  ).rejects.toThrow("Review");
  expect((await account()).entries).toHaveLength(0);
  const future = await draft([line("PATIENT", { serviceDate: "2099-01-01" })]);
  await expect(
    b.reviewInvoice(staff, { patientId, invoiceId: future, version: 2, reviewed: true }),
  ).rejects.toThrow("Future");
});
it("invalidates invoice review on patient identity edits, issues once, and preserves immutable snapshots/PDFs", async () => {
  let w = await b.invoiceWorkspace(staff, invoiceId);
  await b.reviewInvoice(staff, {
    patientId,
    invoiceId,
    version: w.invoice.version,
    reviewed: true,
  });
  const p = await owner.patient.findUniqueOrThrow({ where: { id: patientId } });
  await updatePatientDetails(staff, patientId, p.demographicsVersion, {
    ...detailsFromPatient(p),
    firstName: "Updated Synthetic",
  });
  w = await b.invoiceWorkspace(staff, invoiceId);
  await expect(
    b.issueInvoice(
      staff,
      await financial({ invoiceId, version: w.invoice.version, confirmed: true }),
    ),
  ).rejects.toThrow("Patient details changed");
  const payload = await issue(invoiceId);
  await b.issueInvoice(staff, payload);
  const a = await account();
  expect(a.entries.filter((e) => e.kind === "CHARGE")).toHaveLength(2);
  expect(a.totals).toEqual({
    patientMinor: 1235,
    insuranceMinor: 1235,
    creditMinor: 0,
    netMinor: 2470,
  });
  expect((await b.billingDashboard(staff)).visits.some((v) => v.id === encounterId)).toBe(false);
  const pdf = await b.billingPdf(staff, "INVOICE", invoiceId);
  expect(Buffer.from(pdf.bytes).subarray(0, 4).toString()).toBe("%PDF");
  await expect(
    owner.billingInvoice.update({ where: { id: invoiceId }, data: { totalMinor: 1 } }),
  ).rejects.toThrow();
  await b.setFeeRate(ctx, {
    scheduleId,
    serviceId,
    version: 4,
    effectiveFrom: "2026-01-01",
    amount: "99.99",
  });
  expect(Buffer.from((await b.billingPdf(staff, "INVOICE", invoiceId)).bytes)).toEqual(
    Buffer.from(pdf.bytes),
  );
  await expect(b.issueInvoice(staff, { ...payload, confirmed: false })).rejects.toThrow();
});
it("records an overpayment once, applies only confirmed patient responsibility, and retains excess as credit", async () => {
  const payload = await financial({
    invoiceId,
    amount: "20.00",
    method: "CASH",
    reference: "",
    note: "Synthetic cash received",
    received: true,
  });
  const result = await b.recordPayment(staff, payload);
  paymentId = result.entryId!;
  expect((await b.recordPayment(staff, payload)).entryId).toBe(paymentId);
  await expect(b.recordPayment(staff, { ...payload, amount: "21.00" })).rejects.toThrow(
    "different details",
  );
  const a = await account();
  expect(a.totals).toEqual({
    patientMinor: 0,
    insuranceMinor: 1235,
    creditMinor: 765,
    netMinor: 470,
  });
  expect(a.allocations).toHaveLength(1);
  expect(paymentAvailable(paymentId, a.entries, a.allocations)).toBe(765);
  expect((await b.billingPdf(staff, "RECEIPT", paymentId)).bytes.length).toBeGreaterThan(100);
  await expect(
    b.recordPayment(
      staff,
      await financial({
        invoiceId,
        amount: "1",
        method: "CASH",
        reference: "",
        note: "Not patient due",
        received: true,
      }),
    ),
  ).rejects.toThrow("no confirmed patient balance");
});
it("rejects card numbers, missing external references, and unconfirmed or stale payments without posting", async () => {
  const base = await financial({
    amount: "1",
    method: "EXTERNAL_CARD",
    reference: "4111 1111 1111 1111",
    note: "Synthetic external payment",
    received: true,
  });
  await expect(b.recordPayment(staff, base)).rejects.toThrow("card number");
  await expect(b.recordPayment(staff, { ...base, reference: "" })).rejects.toThrow("reference");
  await expect(
    b.recordPayment(staff, { ...base, reference: "Synthetic-reference", received: false }),
  ).rejects.toThrow();
  await expect(
    b.recordPayment(staff, { ...base, accountVersion: 0, reference: "Synthetic-reference" }),
  ).rejects.toThrow("another session");
  expect((await account()).entries.filter((e) => e.kind === "PAYMENT")).toHaveLength(1);
});
it("serializes competing credit allocations, disallows over-allocation and preserves total account value", async () => {
  const id = await draft();
  await issue(id);
  const base = await financial({ invoiceId: id, sourceEntryId: paymentId, amount: "5" }),
    results = await Promise.allSettled([
      b.allocateCredit(staff, base),
      b.allocateCredit(staff, { ...base, operationKey: randomUUID() }),
    ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const a = await account();
  expect(a.totals.creditMinor).toBe(265);
  expect(invoiceBalance(id, a.entries, a.allocations).patientMinor).toBe(9499);
  await expect(
    b.allocateCredit(
      staff,
      await financial({ invoiceId: id, sourceEntryId: paymentId, amount: "3" }),
    ),
  ).rejects.toThrow("enough");
});
it("requires administrative correction authority and unapplication before payment reversal", async () => {
  await expect(
    b.adjustInvoice(
      staff,
      await financial({
        invoiceId,
        amount: "1",
        responsibility: "PATIENT",
        reason: "Synthetic correction",
      }),
    ),
  ).rejects.toThrow("role");
  await expect(
    b.reverseEntry(
      ctx,
      await financial({ entryId: paymentId, reason: "Synthetic mistaken payment" }),
    ),
  ).rejects.toThrow("Unapply");
  await expect(
    b.adjustInvoice(
      ctx,
      await financial({
        invoiceId,
        amount: "1",
        responsibility: "PATIENT",
        reason: "Already paid",
      }),
    ),
  ).rejects.toThrow("exceeds");
  await b.adjustInvoice(
    ctx,
    await financial({
      invoiceId,
      amount: "2.35",
      responsibility: "INSURANCE_PENDING",
      reason: "Synthetic pending charge write-off",
    }),
  );
  let a = await account();
  expect(invoiceBalance(invoiceId, a.entries, a.allocations).insuranceMinor).toBe(1000);
  const entry = a.entries.find((e) => e.kind === "ADJUSTMENT")!;
  await b.reverseEntry(
    ctx,
    await financial({ entryId: entry.id, reason: "Synthetic credit reversal" }),
  );
  a = await account();
  expect(invoiceBalance(invoiceId, a.entries, a.allocations).insuranceMinor).toBe(1235);
  await expect(
    b.reverseEntry(ctx, await financial({ entryId: entry.id, reason: "Repeated correction" })),
  ).rejects.toThrow("unreversed");
});
it("voids issued invoices atomically, restores applied credit, retains original PDFs and allows a replacement", async () => {
  let w = await b.invoiceWorkspace(staff, invoiceId);
  const bytes = Buffer.from((await b.billingPdf(staff, "INVOICE", invoiceId)).bytes);
  await expect(
    b.voidInvoice(
      staff,
      await financial({ invoiceId, version: w.invoice.version, reason: "Synthetic correction" }),
    ),
  ).rejects.toThrow("role");
  const payload = await financial({
    invoiceId,
    version: w.invoice.version,
    reason: "Synthetic replacement invoice needed",
  });
  await b.voidInvoice(ctx, payload);
  await b.voidInvoice(ctx, payload);
  const a = await account();
  expect(invoiceBalance(invoiceId, a.entries, a.allocations).totalMinor).toBe(0);
  expect(a.totals.creditMinor).toBe(1500);
  w = await b.invoiceWorkspace(staff, invoiceId);
  expect(w.invoice.status).toBe("VOID");
  expect(Buffer.from((await b.billingPdf(staff, "INVOICE", invoiceId)).bytes)).toEqual(bytes);
  const replacement = await b.createInvoiceDraft(staff, {
    patientId,
    encounterId,
    createKey: randomUUID(),
  });
  expect(replacement.id).not.toBe(invoiceId);
  await expect(owner.billingEntry.delete({ where: { id: paymentId } })).rejects.toThrow();
});
it("unapplies remaining allocations and reverses a payment with append-only records", async () => {
  let a = await account();
  for (const allocation of a.allocations.filter(
    (l) => !l.reversesId && !a.allocations.some((n) => n.reversesId === l.id),
  ))
    await b.reverseAllocation(
      ctx,
      await financial({ allocationId: allocation.id, reason: "Synthetic payment correction" }),
    );
  const payload = await financial({
    entryId: paymentId,
    reason: "Synthetic payment record was incorrect",
  });
  await b.reverseEntry(ctx, payload);
  a = await account();
  expect(a.totals.creditMinor).toBe(0);
  expect(paymentAvailable(paymentId, a.entries, a.allocations)).toBe(0);
  expect(a.entries.find((e) => e.id === paymentId)?.amountMinor).toBe(-2000);
  expect(a.entries.find((e) => e.reversesId === paymentId)?.amountMinor).toBe(2000);
});
it("enforces role and practice/patient scope for accounts, PDFs, catalog changes, and financial posting", async () => {
  await expect(b.billingAccount(tech, patientId)).rejects.toThrow("role");
  await expect(b.billingCatalog(tech)).rejects.toThrow("role");
  await expect(b.billingPdf(tech, "INVOICE", invoiceId)).rejects.toThrow("role");
  await expect(
    b.saveBillingService(staff, {
      version: 0,
      code: "X",
      name: "X",
      procedureCode: "",
      active: true,
    }),
  ).rejects.toThrow("role");
  expect(
    await inPractice("unrelated", (tx) => tx.billingEntry.findMany({ where: { patientId } })),
  ).toEqual([]);
  await expect(b.billingAccount({ ...staff, practiceId: "unrelated" }, patientId)).rejects.toThrow(
    "not found",
  );
  await expect(
    b.recordPayment(staff, {
      ...(await financial({
        invoiceId,
        amount: "1",
        method: "CASH",
        reference: "",
        note: "Cross patient",
        received: true,
      })),
      patientId: otherPatientId,
      accountVersion: 0,
    }),
  ).rejects.toThrow("belonging");
  const activity = await patientActivity(tech, patientId);
  expect(activity.items.some((e) => e.action.startsWith("BILLING_"))).toBe(false);
});
it("can issue a zero-dollar reviewed service without zero ledger entries", async () => {
  const s = (await b.billingCatalog(ctx)).schedules.find((s) => s.id === scheduleId)!;
  await b.setFeeRate(ctx, {
    scheduleId,
    serviceId,
    version: s.version,
    effectiveFrom: "2026-01-01",
    amount: "0.00",
  });
  const id = await draft();
  await issue(id);
  const a = await account();
  expect(a.invoices.find((i) => i.id === id)?.totalMinor).toBe(0);
  expect(a.entries.filter((e) => e.invoiceId === id)).toHaveLength(0);
});
