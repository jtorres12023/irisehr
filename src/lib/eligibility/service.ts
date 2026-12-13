import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { formatInTimeZone } from "date-fns-tz";
import { authorize, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import {
  policySchema,
  policyApplies,
  verificationSchema,
  defaultRequirements,
  requirementsSchema,
} from "../insurance/contract";
import { lockInsuranceWorkspace } from "../insurance/service";
import {
  requestInputSchema,
  requestSnapshotSchema,
  validateResponse,
  verificationStatus,
  type EligibilitySnapshot,
  type AdapterReply,
} from "./contract";
import { eligibilityAdapter } from "./adapters";
import { eligibilityViews } from "./views";
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const id = z.string().min(1).max(200);
async function appointmentSnapshot(
  tx: Tx,
  ctx: Context,
  patientId: string,
  appointmentId?: string,
) {
  if (!appointmentId) return null;
  const a = await tx.appointment.findFirst({
    where: { id: appointmentId, practiceId: ctx.practiceId, patientId },
  });
  if (!a || ["CANCELLED", "NO_SHOW"].includes(a.status))
    throw new Error("Appointment not found for this patient or cancelled.");
  return {
    id: a.id,
    startsAt: a.startsAt.toISOString(),
    providerId: a.providerId,
    locationId: a.locationId,
    requirements: requirementsSchema.parse({
      ...defaultRequirements,
      ...(a.insuranceRequirements as object),
    }),
  };
}
export async function resultView(ctx: Context, requestId: string) {
  return inPractice(ctx.practiceId, (tx) => resultViewTx(tx, ctx, requestId));
}
export async function resultViewTx(tx: Tx, ctx: Context, requestId: string) {
  return (async () => {
    return eligibilityViews([
      await tx.eligibilityRequest.findFirstOrThrow({
        where: { id: requestId, practiceId: ctx.practiceId },
        include: { result: { include: { review: true } } },
      }),
    ])[0];
  })();
}
export async function requestEligibility(ctx: Context, input: unknown) {
  return requestEligibilityWithin(undefined, ctx, input);
}
export async function requestEligibilityTx(tx: Tx, ctx: Context, input: unknown) {
  return requestEligibilityWithin(tx, ctx, input);
}
async function requestEligibilityWithin(boundTx: Tx | undefined, ctx: Context, input: unknown) {
  const scope = <T>(work: (tx: Tx) => Promise<T>) =>
    boundTx ? work(boundTx) : inPractice(ctx.practiceId, work);

  await authorize(ctx, "insurance");
  const data = requestInputSchema.parse(input),
    adapter = eligibilityAdapter(data.adapterId);
  if (adapter.environment !== "SANDBOX")
    throw new Error("Live eligibility connections are not enabled.");
  const fingerprint = createHash("sha256").update(JSON.stringify(data)).digest("hex");
  const prepared = await scope(async (tx: Tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":eligibility:" + data.idempotencyKey}))`;
    const existing = await tx.eligibilityRequest.findUnique({
      where: {
        practiceId_idempotencyKey: {
          practiceId: ctx.practiceId,
          idempotencyKey: data.idempotencyKey,
        },
      },
    });
    if (existing) {
      if (existing.fingerprint !== fingerprint)
        throw new Error(
          "This request key was already used for different details. Start a new check.",
        );
      return { row: existing, created: false };
    }
    await tx.$queryRaw`SELECT id FROM "Patient" WHERE id=${data.patientId} AND "practiceId"=${ctx.practiceId} FOR UPDATE`;
    const patient = await tx.patient.findFirst({
      where: { id: data.patientId, practiceId: ctx.practiceId },
    });
    if (!patient) throw new Error("Patient not found.");
    if (
      patient.insuranceVersion !== data.version ||
      patient.demographicsVersion !== data.demographicsVersion
    )
      throw new Error(
        "Insurance or patient details changed. Reload and review before requesting eligibility.",
      );
    const policy = await tx.insurancePolicy.findFirst({
      where: { id: data.policyId, practiceId: ctx.practiceId, patientId: data.patientId },
    });
    if (!policy || policy.version !== data.policyVersion)
      throw new Error("Policy not found or changed. Reload before requesting eligibility.");
    const coverage = policySchema.parse(policy.data);
    if (!policyApplies(coverage, data.serviceDate) || !coverage.memberId || !coverage.planName)
      throw new Error(
        "Choose a current policy for this service date with a member ID and plan name.",
      );
    const payer = adapter.payers.find((p) => p.id === data.payerId && p.kind === coverage.kind);
    if (!payer)
      throw new Error("This eligibility route does not support the selected coverage type.");
    const provider = await tx.membership.findFirst({
      where: {
        practiceId: ctx.practiceId,
        userId: data.providerId,
        active: true,
        roles: { has: "OPTOMETRIST" },
        user: { active: true },
      },
      include: { user: { select: { id: true, name: true } } },
    });
    const location = await tx.location.findFirst({
      where: { id: data.locationId, practiceId: ctx.practiceId },
    });
    if (!provider || !location) throw new Error("Choose a provider and location in this practice.");
    const appointment = await appointmentSnapshot(tx, ctx, data.patientId, data.appointmentId);
    if (
      appointment &&
      (appointment.providerId !== data.providerId ||
        appointment.locationId !== data.locationId ||
        formatInTimeZone(new Date(appointment.startsAt), ctx.timezone, "yyyy-MM-dd") !==
          data.serviceDate ||
        appointment.requirements.kind !== coverage.kind ||
        appointment.requirements.category !== data.category)
    )
      throw new Error(
        "Choose the appointment’s provider, location, service date and selected insurance needs. Set appointment needs first if necessary.",
      );
    if (data.retryOfId) {
      const previous = await tx.eligibilityRequest.findFirst({
        where: {
          id: data.retryOfId,
          practiceId: ctx.practiceId,
          patientId: data.patientId,
          policyId: data.policyId,
        },
      });
      if (!previous)
        throw new Error("The earlier request is not available for this patient and policy.");
      const before = requestSnapshotSchema.parse(previous.snapshot);
      if (
        before.serviceDate !== data.serviceDate ||
        before.category !== data.category ||
        before.provider.id !== data.providerId ||
        before.location.id !== data.locationId ||
        before.appointment?.id !== data.appointmentId
      )
        throw new Error(
          "A retry must use the same service scope. Start a separate check for different details.",
        );
    }
    const snapshot = requestSnapshotSchema.parse({
      schemaVersion: 1,
      environment: "SANDBOX",
      adapterId: adapter.id,
      insuranceVersion: patient.insuranceVersion,
      insuranceStatus: patient.insuranceStatus,
      patient: {
        id: patient.id,
        firstName: patient.firstName,
        lastName: patient.lastName,
        dateOfBirth: patient.dateOfBirth.toISOString().slice(0, 10),
        demographicsVersion: patient.demographicsVersion,
      },
      subscriber:
        coverage.relationship === "SELF"
          ? {
              firstName: patient.firstName,
              lastName: patient.lastName,
              dateOfBirth: patient.dateOfBirth.toISOString().slice(0, 10),
              relationship: "SELF",
            }
          : {
              firstName: coverage.subscriberFirstName,
              lastName: coverage.subscriberLastName,
              dateOfBirth: coverage.subscriberDob,
              relationship: coverage.relationship,
            },
      policy: { id: policy.id, version: policy.version, data: coverage },
      provider: provider.user,
      location: { id: location.id, name: location.name },
      payerId: payer.id,
      serviceDate: data.serviceDate,
      category: data.category,
      scenario: data.scenario,
      appointment,
    });
    const row = await tx.eligibilityRequest.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: data.patientId,
        policyId: policy.id,
        appointmentId: data.appointmentId,
        idempotencyKey: data.idempotencyKey,
        fingerprint,
        adapterId: adapter.id,
        environment: "SANDBOX",
        snapshot: json(snapshot),
        actorId: ctx.userId,
        actorName: ctx.name,
        retryOfId: data.retryOfId,
      },
    });
    await audit(tx, ctx, "ELIGIBILITY_REQUESTED", "Patient", patient.id, {
      requestId: row.id,
      environment: "SANDBOX",
      adapterId: adapter.id,
    });
    return { row, created: true };
  });
  if (!prepared.created) return scope((tx) => resultViewTx(tx, ctx, prepared.row.id));
  // Transport and parsing happen after the immutable request commits, outside a database transaction.
  const snapshot = requestSnapshotSchema.parse(prepared.row.snapshot);
  let reply: AdapterReply;
  try {
    reply = await adapter.check(prepared.row.id, snapshot);
  } catch {
    reply = {
      outcome: "ERROR",
      rawPayload: "",
      code: "ADAPTER_ERROR",
      message: "The eligibility adapter did not return a response. Coverage remains unknown.",
    };
  }
  let normalized: ReturnType<typeof validateResponse> | null = null,
    errorCode: string | null = null,
    errorMessage: string | null = null,
    outcome = reply.outcome;
  if (reply.outcome === "RESPONSE") {
    try {
      normalized = validateResponse(reply.rawPayload, prepared.row.id, snapshot);
    } catch {
      outcome = "ERROR";
      errorCode = "INVALID_RESPONSE";
      errorMessage =
        "The response failed identity, scope or format validation. No benefit determination can be recorded from it.";
    }
  } else {
    errorCode = reply.code;
    errorMessage = reply.message;
  }
  await scope(async (tx: Tx) => {
    await tx.eligibilityResult.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: data.patientId,
        requestId: prepared.row.id,
        outcome,
        rawPayload: reply.rawPayload,
        normalized: normalized ? json(normalized) : Prisma.DbNull,
        errorCode,
        errorMessage,
      },
    });
    await audit(
      tx,
      ctx,
      outcome === "RESPONSE" ? "ELIGIBILITY_RESPONSE_RECEIVED" : "ELIGIBILITY_REQUEST_FAILED",
      "Patient",
      data.patientId,
      {
        requestId: prepared.row.id,
        outcome,
        environment: "SANDBOX",
        ...(errorCode ? { errorCode } : {}),
      },
    );
  });
  return scope((tx) => resultViewTx(tx, ctx, prepared.row.id));
}
export const reviewInputSchema = z.strictObject({
  patientId: id,
  resultId: id,
  version: z.number().int().nonnegative(),
  demographicsVersion: z.number().int().nonnegative(),
  decision: z.enum(["ACCEPT", "DISMISS"]),
  note: z.string().trim().min(3).max(1000),
  identityReviewed: z.boolean(),
  acknowledgeWarnings: z.boolean(),
});
export async function reviewEligibility(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => reviewEligibilityTx(tx, ctx, input));
}
export async function reviewEligibilityTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "insurance");
  const data = reviewInputSchema.parse(input);
  return (async () => {
    const patient = await lockInsuranceWorkspace(tx, ctx, data.patientId, data.version);
    const result = await tx.eligibilityResult.findFirst({
      where: { id: data.resultId, practiceId: ctx.practiceId, patientId: data.patientId },
      include: { request: true, review: true },
    });
    if (!result) throw new Error("Eligibility result not found for this patient.");
    if (result.review)
      throw new Error("This eligibility response has already been reviewed. Reload its history.");
    let evidenceId: string | undefined;
    if (data.decision === "ACCEPT") {
      if (!data.identityReviewed)
        throw new Error("Review the response identity and service scope before recording it.");
      if (patient.demographicsVersion !== data.demographicsVersion)
        throw new Error("Patient details changed. Reload before reviewing the response.");
      if (result.outcome !== "RESPONSE" || !result.normalized)
        throw new Error(
          "A rejected, invalid or failed request cannot be accepted as benefit evidence.",
        );
      const snapshot = requestSnapshotSchema.parse(result.request.snapshot),
        response = validateResponse(result.rawPayload, result.requestId, snapshot);
      if (snapshot.environment !== "SANDBOX" || result.request.environment !== "SANDBOX")
        throw new Error("Live eligibility evidence is not enabled.");
      const policy = await tx.insurancePolicy.findFirst({
        where: { id: snapshot.policy.id, patientId: data.patientId, practiceId: ctx.practiceId },
      });
      const provider = await tx.membership.findFirst({
        where: {
          practiceId: ctx.practiceId,
          userId: snapshot.provider.id,
          active: true,
          roles: { has: "OPTOMETRIST" },
          user: { active: true },
        },
      });
      const location = await tx.location.findFirst({
        where: { id: snapshot.location.id, practiceId: ctx.practiceId },
      });
      if (
        !policy ||
        policy.version !== snapshot.policy.version ||
        patient.demographicsVersion !== snapshot.patient.demographicsVersion ||
        patient.insuranceStatus !== snapshot.insuranceStatus ||
        !policyApplies(policySchema.parse(policy.data), snapshot.serviceDate) ||
        !provider ||
        !location
      )
        throw new Error(
          "The response is outdated because insurance, identity or provider details changed. Request a fresh check.",
        );
      const appointment = await appointmentSnapshot(
        tx,
        ctx,
        data.patientId,
        result.request.appointmentId || undefined,
      );
      if (JSON.stringify(appointment) !== JSON.stringify(snapshot.appointment))
        throw new Error(
          "The appointment changed after this request. Request a fresh check for its current needs.",
        );
      if (
        (response.completeness === "PARTIAL" || response.warnings.length > 0) &&
        !data.acknowledgeWarnings
      )
        throw new Error(
          "Acknowledge the missing information and response warnings before recording this review.",
        );
      const payload = verificationSchema.parse({
        kind: "VERIFICATION",
        providerId: snapshot.provider.id,
        locationId: snapshot.location.id,
        serviceDate: snapshot.serviceDate,
        category: snapshot.category,
        status: verificationStatus(response),
        checkedOn: formatInTimeZone(result.createdAt, ctx.timezone, "yyyy-MM-dd"),
        method: "ELIGIBILITY",
        environment: "SANDBOX",
        eligibilityResultId: result.id,
        reference: `Local simulator · ${response.transactionId}`,
        notes: `SIMULATED RESPONSE — not real payer verification. ${data.note}`.slice(0, 3000),
        benefits: {
          copay: response.benefits.copay ?? "",
          deductibleRemaining: response.benefits.deductibleRemaining ?? "",
          allowance: response.benefits.allowance ?? "",
          coinsurancePercent: response.benefits.coinsurancePercent ?? "",
          currency: "USD",
          notes: [
            response.notes,
            ...response.warnings,
            "Full original response retained in eligibility history.",
          ]
            .join("\n")
            .slice(0, 3000),
        },
      });
      const evidence = await tx.insuranceEvidence.create({
        data: {
          practiceId: ctx.practiceId,
          patientId: data.patientId,
          policyId: policy.id,
          policyVersion: policy.version,
          demographicsVersion: patient.demographicsVersion,
          workspaceVersion: data.version + 1,
          kind: "VERIFICATION",
          payload: json(payload),
          policySnapshot: json({
            id: policy.id,
            version: policy.version,
            data: policy.data,
            patient: snapshot.patient,
            eligibilityRequestId: result.requestId,
          }),
          documentIds: [],
          actorId: ctx.userId,
          actorName: ctx.name,
        },
      });
      evidenceId = evidence.id;
    }
    const review = await tx.eligibilityReview.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: data.patientId,
        resultId: result.id,
        decision: data.decision,
        note: data.note,
        evidenceId,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await audit(
      tx,
      ctx,
      data.decision === "ACCEPT"
        ? "ELIGIBILITY_SIMULATION_REVIEWED"
        : "ELIGIBILITY_RESPONSE_DISMISSED",
      "Patient",
      data.patientId,
      {
        resultId: result.id,
        reviewId: review.id,
        version: data.version + 1,
        environment: "SANDBOX",
      },
    );
    return review;
  })();
}
