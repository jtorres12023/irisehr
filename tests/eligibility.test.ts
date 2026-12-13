import { it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { createPatient, createAppointment, updatePatientDetails } from "../src/lib/services";
import { detailsFromPatient } from "../src/lib/patient-details";
import { localInstant, shiftDay } from "../src/lib/scheduling/calendar";
import { todayKey } from "../src/lib/format";
import { blankPolicy, insuranceReadiness } from "../src/lib/insurance/contract";
import {
  insuranceWorkspace,
  saveInsurancePolicy,
  saveInsuranceRequirements,
  recordInsuranceEvidence,
} from "../src/lib/insurance/service";
import { requestEligibility, reviewEligibility } from "../src/lib/eligibility/service";
import {
  simulatorId,
  requestSnapshotSchema,
  validateResponse,
  verificationStatus,
  type EligibilitySnapshot,
} from "../src/lib/eligibility/contract";
import { simulator, eligibilityAdapter } from "../src/lib/eligibility/adapters";
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const ctx: Context = {
  userId: `eligibility-${suffix}`,
  name: "Synthetic Eligibility Doctor",
  email: `${suffix}@example.test`,
  practiceId: `eligibility-${suffix}`,
  practiceName: "Eligibility Test",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["ADMIN", "OPTOMETRIST"],
};
const staff = { ...ctx, roles: ["FRONT_DESK"] as Context["roles"] };
let locationId: string,
  sequence = 0;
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
      data: { practiceId: ctx.practiceId, name: "Synthetic Location", address: "Synthetic" },
    })
  ).id;
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function fixture() {
  const patient = await createPatient(staff, {
    firstName: "Synthetic",
    lastName: `Eligibility-${suffix}-${sequence++}`,
    dateOfBirth: "1990-01-02",
    phone: "",
    email: "",
    guardian: "",
    insurance: "",
    allergies: "Unknown",
    medications: "Unknown",
    medicalHistory: "",
    ocularHistory: "",
  });
  const policyData = {
    ...blankPolicy,
    payerName: "Synthetic Vision",
    planName: "Synthetic Plan",
    memberId: "000012345",
  };
  const policy = await saveInsurancePolicy(staff, {
    patientId: patient.id,
    version: 0,
    policy: policyData,
  });
  const serviceDate = shiftDay("2094-01-01", sequence);
  const appointment = await createAppointment(staff, {
    patientId: patient.id,
    providerId: ctx.userId,
    locationId,
    startsAt: localInstant(serviceDate + "T09:00", ctx.timezone).toISOString(),
    duration: 30,
    reason: "Synthetic eligibility test",
  });
  await saveInsuranceRequirements(staff, {
    patientId: patient.id,
    version: 1,
    appointmentId: appointment.id,
    requirements: { kind: "VISION", category: "EXAM", authorizationRequired: false },
  });
  const input = {
    patientId: patient.id,
    policyId: policy.id,
    version: 2,
    demographicsVersion: 0,
    policyVersion: 1,
    idempotencyKey: randomUUID(),
    adapterId: simulatorId,
    payerId: "SYNTH-VISION",
    providerId: ctx.userId,
    locationId,
    serviceDate,
    category: "EXAM",
    scenario: "ACTIVE",
    appointmentId: appointment.id,
  };
  const workspace = () => insuranceWorkspace(staff, patient.id, appointment.id);
  return {
    patient,
    policy,
    policyData,
    appointment,
    input,
    workspace,
    readiness: async () => {
      const w = await workspace();
      return insuranceReadiness(
        w.patient,
        w.policies,
        w.evidence,
        serviceDate,
        w.appointment!.requirements,
        w.appointment!,
      );
    },
  };
}
async function reviewInput(f: Awaited<ReturnType<typeof fixture>>, resultId: string, extra = {}) {
  const w = await f.workspace();
  return {
    patientId: f.patient.id,
    resultId,
    version: w.patient.insuranceVersion,
    demographicsVersion: w.patient.demographicsVersion,
    decision: "ACCEPT",
    note: "Synthetic response identity and service scope reviewed.",
    identityReviewed: true,
    acknowledgeWarnings: true,
    ...extra,
  };
}
it("preserves exact zero and unknown benefit values and validates response scope", async () => {
  const f = await fixture(),
    r = await requestEligibility(staff, f.input),
    snapshot = r.snapshot;
  expect(r.result?.normalized?.benefits.copay).toBe("0.00");
  expect(snapshot.policy.data.memberId).toBe("000012345");
  expect(() => validateResponse(r.result!.rawPayload, "wrong-request", snapshot)).toThrow("scope");
  const partial = await requestEligibility(staff, {
    ...f.input,
    idempotencyKey: randomUUID(),
    scenario: "PARTIAL",
  });
  expect(partial.result?.normalized?.benefits.copay).toBeNull();
  expect(partial.result?.normalized?.authorizationRequired).toBeNull();
  const notCovered = await requestEligibility(staff, {
    ...f.input,
    idempotencyKey: randomUUID(),
    scenario: "SERVICE_NOT_COVERED",
  });
  expect(verificationStatus(notCovered.result!.normalized!)).toBe("UNKNOWN");
  expect(() => eligibilityAdapter("live-provider")).toThrow("not connected");
});
it("deduplicates concurrent/replayed requests without mutating coverage or running the adapter twice", async () => {
  const f = await fixture(),
    spy = vi.spyOn(simulator, "check");
  try {
    const responses = await Promise.all([
      requestEligibility(staff, f.input),
      requestEligibility(staff, f.input),
    ]);
    expect(responses[0].id).toBe(responses[1].id);
    expect(spy).toHaveBeenCalledTimes(1);
    const repeated = await requestEligibility(staff, f.input);
    expect(repeated.id).toBe(responses[0].id);
    expect(spy).toHaveBeenCalledTimes(1);
    const w = await f.workspace();
    expect(w.eligibilityRequests).toHaveLength(1);
    expect(w.patient.insuranceVersion).toBe(2);
    expect(w.evidence).toHaveLength(0);
    await expect(requestEligibility(staff, { ...f.input, scenario: "INACTIVE" })).rejects.toThrow(
      "different details",
    );
  } finally {
    spy.mockRestore();
  }
});
it("enforces practice/patient/provider/appointment boundaries and rejects forged live routing", async () => {
  const f = await fixture();
  await expect(requestEligibility({ ...staff, practiceId: "other" }, f.input)).rejects.toThrow(
    "Patient not found",
  );
  await expect(requestEligibility({ ...staff, roles: ["TECHNICIAN"] }, f.input)).rejects.toThrow(
    "role",
  );
  await expect(requestEligibility(staff, { ...f.input, environment: "LIVE" })).rejects.toThrow();
  await expect(requestEligibility(staff, { ...f.input, payerId: "SYNTH-MEDICAL" })).rejects.toThrow(
    "coverage type",
  );
  await expect(
    requestEligibility(staff, { ...f.input, providerId: "other-provider" }),
  ).rejects.toThrow("provider");
  await expect(
    requestEligibility(staff, { ...f.input, serviceDate: shiftDay(f.input.serviceDate, 1) }),
  ).rejects.toThrow("appointment");
  const other = await fixture();
  await expect(
    requestEligibility(staff, { ...f.input, patientId: other.patient.id }),
  ).rejects.toThrow("Policy");
});
it("rejects stale source versions before requests and retains immutable request snapshots", async () => {
  const f = await fixture();
  await expect(requestEligibility(staff, { ...f.input, version: 1 })).rejects.toThrow("changed");
  await expect(requestEligibility(staff, { ...f.input, demographicsVersion: 1 })).rejects.toThrow(
    "changed",
  );
  const r = await requestEligibility(staff, f.input);
  await expect(
    owner.eligibilityRequest.update({ where: { id: r.id }, data: { actorName: "Forged" } }),
  ).rejects.toThrow();
  await saveInsurancePolicy(staff, {
    patientId: f.patient.id,
    version: 2,
    policyId: f.policy.id,
    policy: { ...f.policyData, groupNumber: "UPDATED" },
  });
  expect((await f.workspace()).eligibilityRequests[0].snapshot.policy.data.groupNumber).toBe("");
  await expect(reviewEligibility(staff, await reviewInput(f, r.result!.id))).rejects.toThrow(
    "outdated",
  );
});
it("keeps failures, request rejections and invalid responses out of benefit determinations", async () => {
  const f = await fixture();
  for (const scenario of ["TIMEOUT", "REJECTED", "MISMATCH", "MALFORMED"]) {
    const r = await requestEligibility(staff, {
      ...f.input,
      idempotencyKey: randomUUID(),
      scenario,
    });
    expect(r.result?.normalized).toBeNull();
    expect(r.result?.outcome).toBe(scenario === "REJECTED" ? "REJECTED" : "ERROR");
    expect(r.result?.rawPayload.length).toBeGreaterThan(0);
    await expect(reviewEligibility(staff, await reviewInput(f, r.result!.id))).rejects.toThrow(
      "cannot be accepted",
    );
  }
  expect((await f.workspace()).evidence).toHaveLength(0);
  expect((await f.readiness()).ready).toBe(false);
});
it("requires explicit review and records sandbox provenance without clearing real preparation", async () => {
  const f = await fixture(),
    r = await requestEligibility(staff, f.input);
  await expect(
    reviewEligibility(staff, await reviewInput(f, r.result!.id, { identityReviewed: false })),
  ).rejects.toThrow("Review the response");
  const reviewed = await reviewEligibility(staff, await reviewInput(f, r.result!.id));
  expect(reviewed.evidenceId).toBeTruthy();
  const w = await f.workspace();
  expect(w.evidence[0].payload).toMatchObject({
    kind: "VERIFICATION",
    method: "ELIGIBILITY",
    environment: "SANDBOX",
    eligibilityResultId: r.result!.id,
    benefits: { copay: "0.00" },
  });
  expect((await f.readiness()).ready).toBe(false);
  expect(w.eligibilityRequests[0].result?.review?.decision).toBe("ACCEPT");
  await expect(reviewEligibility(staff, await reviewInput(f, r.result!.id))).rejects.toThrow(
    "already been reviewed",
  );
  await expect(
    recordInsuranceEvidence(staff, {
      patientId: f.patient.id,
      policyId: f.policy.id,
      version: w.patient.insuranceVersion,
      demographicsVersion: w.patient.demographicsVersion,
      payload: { ...w.evidence[0].payload, environment: "LIVE" },
      documentIds: [],
    }),
  ).rejects.toThrow("review action");
});
it("requires warning acknowledgment for partial results and retains missing values as unknown", async () => {
  const f = await fixture(),
    r = await requestEligibility(staff, { ...f.input, scenario: "PARTIAL" });
  await expect(
    reviewEligibility(staff, await reviewInput(f, r.result!.id, { acknowledgeWarnings: false })),
  ).rejects.toThrow("Acknowledge");
  await reviewEligibility(staff, await reviewInput(f, r.result!.id));
  const w = await f.workspace();
  expect(w.evidence[0].payload).toMatchObject({
    benefits: { copay: "", deductibleRemaining: "", allowance: "", coinsurancePercent: "" },
  });
  expect(w.appointment?.requirements.authorizationRequired).toBe(false);
  expect((await f.readiness()).ready).toBe(false);
});
it("does not displace real manual verification when a newer simulation is reviewed", async () => {
  const f = await fixture();
  await recordInsuranceEvidence(staff, {
    patientId: f.patient.id,
    policyId: f.policy.id,
    version: 2,
    demographicsVersion: 0,
    payload: {
      kind: "VERIFICATION",
      providerId: ctx.userId,
      locationId,
      checkedOn: todayKey(ctx.timezone),
      method: "PORTAL",
      reference: "Synthetic fixture representing staff-entered portal evidence",
      notes: "",
      serviceDate: f.input.serviceDate,
      category: "EXAM",
      status: "ACTIVE",
      benefits: {
        copay: "20.00",
        deductibleRemaining: "",
        allowance: "",
        coinsurancePercent: "",
        notes: "",
        currency: "USD",
      },
    },
    documentIds: [],
  });
  expect((await f.readiness()).ready).toBe(true);
  const r = await requestEligibility(staff, { ...f.input, version: 3, scenario: "UNKNOWN" });
  await reviewEligibility(staff, await reviewInput(f, r.result!.id));
  expect((await f.readiness()).ready).toBe(true);
  expect((await f.workspace()).evidence).toHaveLength(2);
});
it("detects patient identity and appointment changes between request and review", async () => {
  const f = await fixture(),
    r = await requestEligibility(staff, f.input),
    p = await owner.patient.findUniqueOrThrow({ where: { id: f.patient.id } });
  await updatePatientDetails(staff, p.id, p.demographicsVersion, {
    ...detailsFromPatient(p),
    lastName: "Changed identity",
  });
  await expect(reviewEligibility(staff, await reviewInput(f, r.result!.id))).rejects.toThrow(
    "outdated",
  );
  const g = await fixture(),
    q = await requestEligibility(staff, g.input);
  await saveInsuranceRequirements(staff, {
    patientId: g.patient.id,
    version: 2,
    appointmentId: g.appointment.id,
    requirements: { kind: "VISION", category: "EXAM", authorizationRequired: true },
  });
  await expect(reviewEligibility(staff, await reviewInput(g, q.result!.id))).rejects.toThrow(
    "appointment changed",
  );
});
it("allows explicit retries and dismissal, preserving raw source and immutable review history", async () => {
  const f = await fixture(),
    failed = await requestEligibility(staff, { ...f.input, scenario: "TIMEOUT" }),
    retry = await requestEligibility(staff, {
      ...f.input,
      idempotencyKey: randomUUID(),
      retryOfId: failed.id,
      scenario: "ACTIVE",
    });
  expect(retry.retryOfId).toBe(failed.id);
  expect((await f.workspace()).eligibilityRequests).toHaveLength(2);
  const dismissed = await reviewEligibility(
    staff,
    await reviewInput(f, failed.result!.id, { decision: "DISMISS", identityReviewed: false }),
  );
  expect(dismissed.evidenceId).toBeNull();
  expect((await f.workspace()).evidence).toHaveLength(0);
  await expect(
    owner.eligibilityResult.delete({ where: { id: retry.result!.id } }),
  ).rejects.toThrow();
  await expect(
    owner.eligibilityReview.update({ where: { id: dismissed.id }, data: { note: "Changed" } }),
  ).rejects.toThrow();
  expect(
    await inPractice("other", (tx) => tx.eligibilityRequest.findMany({ where: { id: retry.id } })),
  ).toEqual([]);
  const other = await fixture();
  await expect(
    reviewEligibility(staff, await reviewInput(other, retry.result!.id)),
  ).rejects.toThrow("not found");
});
it("captures adapter exceptions as failures without exposing exception details or inventing coverage", async () => {
  const f = await fixture(),
    spy = vi.spyOn(simulator, "check").mockRejectedValueOnce(new Error("Private upstream detail"));
  try {
    const r = await requestEligibility(staff, f.input);
    expect(r.result?.errorCode).toBe("ADAPTER_ERROR");
    expect(r.result?.errorMessage).not.toContain("Private upstream detail");
    expect(r.result?.normalized).toBeNull();
  } finally {
    spy.mockRestore();
  }
});
