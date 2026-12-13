import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { createPatient, updatePatientDetails } from "../src/lib/services";
import { detailsFromPatient } from "../src/lib/patient-details";
import { patientActivity } from "../src/lib/patient-activity";
import { blankPolicy } from "../src/lib/insurance/contract";
import { saveInsurancePolicy } from "../src/lib/insurance/service";
import * as b from "../src/lib/billing/service";
import * as c from "../src/lib/claims/service";
import * as r from "../src/lib/remittances/service";
import { adapterId, type ClaimData } from "../src/lib/claims/contract";
import {
  remittanceAdapterId,
  remittanceSchema,
  remittanceTotals,
  postingPlan,
} from "../src/lib/remittances/contract";
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL),
  ctx: Context = {
    userId: `remittances-${suffix}`,
    name: "Synthetic Remittance Doctor",
    email: `${suffix}@example.test`,
    practiceId: `remittances-${suffix}`,
    practiceName: "Remittance Test",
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
async function draftFixture() {
  const patientId = (
      await createPatient(ctx, {
        firstName: "Synthetic",
        lastName: randomUUID(),
        dateOfBirth: "1990-01-02",
        phone: "",
        email: "",
        guardian: "",
        insurance: "",
        allergies: "Unknown",
        medications: "Unknown",
        medicalHistory: "",
        ocularHistory: "",
      })
    ).id,
    policyId = (await saveInsurancePolicy(staff, { patientId, version: 0, policy })).id,
    invoiceId = (await b.createInvoiceDraft(staff, { patientId, createKey: randomUUID() })).id;
  const line = (responsibility: string) => ({
    id: randomUUID(),
    serviceId,
    serviceDate: "2026-01-10",
    providerId: ctx.userId,
    units: 1,
    procedureCode: "TEST1",
    modifiers: "",
    responsibility,
  });
  await b.saveInvoiceDraft(staff, {
    patientId,
    invoiceId,
    version: 1,
    feeScheduleId: scheduleId,
    lines: [line("PATIENT"), line("INSURANCE_PENDING")],
    notes: "Synthetic",
    responsibilityNote: "Explicit patient charge and insurance-pending service",
    reprice: false,
  });
  await b.reviewInvoice(staff, { patientId, invoiceId, version: 2, reviewed: true });
  await b.issueInvoice(staff, {
    patientId,
    invoiceId,
    version: 3,
    accountVersion: 0,
    operationKey: randomUUID(),
    confirmed: true,
  });
  const claimId = (await c.createClaim(staff, { invoiceId })).id,
    w = await c.claimWorkspace(staff, claimId),
    data: ClaimData = {
      ...w.claim.data,
      policyId,
      patientAddress: address,
      billingProvider: { name: ctx.practiceName, npi: "1234567890", taxId: "123456789", address },
      facility: { name: "Synthetic facility", address },
      providers: [{ providerId: ctx.userId, npi: "1234567890" }],
      diagnoses: ["TESTDX1"],
      lines: w.claim.data.lines.map((l) => ({
        ...l,
        placeOfService: "11",
        diagnosisPointers: [1],
      })),
    };
  return { patientId, policyId, invoiceId, claimId, data };
}
async function saveReview(
  f: Awaited<ReturnType<typeof draftFixture>>,
  extra: Partial<ClaimData> = {},
) {
  let w = await c.claimWorkspace(staff, f.claimId);
  await c.saveClaim(staff, {
    claimId: f.claimId,
    version: w.claim.version,
    data: { ...f.data, ...extra },
  });
  w = await c.claimWorkspace(staff, f.claimId);
  await c.reviewClaim(staff, {
    claimId: f.claimId,
    version: w.claim.version,
    demographicsVersion: w.patient.demographicsVersion,
    insuranceVersion: w.patient.insuranceVersion,
    invoiceVersion: w.invoice.version,
    reviewed: true,
  });
  return c.claimWorkspace(staff, f.claimId);
}
async function queue(f: Awaited<ReturnType<typeof draftFixture>>, scenario = "ACCEPTED") {
  const w = await c.claimWorkspace(staff, f.claimId),
    input = {
      claimId: f.claimId,
      version: w.claim.version,
      idempotencyKey: randomUUID(),
      adapterId,
      scenario,
      sandboxConfirmed: true,
    };
  const result = await c.queueClaim(staff, input);
  return { input, ...result };
}

async function fixture(scenario = "SETTLED", reference = "") {
  const f = await draftFixture();
  await saveReview(f);
  const q = await queue(f);
  await c.processClaimSubmission(staff, { submissionId: q.submissionId, reconcile: false });
  const receipt = await r.simulateRemittance(staff, {
    submissionId: q.submissionId,
    adapterId: remittanceAdapterId,
    requestKey: randomUUID(),
    scenario,
    reference,
  });
  return { ...f, submissionId: q.submissionId, remittanceId: receipt.id };
}
async function review(remittanceId: string, extra = {}) {
  const w = await r.remittanceWorkspace(staff, remittanceId);
  await r.reviewRemittance(staff, {
    remittanceId,
    version: w.remittance.version,
    accountVersion: w.accountVersion,
    sourceFingerprint: w.sourceFingerprint,
    note: "Synthetic source and responsibility verified",
    reviewed: true,
    patientConfirmed: true,
    ...extra,
  });
  return r.remittanceWorkspace(staff, remittanceId);
}
async function post(remittanceId: string) {
  const w = await review(remittanceId),
    input = {
      remittanceId,
      version: w.remittance.version,
      accountVersion: w.accountVersion,
      operationKey: randomUUID(),
      confirmed: true,
    };
  await r.postRemittance(staff, input);
  return input;
}
async function reversal(remittanceId: string, extra = {}) {
  const w = await r.remittanceWorkspace(staff, remittanceId);
  return {
    remittanceId,
    version: w.remittance.version,
    accountVersion: w.accountVersion,
    operationKey: randomUUID(),
    reason: "Synthetic remittance correction",
    confirmed: true,
    ...extra,
  };
}
it("keeps receipt separate from posting, previews exact cents, and requires patient responsibility acknowledgment", async () => {
  const f = await fixture(),
    before = await b.billingAccount(staff, f.patientId),
    w = await r.remittanceWorkspace(staff, f.remittanceId);
  expect(w.remittance.matched).toBe(true);
  expect(w.remittance.status).toBe("RECEIVED");
  expect(w.issues).toEqual([]);
  expect(remittanceTotals(w.remittance.data!)).toEqual({
    billedMinor: 10000,
    allowedMinor: 8000,
    paidMinor: 6000,
    adjustmentMinor: 2000,
    patientMinor: 2000,
    unresolvedMinor: 0,
  });
  expect((await b.billingAccount(staff, f.patientId)).entries).toEqual(before.entries);
  await expect(review(f.remittanceId, { patientConfirmed: false })).rejects.toThrow(
    "Explicitly confirm",
  );
  await expect(
    r.postRemittance(staff, {
      remittanceId: f.remittanceId,
      version: 1,
      accountVersion: w.accountVersion,
      operationKey: randomUUID(),
      confirmed: true,
    }),
  ).rejects.toThrow("Review");
});
it("posts immutable source-linked payments, adjustments and balanced responsibility transfers exactly once", async () => {
  const f = await fixture(),
    input = await post(f.remittanceId);
  await r.postRemittance(staff, input);
  const a = await b.billingAccount(staff, f.patientId);
  expect(a.totals).toEqual({
    patientMinor: 12000,
    insuranceMinor: 0,
    creditMinor: 0,
    netMinor: 12000,
  });
  expect(a.entries.filter((e) => e.remittancePostingId)).toHaveLength(4);
  expect(a.entries.filter((e) => e.kind === "INSURANCE_PAYMENT")[0].amountMinor).toBe(-6000);
  expect(a.entries.filter((e) => e.kind === "PAYMENT")).toHaveLength(0);
  expect(
    a.entries
      .filter((e) => e.kind === "RESPONSIBILITY_TRANSFER")
      .reduce((n, e) => n + e.amountMinor, 0),
  ).toBe(0);
  const source = await r.remittanceSource(staff, f.remittanceId);
  expect(source.postings).toHaveLength(1);
  await expect(
    owner.remittancePosting.update({
      where: { id: source.postings[0].id },
      data: { direction: "REVERSE" },
    }),
  ).rejects.toThrow();
  await expect(
    owner.remittance.update({ where: { id: source.id }, data: { rawPayload: "spoof" } }),
  ).rejects.toThrow("immutable");
});
it("deduplicates identical source references and request retries but quarantines conflicting duplicate contents", async () => {
  const f = await fixture("SETTLED", "SYN-DUP"),
    input = {
      submissionId: f.submissionId,
      adapterId: remittanceAdapterId,
      requestKey: randomUUID(),
      scenario: "SETTLED",
      reference: "SYN-DUP",
    };
  const same = await r.simulateRemittance(staff, input);
  expect(same.id).toBe(f.remittanceId);
  expect((await r.simulateRemittance(staff, input)).id).toBe(f.remittanceId);
  await expect(r.simulateRemittance(staff, { ...input, scenario: "PARTIAL" })).rejects.toThrow(
    "different",
  );
  const conflict = await r.simulateRemittance(staff, {
      ...input,
      requestKey: randomUUID(),
      scenario: "PARTIAL",
    }),
    w = await r.remittanceWorkspace(staff, conflict.id);
  expect(w.remittance.status).toBe("EXCEPTION");
  expect(w.remittance.duplicateOfId).toBe(f.remittanceId);
  await expect(review(conflict.id)).rejects.toThrow("cannot be reviewed");
  expect((await r.remittanceSource(staff, f.remittanceId)).requests).toHaveLength(2);
});
it.each(["UNMATCHED", "UNBALANCED", "MALFORMED", "WRONG_PAYER", "MISSING_REASON"])(
  "retains %s as an unpostable exception with no ledger effect",
  async (scenario) => {
    const f = await fixture(scenario),
      w = await r.remittanceWorkspace(staff, f.remittanceId);
    expect(w.remittance.status).toBe("EXCEPTION");
    expect(w.issues.length).toBeGreaterThan(0);
    await expect(review(f.remittanceId)).rejects.toThrow("cannot be reviewed");
    expect((await b.billingAccount(staff, f.patientId)).totals).toEqual({
      patientMinor: 10000,
      insuranceMinor: 10000,
      creditMinor: 0,
      netMinor: 20000,
    });
    expect((await r.remittanceSource(staff, f.remittanceId)).rawPayload).toBeTruthy();
  },
);
it("preserves denial/unknown amounts, records follow-up without patient liability, and retains partial insurance balances", async () => {
  const denied = await fixture("DENIED");
  await post(denied.remittanceId);
  const a = await b.billingAccount(staff, denied.patientId);
  expect(a.totals.patientMinor).toBe(10000);
  expect(a.totals.insuranceMinor).toBe(10000);
  expect(a.entries.filter((e) => e.remittancePostingId)).toHaveLength(0);
  const w = await r.remittanceWorkspace(staff, denied.remittanceId);
  expect(w.remittance.data!.lines[0].allowedMinor).toBeNull();
  expect(
    (await r.remittanceInbox(staff, "", "attention")).rows.some(
      (x) => x.id === denied.remittanceId,
    ),
  ).toBe(true);
  const partial = await fixture("PARTIAL");
  await post(partial.remittanceId);
  expect((await b.billingAccount(staff, partial.patientId)).totals).toEqual({
    patientMinor: 12000,
    insuranceMinor: 3000,
    creditMinor: 0,
    netMinor: 15000,
  });
});
it("guards review/post against stale source or account changes and serializes competing posting operations", async () => {
  const f = await fixture(),
    w = await r.remittanceWorkspace(staff, f.remittanceId),
    p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  await updatePatientDetails(staff, f.patientId, p.demographicsVersion, {
    ...detailsFromPatient(p),
    firstName: "Corrected Synthetic",
  });
  await expect(
    r.reviewRemittance(staff, {
      remittanceId: f.remittanceId,
      version: 1,
      accountVersion: w.accountVersion,
      sourceFingerprint: w.sourceFingerprint,
      note: "Synthetic review",
      reviewed: true,
      patientConfirmed: true,
    }),
  ).rejects.toThrow("changed");
  const current = await review(f.remittanceId),
    input = {
      remittanceId: f.remittanceId,
      version: current.remittance.version,
      accountVersion: current.accountVersion,
      operationKey: randomUUID(),
      confirmed: true,
    };
  const results = await Promise.allSettled([
    r.postRemittance(staff, input),
    r.postRemittance(staff, { ...input, operationKey: randomUUID() }),
  ]);
  expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect((await r.remittanceSource(staff, f.remittanceId)).postings).toHaveLength(1);
  await expect(r.postRemittance(staff, { ...input, confirmed: false })).rejects.toThrow();
});
it("rejects a reviewed posting after a patient payment changes the account and prevents a second active adjudication", async () => {
  const f = await fixture(),
    w = await review(f.remittanceId);
  await b.recordPayment(staff, {
    patientId: f.patientId,
    accountVersion: w.accountVersion,
    operationKey: randomUUID(),
    amount: "1",
    method: "CASH",
    reference: "",
    note: "Synthetic cash received",
    received: true,
  });
  await expect(
    r.postRemittance(staff, {
      remittanceId: f.remittanceId,
      version: w.remittance.version,
      accountVersion: w.accountVersion,
      operationKey: randomUUID(),
      confirmed: true,
    }),
  ).rejects.toThrow("another session");
  await post(f.remittanceId);
  const another = await r.simulateRemittance(staff, {
    submissionId: f.submissionId,
    adapterId: remittanceAdapterId,
    requestKey: randomUUID(),
    scenario: "SETTLED",
    reference: "SECOND-REPORT",
  });
  await expect(review(another.id)).rejects.toThrow("active remittance");
});
it("requires admin reversals, preserves original invoice/receipt sources, restores balances and permits a reviewed replacement", async () => {
  const f = await fixture(),
    pdf = Buffer.from((await b.billingPdf(staff, "INVOICE", f.invoiceId)).bytes);
  await post(f.remittanceId);
  await expect(r.reverseRemittance(staff, await reversal(f.remittanceId))).rejects.toThrow("role");
  const payload = await reversal(f.remittanceId);
  await r.reverseRemittance(ctx, payload);
  await r.reverseRemittance(ctx, payload);
  const a = await b.billingAccount(staff, f.patientId);
  expect(a.totals).toEqual({
    patientMinor: 10000,
    insuranceMinor: 10000,
    creditMinor: 0,
    netMinor: 20000,
  });
  expect(a.entries.filter((e) => e.kind === "REVERSAL")).toHaveLength(4);
  expect(Buffer.from((await b.billingPdf(staff, "INVOICE", f.invoiceId)).bytes)).toEqual(pdf);
  const replacement = await r.simulateRemittance(staff, {
    submissionId: f.submissionId,
    adapterId: remittanceAdapterId,
    requestKey: randomUUID(),
    scenario: "PARTIAL",
    reference: "CORRECTED-SOURCE",
  });
  await post(replacement.id);
  expect((await r.remittanceWorkspace(staff, f.remittanceId)).remittance.status).toBe("REVERSED");
  expect((await r.remittanceSource(staff, f.remittanceId)).postings).toHaveLength(2);
});
it("requires dependent payment allocations to be unapplied before reversing transferred responsibility", async () => {
  const f = await fixture();
  await post(f.remittanceId);
  let a = await b.billingAccount(staff, f.patientId);
  await b.recordPayment(staff, {
    patientId: f.patientId,
    invoiceId: f.invoiceId,
    accountVersion: a.patient.billingVersion,
    operationKey: randomUUID(),
    amount: "120",
    method: "CASH",
    reference: "",
    note: "Synthetic patient balance received",
    received: true,
  });
  await expect(r.reverseRemittance(ctx, await reversal(f.remittanceId))).rejects.toThrow("Unapply");
  a = await b.billingAccount(staff, f.patientId);
  await b.reverseAllocation(ctx, {
    patientId: f.patientId,
    accountVersion: a.patient.billingVersion,
    operationKey: randomUUID(),
    allocationId: a.allocations[0].id,
    reason: "Synthetic reversal preparation",
  });
  await r.reverseRemittance(ctx, await reversal(f.remittanceId));
  a = await b.billingAccount(staff, f.patientId);
  expect(a.totals).toEqual({
    patientMinor: 10000,
    insuranceMinor: 10000,
    creditMinor: 12000,
    netMinor: 8000,
  });
});
it("blocks claim closure/invoice void while posted and records attributed source dismissal without deleting evidence", async () => {
  const f = await fixture();
  await post(f.remittanceId);
  const claim = await c.claimWorkspace(staff, f.claimId);
  await expect(
    c.closeClaimSimulation(ctx, {
      claimId: f.claimId,
      version: claim.claim.version,
      reason: "Synthetic close",
      confirmed: true,
    }),
  ).rejects.toThrow("remittance posting");
  const a = await b.billingAccount(staff, f.patientId);
  await expect(
    b.voidInvoice(ctx, {
      patientId: f.patientId,
      invoiceId: f.invoiceId,
      version: a.invoices[0].version,
      accountVersion: a.patient.billingVersion,
      operationKey: randomUUID(),
      reason: "Synthetic void",
    }),
  ).rejects.toThrow("remittance posting");
  await expect(
    r.dismissRemittance(staff, {
      remittanceId: f.remittanceId,
      version: 3,
      reason: "Cannot dismiss posted",
    }),
  ).rejects.toThrow("Posted");
  const invalid = await fixture("UNMATCHED"),
    w = await r.remittanceWorkspace(staff, invalid.remittanceId);
  await r.dismissRemittance(staff, {
    remittanceId: invalid.remittanceId,
    version: w.remittance.version,
    reason: "Synthetic mismatched report replaced",
  });
  const source = await r.remittanceSource(staff, invalid.remittanceId);
  expect(source.status).toBe("DISMISSED");
  await expect(
    owner.remittanceEvent.delete({ where: { id: source.events[0].id } }),
  ).rejects.toThrow();
});
it("enforces roles and practice/patient source boundaries and excludes financial activity from technicians", async () => {
  const f = await fixture();
  await expect(r.remittanceWorkspace(tech, f.remittanceId)).rejects.toThrow("role");
  await expect(r.remittanceSource(tech, f.remittanceId)).rejects.toThrow("role");
  await expect(r.remittanceInbox(tech)).rejects.toThrow("role");
  await expect(
    r.remittanceWorkspace({ ...staff, practiceId: "other" }, f.remittanceId),
  ).rejects.toThrow("not found");
  expect(
    await inPractice("other", (tx) => tx.remittance.findMany({ where: { id: f.remittanceId } })),
  ).toEqual([]);
  expect(
    (await patientActivity(tech, f.patientId)).items.some((e) =>
      e.action.startsWith("BILLING_REMITTANCE_"),
    ),
  ).toBe(false);
  await expect(
    r.simulateRemittance(staff, {
      submissionId: f.submissionId,
      adapterId: "live-vendor",
      requestKey: randomUUID(),
      scenario: "SETTLED",
      reference: "X",
    }),
  ).rejects.toThrow();
});
it("refuses fractional/negative source cents and never creates zero-value ledger entries", async () => {
  const f = await fixture(),
    w = await r.remittanceWorkspace(staff, f.remittanceId),
    data = w.remittance.data!;
  expect(remittanceSchema.safeParse({ ...data, paymentTotalMinor: 0.5 }).success).toBe(false);
  expect(
    remittanceSchema.safeParse({
      ...data,
      lines: data.lines.map((l) => ({ ...l, patientMinor: -1 })),
    }).success,
  ).toBe(false);
  expect(
    postingPlan({
      ...data,
      lines: data.lines.map((l) => ({ ...l, paidMinor: 0, adjustmentMinor: 0, patientMinor: 0 })),
    }),
  ).toEqual([]);
});
