import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
import { MAX_MONEY_MINOR, sumMoney, type LedgerEntry, type Allocation } from "../billing/contract";
import type { ClaimSnapshot } from "../claims/contract";
export const remittanceAdapterId = "local-remittances-v1";
export const scenarios = [
  "SETTLED",
  "PARTIAL",
  "DENIED",
  "UNMATCHED",
  "UNBALANCED",
  "MALFORMED",
  "WRONG_PAYER",
  "MISSING_REASON",
] as const;
export const scenarioLabels = {
  SETTLED: "Payment, contractual adjustment, and patient responsibility",
  PARTIAL: "Partial payment with insurance still pending",
  DENIED: "Denial with all charges still insurance pending",
  UNMATCHED: "Unmatched submission reference",
  UNBALANCED: "Amounts do not reconcile",
  MALFORMED: "Invalid source data",
  WRONG_PAYER: "Payer does not match",
  MISSING_REASON: "Patient responsibility reason missing",
};
const id = z.string().min(1).max(200),
  amount = z.number().int().min(0).max(MAX_MONEY_MINOR),
  text = z.string().trim().max(1000);
export const remittanceSchema = z.strictObject({
  schemaVersion: z.literal(1),
  environment: z.literal("SANDBOX"),
  reference: z.string().trim().min(1).max(100),
  payerId: id,
  submissionId: id,
  claimId: id,
  invoiceId: id,
  patientId: id,
  reportedOn: daySchema,
  currency: z.literal("USD"),
  paymentReference: z.string().trim().max(150),
  paymentTotalMinor: amount,
  lines: z
    .array(
      z.strictObject({
        invoiceLineId: z.uuid(),
        billedMinor: amount,
        allowedMinor: amount.nullable(),
        paidMinor: amount,
        adjustmentMinor: amount,
        patientMinor: amount,
        unresolvedMinor: amount,
        outcome: z.enum(["SETTLED", "PARTIAL", "DENIED"]),
        adjustmentReason: text,
        patientReason: text,
        denialReason: text,
      }),
    )
    .min(1)
    .max(50),
});
export type RemittanceData = z.infer<typeof remittanceSchema>;
export function remittanceIssues(
  d: RemittanceData,
  submissionId: string,
  s: ClaimSnapshot,
  today: string,
) {
  const issues: string[] = [];
  if (
    d.submissionId !== submissionId ||
    d.claimId !== s.claimId ||
    d.invoiceId !== s.invoiceId ||
    d.patientId !== s.patient.id
  )
    issues.push(
      "The report does not match the requested claim, patient, invoice, and submission. A corrected source is required.",
    );
  if (d.payerId !== s.policy.data.payerId)
    issues.push("The payer does not match the submitted coverage.");
  if (d.reportedOn > today) issues.push("The report date cannot be in the future.");
  if (
    JSON.stringify(d.lines.map((l) => l.invoiceLineId).sort()) !==
    JSON.stringify(s.services.map((l) => l.id).sort())
  )
    issues.push("Service lines must match the submitted insurance-pending services exactly once.");
  if (sumMoney(d.lines.map((l) => l.billedMinor)) !== s.totalMinor)
    issues.push("Billed totals do not match the submitted claim.");
  if (sumMoney(d.lines.map((l) => l.paidMinor)) !== d.paymentTotalMinor)
    issues.push("Claim payment total does not equal its service payments.");
  if (d.paymentTotalMinor > 0 && !d.paymentReference)
    issues.push("A payer payment reference is required for a reported payment.");
  d.lines.forEach((l, i) => {
    const label = `Service ${i + 1}`,
      source = s.services.find((s) => s.id === l.invoiceLineId);
    if (source?.amountMinor !== l.billedMinor)
      issues.push(`${label}: billed amount does not match the original service.`);
    if (
      l.billedMinor !==
      sumMoney([l.paidMinor, l.adjustmentMinor, l.patientMinor, l.unresolvedMinor])
    )
      issues.push(
        `${label}: payment, adjustment, patient responsibility, and unresolved amount must reconcile to billed charges.`,
      );
    if (l.outcome === "DENIED") {
      if (
        l.allowedMinor !== null ||
        l.paidMinor ||
        l.adjustmentMinor ||
        l.patientMinor ||
        l.unresolvedMinor !== l.billedMinor ||
        l.denialReason.length < 3
      )
        issues.push(
          `${label}: a denial needs a reason and must leave the original charge insurance pending with no inferred allowed amount or patient liability.`,
        );
    } else {
      if (
        l.allowedMinor === null ||
        l.allowedMinor + l.adjustmentMinor !== l.billedMinor ||
        l.allowedMinor !== l.paidMinor + l.patientMinor + l.unresolvedMinor
      )
        issues.push(`${label}: allowed amounts do not reconcile.`);
      if (
        (l.outcome === "SETTLED" && l.unresolvedMinor !== 0) ||
        (l.outcome === "PARTIAL" && l.unresolvedMinor === 0)
      )
        issues.push(`${label}: the settlement status does not match the unresolved amount.`);
    }
    if (l.adjustmentMinor > 0 && l.adjustmentReason.length < 3)
      issues.push(`${label}: a contractual adjustment reason is required.`);
    if (l.patientMinor > 0 && l.patientReason.length < 3)
      issues.push(`${label}: a patient responsibility reason is required.`);
  });
  return [...new Set(issues)];
}
export function remittanceTotals(d: RemittanceData) {
  return {
    billedMinor: sumMoney(d.lines.map((l) => l.billedMinor)),
    allowedMinor: d.lines.some((l) => l.allowedMinor === null)
      ? null
      : sumMoney(d.lines.map((l) => l.allowedMinor!)),
    paidMinor: d.paymentTotalMinor,
    adjustmentMinor: sumMoney(d.lines.map((l) => l.adjustmentMinor)),
    patientMinor: sumMoney(d.lines.map((l) => l.patientMinor)),
    unresolvedMinor: sumMoney(d.lines.map((l) => l.unresolvedMinor)),
  };
}
export type PlannedEntry = {
  lineId: string;
  kind: "INSURANCE_PAYMENT" | "INSURANCE_ADJUSTMENT" | "RESPONSIBILITY_TRANSFER";
  responsibility: "PATIENT" | "INSURANCE_PENDING";
  amountMinor: number;
  description: string;
};
export function postingPlan(d: RemittanceData): PlannedEntry[] {
  return d.lines.flatMap((l) => {
    const rows: PlannedEntry[] = [];
    const push = (
      kind: PlannedEntry["kind"],
      responsibility: PlannedEntry["responsibility"],
      amountMinor: number,
      description: string,
    ) => {
      if (amountMinor)
        rows.push({
          lineId: l.invoiceLineId,
          kind,
          responsibility,
          amountMinor,
          description: `SANDBOX ${d.reference}: ${description}`,
        });
    };
    push(
      "INSURANCE_PAYMENT",
      "INSURANCE_PENDING",
      -l.paidMinor,
      "Payer-reported payment (simulation)",
    );
    push("INSURANCE_ADJUSTMENT", "INSURANCE_PENDING", -l.adjustmentMinor, l.adjustmentReason);
    push(
      "RESPONSIBILITY_TRANSFER",
      "INSURANCE_PENDING",
      -l.patientMinor,
      `Patient responsibility transfer: ${l.patientReason}`,
    );
    push(
      "RESPONSIBILITY_TRANSFER",
      "PATIENT",
      l.patientMinor,
      `Patient responsibility confirmed: ${l.patientReason}`,
    );
    return rows;
  });
}
export function pendingByLine(entries: LedgerEntry[], invoiceId: string, lineId: string) {
  return sumMoney(
    entries
      .filter(
        (e) =>
          e.invoiceId === invoiceId &&
          e.lineId === lineId &&
          e.responsibility === "INSURANCE_PENDING",
      )
      .map((e) => e.amountMinor),
  );
}
export type ReviewSnapshot = {
  sourceFingerprint: string;
  accountVersion: number;
  note: string;
  patientConfirmed: boolean;
  reviewedBy: string;
  reviewedAt: string;
  plan: PlannedEntry[];
  totals: ReturnType<typeof remittanceTotals>;
};
export type RemittanceView = {
  id: string;
  patientId: string;
  invoiceId: string;
  claimId: string;
  submissionId: string;
  version: number;
  status: string;
  matched: boolean;
  reference: string | null;
  scenario: string;
  exceptionReason: string;
  duplicateOfId: string | null;
  data: RemittanceData | null;
  sha256: string;
  reviewedSnapshot: ReviewSnapshot | null;
  createdAt: string;
  actorName: string;
  dismissalReason: string | null;
  events: { id: string; kind: string; data: unknown; actorName: string; createdAt: string }[];
  postings: {
    id: string;
    direction: string;
    data: unknown;
    reversesId: string | null;
    actorName: string;
    createdAt: string;
  }[];
};
export type RemittanceWorkspace = {
  sourceFingerprint: string;
  remittance: RemittanceView;
  patient: { id: string; firstName: string; lastName: string; mrn: string };
  invoice: { id: string; number: string | null; status: string };
  accountVersion: number;
  issues: string[];
  entries: LedgerEntry[];
  allocations: Allocation[];
  plan: PlannedEntry[];
  services: ClaimSnapshot["services"];
};
export interface RemittanceAdapter {
  id: string;
  environment: "SANDBOX" | "LIVE";
  receive(
    submissionId: string,
    snapshot: ClaimSnapshot,
    scenario: string,
    reference: string,
    reportedOn: string,
  ): string;
}
