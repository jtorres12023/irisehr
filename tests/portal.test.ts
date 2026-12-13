import { it, expect, beforeAll, afterAll } from "vitest";
import * as auth from "../src/lib/portal/auth";
import * as portal from "../src/lib/portal/service";
import * as payment from "../src/lib/portal/payments";
import type { PaymentCallback } from "../src/lib/portal/contract";
import { randomUUID, randomBytes } from "node:crypto";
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
    userId: `portal-${suffix}`,
    name: "Synthetic Portal Doctor",
    email: `${suffix}@example.test`,
    practiceId: `portal-${suffix}`,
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
const password = "Synthetic-Portal-2026!";
async function activate(f: Awaited<ReturnType<typeof fixture>>) {
  const p = await inPractice(ctx.practiceId, (tx) =>
    tx.patient.findUniqueOrThrow({ where: { id: f.patientId } }),
  );
  const invite = await auth.issuePortalInvite(staff, {
    patientId: f.patientId,
    demographicsVersion: p.demographicsVersion,
    identityVerified: true,
  });
  const token = new URL(invite.url, "http://localhost").searchParams.get("token")!;
  const active = await auth.activatePortal(token, password);
  return {
    ...f,
    invite,
    token,
    session: active.token,
    portal: await auth.resolvePortalSession(active.token),
  };
}
async function intent(f: Awaited<ReturnType<typeof activate>>, amount = "") {
  const w = await portal.portalWorkspace(f.portal);
  return portal.createPortalPayment(f.portal, {
    operationKey: randomUUID(),
    sourceFingerprint: w.sourceFingerprint,
    amount,
  });
}
function event(id: string, amountMinor = 10000): PaymentCallback {
  return {
    schemaVersion: 1,
    environment: "SANDBOX",
    practiceId: ctx.practiceId,
    intentId: id,
    eventId: randomUUID(),
    amountMinor,
    currency: "USD",
    outcome: "SUCCEEDED",
    reference: "Synthetic provider reference",
  };
}
async function deliver(e: PaymentCallback) {
  const wire = payment.signPaymentEvent(e);
  await payment.receivePaymentEvent(wire.raw, wire.timestamp, wire.signature);
}
async function control(f: Awaited<ReturnType<typeof fixture>>, kind = "DISPUTE") {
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
      title: "Synthetic control",
      note: "Agreed synthetic terms",
      dueOn: w.today,
      installment: kind === "PAYMENT_ARRANGEMENT" ? "25.00" : "",
      assigneeId: ctx.userId,
    },
  });
}
it("activates once, keeps credentials hashed, signs in separately and revokes existing sessions on reset", async () => {
  const f = await activate(await fixture());
  await expect(auth.activatePortal(f.token, password)).rejects.toThrow("unavailable");
  const stored = await owner.portalInvite.findUniqueOrThrow({
    where: { tokenHash: auth.tokenHash(f.token) },
  });
  expect(stored.tokenHash).not.toBe(f.token);
  expect(stored.consumedAt).not.toBeNull();
  expect(
    (await auth.resolvePortalSession(await auth.loginPortal(f.invite.loginId, password))).patientId,
  ).toBe(f.patientId);
  await auth.issuePortalInvite(staff, {
    patientId: f.patientId,
    demographicsVersion: 0,
    identityVerified: true,
  });
  await expect(auth.resolvePortalSession(f.session)).rejects.toThrow();
  await expect(portal.portalWorkspace(f.portal)).rejects.toThrow("session unavailable");
});
it("requires adult identity verification, current details, valid email and authorized staff", async () => {
  const f = await fixture();
  await expect(
    auth.issuePortalInvite(tech, {
      patientId: f.patientId,
      demographicsVersion: 0,
      identityVerified: true,
    }),
  ).rejects.toThrow();
  await expect(
    auth.issuePortalInvite(staff, {
      patientId: f.patientId,
      demographicsVersion: 1,
      identityVerified: true,
    }),
  ).rejects.toThrow("details changed");
  await expect(
    auth.issuePortalInvite(staff, {
      patientId: f.patientId,
      demographicsVersion: 0,
      identityVerified: false,
    }),
  ).rejects.toThrow();
  await owner.patient.update({
    where: { id: f.patientId },
    data: { dateOfBirth: new Date("2020-01-01") },
  });
  await expect(
    auth.issuePortalInvite(staff, {
      patientId: f.patientId,
      demographicsVersion: 0,
      identityVerified: true,
    }),
  ).rejects.toThrow("adults");
  await owner.patient.update({
    where: { id: f.patientId },
    data: { dateOfBirth: new Date("1990-01-01"), email: "" },
  });
  await expect(
    auth.issuePortalInvite(staff, {
      patientId: f.patientId,
      demographicsVersion: 0,
      identityVerified: true,
    }),
  ).rejects.toThrow("email");
});
it("locks sign-in after five bad attempts and invalidates sessions after contact verification changes", async () => {
  const f = await activate(await fixture());
  for (let n = 0; n < 5; n++)
    await expect(auth.loginPortal(f.invite.loginId, "incorrect password")).rejects.toThrow(
      "Unable to sign in",
    );
  await expect(auth.loginPortal(f.invite.loginId, password)).rejects.toThrow("Unable to sign in");
  await owner.patient.update({
    where: { id: f.patientId },
    data: { demographicsVersion: { increment: 1 } },
  });
  await expect(auth.resolvePortalSession(f.session)).rejects.toThrow("verification");
  await expect(portal.portalWorkspace(f.portal)).rejects.toThrow();
});
it("enforces own-patient RLS even for unfiltered queries, blocks clinical tables and restores staff scope", async () => {
  const f = await activate(await fixture()),
    other = await fixture();
  const encounter = await inPractice(ctx.practiceId, (tx) =>
    tx.encounter.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: f.patientId,
        providerId: ctx.userId,
        template: "synthetic",
        findings: { privateClinicalMarker: "Never exposed in billing portal" },
      },
    }),
  );
  expect(
    await inPractice(ctx.practiceId, (tx) => tx.encounter.count({ where: { id: encounter.id } })),
  ).toBe(1);
  await expect(
    auth.inPortal(f.portal, (tx) =>
      tx.patient.update({ where: { id: other.patientId }, data: { firstName: "Unauthorized" } }),
    ),
  ).rejects.toThrow();
  await auth.inPortal(f.portal, async (tx) => {
    expect((await tx.patient.findMany()).map((p) => p.id)).toEqual([f.patientId]);
    expect((await tx.billingInvoice.findMany()).map((i) => i.id)).toEqual([f.invoiceId]);
    expect(await tx.billingEntry.findMany({ where: { patientId: other.patientId } })).toEqual([]);
    expect(await tx.encounter.findMany()).toEqual([]);
    expect(await tx.insurancePolicy.findMany()).toEqual([]);
  });
  expect((await inPractice(ctx.practiceId, (tx) => tx.patient.findMany())).length).toBeGreaterThan(
    1,
  );
  const w = JSON.stringify(await portal.portalWorkspace(f.portal));
  expect(w).not.toContain("Internal note");
  expect(w).not.toContain("responsibilities");
  expect(w).not.toContain("passwordHash");
  expect(w).not.toContain("taxId");
  expect(w).not.toContain(other.patientId);
});
it("restricts original PDFs to the owning patient and rejects voided statements", async () => {
  const f = await activate(await fixture()),
    other = await activate(await fixture());
  const w = await s.checkoutWorkspace(staff, f.patientId);
  const statement = await s.createStatement(staff, {
    patientId: f.patientId,
    operationKey: randomUUID(),
    accountVersion: w.account.patient.billingVersion,
    collectionsVersion: w.patient.collectionsVersion,
    sourceFingerprint: w.sourceFingerprint,
    note: "Public statement note",
    reviewed: true,
  });
  expect(
    Buffer.from((await portal.portalDocument(f.portal, "statement", statement.id)).bytes)
      .subarray(0, 4)
      .toString(),
  ).toBe("%PDF");
  await expect(portal.portalDocument(other.portal, "statement", statement.id)).rejects.toThrow(
    "not found",
  );
  await s.voidStatement(staff, {
    patientId: f.patientId,
    operationKey: randomUUID(),
    statementId: statement.id,
    version: 1,
    reason: "Synthetic replacement",
  });
  await expect(portal.portalDocument(f.portal, "statement", statement.id)).rejects.toThrow(
    "not found",
  );
});
it("posts a signed sandbox payment once across concurrent callbacks and idempotent retries", async () => {
  const f = await activate(await fixture()),
    w = await portal.portalWorkspace(f.portal),
    input = { operationKey: randomUUID(), sourceFingerprint: w.sourceFingerprint, amount: "25.00" };
  const i = await portal.createPortalPayment(f.portal, input);
  expect(await portal.createPortalPayment(f.portal, input)).toEqual(i);
  await expect(portal.createPortalPayment(f.portal, { ...input, amount: "26.00" })).rejects.toThrow(
    "different details",
  );
  const e = event(i.id, 2500);
  await Promise.all([deliver(e), deliver(e)]);
  await deliver({ ...e, eventId: randomUUID() });
  const after = await portal.portalWorkspace(f.portal);
  expect(after.summary.patientMinor).toBe(7500);
  expect(after.summary.insuranceMinor).toBe(10000);
  expect(after.receipts).toHaveLength(1);
  expect(after.payments[0].status).toBe("SUCCEEDED");
  expect(
    Buffer.from((await portal.portalDocument(f.portal, "receipt", after.receipts[0].id)).bytes)
      .subarray(0, 4)
      .toString(),
  ).toBe("%PDF");
});
it("rejects tampered/expired signatures before mutation and reconciles an uncertain original attempt", async () => {
  const f = await activate(await fixture()),
    i = await intent(f),
    wire = payment.signPaymentEvent(event(i.id));
  await expect(
    payment.receivePaymentEvent(wire.raw, wire.timestamp, "0".repeat(64)),
  ).rejects.toThrow("verified");
  expect(() => payment.verifyPaymentEvent(wire.raw, "1000000000", wire.signature, "test")).toThrow(
    "verified",
  );
  await payment.simulatePortalPayment(f.portal, {
    intentId: i.id,
    scenario: "TIMEOUT",
    lookup: false,
  });
  expect((await portal.portalWorkspace(f.portal)).payments[0].status).toBe("UNKNOWN");
  await expect(intent(f)).rejects.toThrow("existing payment");
  await payment.simulatePortalPayment(f.portal, {
    intentId: i.id,
    scenario: "SUCCEEDED",
    lookup: true,
  });
  expect((await portal.portalWorkspace(f.portal)).receipts).toHaveLength(1);
});
it("holds mismatched/conflicting callbacks for administrator review without collecting again", async () => {
  const f = await activate(await fixture()),
    i = await intent(f),
    e = event(i.id, 9999);
  await deliver(e);
  expect((await portal.portalWorkspace(f.portal)).payments[0].status).toBe("REQUIRES_REVIEW");
  expect((await portal.portalWorkspace(f.portal)).receipts).toHaveLength(0);
  await expect(intent(f)).rejects.toThrow("existing payment");
  await expect(
    portal.closePaymentReview(staff, {
      patientId: f.patientId,
      intentId: i.id,
      reason: "Reviewed simulator only",
      confirmed: true,
    }),
  ).rejects.toThrow();
  await portal.closePaymentReview(ctx, {
    patientId: f.patientId,
    intentId: i.id,
    reason: "Reviewed simulator only",
    confirmed: true,
  });
  expect((await portal.portalWorkspace(f.portal)).payments[0].status).toBe("CANCELLED");
});
it("rechecks holds and access revocation when a signed result arrives late", async () => {
  for (const revoke of [false, true]) {
    const f = await activate(await fixture()),
      i = await intent(f);
    if (revoke) await auth.disablePortalAccess(staff, f.patientId);
    else await control(f);
    await deliver(event(i.id));
    const w = await portal.portalManagement(staff, f.patientId);
    expect(w.payments[0].status).toBe("REQUIRES_REVIEW");
    expect(
      await owner.billingEntry.count({ where: { patientId: f.patientId, kind: "PAYMENT" } }),
    ).toBe(0);
  }
});
it("reduces a current installment after each payment and blocks collection of deferred balances", async () => {
  const f = await activate(await fixture());
  await control(f, "PAYMENT_ARRANGEMENT");
  expect((await portal.portalWorkspace(f.portal)).summary.requestedMinor).toBe(2500);
  const i = await intent(f, "10.00");
  await deliver(event(i.id, 1000));
  expect((await portal.portalWorkspace(f.portal)).summary.requestedMinor).toBe(1500);
  const next = await intent(f);
  await deliver(event(next.id, 1500));
  const w = await portal.portalWorkspace(f.portal);
  expect(w.summary.patientMinor).toBe(7500);
  expect(w.summary.requestedMinor).toBe(0);
  expect(w.summary.deferredMinor).toBe(7500);
  await expect(intent(f, "1.00")).rejects.toThrow("no greater");
});
it("routes disputes to follow-up, holds only their invoice and publishes only explicit staff replies", async () => {
  const f = await activate(await fixture()),
    input = {
      operationKey: randomUUID(),
      kind: "DISPUTE",
      invoiceId: f.invoiceId,
      subject: "Please review this charge",
      message: "I have a billing question about this service.",
      holdConfirmed: true,
    };
  const t = await portal.createPortalThread(f.portal, input);
  expect(await portal.createPortalThread(f.portal, input)).toEqual(t);
  expect((await portal.portalWorkspace(f.portal)).summary.requestedMinor).toBe(0);
  await expect(
    portal.createPortalThread(f.portal, { ...input, operationKey: randomUUID() }),
  ).rejects.toThrow("already open");
  await portal.replyAsStaff(staff, {
    patientId: f.patientId,
    threadId: t.id,
    version: 1,
    status: "RESOLVED",
    message: "We will review your charge together.",
  });
  const w = await portal.portalWorkspace(f.portal);
  expect(w.threads[0].messages[1].body).toContain("review your charge");
  expect(w.summary.heldMinor).toBe(10000);
  expect(
    (await s.checkoutWorkspace(staff, f.patientId)).tasks.some(
      (t) => t.kind === "DISPUTE" && t.status === "OPEN",
    ),
  ).toBe(true);
});
it("shares versioned contact consent with staff and rejects foreign threads, invoices and payment attempts", async () => {
  const f = await activate(await fixture()),
    other = await activate(await fixture());
  await portal.changePortalPreferences(f.portal, {
    operationKey: randomUUID(),
    version: 0,
    email: "REVOKED",
    sms: "GRANTED",
    confirmed: true,
  });
  const w = await s.checkoutWorkspace(staff, f.patientId);
  expect(w.preferences.data?.email.status).toBe("REVOKED");
  expect(w.preferences.data?.sms.status).toBe("GRANTED");
  await expect(
    portal.changePortalPreferences(f.portal, {
      operationKey: randomUUID(),
      version: 0,
      email: "GRANTED",
      sms: "UNKNOWN",
      confirmed: false,
    }),
  ).rejects.toThrow();
  await expect(
    portal.createPortalThread(f.portal, {
      operationKey: randomUUID(),
      kind: "QUESTION",
      invoiceId: other.invoiceId,
      subject: "Synthetic question",
      message: "Please review this account",
      holdConfirmed: false,
    }),
  ).rejects.toThrow("not found");
  const i = await intent(other);
  await expect(
    payment.simulatePortalPayment(f.portal, {
      intentId: i.id,
      scenario: "SUCCEEDED",
      lookup: false,
    }),
  ).rejects.toThrow("not found");
  await expect(
    portal.createPortalThread(f.portal, {
      operationKey: randomUUID(),
      kind: "QUESTION",
      invoiceId: "",
      subject: "Synthetic question",
      message: "4111 1111 1111 1111",
      holdConfirmed: false,
    }),
  ).rejects.toThrow("card or bank");
});
it("rejects expired and replaced activation links, including links from another practice", async () => {
  const f = await fixture(),
    input = { patientId: f.patientId, demographicsVersion: 0, identityVerified: true };
  const old = await auth.issuePortalInvite(staff, input),
    current = await auth.issuePortalInvite(staff, input);
  const token = (link: string) => new URL(link, "http://localhost").searchParams.get("token")!;
  await expect(auth.activatePortal(token(old.url), password)).rejects.toThrow("unavailable");
  await expect(
    owner.portalInvite.update({
      where: { tokenHash: auth.tokenHash(token(current.url)) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    }),
  ).rejects.toThrow("immutable");
  // Invitation sources cannot be edited, including by a privileged application write.
  const stored = await owner.portalInvite.findUniqueOrThrow({
    where: { tokenHash: auth.tokenHash(token(current.url)) },
  });
  expect(stored.expiresAt > new Date()).toBe(true);
  const expiredToken = randomBytes(32).toString("hex");
  const expired = await owner.portalInvite.create({
    data: {
      accessId: stored.accessId,
      accessVersion: stored.accessVersion,
      tokenHash: auth.tokenHash(expiredToken),
      expiresAt: new Date(Date.now() - 1000),
    },
  });
  await expect(auth.activatePortal(expiredToken, password)).rejects.toThrow("unavailable");
  expect(expired.consumedAt).toBeNull();
  await expect(
    auth.issuePortalInvite({ ...staff, practiceId: "other-practice" }, input),
  ).rejects.toThrow();
});
it("preserves conflicting callback evidence without duplicate receipts and hides staff resolution notes", async () => {
  const f = await activate(await fixture()),
    i = await intent(f),
    e = event(i.id);
  await deliver(e);
  await deliver({ ...e, outcome: "DECLINED" });
  const w = await portal.portalWorkspace(f.portal);
  expect(w.payments[0].status).toBe("REQUIRES_REVIEW");
  expect(w.receipts).toHaveLength(1);
  await portal.closePaymentReview(ctx, {
    patientId: f.patientId,
    intentId: i.id,
    reason: "Internal reviewer note never published",
    confirmed: true,
  });
  expect(JSON.stringify(await portal.portalWorkspace(f.portal))).not.toContain(
    "Internal reviewer note",
  );
  expect((await portal.portalManagement(staff, f.patientId)).payments[0].reason).toContain(
    "Internal reviewer note",
  );
});
it("allows a declined attempt to be retried but holds any late success for review", async () => {
  const f = await activate(await fixture()),
    i = await intent(f),
    e = event(i.id);
  await deliver({ ...e, outcome: "DECLINED" });
  expect((await portal.portalWorkspace(f.portal)).receipts).toHaveLength(0);
  await deliver({ ...e, eventId: randomUUID() });
  expect((await portal.portalWorkspace(f.portal)).payments[0].status).toBe("REQUIRES_REVIEW");
  await expect(intent(f)).rejects.toThrow("existing payment");
});
it("freezes a newer attempt when an earlier decline receives a conflicting late success", async () => {
  const f = await activate(await fixture()),
    first = await intent(f),
    e = event(first.id);
  await deliver({ ...e, outcome: "DECLINED" });
  const next = await intent(f);
  await deliver({ ...e, eventId: randomUUID() });
  const w = await portal.portalWorkspace(f.portal);
  expect(w.payments.find((p) => p.id === next.id)?.status).toBe("REQUIRES_REVIEW");
  await deliver(event(next.id));
  expect((await portal.portalWorkspace(f.portal)).receipts).toHaveLength(0);
  expect(
    (await portal.portalManagement(staff, f.patientId)).payments.flatMap((p) => p.events).length,
  ).toBe(3);
});
