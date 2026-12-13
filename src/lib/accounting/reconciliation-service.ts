import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authorize, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { todayKey } from "../format";
import { errorMessage } from "../clinical";
import { clinicWindow } from "../reporting/contract";
import { accountTotals } from "../billing/contract";
import { access, config, mutation, buildPreview } from "./service";
import { accountingSource, hash } from "./sources";
import { cents, AccountingNotFoundError } from "./contract";
import { bounded, receiptCandidates } from "./statement-service";
import { reconciliationInput, exceptionReviewInput } from "./reconciliation-contract";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export type ReconciliationException = {
  key: string;
  code: string;
  severity: "BLOCKING" | "INFORMATION";
  sourceId: string;
  href: string;
  message: string;
  evidenceFingerprint: string;
  review?: {
    disposition: string;
    assigneeId: string;
    assigneeName: string;
    dueOn: string;
    reason: string;
    actorName: string;
    recordedAt: string;
  };
};
export type SourceCheck = {
  sourceKind: string;
  sourceId: string;
  sourceDate: string;
  journalId: string | null;
  state: "POSTED" | "PENDING" | "BLOCKED" | "DRIFT";
  amountMinor: number | null;
  href: string;
};
type Entry = {
  id: string;
  patientId: string;
  invoiceId: string | null;
  kind: string;
  responsibility: string | null;
  amountMinor: number;
  reversesId: string | null;
  method?: string | null;
  createdAt?: Date;
};
type Allocation = {
  id: string;
  invoiceId: string;
  sourceEntryId: string;
  amountMinor: number;
  reversesId: string | null;
};
function balance(entries: Entry[], allocations: Allocation[]) {
  const patientMinor = cents(
    entries.filter((e) => e.responsibility === "PATIENT").reduce((n, e) => n + e.amountMinor, 0) -
      allocations.reduce((n, a) => n + a.amountMinor, 0),
  );
  const insuranceMinor = cents(
    entries
      .filter((e) => e.responsibility === "INSURANCE_PENDING")
      .reduce((n, e) => n + e.amountMinor, 0),
  );
  const creditMinor = cents(
    -entries
      .filter(
        (e) =>
          e.kind === "PAYMENT" ||
          (e.kind === "REVERSAL" && entries.find((o) => o.id === e.reversesId)?.kind === "PAYMENT"),
      )
      .reduce((n, e) => n + e.amountMinor, 0) - allocations.reduce((n, a) => n + a.amountMinor, 0),
  );
  return {
    patientMinor,
    insuranceMinor,
    creditMinor,
    netMinor: cents(entries.reduce((n, e) => n + e.amountMinor, 0)),
  };
}
export async function reconciliationEvidence(
  tx: Tx,
  ctx: Context,
  from: string,
  through: string,
  kind: "RECONCILIATION" | "DAY_CHECK",
) {
  const window = clinicWindow(from, through, ctx.timezone);
  if (through > todayKey(ctx.timezone))
    throw new Error("Reconciliation dates cannot be in the future.");
  if (kind === "DAY_CHECK" && from !== through)
    throw new Error("A daily check uses one clinic date.");
  const where = { practiceId: ctx.practiceId },
    cutoff = { lt: new Date(window.endExclusive) },
    exceptions: ReconciliationException[] = [],
    checks: SourceCheck[] = [];
  const add = (
    code: string,
    sourceId: string,
    href: string,
    message: string,
    evidence: unknown,
    severity: ReconciliationException["severity"] = "BLOCKING",
  ) => {
    const key = hash([code, sourceId]);
    exceptions.push({
      key,
      code,
      sourceId,
      href,
      message,
      severity,
      evidenceFingerprint: hash(evidence),
    });
  };
  const ops = await tx.billingOperation.findMany({
    where: {
      ...where,
      createdAt: cutoff,
      OR: [{ entries: { some: {} } }, { allocations: { some: {} } }],
    },
    select: { id: true, createdAt: true },
    orderBy: { id: "asc" },
    take: 501,
  });
  const receipts = await tx.inventoryReceipt.findMany({
    where: { ...where, createdAt: cutoff },
    select: { id: true, createdAt: true },
    orderBy: { id: "asc" },
    take: 501,
  });
  const optical = await tx.opticalEvent.findMany({
    where: {
      ...where,
      createdAt: cutoff,
      kind: { in: ["DELIVERED", "RETURN"] },
      snapshot: { path: ["effects", "stockOperationIds"], not: [] },
    },
    select: { id: true, createdAt: true },
    orderBy: { id: "asc" },
    take: 501,
  });
  bounded([...ops, ...receipts, ...optical], 500);
  const entries = bounded(
    await tx.billingEntry.findMany({
      where: { ...where, createdAt: cutoff },
      select: {
        id: true,
        patientId: true,
        invoiceId: true,
        kind: true,
        responsibility: true,
        amountMinor: true,
        reversesId: true,
        method: true,
        createdAt: true,
        operationId: true,
      },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const allocations = bounded(
    await tx.billingAllocation.findMany({
      where: { ...where, createdAt: cutoff },
      select: {
        id: true,
        patientId: true,
        invoiceId: true,
        sourceEntryId: true,
        amountMinor: true,
        reversesId: true,
        createdAt: true,
        operationId: true,
      },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const journals = bounded(
    await tx.accountingJournal.findMany({ where, orderBy: { id: "asc" }, take: 5001 }),
  );
  const savedSources = bounded(
    await tx.accountingJournalSource.findMany({ where, orderBy: { id: "asc" }, take: 5001 }),
  );
  const journalLines = bounded(
    await tx.accountingJournalLine.findMany({ where, orderBy: { id: "asc" }, take: 5001 }),
  );
  const movements = bounded(
    await tx.inventoryMovement.findMany({
      where: { ...where, createdAt: cutoff },
      select: {
        id: true,
        itemId: true,
        stockId: true,
        receiptLineId: true,
        quantity: true,
        kind: true,
        stockUnit: true,
        createdAt: true,
      },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const stocks = bounded(
    await tx.inventoryStock.findMany({
      where: { ...where, createdAt: cutoff },
      select: { id: true, itemId: true, locationId: true },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  bounded([...entries, ...allocations, ...movements]);
  const configuration = await config(tx, ctx),
    coveredEntries: Entry[] = [],
    coveredAllocations: Allocation[] = [];
  if (!configuration.accounts.length || configuration.mappings.some((m) => !m.current))
    add(
      "CONFIGURATION_REQUIRED",
      ctx.practiceId,
      "/accounting",
      "Review a complete chart of accounts and source mappings before relying on daily checks.",
      configuration.mappings.map((m) => m.current),
    );
  let periodPurchaseMinor = 0;
  const entryProvenance = new Map<string, string>(),
    sourceHashes: string[] = [];
  for (const item of [
    ...ops.map((o) => ({ ...o, sourceKind: "BILLING_OPERATION" as const })),
    ...receipts.map((r) => ({ ...r, sourceKind: "INVENTORY_RECEIPT" as const })),
    ...optical.map((r) => ({ ...r, sourceKind: "OPTICAL_EVENT" as const })),
  ]) {
    const journal = journals.find(
      (j) => j.sourceKind === item.sourceKind && j.sourceId === item.id,
    );
    const href = journal
      ? `/accounting?journal=${journal.id}#accounting-journal`
      : `/accounting?from=${from}&through=${through}&kind=${item.sourceKind}&source=${item.id}#accounting-sources`;
    let state: SourceCheck["state"] = journal ? "POSTED" : "PENDING",
      amountMinor: number | null = null,
      sourceDate = "";
    try {
      const source = await accountingSource(tx, ctx, {
        sourceKind: item.sourceKind,
        sourceId: item.id,
      });
      sourceDate = source.sourceDate;
      sourceHashes.push(source.sourceFingerprint);
      for (const e of source.evidence)
        if (e.sourceKind === "BILLING_ENTRY")
          entryProvenance.set(e.sourceId, String(e.snapshot.provenance || "UNKNOWN"));
      amountMinor = cents(source.effects.reduce((n, e) => n + Math.abs(e.signedMinor), 0));
      if (source.issues.length) {
        state = "BLOCKED";
        add("INVALID_SOURCE", item.id, href, source.issues.join(" "), source.sourceFingerprint);
      }
      if (journal) {
        const js = savedSources.filter((s) => s.journalId === journal.id),
          jl = journalLines.filter((l) => l.journalId === journal.id);
        if (
          journal.sourceFingerprint !== source.sourceFingerprint ||
          js.length !== source.evidence.length ||
          js.some(
            (s) =>
              source.evidence.find(
                (e) => e.sourceKind === s.sourceKind && e.sourceId === s.sourceId,
              )?.fingerprint !== s.fingerprint,
          )
        ) {
          state = "DRIFT";
          add(
            "SOURCE_DRIFT",
            item.id,
            href,
            "Current source components differ from preserved journal evidence. Original evidence remains unchanged.",
            [source.sourceFingerprint, journal.sourceFingerprint, js],
          );
        }
        if (
          jl.length !== journal.lineCount ||
          jl.reduce((n, l) => n + l.debitMinor, 0n) !== journal.debitMinor ||
          jl.reduce((n, l) => n + l.creditMinor, 0n) !== journal.creditMinor ||
          journal.debitMinor !== journal.creditMinor
        ) {
          state = "DRIFT";
          add(
            "JOURNAL_CONTROL",
            journal.id,
            href,
            "Journal count or debit/credit control does not reconcile.",
            jl,
          );
        }
        for (const e of source.effects) {
          const lines = jl.filter(
              (l) => l.sourceKind === e.sourceKind && l.sourceId === e.sourceId,
            ),
            total = lines.reduce((n, l) => n + Number(l.debitMinor), 0),
            credit = lines.reduce((n, l) => n + Number(l.creditMinor), 0);
          const expected = Math.abs(e.signedMinor);
          const mapping = configuration.history.find((m) => m.id === lines[0]?.mappingId);
          let invalidDirection = false;
          if (expected && !e.reversesId && mapping) {
            const debitId = e.signedMinor > 0 ? mapping.debitAccountId : mapping.creditAccountId,
              creditId = e.signedMinor > 0 ? mapping.creditAccountId : mapping.debitAccountId;
            invalidDirection =
              !lines.some(
                (l) =>
                  l.accountId === debitId &&
                  Number(l.debitMinor) === expected &&
                  l.creditMinor === 0n,
              ) ||
              !lines.some(
                (l) =>
                  l.accountId === creditId &&
                  Number(l.creditMinor) === expected &&
                  l.debitMinor === 0n,
              );
          } else if (expected && e.reversesId) {
            const originals = journalLines.filter(
              (l) => l.sourceKind === e.sourceKind && l.sourceId === e.reversesId,
            );
            invalidDirection =
              originals.length !== 2 ||
              lines.some((l) => {
                const o = originals.find((o) => o.id === l.originalLineId);
                return (
                  !o ||
                  l.accountId !== o.accountId ||
                  l.debitMinor !== o.creditMinor ||
                  l.creditMinor !== o.debitMinor ||
                  l.mappingId !== o.mappingId
                );
              });
          }
          if (
            invalidDirection ||
            lines.length !== (expected ? 2 : 0) ||
            total !== expected ||
            credit !== expected ||
            (!e.reversesId && expected && mapping?.sourceClass !== e.sourceClass)
          ) {
            state = "DRIFT";
            add(
              "COMPONENT_CONTROL",
              e.sourceId,
              href,
              "Preserved component amount or mapping class does not match its source.",
              [e, lines],
            );
          }
        }
        if (journal.timezone !== ctx.timezone)
          add(
            "TIMEZONE_CHANGED",
            journal.id,
            href,
            "The journal retains an earlier practice timezone. Source selection uses the current clinic timezone.",
            [journal.timezone, ctx.timezone],
            "INFORMATION",
          );
        for (const s of js) {
          if (s.recordedAt >= new Date(window.endExclusive)) {
            add(
              "COMPONENT_AFTER_CUTOFF",
              s.sourceId,
              href,
              "This canonical transaction contains a component recorded after the selected cutoff.",
              s,
            );
            continue;
          }
          if (s.sourceKind === "BILLING_ENTRY") coveredEntries.push(s.snapshot as unknown as Entry);
          if (s.sourceKind === "BILLING_ALLOCATION")
            coveredAllocations.push(s.snapshot as unknown as Allocation);
        }
      } else {
        const p = await buildPreview(tx, ctx, source, configuration);
        if (p.issues.length) {
          state = "BLOCKED";
          add("POSTING_BLOCKED", item.id, href, p.issues.join(" "), [
            source.sourceFingerprint,
            p.issues,
          ]);
        } else
          add(
            "UNPOSTED_SOURCE",
            item.id,
            href,
            "Monetary source has no posted journal. Review its source preview before posting.",
            source.sourceFingerprint,
          );
      }
      if (item.sourceKind === "INVENTORY_RECEIPT") {
        if (item.createdAt >= new Date(window.start))
          periodPurchaseMinor = cents(
            periodPurchaseMinor + source.effects.reduce((n, e) => n + e.signedMinor, 0),
          );
        for (const s of source.evidence.filter((e) => e.sourceKind === "INVENTORY_RECEIPT_LINE")) {
          const v = s.snapshot,
            m = movements.find((m) => m.receiptLineId === s.sourceId);
          if (
            !m ||
            m.kind !== "RECEIPT" ||
            m.quantity !== v.quantity ||
            m.stockId !== v.stockId ||
            m.itemId !== v.itemId ||
            m.stockUnit !== v.stockUnit
          )
            add(
              "RECEIPT_STOCK_LINK",
              s.sourceId,
              s.href,
              "Recorded received quantity/unit does not reconcile to its physical receipt movement at cutoff.",
              [v, m || null],
            );
        }
      }
    } catch (e) {
      state = "BLOCKED";
      add("SOURCE_UNAVAILABLE", item.id, href, errorMessage(e), [item.id, errorMessage(e)]);
    }
    checks.push({
      sourceKind: item.sourceKind,
      sourceId: item.id,
      sourceDate,
      journalId: journal?.id || null,
      state,
      amountMinor,
      href,
    });
  }
  for (const s of stocks) {
    const ledger = movements.filter((m) => m.stockId === s.id),
      opening = ledger.find((m) => m.kind === "OPENING");
    if (!opening)
      add(
        "UNKNOWN_STOCK_OPENING",
        s.id,
        `/inventory/${s.itemId}`,
        "Tracked stock has no recorded opening at cutoff. Quantity/cost must not be assumed zero.",
        ledger,
        "INFORMATION",
      );
    else if (opening.quantity)
      add(
        "OPENING_COST_UNAVAILABLE",
        s.id,
        `/inventory/${s.itemId}`,
        "Opening stock has no monetary journal adapter. Review separate inventory valuation evidence; ledger opening cost remains unposted.",
        opening,
        "INFORMATION",
      );
    const unsupported = ledger.filter(
      (m) =>
        !["OPENING", "RECEIPT"].includes(m.kind) &&
        m.quantity !== 0 &&
        m.createdAt >= new Date(window.start),
    );
    if (unsupported.length)
      add(
        "STOCK_COST_WORKFLOW_UNAVAILABLE",
        s.id,
        `/inventory/${s.itemId}`,
        "Physical adjustments/returns/transfers have no monetary journal or supplier-credit adapter. Separate FIFO valuation does not post these amounts.",
        unsupported,
        "INFORMATION",
      );
  }
  let sourceBalance: ReturnType<typeof balance> | null = null;
  try {
    sourceBalance = accountTotals(entries, allocations);
  } catch {
    add(
      "BILLING_INTEGRITY",
      ctx.practiceId,
      "/billing",
      "Cutoff billing responsibility/credit integrity does not reconcile; source balances are unavailable.",
      [entries, allocations],
    );
  }
  const journalEvidenceBalance = balance(coveredEntries, coveredAllocations);
  const differences = sourceBalance
    ? {
        patientMinor: cents(sourceBalance.patientMinor - journalEvidenceBalance.patientMinor),
        insuranceMinor: cents(sourceBalance.insuranceMinor - journalEvidenceBalance.insuranceMinor),
        creditMinor: cents(sourceBalance.creditMinor - journalEvidenceBalance.creditMinor),
        netMinor: cents(sourceBalance.netMinor - journalEvidenceBalance.netMinor),
      }
    : null;
  if (differences && Object.values(differences).some((v) => v !== 0))
    add(
      "SOURCE_JOURNAL_DIFFERENCE",
      ctx.practiceId,
      "/accounting",
      "Cutoff source balances differ from journal-backed source evidence. Unposted or changed sources require review.",
      differences,
    );
  const periodEntries = entries.filter((e) => e.createdAt >= new Date(window.start));
  let manualMinor = 0,
    portalMinor = 0,
    payerMinor = 0,
    unclassifiedMinor = 0;
  for (const e of periodEntries) {
    const root = e.reversesId ? entries.find((o) => o.id === e.reversesId) : e;
    if (!root || !["PAYMENT", "INSURANCE_PAYMENT"].includes(root.kind)) continue;
    const provenance = entryProvenance.get(e.id);
    if (root.kind === "PAYMENT" && provenance === "MANUAL_SYNTHETIC") manualMinor -= e.amountMinor;
    else if (root.kind === "PAYMENT" && provenance === "PORTAL_SANDBOX")
      portalMinor -= e.amountMinor;
    else if (root.kind === "INSURANCE_PAYMENT" && provenance === "REMITTANCE_SANDBOX")
      payerMinor -= e.amountMinor;
    else unclassifiedMinor -= e.amountMinor;
  }
  const statementLines = bounded(
    await tx.accountingStatementLine.findMany({
      where: { ...where, postedOn: { lte: through } },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const matches = bounded(
    await tx.accountingBankMatch.findMany({
      where: { ...where, active: true, lineId: { in: statementLines.map((s) => s.id) } },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const legs = bounded(
    await tx.accountingBankMatchLeg.findMany({
      where: { ...where, matchId: { in: matches.map((m) => m.id) } },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const candidates = await receiptCandidates(tx, ctx),
    cutoffCandidates = candidates.filter((c) => entries.some((e) => e.id === c.sourceId));
  for (const s of statementLines)
    if (!matches.some((m) => m.lineId === s.id))
      add(
        "UNMATCHED_STATEMENT",
        s.id,
        `/accounting/reconciliation?statement=${s.statementId}&line=${s.id}`,
        "Imported statement row has no reviewed exact-cent receipt match.",
        { ...s, amountMinor: String(s.amountMinor) },
      );
  for (const c of cutoffCandidates)
    if (!legs.some((l) => l.journalLineId === c.id))
      add(
        "UNMATCHED_RECEIPT",
        c.id,
        `/accounting?journal=${c.journalId}#accounting-journal`,
        "Receipt-side journal line has no statement evidence at the selected cutoff. Recorded receipt is not bank-confirmed settlement.",
        c,
      );
  let matchedMinor = 0;
  for (const s of statementLines.filter((s) => s.postedOn >= from)) {
    const m = matches.find((m) => m.lineId === s.id);
    if (!m) continue;
    const matchLegs = legs.filter((l) => l.matchId === m.id);
    if (matchLegs.some((l) => !cutoffCandidates.some((c) => c.id === l.journalLineId)))
      add(
        "MATCH_OUTSIDE_CUTOFF",
        m.id,
        `/accounting/reconciliation?statement=${s.statementId}&line=${s.id}`,
        "Statement match contains receipt evidence outside this source cutoff.",
        matchLegs,
      );
    else matchedMinor = cents(matchedMinor + Number(s.amountMinor));
  }
  const trialBalance: {
    accountId: string;
    code: string;
    name: string;
    kind: string;
    debitMinor: number;
    creditMinor: number;
    balanceMinor: number;
  }[] = [];
  const journalIds = new Set(checks.flatMap((c) => (c.journalId ? [c.journalId] : [])));
  for (const l of journalLines.filter((l) => journalIds.has(l.journalId))) {
    let row = trialBalance.find((r) => r.accountId === l.accountId);
    if (!row) {
      const a =
        configuration.accounts.find((a) => a.id === l.accountId) ||
        (l.accountSnapshot as { code: string; name: string; kind: string });
      row = {
        accountId: l.accountId,
        code: a.code,
        name: a.name,
        kind: a.kind,
        debitMinor: 0,
        creditMinor: 0,
        balanceMinor: 0,
      };
      trialBalance.push(row);
    }
    row.debitMinor = cents(row.debitMinor + Number(l.debitMinor));
    row.creditMinor = cents(row.creditMinor + Number(l.creditMinor));
    row.balanceMinor = cents(row.debitMinor - row.creditMinor);
  }
  trialBalance.sort((a, b) => a.code.localeCompare(b.code));
  const trialDebitMinor = cents(trialBalance.reduce((n, r) => n + r.debitMinor, 0)),
    trialCreditMinor = cents(trialBalance.reduce((n, r) => n + r.creditMinor, 0));
  if (trialDebitMinor !== trialCreditMinor)
    add(
      "TRIAL_CONTROL",
      ctx.practiceId,
      "/accounting",
      "Journal account debits and credits do not reconcile.",
      trialBalance,
    );
  const reviewEvents = bounded(
    await tx.accountingOperation.findMany({
      where: { ...where, kind: "EXCEPTION_REVIEWED" },
      select: { id: true, snapshot: true, reason: true, actorName: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 5001,
    }),
  );
  for (const e of exceptions) {
    const event = reviewEvents.find((o) => {
      const s = o.snapshot as { exceptionKey?: string; evidenceFingerprint?: string };
      return s.exceptionKey === e.key && s.evidenceFingerprint === e.evidenceFingerprint;
    });
    if (event) {
      const s = event.snapshot as {
        disposition: string;
        assigneeId: string;
        assigneeName: string;
        dueOn: string;
      };
      e.review = {
        ...s,
        reason: event.reason,
        actorName: event.actorName,
        recordedAt: event.createdAt.toISOString(),
      };
    }
  }
  const periodStatements = statementLines.filter((s) => s.postedOn >= from);
  const payload = {
    schemaVersion: 1 as const,
    mode: "SYNTHETIC_LOCAL" as const,
    practiceId: ctx.practiceId,
    kind,
    window,
    generatedAt: new Date().toISOString(),
    asOfClinicDay: todayKey(ctx.timezone),
    status: exceptions.length ? ("NEEDS_REVIEW" as const) : ("NO_OPEN_ITEMS" as const),
    sourceBalance,
    trialBalance,
    trialDebitMinor,
    trialCreditMinor,
    journalEvidenceBalance,
    differences,
    period: {
      manualMinor: cents(manualMinor),
      portalMinor: cents(portalMinor),
      payerMinor: cents(payerMinor),
      unclassifiedMinor: cents(unclassifiedMinor),
      purchaseMinor: periodPurchaseMinor,
      allocationMinor: cents(
        allocations
          .filter((a) => a.createdAt >= new Date(window.start))
          .reduce((n, a) => n + a.amountMinor, 0),
      ),
      statementMatchedMinor: matchedMinor,
    },
    bankEvidence: statementLines.length
      ? ("MANUAL_IMPORTED_SYNTHETIC" as const)
      : ("UNAVAILABLE" as const),
    sourceChecks: checks,
    exceptions,
    statementRowCount: periodStatements.length,
    matchedRowCount: periodStatements.filter((s) => matches.some((m) => m.lineId === s.id)).length,
    cutoffSourceCount: checks.length,
    noPeriodLock: true,
  };
  // Bigint values never cross the JSON boundary; only bounded integers and identity/version evidence are hashed.
  const fingerprint = hash({
    ...payload,
    generatedAt: undefined,
    entries,
    allocations,
    movements,
    stocks,
    journalLines: journalLines.map((l) => ({
      ...l,
      debitMinor: String(l.debitMinor),
      creditMinor: String(l.creditMinor),
    })),
    sourceHashes,
    accounts: configuration.accounts,
    mappings: configuration.history,
    journals: journals.map((j) => [j.id, j.sourceFingerprint]),
    matches: matches.map((m) => [m.id, m.version]),
    legs: legs.map((l) => [l.id, l.journalLineId]),
    statementLines: statementLines.map((s) => [s.id, String(s.amountMinor), s.postedOn]),
  });
  return { ...payload, fingerprint };
}
export type ReconciliationSnapshot = Awaited<ReturnType<typeof reconciliationEvidence>>;
export async function previewReconciliation(ctx: Context, input: unknown) {
  await authorize(ctx, "accounting");
  const d = reconciliationInput
    .omit({ operationKey: true, reason: true, reviewed: true, previewFingerprint: true })
    .parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await access(tx, ctx);
      return reconciliationEvidence(tx, ctx, d.from, d.through, d.kind);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export async function saveReconciliation(ctx: Context, input: unknown) {
  const d = reconciliationInput.parse(input);
  return mutation(ctx, "RECONCILIATION_SAVED", d, async (tx) => {
    const p = await reconciliationEvidence(tx, ctx, d.from, d.through, d.kind);
    if (p.fingerprint !== d.previewFingerprint)
      throw new Error(
        "Reconciliation sources or reviews changed. Refresh the preview and review before saving.",
      );
    const run = await tx.accountingReconciliation.create({
      data: {
        practiceId: ctx.practiceId,
        kind: d.kind,
        from: d.from,
        through: d.through,
        timezone: ctx.timezone,
        fingerprint: p.fingerprint,
        snapshot: json(p),
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    return {
      result: { id: run.id },
      snapshot: { runId: run.id, fingerprint: p.fingerprint, status: p.status },
    };
  });
}
export async function reviewReconciliationException(ctx: Context, input: unknown) {
  const d = exceptionReviewInput.parse(input);
  return mutation(ctx, "EXCEPTION_REVIEWED", d, async (tx) => {
    const run = await tx.accountingReconciliation.findFirst({
      where: { practiceId: ctx.practiceId, id: d.runId },
    });
    if (!run) throw new AccountingNotFoundError("Saved reconciliation is unavailable.");
    const p = run.snapshot as unknown as ReconciliationSnapshot,
      e = p.exceptions.find(
        (e) => e.key === d.exceptionKey && e.evidenceFingerprint === d.evidenceFingerprint,
      );
    if (!e) throw new Error("Choose an exception from this saved evidence.");
    const member = await tx.membership.findFirst({
      where: {
        practiceId: ctx.practiceId,
        userId: d.assigneeId,
        active: true,
        roles: { has: "ADMIN" },
        user: { active: true },
      },
      select: { user: { select: { name: true } } },
    });
    if (!member)
      throw new Error("Choose an active administrator in this practice for follow-up ownership.");
    return {
      result: { id: run.id },
      snapshot: {
        runId: run.id,
        exceptionKey: e.key,
        evidenceFingerprint: e.evidenceFingerprint,
        disposition: d.disposition,
        assigneeId: d.assigneeId,
        assigneeName: member.user.name,
        dueOn: d.dueOn,
      },
    };
  });
}
export async function reconciliationCsv(ctx: Context, id: string) {
  await authorize(ctx, "accounting");
  return inPractice(ctx.practiceId, async (tx) => {
    await access(tx, ctx);
    const run = await tx.accountingReconciliation.findFirst({
      where: { practiceId: ctx.practiceId, id },
    });
    if (!run) throw new AccountingNotFoundError("Saved reconciliation is unavailable.");
    const p = run.snapshot as unknown as ReconciliationSnapshot;
    const cell = (v: string | number | null) => {
      const s = v === null ? "" : String(v),
        safe = typeof v === "string" && /^[\s]*[=+\-@\t\r]/.test(s) ? "'" + s : s;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const rows: (string | number | null)[][] = [
      [
        "run_id",
        "mode",
        "from",
        "through",
        "timezone",
        "captured_at",
        "status",
        "exception_key",
        "code",
        "severity",
        "source_id",
        "source_url",
        "message",
        "evidence_fingerprint",
        "review_disposition",
        "assignee",
        "due_on",
      ],
    ];
    for (const e of p.exceptions)
      rows.push([
        run.id,
        p.mode,
        p.window.from,
        p.window.through,
        p.window.timezone,
        p.generatedAt,
        p.status,
        e.key,
        e.code,
        e.severity,
        e.sourceId,
        e.href,
        e.message,
        e.evidenceFingerprint,
        e.review?.disposition || "",
        e.review?.assigneeName || "",
        e.review?.dueOn || "",
      ]);
    await audit(tx, ctx, "RECONCILIATION_EXPORTED", "AccountingReconciliation", run.id, {
      rows: rows.length - 1,
    });
    return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
  });
}
