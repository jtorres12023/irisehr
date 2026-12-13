import { z } from "zod";
import { type InvoiceDraft, type InvoiceView } from "../billing/contract";
import type { PolicyData, PolicyView } from "../insurance/contract";
export const adapterId = "local-claims-v1";
export const scenarios = [
  "ACCEPTED",
  "CLEARINGHOUSE_REJECTED",
  "PAYER_REJECTED",
  "TIMEOUT",
  "MALFORMED",
  "MISMATCH",
] as const;
export const scenarioLabels = {
  ACCEPTED: "Clearinghouse accepts",
  CLEARINGHOUSE_REJECTED: "Clearinghouse rejects",
  PAYER_REJECTED: "Payer rejects after clearinghouse acceptance",
  TIMEOUT: "Uncertain transmission / timeout",
  MALFORMED: "Invalid response",
  MISMATCH: "Mismatched response",
};
const text = (max: number) => z.string().trim().max(max);
export const addressSchema = z.strictObject({
  line1: text(120),
  city: text(80),
  state: text(2),
  postalCode: text(10),
});
export const blankAddress = { line1: "", city: "", state: "", postalCode: "" };
export const claimDataSchema = z.strictObject({
  policyId: text(200),
  patientAddress: addressSchema,
  subscriberAddress: addressSchema,
  billingProvider: z.strictObject({
    name: text(150),
    npi: text(10),
    taxId: text(9),
    address: addressSchema,
  }),
  facility: z.strictObject({ name: text(150), address: addressSchema }),
  providers: z
    .array(z.strictObject({ providerId: z.string().min(1).max(200), npi: text(10) }))
    .max(50),
  diagnoses: z.array(text(12)).max(12),
  lines: z
    .array(
      z.strictObject({
        invoiceLineId: z.uuid(),
        procedureCode: text(30),
        modifiers: text(40),
        placeOfService: text(2),
        diagnosisPointers: z.array(z.number().int().min(1).max(12)).max(4),
      }),
    )
    .max(50),
  authorizationReference: text(120),
  notes: text(2000),
  correctionReason: text(1000),
});
export type ClaimData = z.infer<typeof claimDataSchema>;
export function blankClaim(invoice: InvoiceDraft, practiceName: string): ClaimData {
  const lines = invoice.lines.filter((l) => l.responsibility === "INSURANCE_PENDING");
  return {
    policyId: "",
    patientAddress: { ...blankAddress },
    subscriberAddress: { ...blankAddress },
    billingProvider: { name: practiceName, npi: "", taxId: "", address: { ...blankAddress } },
    facility: { name: practiceName, address: { ...blankAddress } },
    providers: [...new Set(lines.map((l) => l.providerId))].map((providerId) => ({
      providerId,
      npi: "",
    })),
    diagnoses: [],
    lines: lines.map((l) => ({
      invoiceLineId: l.id,
      procedureCode: l.procedureCode,
      modifiers: l.modifiers,
      placeOfService: "",
      diagnosisPointers: [],
    })),
    authorizationReference: "",
    notes: "",
    correctionReason: "",
  };
}
export function claimIssues(
  data: ClaimData,
  lines: InvoiceDraft["lines"],
  policy: PolicyData | null,
  hasPreviousSubmission: boolean,
) {
  const issues: string[] = [];
  const address = (a: z.infer<typeof addressSchema>, label: string) => {
    if (
      !a.line1 ||
      !a.city ||
      !/^[A-Z]{2}$/.test(a.state) ||
      !/^\d{5}(?:-\d{4})?$/.test(a.postalCode)
    )
      issues.push(`${label}: enter street, city, two-letter US state, and ZIP code.`);
  };
  address(data.patientAddress, "Patient address");
  address(data.billingProvider.address, "Billing provider address");
  address(data.facility.address, "Service facility address");
  if (!data.billingProvider.name) issues.push("Enter the billing provider name.");
  if (!/^\d{10}$/.test(data.billingProvider.npi))
    issues.push("Billing provider NPI must contain 10 digits.");
  if (!/^\d{9}$/.test(data.billingProvider.taxId))
    issues.push("Billing provider tax ID must contain 9 digits.");
  if (!data.facility.name) issues.push("Enter the service facility name.");
  if (!policy) issues.push("Select coverage belonging to this patient.");
  else {
    if (!policy.payerId || !policy.memberId || !policy.planName)
      issues.push(
        "Coverage needs a payer routing ID, member ID, and plan name. Update Insurance first.",
      );
    if (policy.priority !== 1)
      issues.push(
        "Only primary coverage is supported in this phase. Secondary coordination needs a future workflow.",
      );
    if (policy.recordStatus !== "CURRENT") issues.push("Selected coverage is archived.");
    if (policy.relationship !== "SELF") address(data.subscriberAddress, "Subscriber address");
    for (const l of lines)
      if (
        (policy.effectiveFrom && l.serviceDate < policy.effectiveFrom) ||
        (policy.effectiveThrough && l.serviceDate > policy.effectiveThrough)
      )
        issues.push("Coverage dates must include every selected service date.");
  }
  if (!lines.length) issues.push("This invoice has no insurance-pending services.");
  const expected = lines.map((l) => l.id).sort(),
    actual = data.lines.map((l) => l.invoiceLineId).sort();
  if (JSON.stringify(expected) !== JSON.stringify(actual))
    issues.push("Claim lines must match all insurance-pending invoice lines exactly once.");
  const providerIds = [...new Set(lines.map((l) => l.providerId))].sort();
  if (
    JSON.stringify(providerIds) !== JSON.stringify(data.providers.map((p) => p.providerId).sort())
  )
    issues.push("Rendering providers must match the invoice services exactly once.");
  if (data.providers.some((p) => !/^\d{10}$/.test(p.npi)))
    issues.push("Enter a 10-digit NPI for each rendering provider.");
  if (
    !data.diagnoses.length ||
    data.diagnoses.some((d) => !/^[A-Za-z0-9.]{3,12}$/.test(d)) ||
    new Set(data.diagnoses).size !== data.diagnoses.length
  )
    issues.push(
      "Enter 1–12 unique diagnosis code references (letters, numbers, and periods only).",
    );
  data.lines.forEach((l, i) => {
    if (!/^[A-Za-z0-9.]{3,20}$/.test(l.procedureCode))
      issues.push(`Service ${i + 1}: enter a procedure code reference.`);
    if (
      l.modifiers &&
      (!l.modifiers.split(/[\s,]+/).every((m) => /^[A-Za-z0-9]{2}$/.test(m)) ||
        l.modifiers.split(/[\s,]+/).length > 4)
    )
      issues.push(`Service ${i + 1}: enter at most four two-character modifiers.`);
    if (!/^\d{2}$/.test(l.placeOfService))
      issues.push(`Service ${i + 1}: enter a two-digit place of service.`);
    if (
      !l.diagnosisPointers.length ||
      new Set(l.diagnosisPointers).size !== l.diagnosisPointers.length ||
      l.diagnosisPointers.some((n) => n > data.diagnoses.length)
    )
      issues.push(`Service ${i + 1}: select 1–4 valid diagnosis pointers.`);
  });
  if (hasPreviousSubmission && data.correctionReason.trim().length < 3)
    issues.push("Record a correction reason before resubmitting.");
  return [...new Set(issues)];
}
export type ClaimSnapshot = {
  schemaVersion: 1;
  environment: "SANDBOX";
  claimId: string;
  claimVersion: number;
  invoiceId: string;
  invoiceNumber: string;
  patient: {
    id: string;
    firstName: string;
    lastName: string;
    dateOfBirth: string;
    mrn: string;
    demographicsVersion: number;
    insuranceVersion: number;
  };
  policy: { id: string; version: number; data: PolicyData };
  invoiceVersion: number;
  data: ClaimData;
  services: InvoiceDraft["lines"];
  totalMinor: number;
  currency: "USD";
  reviewedBy: string;
  reviewedAt: string;
  sourceFingerprint: string;
};
export const ackSchema = z.strictObject({
  schemaVersion: z.literal(1),
  environment: z.literal("SANDBOX"),
  correlation: z.strictObject({
    submissionId: z.string(),
    claimId: z.string(),
    invoiceId: z.string(),
    payerId: z.string(),
    totalMinor: z.number().int().positive(),
  }),
  events: z
    .array(
      z.strictObject({
        level: z.enum(["TRANSPORT", "CLEARINGHOUSE", "PAYER"]),
        status: z.enum(["ACCEPTED", "REJECTED"]),
        code: z.string().max(100),
        message: z.string().max(1000),
        reference: z.string().min(1).max(200),
      }),
    )
    .min(1)
    .max(3),
});
export type ClaimAck = z.infer<typeof ackSchema>;
export interface ClaimsAdapter {
  id: string;
  environment: "SANDBOX" | "LIVE";
  send(submissionId: string, snapshot: ClaimSnapshot, scenario: string): Promise<string>;
  lookup(submissionId: string, snapshot: ClaimSnapshot, scenario: string): Promise<string>;
}
export function validateAck(raw: string, id: string, s: ClaimSnapshot): ClaimAck {
  if (raw.length > 64000) throw new Error("Response exceeds the supported size.");
  const ack = ackSchema.parse(JSON.parse(raw));
  if (
    JSON.stringify(ack.correlation) !==
    JSON.stringify({
      submissionId: id,
      claimId: s.claimId,
      invoiceId: s.invoiceId,
      payerId: s.policy.data.payerId,
      totalMinor: s.totalMinor,
    })
  )
    throw new Error("Response does not match this submission.");
  const levels = ack.events.map((e) => ["TRANSPORT", "CLEARINGHOUSE", "PAYER"].indexOf(e.level));
  if (
    levels[0] !== 0 ||
    ack.events.some(
      (e, i) => levels[i] !== i || (e.status === "REJECTED" && i !== ack.events.length - 1),
    )
  )
    throw new Error("Acknowledgment stages are inconsistent.");
  if (ack.events.at(-1)!.level === "TRANSPORT" && ack.events.at(-1)!.status === "ACCEPTED")
    throw new Error("Transport receipt alone does not establish claim acceptance.");
  return ack;
}
export type SubmissionView = {
  id: string;
  sequence: number;
  status: string;
  scenario: string;
  previousSubmissionId: string | null;
  actorName: string;
  createdAt: string;
  responses: {
    id: string;
    kind: string;
    outcome: string;
    message: string;
    normalized: ClaimAck | null;
    createdAt: string;
    actorName: string;
  }[];
};
export type ClaimView = {
  id: string;
  invoiceId: string;
  patientId: string;
  version: number;
  status: string;
  data: ClaimData;
  reviewedSnapshot: ClaimSnapshot | null;
  events: { id: string; kind: string; actorName: string; createdAt: string; data: unknown }[];
  submissions: SubmissionView[];
};
export type ClaimWorkspace = {
  claim: ClaimView;
  invoice: InvoiceView;
  patient: {
    id: string;
    firstName: string;
    lastName: string;
    mrn: string;
    dateOfBirth: string;
    demographicsVersion: number;
    insuranceVersion: number;
  };
  policies: PolicyView[];
  issues: string[];
  providers: { id: string; name: string }[];
};
