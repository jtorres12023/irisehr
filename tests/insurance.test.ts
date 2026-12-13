import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { createPatient, createAppointment, updatePatientDetails } from "../src/lib/services";
import { detailsFromPatient } from "../src/lib/patient-details";
import { localInstant, shiftDay } from "../src/lib/scheduling/calendar";
import { todayKey } from "../src/lib/format";
import {
  insuranceWorkspace,
  saveInsurancePolicy,
  recordInsuranceStatus,
  recordInsuranceEvidence,
  saveInsuranceRequirements,
  insurancePreparation,
} from "../src/lib/insurance/service";
import {
  blankPolicy,
  policySchema,
  benefitsSchema,
  insuranceReadiness,
  type EvidenceData,
} from "../src/lib/insurance/contract";
import { storeDocument, downloadableDocument } from "../src/lib/documents";
it("validates coverage dates and explicit unknown versus zero benefit amounts", () => {
  expect(
    policySchema.safeParse({
      ...blankPolicy,
      payerName: "Synthetic",
      effectiveFrom: "2030-01-01",
      effectiveThrough: "2029-01-01",
    }).success,
  ).toBe(false);
  expect(
    policySchema.safeParse({ ...blankPolicy, payerName: "Synthetic", relationship: "CHILD" })
      .success,
  ).toBe(false);
  const benefits = {
    copay: "0.00",
    deductibleRemaining: "",
    allowance: "100.25",
    coinsurancePercent: "20",
    notes: "",
    currency: "USD",
  };
  expect(benefitsSchema.parse(benefits).deductibleRemaining).toBe("");
  expect(benefitsSchema.safeParse({ ...benefits, copay: "-5" }).success).toBe(false);
  expect(benefitsSchema.safeParse({ ...benefits, coinsurancePercent: "101" }).success).toBe(false);
});
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const ctx: Context = {
  userId: `insurance-${suffix}`,
  name: "Synthetic Insurance Doctor",
  email: `${suffix}@example.test`,
  practiceId: `insurance-${suffix}`,
  practiceName: "Insurance Test",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["ADMIN", "OPTOMETRIST"],
};
const staff = { ...ctx, roles: ["FRONT_DESK"] as Context["roles"] },
  tech = { ...ctx, roles: ["TECHNICIAN"] as Context["roles"] };
let patientId: string,
  otherPatientId: string,
  policyId: string,
  medicalId: string,
  locationId: string,
  locationB: string,
  appointmentId: string,
  verificationId: string,
  authorizationId: string;
let serviceDate = "2093-01-01";
while (new Date(serviceDate + "T12:00Z").getUTCDay() !== 1) serviceDate = shiftDay(serviceDate, 1);
const workspace = () => insuranceWorkspace(staff, patientId, appointmentId);
const policy = {
  ...blankPolicy,
  payerName: "Synthetic VSP",
  planName: "Synthetic Vision Plan",
  memberId: "000012345",
  groupNumber: "GROUP-01",
};
const source = () => ({
  providerId: ctx.userId,
  locationId,
  checkedOn: todayKey(ctx.timezone),
  method: "PORTAL" as const,
  reference: "Synthetic external report reference",
  notes: "Manual synthetic evidence",
});
const verification = () => ({
  ...source(),
  kind: "VERIFICATION" as const,
  serviceDate,
  category: "EXAM" as const,
  status: "ACTIVE" as const,
  benefits: {
    copay: "0.00",
    deductibleRemaining: "",
    allowance: "100.00",
    coinsurancePercent: "",
    notes: "Synthetic benefits",
    currency: "USD" as const,
  },
});
const authorization = () => ({
  ...source(),
  kind: "AUTHORIZATION" as const,
  number: "SYNTHETIC-AUTH-01",
  status: "APPROVED" as const,
  validFrom: serviceDate,
  validThrough: serviceDate,
  categories: ["EXAM" as const],
});
const record = async (payload: EvidenceData, extra = {}) =>
  recordInsuranceEvidence(staff, {
    patientId,
    policyId,
    version: (await workspace()).patient.insuranceVersion,
    demographicsVersion: (await workspace()).patient.demographicsVersion,
    payload,
    documentIds: [],
    ...extra,
  });
const ready = async () => {
  const w = await workspace();
  return insuranceReadiness(
    w.patient,
    w.policies,
    w.evidence,
    serviceDate,
    w.appointment!.requirements,
    w.appointment!,
  );
};
beforeAll(async () => {
  await owner.user.create({
    data: { id: ctx.userId, name: ctx.name, email: ctx.email, passwordHash: "unused" },
  });
  await owner.practice.create({
    data: { id: ctx.practiceId, name: ctx.practiceName, address: "Synthetic" },
  });
  await owner.membership.create({
    data: { userId: ctx.userId, practiceId: ctx.practiceId, roles: ctx.roles },
  });
  locationId = (
    await owner.location.create({
      data: { practiceId: ctx.practiceId, name: "A", address: "Synthetic" },
    })
  ).id;
  locationB = (
    await owner.location.create({
      data: { practiceId: ctx.practiceId, name: "B", address: "Synthetic" },
    })
  ).id;
  const p = {
    firstName: "Synthetic",
    lastName: suffix,
    dateOfBirth: "1990-01-02",
    phone: "",
    email: "",
    guardian: "",
    insurance: "Legacy payer text is retained",
    allergies: "Unknown",
    medications: "Unknown",
    medicalHistory: "",
    ocularHistory: "",
  };
  patientId = (await createPatient(ctx, p)).id;
  otherPatientId = (await createPatient(ctx, { ...p, firstName: "Other" })).id;
  appointmentId = (
    await createAppointment(ctx, {
      patientId,
      providerId: ctx.userId,
      locationId,
      startsAt: localInstant(serviceDate + "T10:00", ctx.timezone).toISOString(),
      duration: 30,
      reason: "Synthetic insurance preparation",
    })
  ).id;
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
it("keeps legacy notes, records separate medical/vision priorities and captures immutable revisions", async () => {
  const initial = await workspace();
  expect(initial.patient.insurance).toBe("Legacy payer text is retained");
  expect((await ready()).code).toBe("DETAILS_MISSING");
  policyId = (await saveInsurancePolicy(staff, { patientId, version: 0, policy })).id;
  medicalId = (
    await saveInsurancePolicy(staff, {
      patientId,
      version: 1,
      policy: { ...policy, kind: "MEDICAL", payerName: "Synthetic Medical" },
    })
  ).id;
  const w = await workspace();
  expect(w.policies).toHaveLength(2);
  expect(w.patient.insurance).toBe(initial.patient.insurance);
  expect(w.patient.insuranceStatus).toBe("POLICIES");
  expect(w.revisions).toHaveLength(2);
  await expect(saveInsurancePolicy(staff, { patientId, version: 2, policy })).rejects.toThrow(
    "priority",
  );
  expect((await workspace()).patient.insuranceVersion).toBe(2);
  await expect(
    owner.insuranceRevision.delete({ where: { id: w.revisions[0].id } }),
  ).rejects.toThrow();
});
it("rejects cross-patient, cross-practice and stale edits while allowing staff insurance access", async () => {
  await expect(insuranceWorkspace({ ...staff, practiceId: "other" }, patientId)).rejects.toThrow(
    "not found",
  );
  expect(
    await inPractice("other", (tx) => tx.insurancePolicy.findMany({ where: { patientId } })),
  ).toEqual([]);
  expect((await insuranceWorkspace(tech, patientId)).policies).toHaveLength(2);
  await expect(
    saveInsurancePolicy(tech, { patientId, version: 2, policyId, policy }),
  ).rejects.toThrow("role");
  await expect(
    saveInsurancePolicy(staff, { patientId: otherPatientId, version: 0, policyId, policy }),
  ).rejects.toThrow("Policy not found");
  await expect(
    saveInsurancePolicy(staff, { patientId, version: 1, policyId, policy }),
  ).rejects.toThrow("another session");
  await expect(insuranceWorkspace(staff, otherPatientId, appointmentId)).rejects.toThrow(
    "Appointment not found",
  );
  expect((await ready()).code).toBe("COVERAGE_REVIEW");
  await saveInsuranceRequirements(staff, {
    patientId,
    version: 2,
    appointmentId,
    requirements: { kind: "VISION", category: "EXAM", authorizationRequired: true },
  });
  expect((await ready()).ready).toBe(false);
});
it("requires date/category/provider/location-specific checks, and never turns unknown into verified", async () => {
  await record({ ...verification(), status: "UNKNOWN" });
  expect((await ready()).ready).toBe(false);
  verificationId = (await record(verification())).id;
  const w = await workspace();
  expect(w.evidence.find((e) => e.id === verificationId)?.payload).toMatchObject({
    benefits: { copay: "0.00", deductibleRemaining: "" },
  });
  expect((await ready()).tasks).toHaveLength(1);
  expect(
    insuranceReadiness(
      w.patient,
      w.policies,
      w.evidence,
      shiftDay(serviceDate, 1),
      w.appointment!.requirements,
      w.appointment!,
    ).ready,
  ).toBe(false);
  expect(
    insuranceReadiness(
      w.patient,
      w.policies,
      w.evidence,
      serviceDate,
      { kind: "VISION", category: "MATERIALS", authorizationRequired: false },
      w.appointment!,
    ).ready,
  ).toBe(false);
  expect(
    insuranceReadiness(
      w.patient,
      w.policies,
      w.evidence,
      serviceDate,
      { kind: "VISION", category: "EXAM", authorizationRequired: false },
      { providerId: ctx.userId, locationId: locationB },
    ).ready,
  ).toBe(false);
  await expect(record({ ...verification(), checkedOn: "2099-01-01" })).rejects.toThrow("future");
  await expect(
    owner.insuranceEvidence.update({ where: { id: verificationId }, data: { actorName: "spoof" } }),
  ).rejects.toThrow();
});
it("requires externally recorded authorization dates and tracks cancellation without resurrecting old approvals", async () => {
  await expect(record({ ...authorization(), validThrough: "" })).rejects.toThrow();
  authorizationId = (await record(authorization())).id;
  expect((await ready()).ready).toBe(true);
  let queue = await insurancePreparation(staff, serviceDate, 1);
  expect(queue.appointments.find((a) => a.id === appointmentId)?.readiness.ready).toBe(true);
  const denied = await record({ ...authorization(), status: "CANCELLED" });
  expect(denied.supersedesId).toBe(authorizationId);
  expect((await ready()).ready).toBe(false);
  await record({ kind: "VOID", reason: "Synthetic correction" }, { supersedesId: denied.id });
  expect((await ready()).ready).toBe(false);
  await expect(
    record({ kind: "VOID", reason: "Repeated correction" }, { supersedesId: denied.id }),
  ).rejects.toThrow("active record");
  authorizationId = (await record(authorization())).id;
  expect((await ready()).ready).toBe(true);
});
it("invalidates prior checks after policy edits and patient identity changes while preserving original evidence", async () => {
  let w = await workspace();
  await saveInsurancePolicy(staff, {
    patientId,
    version: w.patient.insuranceVersion,
    policyId,
    policy: { ...policy, groupNumber: "UPDATED" },
  });
  expect((await ready()).ready).toBe(false);
  await record(verification());
  await record(authorization());
  expect((await ready()).ready).toBe(true);
  const p = await owner.patient.findUniqueOrThrow({ where: { id: patientId } });
  await updatePatientDetails(staff, patientId, p.demographicsVersion, {
    ...detailsFromPatient(p),
    firstName: "Updated Synthetic",
  });
  expect((await ready()).ready).toBe(false);
  await expect(
    recordInsuranceEvidence(staff, {
      patientId,
      policyId,
      version: (await workspace()).patient.insuranceVersion,
      demographicsVersion: p.demographicsVersion,
      payload: verification(),
      documentIds: [],
    }),
  ).rejects.toThrow("Patient details changed");
  const original = await owner.insuranceEvidence.findUniqueOrThrow({
    where: { id: verificationId },
  });
  expect(original.policySnapshot).toMatchObject({
    data: { groupNumber: "GROUP-01" },
    patient: { firstName: "Synthetic" },
  });
});
it("records explicit self-pay choices without deleting policies or overriding the choice on later edits", async () => {
  let w = await workspace();
  await recordInsuranceStatus(staff, {
    patientId,
    version: w.patient.insuranceVersion,
    status: "SELF_PAY",
    note: "Caller elects self pay",
  });
  expect((await ready()).code).toBe("SELF_PAY");
  w = await workspace();
  await saveInsurancePolicy(staff, {
    patientId,
    version: w.patient.insuranceVersion,
    policyId,
    policy: { ...policy, notes: "Retained historical details" },
  });
  w = await workspace();
  expect(w.patient.insuranceStatus).toBe("SELF_PAY");
  expect(w.policies).toHaveLength(2);
  expect(w.evidence.length).toBeGreaterThan(0);
  await recordInsuranceStatus(staff, {
    patientId,
    version: w.patient.insuranceVersion,
    status: "POLICIES",
    note: "Resume coverage review",
  });
  expect((await ready()).ready).toBe(false);
});
it("keeps insurance attachments quarantined, scopes documents by policy, and blocks front desk from clinical files", async () => {
  const pdf = new File(["%PDF-1.7\nSynthetic fixture only\n%%EOF"], "synthetic-card.pdf", {
    type: "application/pdf",
  });
  const insurance = await storeDocument(staff, patientId, pdf, {
    category: "INSURANCE",
    insurancePolicyId: policyId,
    insurancePurpose: "CARD_FRONT",
  });
  expect(insurance.status).toBe("QUARANTINED");
  expect(await downloadableDocument(staff, insurance.id)).toBeNull();
  await expect(
    storeDocument(staff, otherPatientId, pdf, {
      category: "INSURANCE",
      insurancePolicyId: policyId,
      insurancePurpose: "CARD_FRONT",
    }),
  ).rejects.toThrow("belonging");
  await expect(
    record({ ...verification(), method: "DOCUMENT" }, { documentIds: [insurance.id] }),
  ).rejects.toThrow("clean");
  // Privileged synthetic fixture setup only; no antivirus scan is claimed by this test.
  await owner.document.update({ where: { id: insurance.id }, data: { status: "CLEAN" } });
  expect((await downloadableDocument(staff, insurance.id))?.id).toBe(insurance.id);
  await record({ ...verification(), method: "DOCUMENT" }, { documentIds: [insurance.id] });
  await expect(
    record(verification(), { policyId: medicalId, documentIds: [insurance.id] }),
  ).rejects.toThrow("clean");
  const clinical = await storeDocument(ctx, patientId, pdf);
  await owner.document.update({ where: { id: clinical.id }, data: { status: "CLEAN" } });
  expect(await downloadableDocument(staff, clinical.id)).toBeNull();
  expect((await downloadableDocument(ctx, clinical.id))?.id).toBe(clinical.id);
  await expect(
    owner.document.update({
      where: { id: clinical.id },
      data: { category: "INSURANCE", insurancePolicyId: policyId, insurancePurpose: "OTHER" },
    }),
  ).rejects.toThrow("immutable");
  await expect(storeDocument(staff, patientId, pdf)).rejects.toThrow("role");
});
