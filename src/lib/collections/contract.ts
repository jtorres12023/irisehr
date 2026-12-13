import { z } from "zod";
import { formatInTimeZone } from "date-fns-tz";
import { daySchema } from "../scheduling/calendar";
import {
  sumMoney,
  invoiceBalance,
  accountTotals,
  moneySchema,
  type BalanceEntry,
  type BalanceAllocation,
  type AccountData,
} from "../billing/contract";
export const taskKinds = [
  "PATIENT_FOLLOWUP",
  "INSURANCE_FOLLOWUP",
  "DISPUTE",
  "PAYMENT_ARRANGEMENT",
] as const;
export const taskStatuses = ["OPEN", "IN_PROGRESS", "RESOLVED", "CANCELLED"] as const;
export const activeTask = (task: { status: string }) =>
  ["OPEN", "IN_PROGRESS"].includes(task.status);
export const taskLabels = {
  PATIENT_FOLLOWUP: "Patient balance follow-up",
  INSURANCE_FOLLOWUP: "Insurance follow-up",
  DISPUTE: "Dispute / statement hold",
  PAYMENT_ARRANGEMENT: "Payment arrangement",
};
export const taskInputSchema = z.strictObject({
  invoiceId: z.string().max(200),
  kind: z.enum(taskKinds),
  status: z.enum(taskStatuses),
  title: z.string().trim().min(3).max(150),
  note: z.string().trim().min(3).max(2000),
  dueOn: daySchema,
  installment: z.union([z.literal(""), moneySchema]),
  assigneeId: z.string().max(200),
});
export type TaskInput = z.infer<typeof taskInputSchema>;
export type TaskView = {
  termsEffectiveAt?: string;
  id: string;
  patientId: string;
  invoiceId: string | null;
  kind: string;
  status: string;
  title: string;
  note: string;
  dueOn: string;
  installmentMinor: number | null;
  assigneeId: string | null;
  assigneeName: string | null;
  version: number;
  actorName: string;
  createdAt: string;
  updatedAt: string;
};
export const consentStatuses = ["UNKNOWN", "GRANTED", "REVOKED"] as const;
export type ContactPreference = {
  email: { status: (typeof consentStatuses)[number]; recipient: string };
  sms: { status: (typeof consentStatuses)[number]; recipient: string };
  demographicsVersion: number;
  reference: string;
  recordedBy: string;
  recordedAt: string;
};
export type AgingEntry = BalanceEntry & { lineId: string | null; createdAt: string };
export const agingLabels = ["0–30 days", "31–60 days", "61–90 days", "91+ days"];
const dayOrdinal = (day: string) => Math.floor(Date.parse(day + "T00:00:00Z") / 86400000);
export function ageBucket(at: string, today: string, timezone: string) {
  const days = Math.max(
    0,
    dayOrdinal(today) - dayOrdinal(formatInTimeZone(new Date(at), timezone, "yyyy-MM-dd")),
  );
  return days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3;
}
/** Effective entries exclude both sides of explicit reversals. Invoice-level reductions use FIFO. */
export function ageInvoice(
  invoiceId: string,
  entries: AgingEntry[],
  allocations: (BalanceAllocation & {
    id?: string;
    createdAt?: string;
    reversesId?: string | null;
  })[],
  today: string,
  timezone: string,
) {
  const rows = entries.filter((e) => e.invoiceId === invoiceId),
    effective = rows.filter((e) => !e.reversesId && !rows.some((r) => r.reversesId === e.id));
  const bucket = (responsibility: string) => {
    const lots = effective
      .filter((e) => e.responsibility === responsibility && e.amountMinor > 0)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((e) => ({ ...e, remaining: e.amountMinor }));
    const reduce = (amount: number, lineId: string | null) => {
      let left = amount;
      const ordered = lineId
        ? [...lots.filter((l) => l.lineId === lineId), ...lots.filter((l) => l.lineId !== lineId)]
        : lots;
      for (const lot of ordered) {
        const take = Math.min(left, lot.remaining);
        lot.remaining -= take;
        left -= take;
        if (!left) break;
      }
      if (left) throw new Error("Aging reductions exceed their source charges.");
    };
    for (const e of effective.filter(
      (e) => e.responsibility === responsibility && e.amountMinor < 0,
    ))
      reduce(-e.amountMinor, e.lineId);
    if (responsibility === "PATIENT")
      reduce(
        sumMoney(allocations.filter((a) => a.invoiceId === invoiceId).map((a) => a.amountMinor)),
        null,
      );
    const buckets = [0, 0, 0, 0];
    for (const lot of lots) buckets[ageBucket(lot.createdAt, today, timezone)] += lot.remaining;
    return buckets;
  };
  const patient = bucket("PATIENT"),
    insurance = bucket("INSURANCE_PENDING"),
    balance = invoiceBalance(invoiceId, entries, allocations);
  if (sumMoney(patient) !== balance.patientMinor || sumMoney(insurance) !== balance.insuranceMinor)
    throw new Error("Aging does not reconcile with the ledger.");
  return { patient, insurance };
}
export function collectionSummary(
  invoices: { id: string; status: string }[],
  entries: AgingEntry[],
  allocations: (BalanceAllocation & {
    id?: string;
    createdAt?: string;
    reversesId?: string | null;
  })[],
  tasks: TaskView[],
  today: string,
  timezone: string,
) {
  const totals = accountTotals(entries, allocations),
    patientAging = [0, 0, 0, 0],
    insuranceAging = [0, 0, 0, 0];
  let heldMinor = 0,
    deferredMinor = 0,
    eligibleMinor = 0;
  const balances = invoices.map((i) => {
    const balance = invoiceBalance(i.id, entries, allocations),
      aging = ageInvoice(i.id, entries, allocations, today, timezone);
    for (let n = 0; n < 4; n++) {
      patientAging[n] += aging.patient[n];
      insuranceAging[n] += aging.insurance[n];
    }
    const dispute = tasks.find(
        (t) => t.invoiceId === i.id && t.kind === "DISPUTE" && activeTask(t),
      ),
      arrangement = tasks.find(
        (t) => t.invoiceId === i.id && t.kind === "PAYMENT_ARRANGEMENT" && activeTask(t),
      );
    const held = dispute ? balance.patientMinor : 0,
      eligible = dispute
        ? 0
        : arrangement
          ? arrangement.dueOn <= today
            ? Math.min(
                balance.patientMinor,
                Math.max(
                  0,
                  (arrangement.installmentMinor || 0) -
                    sumMoney(
                      allocations
                        .filter(
                          (a) =>
                            a.invoiceId === i.id &&
                            a.amountMinor > 0 &&
                            a.createdAt &&
                            a.createdAt >=
                              (arrangement.termsEffectiveAt || arrangement.createdAt) &&
                            !allocations.some((r) => r.reversesId && r.reversesId === a.id),
                        )
                        .map((a) => a.amountMinor),
                    ),
                ),
              )
            : 0
          : balance.patientMinor,
      deferred = balance.patientMinor - held - eligible;
    heldMinor += held;
    deferredMinor += deferred;
    eligibleMinor += eligible;
    return {
      invoiceId: i.id,
      ...balance,
      heldMinor: held,
      eligibleMinor: eligible,
      deferredMinor: deferred,
      disputeId: dispute?.id || null,
      arrangementId: arrangement?.id || null,
      aging,
    };
  });
  return {
    ...totals,
    heldMinor,
    deferredMinor,
    eligibleMinor,
    requestedMinor: Math.max(0, eligibleMinor - totals.creditMinor),
    creditOffsetMinor: Math.min(eligibleMinor, totals.creditMinor),
    patientAging,
    insuranceAging,
    balances,
  };
}
export type CollectionSummary = ReturnType<typeof collectionSummary>;
export const publicEntryLabel = (kind: string) =>
  ({
    CHARGE: "Service charge",
    PAYMENT: "Patient payment received",
    ADJUSTMENT: "Account credit / adjustment",
    INSURANCE_PAYMENT: "Payer-reported payment",
    INSURANCE_ADJUSTMENT: "Insurance adjustment",
    RESPONSIBILITY_TRANSFER: "Responsibility transfer",
    REVERSAL: "Record reversal",
    VOID: "Invoice void",
  })[kind] || kind;
export type StatementSnapshot = {
  schemaVersion: 1;
  currency: "USD";
  number: string;
  asOf: string;
  day: string;
  practice: { name: string; address: string };
  patient: { id: string; firstName: string; lastName: string; mrn: string };
  summary: CollectionSummary;
  invoices: {
    id: string;
    number: string;
    status: string;
    patientMinor: number;
    insuranceMinor: number;
    heldMinor: number;
    deferredMinor: number;
    services: { date: string; description: string; units: number; amountMinor: number }[];
  }[];
  entries: {
    id: string;
    invoiceNumber: string | null;
    label: string;
    responsibility: string | null;
    amountMinor: number;
    date: string;
    receiptNumber: string | null;
    reversesId: string | null;
  }[];
  allocations: {
    id: string;
    invoiceNumber: string;
    receiptNumber: string;
    amountMinor: number;
    date: string;
  }[];
  note: string;
  reviewedBy: string;
};
export type StatementView = {
  id: string;
  number: string;
  status: string;
  version: number;
  createdAt: string;
  actorName: string;
  voidReason: string | null;
  sourceFingerprint: string;
  requestedMinor: number;
};
export type DeliveryView = {
  id: string;
  channel: string;
  recipientMasked: string;
  body: string;
  status: string;
  reason: string | null;
  providerReference: string | null;
  actorName: string;
  createdAt: string;
  completedAt: string | null;
};
export type CheckoutWorkspace = {
  account: AccountData;
  patient: {
    id: string;
    firstName: string;
    lastName: string;
    mrn: string;
    email: string;
    phone: string;
    demographicsVersion: number;
    collectionsVersion: number;
  };
  today: string;
  sourceFingerprint: string;
  summary: CollectionSummary;
  tasks: TaskView[];
  statements: StatementView[];
  preferences: { version: number; data: ContactPreference | null };
  events: {
    id: string;
    taskId: string | null;
    kind: string;
    data: unknown;
    actorName: string;
    createdAt: string;
  }[];
  staff: { id: string; name: string }[];
};
export type StatementDetail = {
  statement: StatementView;
  snapshot: StatementSnapshot;
  stale: boolean;
  deliveries: DeliveryView[];
  preferences: CheckoutWorkspace["preferences"];
  events: { id: string; kind: string; data: unknown; actorName: string; createdAt: string }[];
};
