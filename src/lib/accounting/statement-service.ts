import { assertDatesOpen, assertPeriodOpen } from "./period-locks";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authorize, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { todayKey } from "../format";
import { shiftDay } from "../scheduling/calendar";
import { clinicWindow } from "../reporting/contract";
import { access, mutation, accountSnapshot } from "./service";
import { cents } from "./contract";
import { hash } from "./sources";
import {
  statementInput,
  importStatementInput,
  parseStatement,
  matchPreviewInput,
  matchInput,
  unmatchInput,
} from "./reconciliation-contract";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export function bounded<T>(rows: T[], limit = 5000): T[] {
  if (rows.length > limit)
    throw new Error(
      `Reconciliation exceeds ${limit.toLocaleString("en-US")} source records. Narrow the scope or use a larger-source adapter; no partial evidence was saved.`,
    );
  return rows;
}
export async function statementPreviewIn(
  tx: Tx,
  ctx: Context,
  input: z.infer<typeof statementInput>,
) {
  const d = statementInput.parse(input),
    parsed = parseStatement(d);
  clinicWindow(d.from, d.through, ctx.timezone);
  await assertDatesOpen(
    tx,
    ctx,
    parsed.rows.map((r) => r.postedOn),
  );
  if (d.through > todayKey(ctx.timezone))
    throw new Error("Statement dates cannot be in the future.");
  const account = await tx.accountingAccount.findFirst({
    where: { practiceId: ctx.practiceId, id: d.accountId, active: true, kind: "ASSET" },
  });
  if (!account)
    throw new Error("Choose an active asset account in this practice for statement evidence.");
  if (
    await tx.accountingStatement.findFirst({
      where: {
        practiceId: ctx.practiceId,
        accountId: account.id,
        OR: [{ reference: d.reference }, { semanticHash: parsed.semanticHash }],
      },
    })
  )
    throw new Error("This statement/reference has already been imported for this account.");
  const duplicate = await tx.accountingStatementLine.findFirst({
    where: {
      practiceId: ctx.practiceId,
      accountId: account.id,
      transactionId: { in: parsed.rows.map((r) => r.transactionId) },
    },
    select: { transactionId: true },
  });
  if (duplicate)
    throw new Error(
      `Statement transaction ${duplicate.transactionId} already exists for this account. Overlapping imports are blocked.`,
    );
  const payload = {
    ...parsed,
    account: accountSnapshot(account),
    reference: d.reference,
    from: d.from,
    through: d.through,
    mode: "SYNTHETIC_LOCAL" as const,
    evidence: "MANUAL_IMPORTED_STATEMENT" as const,
    timezone: ctx.timezone,
  };
  return { ...payload, fingerprint: hash(payload) };
}
export async function previewStatement(ctx: Context, input: unknown) {
  await authorize(ctx, "accounting");
  const d = statementInput.parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await access(tx, ctx);
      return statementPreviewIn(tx, ctx, d);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type StatementPreview = Awaited<ReturnType<typeof previewStatement>>;
export async function importStatement(ctx: Context, input: unknown) {
  const d = importStatementInput.parse(input);
  return mutation(ctx, "STATEMENT_IMPORTED", d, async (tx) => {
    const {
      operationKey: _key,
      reason: _reason,
      reviewed: _reviewed,
      previewFingerprint: _fingerprint,
      ...body
    } = d;
    const p = await statementPreviewIn(tx, ctx, body);
    if (p.fingerprint !== d.previewFingerprint)
      throw new Error(
        "Statement or account changed after preview. Preview and review the import again.",
      );
    const statement = await tx.accountingStatement.create({
      data: {
        practiceId: ctx.practiceId,
        accountId: d.accountId,
        reference: d.reference,
        from: d.from,
        through: d.through,
        openingMinor: BigInt(p.openingMinor),
        closingMinor: BigInt(p.closingMinor),
        rowCount: p.rows.length,
        contentHash: p.contentHash,
        semanticHash: p.semanticHash,
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await tx.accountingStatementLine.createMany({
      data: p.rows.map((r) => ({
        ...r,
        amountMinor: BigInt(r.amountMinor),
        practiceId: ctx.practiceId,
        statementId: statement.id,
        accountId: d.accountId,
      })),
    });
    return {
      result: { id: statement.id },
      snapshot: {
        statementId: statement.id,
        fingerprint: p.fingerprint,
        contentHash: p.contentHash,
        semanticHash: p.semanticHash,
        rowCount: p.rows.length,
        account: p.account,
      },
    };
  });
}
export type ReceiptCandidate = {
  id: string;
  journalId: string;
  sourceId: string;
  date: string;
  amountMinor: number;
  provenance: string;
  reservedBy: string | null;
};
/** Only the receipt side is eligible. AR and allocation legs never establish statement settlement. */
export async function receiptCandidates(
  tx: Tx,
  ctx: Context,
  accountId?: string,
  from?: string,
  through?: string,
): Promise<ReceiptCandidate[]> {
  const where = { practiceId: ctx.practiceId };
  const journals = bounded(
    await tx.accountingJournal.findMany({
      where: {
        ...where,
        ...(from || through
          ? { sourceDate: { ...(from ? { gte: from } : {}), ...(through ? { lte: through } : {}) } }
          : {}),
      },
      select: { id: true, sourceDate: true },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const lines = bounded(
    await tx.accountingJournalLine.findMany({
      where: {
        ...where,
        ...(accountId ? { accountId } : {}),
        journalId: { in: journals.map((j) => j.id) },
        sourceKind: "BILLING_ENTRY",
        OR: [
          { debitMinor: { gt: 0n } },
          { originalLineId: { not: null }, creditMinor: { gt: 0n } },
        ],
      },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const sources = bounded(
    await tx.accountingJournalSource.findMany({
      where: {
        ...where,
        sourceKind: "BILLING_ENTRY",
        sourceId: { in: lines.map((l) => l.sourceId) },
      },
      select: { sourceId: true, snapshot: true },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const entries = bounded(
    await tx.billingEntry.findMany({
      where: { ...where, id: { in: lines.map((l) => l.sourceId) } },
      select: { id: true, kind: true, reversesId: true },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const roots = await tx.billingEntry.findMany({
    where: { ...where, id: { in: entries.flatMap((e) => (e.reversesId ? [e.reversesId] : [])) } },
    select: { id: true, kind: true },
  });
  const reservations = await tx.accountingBankMatchLeg.findMany({
    where: { ...where, journalLineId: { in: lines.map((l) => l.id) } },
    select: { journalLineId: true, matchId: true },
  });
  return lines.flatMap((l) => {
    const e = entries.find((e) => e.id === l.sourceId),
      root = roots.find((r) => r.id === e?.reversesId);
    if (
      !e ||
      (!(l.debitMinor > 0n && ["PAYMENT", "INSURANCE_PAYMENT"].includes(e.kind)) &&
        !(
          e.kind === "REVERSAL" &&
          root &&
          ["PAYMENT", "INSURANCE_PAYMENT"].includes(root.kind) &&
          l.creditMinor > 0n &&
          l.originalLineId
        ))
    )
      return [];
    const snapshot = sources.find((s) => s.sourceId === l.sourceId)?.snapshot as
      { provenance?: string } | undefined;
    return [
      {
        id: l.id,
        journalId: l.journalId,
        sourceId: l.sourceId,
        date: journals.find((j) => j.id === l.journalId)!.sourceDate,
        amountMinor: cents(Number(l.debitMinor - l.creditMinor)),
        provenance: snapshot?.provenance || "UNKNOWN",
        reservedBy: reservations.find((r) => r.journalLineId === l.id)?.matchId || null,
      },
    ];
  });
}
export async function matchPreviewIn(
  tx: Tx,
  ctx: Context,
  input: z.infer<typeof matchPreviewInput>,
) {
  const d = matchPreviewInput.parse(input),
    where = { practiceId: ctx.practiceId };
  const line = await tx.accountingStatementLine.findFirst({ where: { ...where, id: d.lineId } });
  if (!line) throw new Error("Statement row is unavailable in this practice.");
  await assertPeriodOpen(tx, ctx, line.postedOn);
  const account = await tx.accountingAccount.findFirst({
    where: { ...where, id: line.accountId, active: true, kind: "ASSET" },
  });
  if (!account)
    throw new Error("Statement account is inactive or unavailable. Review its configuration.");
  const current = await tx.accountingBankMatch.findFirst({ where: { ...where, lineId: line.id } });
  if (current?.active || (current?.version || 0) !== d.version)
    throw new Error("Statement match changed. Reload and review its current version.");
  const available = await receiptCandidates(
    tx,
    ctx,
    line.accountId,
    shiftDay(line.postedOn, -31),
    shiftDay(line.postedOn, 31),
  );
  const selected = d.journalLineIds.map((id) => available.find((l) => l.id === id));
  if (selected.some((l) => !l || l.reservedBy))
    throw new Error(
      "Choose eligible, unmatched receipt journal lines from this practice/account within 31 days of the statement row.",
    );
  if (
    selected.some(
      (l) =>
        l && !["MANUAL_SYNTHETIC", "PORTAL_SANDBOX", "REMITTANCE_SANDBOX"].includes(l.provenance),
    )
  )
    throw new Error(
      "Selected receipt provenance is unavailable. Resolve the source exception before matching.",
    );
  const legs = selected as ReceiptCandidate[],
    amountMinor = cents(legs.reduce((n, l) => n + l.amountMinor, 0));
  if (amountMinor !== Number(line.amountMinor))
    throw new Error(
      "Selected journal lines do not equal the statement row's signed cents. Fees and differences need their own reviewed source workflow; they cannot be forced into a match.",
    );
  const payload = {
    lineId: line.id,
    statementId: line.statementId,
    transactionId: line.transactionId,
    postedOn: line.postedOn,
    description: line.description,
    version: d.version,
    amountMinor,
    legs,
    account: accountSnapshot(account),
    mode: "SYNTHETIC_LOCAL" as const,
    evidence: "MANUALLY_MATCHED_IMPORTED_STATEMENT" as const,
  };
  return { ...payload, fingerprint: hash(payload) };
}
export async function previewStatementMatch(ctx: Context, input: unknown) {
  await authorize(ctx, "accounting");
  const d = matchPreviewInput.parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await access(tx, ctx);
      return matchPreviewIn(tx, ctx, d);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type MatchPreview = Awaited<ReturnType<typeof previewStatementMatch>>;
export async function saveStatementMatch(ctx: Context, input: unknown) {
  const d = matchInput.parse(input);
  return mutation(ctx, "STATEMENT_MATCHED", d, async (tx) => {
    const p = await matchPreviewIn(tx, ctx, {
      lineId: d.lineId,
      journalLineIds: d.journalLineIds,
      version: d.version,
    });
    if (p.fingerprint !== d.previewFingerprint)
      throw new Error("Match evidence changed after preview. Preview again before confirming.");
    const old = await tx.accountingBankMatch.findFirst({
      where: { practiceId: ctx.practiceId, lineId: d.lineId },
    });
    const match = old
      ? await tx.accountingBankMatch.update({
          where: { id: old.id },
          data: { active: true, version: old.version + 1, actorName: ctx.name },
        })
      : await tx.accountingBankMatch.create({
          data: { practiceId: ctx.practiceId, lineId: d.lineId, actorName: ctx.name },
        });
    await tx.accountingBankMatchLeg.createMany({
      data: p.legs.map((l) => ({
        practiceId: ctx.practiceId,
        matchId: match.id,
        journalLineId: l.id,
      })),
    });
    return {
      result: { id: p.statementId },
      snapshot: {
        matchId: match.id,
        lineId: d.lineId,
        before: old,
        after: { version: match.version, active: true },
        evidence: p,
      },
    };
  });
}
export async function unmatchStatement(ctx: Context, input: unknown) {
  const d = unmatchInput.parse(input);
  return mutation(ctx, "STATEMENT_UNMATCHED", d, async (tx) => {
    const where = { practiceId: ctx.practiceId },
      old = await tx.accountingBankMatch.findFirst({ where: { ...where, lineId: d.lineId } }),
      line = await tx.accountingStatementLine.findFirst({ where: { ...where, id: d.lineId } });
    if (!old?.active || old.version !== d.version || !line)
      throw new Error("Match changed or is already unmatched. Reload before correcting it.");
    await assertPeriodOpen(tx, ctx, line.postedOn);
    const legs = await tx.accountingBankMatchLeg.findMany({ where: { ...where, matchId: old.id } });
    const match = await tx.accountingBankMatch.update({
      where: { id: old.id },
      data: { active: false, version: old.version + 1, actorName: ctx.name },
    });
    await tx.accountingBankMatchLeg.deleteMany({ where: { ...where, matchId: old.id } });
    return {
      result: { id: line.statementId },
      snapshot: { lineId: line.id, matchId: old.id, before: { ...old, legs }, after: match },
    };
  });
}
