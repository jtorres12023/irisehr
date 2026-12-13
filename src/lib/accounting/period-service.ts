import { Prisma } from "@prisma/client";
import { authorize, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { todayKey } from "../format";
import { clinicWindow } from "../reporting/contract";
import { access, mutation, mutationTx, config } from "./service";
import { reconciliationEvidence, type ReconciliationException } from "./reconciliation-service";
import { bounded } from "./statement-service";
import { hash } from "./sources";
import { cents, AccountingNotFoundError } from "./contract";
import {
  periodCreateInput,
  periodIdentity,
  periodCaptureInput,
  periodReopenInput,
} from "./period-contract";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export async function createAccountingPeriod(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => createAccountingPeriodTx(tx, ctx, input));
}
export async function createAccountingPeriodTx(tx: Tx, ctx: Context, input: unknown) {
  const d = periodCreateInput.parse(input);
  return mutationTx(tx, ctx, "PERIOD_CREATED", d, async (tx) => {
    clinicWindow(d.from, d.through, ctx.timezone);
    if ((await tx.accountingPeriod.count({ where: { practiceId: ctx.practiceId } })) >= 500)
      throw new Error("Period review limit reached.");
    if (
      await tx.accountingPeriod.findFirst({
        where: { practiceId: ctx.practiceId, from: { lte: d.through }, through: { gte: d.from } },
      })
    )
      throw new Error("Accounting periods cannot overlap, including open periods.");
    const p = await tx.accountingPeriod.create({
      data: {
        practiceId: ctx.practiceId,
        name: d.name,
        from: d.from,
        through: d.through,
        timezone: ctx.timezone,
        actorName: ctx.name,
      },
    });
    await tx.accountingPeriodEvent.create({
      data: {
        practiceId: ctx.practiceId,
        periodId: p.id,
        version: p.version,
        kind: "CREATE",
        fingerprint: hash(p),
        snapshot: json(p),
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    return { result: { id: p.id }, snapshot: { periodId: p.id, after: p } };
  });
}
export async function periodEvidence(tx: Tx, ctx: Context, id: string, version: number) {
  const where = { practiceId: ctx.practiceId },
    p = await tx.accountingPeriod.findFirst({ where: { ...where, id } });
  if (!p) throw new AccountingNotFoundError("Accounting period is unavailable in this practice.");
  if (p.version !== version || p.state !== "OPEN")
    throw new Error("Period state changed or is closed. Reload before reviewing a new capture.");
  if (p.timezone !== ctx.timezone)
    throw new Error(
      "Practice timezone differs from this period's fixed timezone. Restore the period timezone before capturing or closing it.",
    );
  const window = clinicWindow(p.from, p.through, p.timezone),
    reconciliation = await reconciliationEvidence(tx, ctx, p.from, p.through, "RECONCILIATION"),
    configuration = await config(tx, ctx);
  const journals = bounded(
    await tx.accountingJournal.findMany({
      where: { ...where, sourceDate: { lte: p.through } },
      orderBy: [{ sourceDate: "asc" }, { id: "asc" }],
      take: 5001,
    }),
  );
  const lines = bounded(
    await tx.accountingJournalLine.findMany({
      where: { ...where, journalId: { in: journals.map((j) => j.id) } },
      orderBy: [{ journalId: "asc" }, { ordinal: "asc" }],
      take: 5001,
    }),
  );
  const sources = bounded(
    await tx.accountingJournalSource.findMany({
      where: { ...where, journalId: { in: journals.map((j) => j.id) } },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const bankRows = bounded(
    await tx.accountingStatementLine.findMany({
      where: { ...where, postedOn: { lte: p.through } },
      orderBy: [{ postedOn: "asc" }, { id: "asc" }],
      take: 5001,
    }),
  );
  const statements = bounded(
    await tx.accountingStatement.findMany({
      where: { ...where, id: { in: [...new Set(bankRows.map((r) => r.statementId))] } },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const matches = bounded(
    await tx.accountingBankMatch.findMany({
      where: { ...where, lineId: { in: bankRows.map((r) => r.id) } },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const legs = bounded(
    await tx.accountingBankMatchLeg.findMany({
      where: { ...where, matchId: { in: matches.filter((m) => m.active).map((m) => m.id) } },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const accounts: {
    id: string;
    code: string;
    name: string;
    kind: string;
    version: number;
    openingMinor: number;
    debitMinor: number;
    creditMinor: number;
    closingMinor: number;
  }[] = [];
  for (const l of lines) {
    let row = accounts.find((a) => a.id === l.accountId);
    if (!row) {
      const a =
        configuration.accounts.find((a) => a.id === l.accountId) ||
        (l.accountSnapshot as {
          id: string;
          code: string;
          name: string;
          kind: string;
          version: number;
        });
      row = {
        id: l.accountId,
        code: a.code,
        name: a.name,
        kind: a.kind,
        version: a.version,
        openingMinor: 0,
        debitMinor: 0,
        creditMinor: 0,
        closingMinor: 0,
      };
      accounts.push(row);
    }
    const j = journals.find((j) => j.id === l.journalId)!;
    if (j.sourceDate < p.from)
      row.openingMinor = cents(row.openingMinor + Number(l.debitMinor - l.creditMinor));
    else {
      row.debitMinor = cents(row.debitMinor + Number(l.debitMinor));
      row.creditMinor = cents(row.creditMinor + Number(l.creditMinor));
    }
    row.closingMinor = cents(row.openingMinor + row.debitMinor - row.creditMinor);
  }
  accounts.sort((a, b) => a.code.localeCompare(b.code));
  const totals = {
    openingMinor: cents(accounts.reduce((n, a) => n + a.openingMinor, 0)),
    debitMinor: cents(accounts.reduce((n, a) => n + a.debitMinor, 0)),
    creditMinor: cents(accounts.reduce((n, a) => n + a.creditMinor, 0)),
    closingMinor: cents(accounts.reduce((n, a) => n + a.closingMinor, 0)),
  };
  const canAcknowledge = (e: ReconciliationException) =>
    e.severity === "INFORMATION" ||
    ["UNMATCHED_RECEIPT", "UNMATCHED_STATEMENT"].includes(e.code) ||
    (e.code === "POSTING_BLOCKED" &&
      reconciliation.sourceChecks.some(
        (s) =>
          s.sourceId === e.sourceId && s.sourceKind === "INVENTORY_RECEIPT" && s.amountMinor === 0,
      ));
  const blockers = reconciliation.exceptions.filter((e) => !canAcknowledge(e));
  if (
    totals.openingMinor !== 0 ||
    totals.debitMinor !== totals.creditMinor ||
    totals.closingMinor !== 0
  )
    blockers.push({
      key: hash(["PERIOD_TRIAL", p.id]),
      code: "PERIOD_TRIAL",
      severity: "BLOCKING",
      sourceId: p.id,
      href: "/accounting",
      message: "Opening, activity or closing trial control does not reconcile.",
      evidenceFingerprint: hash(totals),
    });
  if (p.through >= todayKey(p.timezone))
    blockers.push({
      key: hash(["PERIOD_ELAPSED", p.id]),
      code: "PERIOD_ELAPSED",
      severity: "BLOCKING",
      sourceId: p.id,
      href: "/accounting/periods",
      message:
        "Only elapsed clinic dates can be closed. Today may still receive financial activity.",
      evidenceFingerprint: hash(p.through),
    });
  bounded(reconciliation.exceptions);
  const payload = {
    schemaVersion: 1 as const,
    mode: "SYNTHETIC_LOCAL" as const,
    practiceId: ctx.practiceId,
    practiceName: ctx.practiceName,
    generatedAt: new Date().toISOString(),
    period: {
      id: p.id,
      name: p.name,
      from: p.from,
      through: p.through,
      timezone: p.timezone,
      reviewedVersion: p.version,
    },
    window,
    reconciliation,
    accounts,
    totals,
    blockers,
    waivableItems: reconciliation.exceptions.filter(canAcknowledge),
    journals: journals.map((j) => ({
      ...j,
      debitMinor: Number(j.debitMinor),
      creditMinor: Number(j.creditMinor),
      createdAt: j.createdAt.toISOString(),
    })),
    lines: lines.map((l) => ({
      ...l,
      debitMinor: Number(l.debitMinor),
      creditMinor: Number(l.creditMinor),
      accountSnapshot: l.accountSnapshot as {
        code: string;
        name: string;
        kind: string;
        version: number;
      },
    })),
    sources: sources.map((s) => ({
      ...s,
      recordedAt: s.recordedAt.toISOString(),
      snapshot: s.snapshot as Record<string, unknown>,
    })),
    statements: statements.map((s) => ({
      ...s,
      openingMinor: Number(s.openingMinor),
      closingMinor: Number(s.closingMinor),
      createdAt: s.createdAt.toISOString(),
    })),
    bankRows: bankRows.map((r) => ({ ...r, amountMinor: Number(r.amountMinor) })),
    matches: matches.map((m) => ({
      ...m,
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
    })),
    legs,
  };
  return {
    ...payload,
    fingerprint: hash({
      ...payload,
      generatedAt: undefined,
      reconciliation: { ...reconciliation, generatedAt: undefined },
    }),
  };
}
export type PeriodEvidence = Awaited<ReturnType<typeof periodEvidence>>;
export async function previewAccountingPeriod(ctx: Context, input: unknown) {
  await authorize(ctx, "accounting");
  const d = periodIdentity.parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await access(tx, ctx);
      const p = await periodEvidence(tx, ctx, d.periodId, d.version);
      return {
        ...p,
        journals: undefined,
        lines: undefined,
        sources: undefined,
        statements: undefined,
        bankRows: undefined,
        matches: undefined,
        legs: undefined,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type PeriodPreview = Awaited<ReturnType<typeof previewAccountingPeriod>>;
export async function captureAccountingPeriod(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => captureAccountingPeriodTx(tx, ctx, input));
}
export async function captureAccountingPeriodTx(tx: Tx, ctx: Context, input: unknown) {
  const d = periodCaptureInput.parse(input);
  return mutationTx(
    tx,
    ctx,
    d.kind === "CLOSE" ? "PERIOD_CLOSED" : "PERIOD_SNAPSHOT",
    d,
    async (tx) => {
      const p = await periodEvidence(tx, ctx, d.periodId, d.version);
      if (p.fingerprint !== d.previewFingerprint)
        throw new Error(
          "Period evidence, sources or configuration changed after preview. Refresh and review again.",
        );
      const keys = p.waivableItems.map((e) => e.key);
      if (d.acknowledgedExceptionKeys.some((k) => !keys.includes(k)))
        throw new Error("Only disclosed timing/information items may be acknowledged.");
      if (
        d.kind === "CLOSE" &&
        (p.blockers.length || keys.some((k) => !d.acknowledgedExceptionKeys.includes(k)))
      )
        throw new Error(
          p.blockers.length
            ? "Resolve source/journal integrity blockers before closing this period."
            : "Explicitly acknowledge every disclosed timing or unavailable-control item before closing.",
        );
      let version = d.version;
      if (d.kind === "CLOSE") {
        const current = await tx.accountingPeriod.update({
          where: { id: d.periodId },
          data: { state: "CLOSED", version: d.version + 1, actorName: ctx.name },
        });
        version = current.version;
      }
      const event = await tx.accountingPeriodEvent.create({
        data: {
          practiceId: ctx.practiceId,
          periodId: d.periodId,
          version,
          kind: d.kind,
          fingerprint: p.fingerprint,
          snapshot: json({
            ...p,
            acknowledgedExceptionKeys: d.acknowledgedExceptionKeys,
            closeStatus:
              d.kind === "CLOSE"
                ? keys.length
                  ? "CLOSED_WITH_ACKNOWLEDGED_ITEMS"
                  : "CLOSED"
                : "OPEN_SNAPSHOT",
          }),
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
        },
      });
      return {
        result: { id: event.id },
        snapshot: {
          periodId: d.periodId,
          eventId: event.id,
          fromVersion: d.version,
          toVersion: version,
          kind: d.kind,
          fingerprint: p.fingerprint,
          acknowledgedExceptionKeys: d.acknowledgedExceptionKeys,
        },
      };
    },
  );
}
export async function reopenAccountingPeriod(ctx: Context, input: unknown) {
  const d = periodReopenInput.parse(input);
  return mutation(ctx, "PERIOD_REOPENED", d, async (tx) => {
    const old = await tx.accountingPeriod.findFirst({
      where: { practiceId: ctx.practiceId, id: d.periodId },
    });
    if (!old) throw new AccountingNotFoundError("Period is unavailable.");
    if (old.state !== "CLOSED" || old.version !== d.version)
      throw new Error("Period changed or is already open. Reload before reopening.");
    const after = await tx.accountingPeriod.update({
      where: { id: old.id },
      data: { state: "OPEN", version: old.version + 1, actorName: ctx.name },
    });
    await tx.accountingPeriodEvent.create({
      data: {
        practiceId: ctx.practiceId,
        periodId: old.id,
        version: after.version,
        kind: "REOPEN",
        fingerprint: hash({ before: old, after }),
        snapshot: json({ before: old, after }),
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    return { result: { id: old.id }, snapshot: { before: old, after } };
  });
}
export async function readPeriodCapture(tx: Tx, ctx: Context, id: string) {
  const event = await tx.accountingPeriodEvent.findFirst({
    where: { practiceId: ctx.practiceId, id, kind: { in: ["CLOSE", "SNAPSHOT"] } },
  });
  if (!event) throw new AccountingNotFoundError("Period capture is unavailable in this practice.");
  const p = event.snapshot as unknown as PeriodEvidence & {
    acknowledgedExceptionKeys: string[];
    closeStatus: string;
  };
  if (
    p.schemaVersion !== 1 ||
    p.practiceId !== ctx.practiceId ||
    p.period.id !== event.periodId ||
    p.fingerprint !== event.fingerprint
  )
    throw new Error("Period capture format is unavailable.");
  return { event, p };
}
