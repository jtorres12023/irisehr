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
import {
  adapterId,
  claimIssues,
  validateAck,
  type ClaimData,
  type ClaimSnapshot,
  type ClaimAck,
} from "../src/lib/claims/contract";
import { claimsAdapter } from "../src/lib/claims/adapters";
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL),
  ctx: Context = {
    userId: `claims-${suffix}`,
    name: "Synthetic Claims Doctor",
    email: `${suffix}@example.test`,
    practiceId: `claims-${suffix}`,
    practiceName: "Claims Test",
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
    amount: "10.25",
  });
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function fixture() {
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
async function saveReview(f: Awaited<ReturnType<typeof fixture>>, extra: Partial<ClaimData> = {}) {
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
async function queue(f: Awaited<ReturnType<typeof fixture>>, scenario = "ACCEPTED") {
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
it("creates one claim per invoice, includes only insurance-pending lines, and validates all saved source fields", async () => {
  const f = await fixture(),
    initial = await c.claimWorkspace(staff, f.claimId);
  expect((await c.createClaim(staff, { invoiceId: f.invoiceId })).id).toBe(f.claimId);
  expect(initial.claim.data.lines).toHaveLength(1);
  expect(initial.issues.length).toBeGreaterThan(5);
  await expect(
    c.reviewClaim(staff, {
      claimId: f.claimId,
      version: 1,
      demographicsVersion: 0,
      insuranceVersion: 1,
      invoiceVersion: 4,
      reviewed: true,
    }),
  ).rejects.toThrow("address");
  const w = await saveReview(f);
  expect(w.issues).toEqual([]);
  expect(w.claim.reviewedSnapshot?.totalMinor).toBe(1025);
  expect(w.claim.reviewedSnapshot?.services).toHaveLength(1);
  expect(w.claim.reviewedSnapshot?.services[0].responsibility).toBe("INSURANCE_PENDING");
});
it("rejects cross-patient coverage, duplicate/missing invoice lines, diagnosis pointers and unsupported secondary coverage", async () => {
  const f = await fixture(),
    other = await fixture();
  await expect(
    c.saveClaim(staff, {
      claimId: f.claimId,
      version: 1,
      data: { ...f.data, policyId: other.policyId },
    }),
  ).rejects.toThrow("belonging");
  await expect(
    c.saveClaim(staff, {
      claimId: f.claimId,
      version: 1,
      data: { ...f.data, lines: [f.data.lines[0], f.data.lines[0]] },
    }),
  ).rejects.toThrow("exactly once");
  expect(
    claimIssues(
      { ...f.data, lines: f.data.lines.map((l) => ({ ...l, diagnosisPointers: [2] })) },
      (await c.claimWorkspace(staff, f.claimId)).invoice.data.lines.filter(
        (l) => l.responsibility === "INSURANCE_PENDING",
      ),
      { ...policy, priority: 2 },
      false,
    ).join(" "),
  ).toContain("primary");
  await c.saveClaim(staff, { claimId: f.claimId, version: 1, data: { ...f.data, diagnoses: [] } });
  const w = await c.claimWorkspace(staff, f.claimId);
  expect(w.issues.join(" ")).toContain("diagnosis");
});
it("makes queuing idempotent, retains reviewed snapshots, and serializes competing queue requests", async () => {
  const f = await fixture(),
    w = await saveReview(f),
    input = {
      claimId: f.claimId,
      version: w.claim.version,
      idempotencyKey: randomUUID(),
      adapterId,
      scenario: "ACCEPTED",
      sandboxConfirmed: true,
    };
  const results = await Promise.all([c.queueClaim(staff, input), c.queueClaim(staff, input)]);
  expect(results[0].submissionId).toBe(results[1].submissionId);
  await expect(c.queueClaim(staff, { ...input, scenario: "TIMEOUT" })).rejects.toThrow("different");
  await expect(c.queueClaim(staff, { ...input, idempotencyKey: randomUUID() })).rejects.toThrow(
    "latest",
  );
  expect((await c.claimWorkspace(staff, f.claimId)).claim.submissions).toHaveLength(1);
  await expect(
    owner.claimSubmission.update({
      where: { id: results[0].submissionId },
      data: { scenario: "TIMEOUT" },
    }),
  ).rejects.toThrow("immutable");
});
it("rejects source identity changes after review and blocks changed coverage at dispatch while allowing a fresh review", async () => {
  const f = await fixture();
  await saveReview(f);
  const p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  await updatePatientDetails(staff, p.id, p.demographicsVersion, {
    ...detailsFromPatient(p),
    firstName: "Corrected Synthetic",
  });
  await expect(queue(f)).rejects.toThrow("changed after review");
  await saveReview(f);
  const queued = await queue(f);
  await saveInsurancePolicy(staff, {
    patientId: f.patientId,
    policyId: f.policyId,
    version: 1,
    policy: { ...policy, memberId: "UPDATED-SYN" },
  });
  await c.processClaimSubmission(staff, { submissionId: queued.submissionId, reconcile: false });
  let w = await c.claimWorkspace(staff, f.claimId);
  expect(w.claim.status).toBe("DRAFT");
  expect(w.claim.submissions[0].status).toBe("BLOCKED");
  expect(w.claim.submissions[0].responses).toHaveLength(0);
  await saveReview(f);
  const next = await queue(f);
  expect(next.submissionId).not.toBe(queued.submissionId);
});
it("processes a queued simulation once, preserves staged acknowledgments, and never changes ledger balances", async () => {
  const f = await fixture();
  await saveReview(f);
  const q = await queue(f),
    before = await b.billingAccount(staff, f.patientId);
  await Promise.all([
    c.processClaimSubmission(staff, { submissionId: q.submissionId, reconcile: false }),
    c.processClaimSubmission(staff, { submissionId: q.submissionId, reconcile: false }),
  ]);
  const w = await c.claimWorkspace(staff, f.claimId);
  expect(w.claim.status).toBe("ACCEPTED");
  expect(w.claim.submissions[0].responses).toHaveLength(1);
  expect(w.claim.submissions[0].responses[0].normalized?.events.at(-1)?.level).toBe(
    "CLEARINGHOUSE",
  );
  expect((await b.billingAccount(staff, f.patientId)).totals).toEqual(before.totals);
  const raw = await c.claimSubmissionSource(staff, q.submissionId);
  expect(raw.snapshot).toMatchObject({ patient: { firstName: "Synthetic" }, totalMinor: 1025 });
  await expect(
    owner.claimResponse.update({ where: { id: raw.responses[0].id }, data: { message: "spoof" } }),
  ).rejects.toThrow();
  await expect(
    c.saveClaim(staff, { claimId: f.claimId, version: w.claim.version, data: f.data }),
  ).rejects.toThrow("cannot be edited");
});
it("retains clearinghouse/payer rejections and resubmits a corrected reviewed revision linked to its original submission", async () => {
  const f = await fixture();
  await saveReview(f);
  const q = await queue(f, "PAYER_REJECTED");
  await c.processClaimSubmission(staff, { submissionId: q.submissionId, reconcile: false });
  let w = await c.claimWorkspace(staff, f.claimId);
  expect(w.claim.status).toBe("REJECTED");
  expect(w.claim.submissions[0].responses[0].normalized?.events).toHaveLength(3);
  await expect(saveReview(f)).rejects.toThrow("correction reason");
  await saveReview(f, { correctionReason: "Synthetic subscriber data reviewed and corrected" });
  const next = await queue(f);
  await c.processClaimSubmission(staff, { submissionId: next.submissionId, reconcile: false });
  w = await c.claimWorkspace(staff, f.claimId);
  expect(w.claim.submissions[0].previousSubmissionId).toBe(q.submissionId);
  expect(w.claim.submissions[1].responses[0].outcome).toBe("REJECTED");
  expect(w.claim.status).toBe("ACCEPTED");
});
it.each(["TIMEOUT", "MALFORMED", "MISMATCH"])(
  "requires reconciliation of %s without creating a duplicate transmission",
  async (scenario) => {
    const f = await fixture();
    await saveReview(f);
    const q = await queue(f, scenario);
    await c.processClaimSubmission(staff, { submissionId: q.submissionId, reconcile: false });
    let w = await c.claimWorkspace(staff, f.claimId);
    expect(w.claim.status).toBe("UNKNOWN");
    expect(w.claim.submissions[0].responses[0].normalized).toBeNull();
    await expect(
      c.processClaimSubmission(staff, { submissionId: q.submissionId, reconcile: false }),
    ).rejects.toThrow("uncertain");
    await expect(
      c.saveClaim(staff, { claimId: f.claimId, version: w.claim.version, data: f.data }),
    ).rejects.toThrow("cannot be edited");
    await c.processClaimSubmission(staff, { submissionId: q.submissionId, reconcile: true });
    w = await c.claimWorkspace(staff, f.claimId);
    expect(w.claim.status).toBe(scenario === "TIMEOUT" ? "ACCEPTED" : "REJECTED");
    expect(w.claim.submissions).toHaveLength(1);
    expect(w.claim.submissions[0].responses.map((r) => r.kind)).toEqual(["SEND", "LOOKUP"]);
  },
);
it("recovers an abandoned processing lease through status lookup rather than sending again", async () => {
  const f = await fixture();
  await saveReview(f);
  const q = await queue(f);
  await owner.claimSubmission.update({
    where: { id: q.submissionId },
    data: {
      status: "RUNNING",
      leaseToken: "abandoned",
      startedAt: new Date(Date.now() - 6 * 60000),
    },
  });
  await c.processClaimSubmission(staff, { submissionId: q.submissionId, reconcile: true });
  const w = await c.claimWorkspace(staff, f.claimId);
  expect(w.claim.status).toBe("ACCEPTED");
  expect(w.claim.submissions[0].responses[0].kind).toBe("LOOKUP");
});
it("prevents voiding invoices with unresolved/accepted claims and allows attributed admin closure before invoice correction", async () => {
  const f = await fixture();
  await saveReview(f);
  const q = await queue(f, "TIMEOUT");
  const a = await b.billingAccount(staff, f.patientId),
    voidInput = {
      patientId: f.patientId,
      invoiceId: f.invoiceId,
      version: a.invoices[0].version,
      accountVersion: a.patient.billingVersion,
      operationKey: randomUUID(),
      reason: "Synthetic correction",
    };
  await expect(b.voidInvoice(ctx, voidInput)).rejects.toThrow("claim simulation");
  await expect(
    b.adjustInvoice(ctx, {
      patientId: f.patientId,
      invoiceId: f.invoiceId,
      accountVersion: a.patient.billingVersion,
      operationKey: randomUUID(),
      amount: "1",
      responsibility: "INSURANCE_PENDING",
      reason: "Synthetic correction",
    }),
  ).rejects.toThrow("claim simulation");
  let w = await c.claimWorkspace(staff, f.claimId);
  await expect(
    c.closeClaimSimulation(staff, {
      claimId: f.claimId,
      version: w.claim.version,
      reason: "Synthetic closing",
      confirmed: true,
    }),
  ).rejects.toThrow("role");
  await c.closeClaimSimulation(ctx, {
    claimId: f.claimId,
    version: w.claim.version,
    reason: "Synthetic simulation no longer needed",
    confirmed: true,
  });
  await c.processClaimSubmission(staff, { submissionId: q.submissionId, reconcile: false });
  w = await c.claimWorkspace(staff, f.claimId);
  expect(w.claim.status).toBe("CLOSED");
  expect(w.claim.submissions[0].status).toBe("CANCELLED");
  await b.voidInvoice(ctx, voidInput);
  await expect(owner.claimEvent.delete({ where: { id: w.claim.events[0].id } })).rejects.toThrow();
});
it("rejects adjusted pending amounts, stale draft saves, and insufficient source invoices", async () => {
  const f = await fixture();
  await c.saveClaim(staff, { claimId: f.claimId, version: 1, data: f.data });
  await expect(
    c.saveClaim(staff, { claimId: f.claimId, version: 1, data: f.data }),
  ).rejects.toThrow("another session");
  const a = await b.billingAccount(staff, f.patientId);
  await b.adjustInvoice(ctx, {
    patientId: f.patientId,
    invoiceId: f.invoiceId,
    accountVersion: a.patient.billingVersion,
    operationKey: randomUUID(),
    amount: "1",
    responsibility: "INSURANCE_PENDING",
    reason: "Synthetic charge adjustment",
  });
  await expect(saveReview(f)).rejects.toThrow("adjusted");
  const draft = await b.createInvoiceDraft(staff, {
    patientId: f.patientId,
    createKey: randomUUID(),
  });
  await expect(c.createClaim(staff, { invoiceId: draft.id })).rejects.toThrow("issued invoice");
});
it("enforces billing roles, tenant scope and immutable source access without granting clinical access", async () => {
  const f = await fixture();
  await expect(c.claimWorkspace(tech, f.claimId)).rejects.toThrow("role");
  await expect(c.createClaim(tech, { invoiceId: f.invoiceId })).rejects.toThrow("role");
  await expect(c.claimsQueue(tech)).rejects.toThrow("role");
  expect(
    await inPractice("unrelated", (tx) => tx.claim.findMany({ where: { id: f.claimId } })),
  ).toEqual([]);
  await expect(c.claimWorkspace({ ...staff, practiceId: "unrelated" }, f.claimId)).rejects.toThrow(
    "not found",
  );
  expect(
    (await patientActivity(tech, f.patientId)).items.some((a) =>
      a.action.startsWith("BILLING_CLAIM_"),
    ),
  ).toBe(false);
  await saveReview(f);
  const q = await queue(f);
  await expect(c.claimSubmissionSource(tech, q.submissionId)).rejects.toThrow("role");
  await expect(
    c.claimSubmissionSource({ ...staff, practiceId: "unrelated" }, q.submissionId),
  ).rejects.toThrow("not found");
});
it("rejects live adapters and inconsistent/uncorrelated or transport-only acknowledgments", async () => {
  expect(() => claimsAdapter("live-vendor")).toThrow("local");
  const f = await fixture(),
    w = await saveReview(f),
    s = w.claim.reviewedSnapshot as ClaimSnapshot;
  const raw = await claimsAdapter(adapterId).send("test-id", s, "ACCEPTED"),
    ack = JSON.parse(raw) as ClaimAck;
  expect(validateAck(raw, "test-id", s).events).toHaveLength(2);
  expect(() => validateAck(raw, "different-id", s)).toThrow("match");
  expect(() =>
    validateAck(JSON.stringify({ ...ack, events: ack.events.slice(0, 1) }), "test-id", s),
  ).toThrow("Transport");
  expect(() =>
    validateAck(JSON.stringify({ ...ack, events: [ack.events[1], ack.events[0]] }), "test-id", s),
  ).toThrow("stages");
});
