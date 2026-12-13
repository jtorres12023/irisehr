import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
import {
  benefitCategories,
  policySchema,
  requirementsSchema,
  benefitsSchema,
} from "../insurance/contract";
const id = z.string().min(1).max(200);
export const simulatorId = "iris-eligibility-simulator@1";
export const scenarios = {
  ACTIVE: "Active coverage",
  INACTIVE: "Inactive coverage",
  PARTIAL: "Partial benefit information",
  UNKNOWN: "Unknown benefit status",
  SERVICE_NOT_COVERED: "Active plan, service not covered",
  REJECTED: "Payer request rejected",
  TIMEOUT: "Connection timeout",
  MISMATCH: "Mismatched response",
  MALFORMED: "Invalid response format",
} as const;
export const scenarioSchema = z.enum([
  "ACTIVE",
  "INACTIVE",
  "PARTIAL",
  "UNKNOWN",
  "SERVICE_NOT_COVERED",
  "REJECTED",
  "TIMEOUT",
  "MISMATCH",
  "MALFORMED",
]);
export const simulatedPayers = [
  { id: "SYNTH-MEDICAL", name: "Synthetic medical payer", kind: "MEDICAL" },
  { id: "SYNTH-VISION", name: "Synthetic vision payer", kind: "VISION" },
] as const;
export const requestInputSchema = z.strictObject({
  patientId: id,
  policyId: id,
  version: z.number().int().nonnegative(),
  demographicsVersion: z.number().int().nonnegative(),
  policyVersion: z.number().int().positive(),
  idempotencyKey: z.uuid(),
  adapterId: z.literal(simulatorId),
  payerId: z.enum(["SYNTH-MEDICAL", "SYNTH-VISION"]),
  providerId: id,
  locationId: id,
  serviceDate: daySchema,
  category: z.enum(benefitCategories),
  scenario: scenarioSchema,
  appointmentId: id.optional(),
  retryOfId: id.optional(),
});
export const requestSnapshotSchema = z.strictObject({
  schemaVersion: z.literal(1),
  environment: z.literal("SANDBOX"),
  adapterId: z.literal(simulatorId),
  insuranceVersion: z.number().int().nonnegative(),
  insuranceStatus: z.string(),
  patient: z.strictObject({
    id,
    firstName: z.string(),
    lastName: z.string(),
    dateOfBirth: daySchema,
    demographicsVersion: z.number().int().nonnegative(),
  }),
  subscriber: z.strictObject({
    firstName: z.string().min(1),
    lastName: z.string().min(1),
    dateOfBirth: daySchema,
    relationship: z.string(),
  }),
  policy: z.strictObject({ id, version: z.number().int().positive(), data: policySchema }),
  provider: z.strictObject({ id, name: z.string().min(1) }),
  location: z.strictObject({ id, name: z.string().min(1) }),
  payerId: z.enum(["SYNTH-MEDICAL", "SYNTH-VISION"]),
  serviceDate: daySchema,
  category: z.enum(benefitCategories),
  scenario: scenarioSchema,
  appointment: z
    .strictObject({
      id,
      startsAt: z.iso.datetime(),
      providerId: id,
      locationId: id,
      requirements: requirementsSchema,
    })
    .nullable(),
});
export type EligibilitySnapshot = z.infer<typeof requestSnapshotSchema>;
export const responseSchema = z.strictObject({
  schemaVersion: z.literal(1),
  transactionId: id,
  reportedAt: z.iso.datetime({ offset: true }).nullable(),
  correlation: z.strictObject({
    requestId: id,
    patientId: id,
    policyId: id,
    memberId: z.string().min(1),
    dateOfBirth: daySchema,
    providerId: id,
    locationId: id,
    payerId: z.string().min(1),
    serviceDate: daySchema,
    category: z.enum(benefitCategories),
  }),
  coverageStatus: z.enum(["ACTIVE", "INACTIVE", "UNKNOWN"]),
  serviceStatus: z.enum(["COVERED", "NOT_COVERED", "UNKNOWN"]),
  completeness: z.enum(["COMPLETE", "PARTIAL"]),
  benefits: z
    .strictObject({
      copay: benefitsSchema.shape.copay.nullable(),
      deductibleRemaining: benefitsSchema.shape.deductibleRemaining.nullable(),
      allowance: benefitsSchema.shape.allowance.nullable(),
      coinsurancePercent: benefitsSchema.shape.coinsurancePercent.nullable(),
      currency: z.literal("USD"),
    })
    .refine(
      (b) => Object.values(b).every((v) => v !== ""),
      "Unknown response values must be null, not empty strings.",
    ),
  inNetwork: z.boolean().nullable(),
  authorizationRequired: z.boolean().nullable(),
  warnings: z.array(z.string().max(1000)).max(30),
  notes: z.string().max(5000),
});
export type EligibilityResponse = z.infer<typeof responseSchema>;
export type AdapterReply =
  | { outcome: "RESPONSE"; rawPayload: string }
  | { outcome: "REJECTED" | "ERROR"; rawPayload: string; code: string; message: string };
export interface EligibilityAdapter {
  readonly id: string;
  readonly environment: "SANDBOX" | "LIVE";
  readonly payers: readonly { id: string; name: string; kind: "MEDICAL" | "VISION" }[];
  /** Network I/O belongs outside database transactions; pass requestId as the transport idempotency key. */
  check(requestId: string, snapshot: EligibilitySnapshot): Promise<AdapterReply>;
}
export function validateResponse(
  rawPayload: string,
  requestId: string,
  snapshot: EligibilitySnapshot,
) {
  if (rawPayload.length > 100 * 1024)
    throw new Error("Eligibility response exceeds the supported size.");
  const result = responseSchema.parse(JSON.parse(rawPayload));
  const expected = {
    requestId,
    patientId: snapshot.patient.id,
    policyId: snapshot.policy.id,
    memberId: snapshot.policy.data.memberId,
    dateOfBirth: snapshot.patient.dateOfBirth,
    providerId: snapshot.provider.id,
    locationId: snapshot.location.id,
    payerId: snapshot.payerId,
    serviceDate: snapshot.serviceDate,
    category: snapshot.category,
  };
  if (
    Object.entries(expected).some(
      ([key, value]) => result.correlation[key as keyof typeof expected] !== value,
    )
  )
    throw new Error("Response identity or service scope does not match the request.");
  if (result.coverageStatus !== "ACTIVE" && result.serviceStatus === "COVERED")
    throw new Error("Response contains contradictory coverage and service status.");
  return result;
}
export function verificationStatus(result: EligibilityResponse) {
  return result.coverageStatus === "INACTIVE"
    ? "INACTIVE"
    : result.coverageStatus === "ACTIVE" && result.serviceStatus === "COVERED"
      ? "ACTIVE"
      : "UNKNOWN";
}
export type EligibilityView = {
  id: string;
  actorName: string;
  createdAt: string;
  retryOfId: string | null;
  snapshot: EligibilitySnapshot;
  result: {
    id: string;
    outcome: string;
    rawPayload: string;
    normalized: EligibilityResponse | null;
    errorCode: string | null;
    errorMessage: string | null;
    createdAt: string;
    review: {
      decision: string;
      note: string;
      actorName: string;
      createdAt: string;
      evidenceId: string | null;
    } | null;
  } | null;
};
