import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
export const MAX_MONEY_MINOR = 1_000_000_000;
export function parseMoney(value: string) {
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value))
    throw new Error("Enter a nonnegative USD amount with at most two decimal places.");
  const [whole, fraction = ""] = value.split("."),
    minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (minor > BigInt(MAX_MONEY_MINOR)) throw new Error("Amount exceeds the supported limit.");
  return Number(minor);
}
export function moneyInput(minor: number) {
  return `${minor < 0 ? "-" : ""}${Math.floor(Math.abs(minor) / 100)}.${String(Math.abs(minor) % 100).padStart(2, "0")}`;
}
export function money(minor: number) {
  if (!Number.isSafeInteger(minor)) throw new Error("Invalid money value.");
  return `${minor < 0 ? "−" : ""}$${Math.floor(Math.abs(minor) / 100).toLocaleString("en-US")}.${String(Math.abs(minor) % 100).padStart(2, "0")}`;
}
export function sumMoney(values: number[]) {
  const total = values.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(total)) throw new Error("Account amount exceeds safe precision.");
  return total;
}
export const id = z.string().min(1).max(200);
export const moneySchema = z
  .string()
  .trim()
  .refine((v) => {
    try {
      parseMoney(v);
      return true;
    } catch {
      return false;
    }
  }, "Enter a valid USD amount with at most two decimal places.");
export const responsibilities = ["UNASSIGNED", "PATIENT", "INSURANCE_PENDING"] as const;
export const responsibilityLabels = {
  UNASSIGNED: "Not assigned",
  PATIENT: "Patient responsibility confirmed",
  INSURANCE_PENDING: "Insurance pending — not confirmed patient responsibility",
};
export const sourceSchema = z.strictObject({
  encounterId: id,
  encounterVersion: z.number().int().positive(),
  providerId: id,
  providerName: z.string(),
  signedAt: z.string(),
  serviceDate: daySchema,
  procedureText: z.string(),
  diagnosisText: z.string(),
});
export const lineInputSchema = z.strictObject({
  id: z.uuid(),
  serviceId: id,
  serviceDate: daySchema,
  providerId: id,
  units: z.number().int().min(1).max(999),
  procedureCode: z.string().trim().max(30),
  modifiers: z
    .string()
    .trim()
    .max(40)
    .refine(
      (v) => !v || v.split(/[\s,]+/).filter(Boolean).length <= 4,
      "Use at most four modifiers.",
    ),
  responsibility: z.enum(responsibilities),
});
export const invoiceLineSchema = lineInputSchema.extend({
  serviceCode: z.string(),
  description: z.string(),
  serviceVersion: z.number().int().positive(),
  providerName: z.string(),
  feeRateId: id,
  unitPriceMinor: z.number().int().min(0).max(MAX_MONEY_MINOR),
  amountMinor: z.number().int().min(0).max(MAX_MONEY_MINOR),
});
export const draftSchema = z.strictObject({
  currency: z.literal("USD"),
  feeScheduleId: z.string().max(200),
  feeScheduleName: z.string(),
  lines: z.array(invoiceLineSchema).max(50),
  notes: z.string().max(3000),
  responsibilityNote: z.string().max(1000),
  source: sourceSchema.nullable(),
});
export type InvoiceDraft = z.infer<typeof draftSchema>;
export type CatalogData = {
  services: {
    id: string;
    code: string;
    name: string;
    procedureCode: string;
    active: boolean;
    version: number;
  }[];
  schedules: { id: string; name: string; active: boolean; version: number }[];
  rates: {
    id: string;
    serviceId: string;
    scheduleId: string;
    effectiveFrom: string;
    amountMinor: number;
    revision: number;
    supersedesId: string | null;
    actorName: string;
    createdAt: string;
  }[];
};
export type InvoiceSnapshot = {
  number: string;
  patient: { firstName: string; lastName: string; mrn: string; dateOfBirth: string };
  practice: { name: string; address: string };
  data: InvoiceDraft;
  totalMinor: number;
  patientMinor: number;
  insuranceMinor: number;
  issuedBy: string;
  issuedAt: string;
  reviewedBy: string;
  reviewedAt: string;
};
export type InvoiceView = {
  id: string;
  patientId: string;
  encounterId: string | null;
  status: string;
  version: number;
  number: string | null;
  totalMinor: number;
  data: InvoiceDraft;
  issuedSnapshot: InvoiceSnapshot | null;
  reviewedBy: string | null;
  issuedAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  createdAt: string;
  events: { id: string; kind: string; actorName: string; createdAt: string }[];
};
export type LedgerEntry = {
  remittancePostingId?: string | null;
  id: string;
  invoiceId: string | null;
  lineId: string | null;
  kind: string;
  responsibility: string | null;
  amountMinor: number;
  description: string;
  method: string | null;
  reference: string | null;
  receiptNumber: string | null;
  reversesId: string | null;
  actorName: string;
  createdAt: string;
};
export type Allocation = {
  id: string;
  invoiceId: string;
  sourceEntryId: string;
  amountMinor: number;
  reversesId: string | null;
  reason: string;
  actorName: string;
  createdAt: string;
};
export type BalanceEntry = Pick<
  LedgerEntry,
  "id" | "invoiceId" | "kind" | "responsibility" | "amountMinor" | "reversesId"
>;
export type BalanceAllocation = Pick<Allocation, "invoiceId" | "sourceEntryId" | "amountMinor">;
export type InvoiceBalance = { patientMinor: number; insuranceMinor: number; totalMinor: number };
export function invoiceBalance(
  invoiceId: string,
  entries: BalanceEntry[],
  allocations: BalanceAllocation[],
): InvoiceBalance {
  const rows = entries.filter((e) => e.invoiceId === invoiceId);
  const patientMinor =
    sumMoney(rows.filter((e) => e.responsibility === "PATIENT").map((e) => e.amountMinor)) -
    sumMoney(allocations.filter((a) => a.invoiceId === invoiceId).map((a) => a.amountMinor));
  const insuranceMinor = sumMoney(
    rows.filter((e) => e.responsibility === "INSURANCE_PENDING").map((e) => e.amountMinor),
  );
  return { patientMinor, insuranceMinor, totalMinor: sumMoney([patientMinor, insuranceMinor]) };
}
export function paymentAvailable(
  entryId: string,
  entries: BalanceEntry[],
  allocations: BalanceAllocation[],
) {
  const entry = entries.find((e) => e.id === entryId);
  if (!entry || entry.kind !== "PAYMENT" || entries.some((e) => e.reversesId === entry.id))
    return 0;
  return (
    -entry.amountMinor -
    sumMoney(allocations.filter((a) => a.sourceEntryId === entry.id).map((a) => a.amountMinor))
  );
}
export function accountTotals(entries: BalanceEntry[], allocations: BalanceAllocation[]) {
  const ids = [...new Set(entries.flatMap((e) => (e.invoiceId ? [e.invoiceId] : [])))],
    balances = ids.map((id) => invoiceBalance(id, entries, allocations)),
    patientMinor = sumMoney(balances.map((b) => b.patientMinor)),
    insuranceMinor = sumMoney(balances.map((b) => b.insuranceMinor)),
    creditMinor = sumMoney(
      entries
        .filter((e) => e.kind === "PAYMENT")
        .map((e) => paymentAvailable(e.id, entries, allocations)),
    ),
    netMinor = sumMoney(entries.map((e) => e.amountMinor));
  if (
    balances.some((b) => b.patientMinor < 0 || b.insuranceMinor < 0) ||
    creditMinor < 0 ||
    netMinor !== patientMinor + insuranceMinor - creditMinor
  )
    throw new Error("Account allocation integrity check failed.");
  return { patientMinor, insuranceMinor, creditMinor, netMinor };
}
export type AccountData = {
  remittances?: { id: string; reference: string; status: string; postingIds: string[] }[];
  patient: {
    id: string;
    firstName: string;
    lastName: string;
    mrn: string;
    dateOfBirth: string;
    billingVersion: number;
  };
  invoices: InvoiceView[];
  entries: LedgerEntry[];
  allocations: Allocation[];
  totals: ReturnType<typeof accountTotals>;
};
export type InvoiceWorkspace = {
  invoice: InvoiceView;
  account: AccountData;
  catalog: CatalogData;
  providers: { id: string; name: string }[];
};
