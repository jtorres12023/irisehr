import { createHash } from "node:crypto";
import { formatInTimeZone } from "date-fns-tz";
import { z } from "zod";
import type { Context } from "../auth";
import type { Tx } from "../db";
import { accountTotals, invoiceBalance, paymentAvailable, sumMoney } from "../billing/contract";
import { collectionSummary, activeTask, agingLabels, type TaskView } from "../collections/contract";
import { todayKey } from "../format";
import { shiftDay, daySchema } from "../scheduling/calendar";
import type { MetricDefinition } from "./definitions";
import type { clinicWindow } from "./contract";
import type { ReportSourceRow, ReportResult } from "./service";
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export type FinancialDay = {
  day: string;
  openingMinor: number;
  chargesMinor: number;
  adjustmentsMinor: number;
  manualReceiptsMinor: number;
  portalReceiptsMinor: number;
  payerReceiptsMinor: number;
  transfersMinor: number;
  allocationMinor: number;
  changeMinor: number;
  closingMinor: number;
  differenceMinor: number;
};
export type FinancialEvidence = {
  cutoffDay: string;
  cutoffExclusive: string;
  partialDay: boolean;
  bankSettlement: "UNAVAILABLE";
  openingMinor: number;
  closingMinor: number;
  patientMinor: number;
  insuranceMinor: number;
  creditMinor: number;
  equationDifferenceMinor: number;
  patientAging: number[];
  insuranceAging: number[];
  heldMinor: number;
  deferredMinor: number;
  eligibleMinor: number;
  creditOffsetMinor: number;
  requestedMinor: number;
  manualReceiptsMinor: number;
  portalReceiptsMinor: number;
  payerReceiptsMinor: number;
  daily: FinancialDay[];
  evidence: ReportSourceRow[];
  fingerprint: string;
};
const taskState = z.object({
  id: z.string(),
  patientId: z.string(),
  invoiceId: z.string().nullable(),
  kind: z.enum(["PATIENT_FOLLOWUP", "INSURANCE_FOLLOWUP", "DISPUTE", "PAYMENT_ARRANGEMENT"]),
  status: z.enum(["OPEN", "IN_PROGRESS", "RESOLVED", "CANCELLED"]),
  dueOn: daySchema,
  installmentMinor: z.number().int().nullable(),
  version: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  termsEffectiveAt: z.iso.datetime().optional(),
});
export async function financialSource(
  tx: Tx,
  ctx: Context,
  window: ReturnType<typeof clinicWindow>,
) {
  if (window.through > todayKey(ctx.timezone))
    throw new Error(
      "Financial cutoff dates cannot be in the future. Choose today or an earlier clinic date.",
    );
  const where = { practiceId: ctx.practiceId, createdAt: { lt: new Date(window.endExclusive) } };
  const entries = await tx.billingEntry.findMany({
      where,
      select: {
        id: true,
        patientId: true,
        invoiceId: true,
        lineId: true,
        kind: true,
        responsibility: true,
        amountMinor: true,
        reversesId: true,
        createdAt: true,
        method: true,
        remittancePostingId: true,
        receiptSnapshot: true,
        receiptNumber: true,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 5001,
    }),
    allocations = await tx.billingAllocation.findMany({
      where,
      select: {
        id: true,
        patientId: true,
        invoiceId: true,
        sourceEntryId: true,
        amountMinor: true,
        reversesId: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 5001,
    }),
    events = await tx.collectionEvent.findMany({
      where: { ...where, kind: { in: ["TASK_CREATED", "TASK_UPDATED"] } },
      select: { id: true, patientId: true, taskId: true, kind: true, data: true, createdAt: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 5001,
    });
  if (entries.length + allocations.length + events.length > 5000)
    throw new Error(
      "Financial history exceeds 5,000 source records. No partial report was saved; archive-scale reporting requires a larger-source adapter.",
    );
  const invoices = await tx.billingInvoice.findMany({
      where: {
        practiceId: ctx.practiceId,
        id: { in: [...new Set(entries.flatMap((e) => (e.invoiceId ? [e.invoiceId] : [])))] },
      },
      select: { id: true, patientId: true, number: true, issuedAt: true, voidedAt: true },
      orderBy: { id: "asc" },
    }),
    postingIds = [
      ...new Set(entries.flatMap((e) => (e.remittancePostingId ? [e.remittancePostingId] : []))),
    ],
    postings = await tx.remittancePosting.findMany({
      where: { practiceId: ctx.practiceId, id: { in: postingIds } },
      select: { id: true, direction: true, data: true },
      orderBy: { id: "asc" },
    });
  const entryMap = new Map(entries.map((e) => [e.id, e])),
    categories = new Map<string, string>(),
    provenance = new Map<string, string>();
  const root = (e: (typeof entries)[number]) => {
    if (!e.reversesId) return e;
    const original = entryMap.get(e.reversesId);
    if (
      !original ||
      original.reversesId ||
      original.patientId !== e.patientId ||
      original.invoiceId !== e.invoiceId ||
      original.responsibility !== e.responsibility ||
      original.lineId !== e.lineId ||
      original.createdAt > e.createdAt ||
      original.amountMinor !== -e.amountMinor
    )
      throw new Error("Financial reversal source does not reconcile before the cutoff.");
    return original;
  };
  for (const e of entries) {
    const r = root(e);
    if (
      ![
        "CHARGE",
        "ADJUSTMENT",
        "VOID",
        "PAYMENT",
        "INSURANCE_PAYMENT",
        "INSURANCE_ADJUSTMENT",
        "RESPONSIBILITY_TRANSFER",
      ].includes(r.kind)
    )
      throw new Error("Unsupported financial ledger kind; no report was saved.");
    categories.set(
      e.id,
      r.kind === "CHARGE"
        ? "charges"
        : ["ADJUSTMENT", "VOID", "INSURANCE_ADJUSTMENT"].includes(r.kind)
          ? "adjustments"
          : r.kind === "PAYMENT"
            ? "patient"
            : r.kind === "INSURANCE_PAYMENT"
              ? "payer"
              : "transfers",
    );
    let origin = "MANUAL_SYNTHETIC";
    if (r.remittancePostingId) {
      const post = postings.find((p) => p.id === r.remittancePostingId);
      if (
        !post ||
        post.direction !== "POST" ||
        (post.data as { environment?: string }).environment !== "SANDBOX"
      )
        throw new Error("Remittance provenance is unavailable; no financial report was saved.");
      origin = "REMITTANCE_SANDBOX";
    } else if (r.kind === "PAYMENT") {
      if (r.method === "PORTAL_SANDBOX") {
        if ((r.receiptSnapshot as { environment?: string } | null)?.environment !== "SANDBOX")
          throw new Error("Portal payment provenance is unavailable.");
        origin = "PORTAL_SANDBOX";
      } else if (
        !["CASH", "CHECK", "EXTERNAL_CARD", "BANK_TRANSFER", "OTHER"].includes(r.method || "")
      )
        throw new Error("Payment provenance is unknown; no financial report was saved.");
    } else if (
      ["INSURANCE_PAYMENT", "INSURANCE_ADJUSTMENT", "RESPONSIBILITY_TRANSFER"].includes(r.kind)
    )
      throw new Error("Payer ledger entry is missing immutable remittance evidence.");
    provenance.set(e.id, origin);
  }
  const entryViews = entries.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
    allocationViews = allocations.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() }));
  const allocationMap = new Map(allocations.map((a) => [a.id, a]));
  for (const a of allocations) {
    const payment = entryMap.get(a.sourceEntryId);
    if (!payment || payment.kind !== "PAYMENT" || payment.patientId !== a.patientId)
      throw new Error("Allocation source does not reconcile at cutoff.");
    if (payment.createdAt > a.createdAt) throw new Error("Allocation precedes its payment source.");
    if (a.reversesId) {
      const original = allocationMap.get(a.reversesId);
      if (
        !original ||
        original.reversesId ||
        original.sourceEntryId !== a.sourceEntryId ||
        original.invoiceId !== a.invoiceId ||
        original.patientId !== a.patientId ||
        original.amountMinor !== -a.amountMinor ||
        original.createdAt > a.createdAt
      )
        throw new Error("Allocation reversal source does not reconcile at cutoff.");
    }
  }
  const latest = new Map<string, ReturnType<typeof taskState.parse>>();
  for (const e of events) {
    const t = taskState.parse((e.data as { after?: unknown }).after);
    if (t.id !== e.taskId || t.patientId !== e.patientId)
      throw new Error("Collection history scope does not reconcile.");
    const old = latest.get(t.id);
    if (!old || t.version > old.version) latest.set(t.id, t);
  }
  const tasks: TaskView[] = [...latest.values()]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .map((t) => ({
      ...t,
      title: "",
      note: "",
      assigneeId: null,
      assigneeName: null,
      actorName: "Historical event",
    }));
  const common = (
    patientId: string,
    invoiceId: string | null,
    id: string,
    label: string,
    date: string,
    contribution: number,
  ): ReportSourceRow => ({
    id,
    href: invoiceId ? `/billing/invoices/${invoiceId}` : `/patients/${patientId}/billing`,
    label,
    basisDate: date,
    status: "LEDGER_AS_OF",
    locationId: "",
    locationName: "Practice-wide",
    providerId: "",
    providerName: "Not attributed",
    version: null,
    contribution,
    invoiceId: invoiceId || "",
    provenance: "DERIVED_LEDGER",
  });
  const balanceRows = invoices.map((i) => ({
    invoice: i,
    balance: invoiceBalance(i.id, entryViews, allocationViews),
  }));
  const patientIds = [
      ...new Set([...entries.map((e) => e.patientId), ...tasks.map((t) => t.patientId)]),
    ],
    patientAging = [0, 0, 0, 0],
    insuranceAging = [0, 0, 0, 0];
  let patientMinor = 0,
    insuranceMinor = 0,
    creditMinor = 0,
    heldMinor = 0,
    deferredMinor = 0,
    eligibleMinor = 0,
    requestedMinor = 0,
    creditOffsetMinor = 0;
  for (const patientId of patientIds) {
    const es = entryViews.filter((e) => e.patientId === patientId),
      as = allocationViews.filter((a) => a.patientId === patientId),
      is = invoices
        .filter((i) => i.patientId === patientId)
        .map((i) => ({
          id: i.id,
          status: i.voidedAt && i.voidedAt < new Date(window.endExclusive) ? "VOID" : "ISSUED",
        })),
      ts = tasks.filter((t) => t.patientId === patientId);
    for (const kind of ["DISPUTE", "PAYMENT_ARRANGEMENT"]) {
      const active = ts.filter((t) => t.kind === kind && activeTask(t));
      if (new Set(active.map((t) => t.invoiceId)).size !== active.length)
        throw new Error("Collection control history has overlapping active controls.");
    }
    const summary = collectionSummary(is, es, as, ts, window.through, ctx.timezone);
    patientMinor = sumMoney([patientMinor, summary.patientMinor]);
    insuranceMinor = sumMoney([insuranceMinor, summary.insuranceMinor]);
    creditMinor = sumMoney([creditMinor, summary.creditMinor]);
    heldMinor = sumMoney([heldMinor, summary.heldMinor]);
    deferredMinor = sumMoney([deferredMinor, summary.deferredMinor]);
    eligibleMinor = sumMoney([eligibleMinor, summary.eligibleMinor]);
    requestedMinor = sumMoney([requestedMinor, summary.requestedMinor]);
    creditOffsetMinor = sumMoney([creditOffsetMinor, summary.creditOffsetMinor]);
    for (let n = 0; n < 4; n++) {
      patientAging[n] = sumMoney([patientAging[n], summary.patientAging[n]]);
      insuranceAging[n] = sumMoney([insuranceAging[n], summary.insuranceAging[n]]);
    }
  }
  const before = entries.filter((e) => e.createdAt < new Date(window.start)),
    period = entries.filter((e) => e.createdAt >= new Date(window.start)),
    openingMinor = sumMoney(before.map((e) => e.amountMinor)),
    closingMinor = sumMoney(entries.map((e) => e.amountMinor));
  const equationDifferenceMinor = sumMoney([
    closingMinor,
    -patientMinor,
    -insuranceMinor,
    creditMinor,
  ]);
  if (equationDifferenceMinor !== 0)
    throw new Error("Financial cutoff balances do not reconcile with the ledger.");
  const rows = entries.map((e) => ({
    ...common(
      e.patientId,
      e.invoiceId,
      e.id,
      e.receiptNumber || "Ledger entry",
      e.createdAt.toISOString(),
      e.amountMinor,
    ),
    status: e.kind,
    recordType: "ENTRY",
    provenance: provenance.get(e.id)!,
    amountMinor: e.amountMinor,
    responsibility: e.responsibility || "",
    method: root(e).method || "",
    originalId: e.reversesId || "",
    sourceEntryId: "",
    rootKind: root(e).kind,
  }));
  const allocationRows = allocations.map((a) => ({
    ...common(a.patientId, a.invoiceId, a.id, "Payment allocation", a.createdAt.toISOString(), 0),
    status: a.reversesId ? "ALLOCATION_REVERSAL" : "ALLOCATION",
    recordType: "ALLOCATION",
    amountMinor: a.amountMinor,
    originalId: a.reversesId || "",
    sourceEntryId: a.sourceEntryId,
    provenance: provenance.get(a.sourceEntryId)!,
  }));
  const eventRows = events.map((e) => {
    const t = taskState.parse((e.data as { after?: unknown }).after);
    return {
      ...common(
        e.patientId,
        t.invoiceId,
        e.id,
        "Collection task history",
        e.createdAt.toISOString(),
        0,
      ),
      href: `/patients/${e.patientId}/checkout`,
      status: t.kind + ":" + t.status,
      recordType: "COLLECTION_EVENT",
      version: t.version,
      provenance: "COLLECTION_HISTORY",
      dueOn: t.dueOn,
      taskId: t.id,
      installmentMinor: t.installmentMinor,
      termsEffectiveAt: t.termsEffectiveAt || t.createdAt,
    };
  });
  const dayEntries = new Map<string, typeof entries>(),
    dayAllocations = new Map<string, typeof allocations>();
  for (const e of period) {
    const day = formatInTimeZone(e.createdAt, ctx.timezone, "yyyy-MM-dd");
    dayEntries.set(day, [...(dayEntries.get(day) || []), e]);
  }
  for (const a of allocations.filter((a) => a.createdAt >= new Date(window.start))) {
    const day = formatInTimeZone(a.createdAt, ctx.timezone, "yyyy-MM-dd");
    dayAllocations.set(day, [...(dayAllocations.get(day) || []), a]);
  }
  const daily: FinancialDay[] = [];
  let opening = openingMinor;
  for (let day = window.from; day <= window.through; day = shiftDay(day, 1)) {
    const es = dayEntries.get(day) || [],
      as = dayAllocations.get(day) || [],
      sum = (cat: string, origin?: string) =>
        sumMoney(
          es
            .filter(
              (e) => categories.get(e.id) === cat && (!origin || provenance.get(e.id) === origin),
            )
            .map((e) => e.amountMinor),
        ),
      chargesMinor = sum("charges"),
      adjustmentsMinor = sum("adjustments"),
      manualReceiptsMinor = -sum("patient", "MANUAL_SYNTHETIC"),
      portalReceiptsMinor = -sum("patient", "PORTAL_SANDBOX"),
      payerReceiptsMinor = -sum("payer"),
      transfersMinor = sum("transfers"),
      changeMinor = sumMoney(es.map((e) => e.amountMinor)),
      closing = sumMoney([opening, changeMinor]),
      differenceMinor = sumMoney([
        changeMinor,
        -chargesMinor,
        -adjustmentsMinor,
        -transfersMinor,
        manualReceiptsMinor,
        portalReceiptsMinor,
        payerReceiptsMinor,
      ]);
    if (differenceMinor !== 0) throw new Error("Daily financial categories do not reconcile.");
    daily.push({
      day,
      openingMinor: opening,
      chargesMinor,
      adjustmentsMinor,
      manualReceiptsMinor,
      portalReceiptsMinor,
      payerReceiptsMinor,
      transfersMinor,
      allocationMinor: sumMoney(as.map((a) => a.amountMinor)),
      changeMinor,
      closingMinor: closing,
      differenceMinor,
    });
    opening = closing;
  }
  if (opening !== closingMinor)
    throw new Error("Daily opening and closing balances do not reconcile.");
  const evidence = [...rows, ...allocationRows, ...eventRows].sort(
    (a, b) => a.basisDate.localeCompare(b.basisDate) || a.id.localeCompare(b.id),
  );
  const info: FinancialEvidence = {
    cutoffDay: window.through,
    cutoffExclusive: window.endExclusive,
    partialDay: window.through === todayKey(ctx.timezone),
    bankSettlement: "UNAVAILABLE",
    openingMinor,
    closingMinor,
    patientMinor,
    insuranceMinor,
    creditMinor,
    equationDifferenceMinor,
    patientAging,
    insuranceAging,
    heldMinor,
    deferredMinor,
    eligibleMinor,
    creditOffsetMinor,
    requestedMinor,
    manualReceiptsMinor: sumMoney(daily.map((d) => d.manualReceiptsMinor)),
    portalReceiptsMinor: sumMoney(daily.map((d) => d.portalReceiptsMinor)),
    payerReceiptsMinor: sumMoney(daily.map((d) => d.payerReceiptsMinor)),
    daily,
    evidence,
    fingerprint: hash({
      evidence,
      daily,
      balances: balanceRows.map(({ invoice, balance }) => ({
        invoiceId: invoice.id,
        number: invoice.number,
        balance,
      })),
      patientAging,
      insuranceAging,
      heldMinor,
      deferredMinor,
      eligibleMinor,
      requestedMinor,
      creditOffsetMinor,
    }),
  };
  return {
    info,
    entries,
    period,
    rows,
    allocationRows,
    balanceRows,
    tasks,
    categories,
    provenance,
    entryViews,
    allocationViews,
    common,
  };
}
export function financialResult(
  s: Awaited<ReturnType<typeof financialSource>>,
  d: MetricDefinition,
  window: ReturnType<typeof clinicWindow>,
): ReportResult {
  const type = d.id.slice("financial.".length);
  let rows: ReportSourceRow[];
  if (
    ["charges", "adjustments", "recorded_payments", "insurer_payments", "reconciliation"].includes(
      type,
    )
  ) {
    const category = (
      {
        charges: "charges",
        adjustments: "adjustments",
        recorded_payments: "patient",
        insurer_payments: "payer",
      } as Record<string, string>
    )[type];
    rows = s.rows
      .filter(
        (e) =>
          e.basisDate >= window.start &&
          (type === "reconciliation" || s.categories.get(e.id) === category),
      )
      .map((e) => ({
        ...e,
        contribution: ["recorded_payments", "insurer_payments"].includes(type)
          ? -e.contribution
          : e.contribution,
      }));
    if (type === "reconciliation")
      rows.push(...s.allocationRows.filter((r) => r.basisDate >= window.start));
  } else if (type === "credit")
    rows = s.entries
      .filter((e) => e.kind === "PAYMENT")
      .map((e) => ({
        ...s.common(
          e.patientId,
          null,
          e.id,
          "Unapplied receipt credit",
          window.through,
          paymentAvailable(e.id, s.entryViews, s.allocationViews),
        ),
        provenance: s.provenance.get(e.id),
        amountMinor: e.amountMinor,
        recordType: "CREDIT_BALANCE",
      }));
  else if (type === "net_balance") rows = s.rows;
  else if (["patient_balance", "insurance_balance", "aging"].includes(type))
    rows = s.balanceRows.map(({ invoice: i, balance: b }) =>
      s.common(
        i.patientId,
        i.id,
        i.id,
        i.number || "Issued invoice",
        window.through,
        type === "insurance_balance" ? b.insuranceMinor : b.patientMinor,
      ),
    );
  else if (type === "collection_exceptions")
    rows = s.tasks
      .filter(
        (t) =>
          activeTask(t) &&
          (["DISPUTE", "PAYMENT_ARRANGEMENT"].includes(t.kind) || t.dueOn < window.through),
      )
      .map((t) => ({
        ...s.common(t.patientId, t.invoiceId, t.id, t.kind.replaceAll("_", " "), t.dueOn, 1),
        href: `/patients/${t.patientId}/checkout`,
        status: t.status,
        version: t.version,
        recordType: "COLLECTION_CONTROL",
        provenance: "COLLECTION_HISTORY",
        dueOn: t.dueOn,
        taskId: t.id,
        installmentMinor: t.installmentMinor,
        termsEffectiveAt: t.termsEffectiveAt || t.createdAt,
      }));
  else throw new Error("Financial metric adapter unavailable.");
  const breakdown =
    type === "aging"
      ? agingLabels.map((label, i) => ({ label, value: s.info.patientAging[i], unit: "USD_MINOR" }))
      : type === "recorded_payments"
        ? [
            {
              label: "Manual synthetic receipts",
              value: s.info.manualReceiptsMinor,
              unit: "USD_MINOR",
            },
            { label: "Portal simulations", value: s.info.portalReceiptsMinor, unit: "USD_MINOR" },
          ]
        : undefined;
  return {
    definition: d,
    value: sumMoney(rows.map((r) => r.contribution)),
    rows,
    breakdown,
    fingerprint: hash({ rows, breakdown, source: s.info.fingerprint }),
  };
}
