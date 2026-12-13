import { periodLockMessage } from "./period-locks";
import { Prisma } from "@prisma/client";
import { authorize, can, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";
import { todayKey } from "../format";
import { clinicWindow } from "../reporting/contract";
import {
  initializeInput,
  accountInput,
  mappingInput,
  postInput,
  sourceInput,
  adapterVersion,
  cents,
  AccountingAccessError,
  AccountingNotFoundError,
} from "./contract";
import { demoAccounts, mappingRules } from "./definitions";
import { accountingSource, hash, type Source } from "./sources";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const page = (v?: string) => Math.max(1, Math.min(100000, Number(v) || 1)) | 0;
type Account = Awaited<ReturnType<Tx["accountingAccount"]["findMany"]>>[number];
export const accountSnapshot = (a: Account) => ({
  id: a.id,
  code: a.code,
  name: a.name,
  kind: a.kind,
  version: a.version,
});
export async function access(tx: Tx, ctx: Context) {
  await assertWorkStaff(tx, ctx);
  if (!can(ctx, "accounting"))
    throw new AccountingAccessError("Accounting is restricted to practice administrators.");
  await tx.$executeRaw`SELECT set_config('app.accounting_user_id',${ctx.userId},true)`;
}
export async function config(tx: Tx, ctx: Context) {
  const accounts = await tx.accountingAccount.findMany({
    where: { practiceId: ctx.practiceId },
    orderBy: { code: "asc" },
    take: 501,
  });
  const history = await tx.accountingMapping.findMany({
    where: { practiceId: ctx.practiceId },
    orderBy: [{ sourceClass: "asc" }, { version: "desc" }],
    take: 5001,
  });
  if (accounts.length > 500 || history.length > 5000)
    throw new Error("Accounting configuration exceeds this prototype's review limit.");
  const mappings = mappingRules.map((r) => ({
    ...r,
    current: history.find((m) => m.sourceClass === r.id) || null,
  }));
  return { accounts, mappings, history };
}
type Configuration = Awaited<ReturnType<typeof config>>;
export async function mutation(
  ctx: Context,
  kind: string,
  d: { operationKey: string; reason: string },
  work: (tx: Tx) => Promise<{ result: { id: string }; snapshot: unknown }>,
  options: { inventoryLock?: boolean } = {},
) {
  return inPractice(ctx.practiceId, (tx) => mutationTx(tx, ctx, kind, d, work, options));
}
export async function mutationTx(
  tx: Tx,
  ctx: Context,
  kind: string,
  d: { operationKey: string; reason: string },
  work: (tx: Tx) => Promise<{ result: { id: string }; snapshot: unknown }>,
  options: { inventoryLock?: boolean } = {},
) {
  await authorize(ctx, "accounting");
  return (async () => {
    await access(tx, ctx);
    if (options.inventoryLock)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":inventory"}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":accounting"}))`;
    const fingerprint = hash({ kind, d });
    const old = await tx.accountingOperation.findUnique({
      where: {
        practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: d.operationKey },
      },
    });
    if (old) {
      if (old.fingerprint !== fingerprint)
        throw new Error("This request key was used for different accounting details.");
      return old.result as { id: string };
    }
    const { result, snapshot } = await work(tx);
    await tx.accountingOperation.create({
      data: {
        practiceId: ctx.practiceId,
        operationKey: d.operationKey,
        fingerprint,
        kind,
        reason: d.reason,
        snapshot: json(snapshot),
        result,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await audit(tx, ctx, `ACCOUNTING_${kind}`, "Accounting", result.id, {
      mode: "SYNTHETIC_LOCAL",
      reason: d.reason,
    });
    return result;
  })();
}
export async function initializeAccounting(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => initializeAccountingTx(tx, ctx, input));
}
export async function initializeAccountingTx(tx: Tx, ctx: Context, input: unknown) {
  const d = initializeInput.parse(input);
  return mutationTx(tx, ctx, "INITIALIZED", d, async (tx) => {
    if (
      (await tx.accountingAccount.count({ where: { practiceId: ctx.practiceId } })) ||
      (await tx.accountingMapping.count({ where: { practiceId: ctx.practiceId } }))
    )
      throw new Error(
        "This practice already has accounting configuration. Review individual accounts and mappings instead.",
      );
    const accounts: Account[] = [];
    for (const a of demoAccounts)
      accounts.push(
        await tx.accountingAccount.create({
          data: { ...a, practiceId: ctx.practiceId, actorName: ctx.name },
        }),
      );
    const mappings = [];
    for (const rule of mappingRules) {
      const debit = accounts.find((a) => a.code === rule.debit)!,
        credit = accounts.find((a) => a.code === rule.credit)!;
      mappings.push(
        await tx.accountingMapping.create({
          data: {
            practiceId: ctx.practiceId,
            sourceClass: rule.id,
            version: 1,
            debitAccountId: debit.id,
            creditAccountId: credit.id,
            accountSnapshot: json({
              debit: accountSnapshot(debit),
              credit: accountSnapshot(credit),
            }),
            reason: d.reason,
            actorId: ctx.userId,
            actorName: ctx.name,
          },
        }),
      );
    }
    return {
      result: { id: ctx.practiceId },
      snapshot: { accounts, mappings, policy: "REVIEWED_DEMO_USD_CLEARING", adapterVersion },
    };
  });
}
export async function saveAccountingAccount(ctx: Context, input: unknown) {
  const d = accountInput.parse(input);
  return mutation(ctx, "ACCOUNT_SAVED", d, async (tx) => {
    const old = d.id
      ? await tx.accountingAccount.findFirst({ where: { id: d.id, practiceId: ctx.practiceId } })
      : null;
    if ((d.id && !old) || d.version !== (old?.version || 0))
      throw new Error(
        "Account changed. Reload and review the current version; your draft has not been posted.",
      );
    if (old && (old.code !== d.code || old.kind !== d.kind))
      throw new Error(
        "Account code and type are fixed. Create a new account and revise mappings instead.",
      );
    if (
      !old &&
      (await tx.accountingAccount.count({ where: { practiceId: ctx.practiceId } })) >= 500
    )
      throw new Error("Account review limit reached.");
    if (
      !old &&
      (await tx.accountingAccount.findFirst({
        where: { practiceId: ctx.practiceId, code: d.code },
      }))
    )
      throw new Error("This account code is already in use. Choose another code.");
    const data = {
      code: d.code,
      name: d.name,
      kind: d.kind,
      active: d.active,
      version: d.version + 1,
      actorName: ctx.name,
    };
    const account = old
      ? await tx.accountingAccount.update({ where: { id: old.id }, data })
      : await tx.accountingAccount.create({ data: { ...data, practiceId: ctx.practiceId } });
    return { result: { id: account.id }, snapshot: { before: old, after: account } };
  });
}
export async function saveAccountingMapping(ctx: Context, input: unknown) {
  const d = mappingInput.parse(input);
  return mutation(ctx, "MAPPING_REVISED", d, async (tx) => {
    const c = await config(tx, ctx),
      rule = c.mappings.find((r) => r.id === d.sourceClass);
    if (!rule) throw new Error("Choose a supported source mapping.");
    if ((rule.current?.version || 0) !== d.version)
      throw new Error(
        "Mapping changed. Reload and review the latest revision; your draft is retained.",
      );
    const debit = c.accounts.find((a) => a.id === d.debitAccountId),
      credit = c.accounts.find((a) => a.id === d.creditAccountId);
    if (
      !debit?.active ||
      !credit?.active ||
      debit.id === credit.id ||
      !rule.debitKinds.includes(debit.kind as never) ||
      !rule.creditKinds.includes(credit.kind as never)
    )
      throw new Error("Choose distinct active accounts of the required types in this practice.");
    const mapping = await tx.accountingMapping.create({
      data: {
        practiceId: ctx.practiceId,
        sourceClass: rule.id,
        version: d.version + 1,
        debitAccountId: debit.id,
        creditAccountId: credit.id,
        accountSnapshot: json({ debit: accountSnapshot(debit), credit: accountSnapshot(credit) }),
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    return { result: { id: mapping.id }, snapshot: { before: rule.current, after: mapping } };
  });
}
export type PreviewLine = {
  accountId: string;
  account: ReturnType<typeof accountSnapshot>;
  debitMinor: number;
  creditMinor: number;
  sourceKind: string;
  sourceId: string;
  mappingId: string;
  mappingVersion: number;
  originalLineId: string | null;
};
export async function buildPreview(tx: Tx, ctx: Context, source: Source, c: Configuration) {
  const issues = [...source.issues],
    lines: PreviewLine[] = [];
  const existing = await tx.accountingJournal.findFirst({
    where: { practiceId: ctx.practiceId, sourceKind: source.sourceKind, sourceId: source.sourceId },
    select: { id: true },
  });
  if (source.sourceDate > todayKey(ctx.timezone))
    issues.push("Future source transactions cannot be posted.");
  const closed = await periodLockMessage(
    tx,
    ctx,
    source.sourceDate,
    source.evidence[0]?.recordedAt,
  );
  if (closed) issues.push(closed);
  if (existing)
    issues.push("This source transaction is already posted. Open its immutable journal.");
  for (const effect of source.effects) {
    if (!effect.signedMinor) continue;
    if (effect.reversesId) {
      const original = await tx.accountingJournalLine.findMany({
        where: {
          practiceId: ctx.practiceId,
          sourceKind: effect.sourceKind,
          sourceId: effect.reversesId,
        },
        orderBy: { ordinal: "asc" },
        take: 3,
      });
      if (original.length !== 2 || original.some((l) => l.originalLineId)) {
        issues.push(`Post the original source ${effect.reversesId} before its correction.`);
        continue;
      }
      const amount = original.reduce((n, l) => n + Number(l.debitMinor), 0);
      if (amount !== Math.abs(effect.signedMinor))
        throw new Error("Original journal amounts do not match the source correction.");
      for (const l of original)
        lines.push({
          accountId: l.accountId,
          account: l.accountSnapshot as ReturnType<typeof accountSnapshot>,
          debitMinor: Number(l.creditMinor),
          creditMinor: Number(l.debitMinor),
          mappingId: l.mappingId!,
          mappingVersion: l.mappingVersion!,
          sourceKind: effect.sourceKind,
          sourceId: effect.sourceId,
          originalLineId: l.id,
        });
      continue;
    }
    const rule = c.mappings.find((r) => r.id === effect.sourceClass),
      mapping = rule?.current;
    const debit = c.accounts.find((a) => a.id === mapping?.debitAccountId),
      credit = c.accounts.find((a) => a.id === mapping?.creditAccountId);
    if (
      !rule ||
      !mapping ||
      !debit?.active ||
      !credit?.active ||
      debit.id === credit.id ||
      !rule.debitKinds.includes(debit.kind as never) ||
      !rule.creditKinds.includes(credit.kind as never)
    ) {
      issues.push(
        `Review active account mapping for ${effect.sourceClass || "unsupported source"}.`,
      );
      continue;
    }
    const amount = Math.abs(effect.signedMinor),
      positive = effect.signedMinor > 0;
    for (const [a, isDebit] of [
      [debit, positive],
      [credit, !positive],
    ] as const)
      lines.push({
        accountId: a.id,
        account: accountSnapshot(a),
        debitMinor: isDebit ? amount : 0,
        creditMinor: isDebit ? 0 : amount,
        mappingId: mapping.id,
        mappingVersion: mapping.version,
        sourceKind: effect.sourceKind,
        sourceId: effect.sourceId,
        originalLineId: null,
      });
  }
  const debitMinor = cents(lines.reduce((n, l) => n + l.debitMinor, 0)),
    creditMinor = cents(lines.reduce((n, l) => n + l.creditMinor, 0));
  if (!debitMinor && !issues.length)
    issues.push(
      "This source has no nonzero monetary effect. Zero cost remains explicit; no zero-value journal is posted.",
    );
  if (debitMinor !== creditMinor) issues.push("Journal does not balance; posting is blocked.");
  const payload = {
    ...source,
    lines,
    debitMinor,
    creditMinor,
    issues: [...new Set(issues)],
    existingJournalId: existing?.id || null,
    adapterVersion,
    timezone: ctx.timezone,
    practiceId: ctx.practiceId,
    mode: "SYNTHETIC_LOCAL" as const,
    settlement: "UNAVAILABLE" as const,
  };
  // Bind the complete reviewed configuration, including account activation/name/version and latest mappings.
  return {
    ...payload,
    fingerprint: hash({
      payload,
      accounts: c.accounts.map((a) => ({ ...accountSnapshot(a), active: a.active })),
      mappings: c.mappings.map((m) => m.current),
    }),
  };
}
export async function previewAccounting(ctx: Context, input: unknown) {
  await authorize(ctx, "accounting");
  const d = sourceInput.parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await access(tx, ctx);
      return buildPreview(tx, ctx, await accountingSource(tx, ctx, d), await config(tx, ctx));
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type AccountingPreview = Awaited<ReturnType<typeof previewAccounting>>;
export async function postAccounting(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => postAccountingTx(tx, ctx, input));
}
export async function postAccountingTx(tx: Tx, ctx: Context, input: unknown) {
  const d = postInput.parse(input);
  return mutationTx(
    tx,
    ctx,
    "JOURNAL_POSTED",
    d,
    async (tx) => {
      const source = await accountingSource(tx, ctx, {
          sourceKind: d.sourceKind,
          sourceId: d.sourceId,
        }),
        preview = await buildPreview(tx, ctx, source, await config(tx, ctx));
      const closed = await periodLockMessage(
        tx,
        ctx,
        source.sourceDate,
        source.evidence[0]?.recordedAt,
      );
      if (closed) throw new Error(closed);
      if (preview.fingerprint !== d.previewFingerprint)
        throw new Error(
          "Source, accounts or mappings changed after preview. Preview again and review before posting.",
        );
      if (preview.issues.length) throw new Error(preview.issues.join(" "));
      const journal = await tx.accountingJournal.create({
        data: {
          practiceId: ctx.practiceId,
          sourceKind: d.sourceKind,
          sourceId: d.sourceId,
          sourceFingerprint: source.sourceFingerprint,
          previewFingerprint: preview.fingerprint,
          sourceDate: source.sourceDate,
          timezone: ctx.timezone,
          adapterVersion,
          debitMinor: BigInt(preview.debitMinor),
          creditMinor: BigInt(preview.creditMinor),
          lineCount: preview.lines.length,
          sourceCount: source.evidence.length,
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
        },
      });
      for (const s of source.evidence)
        await tx.accountingJournalSource.create({
          data: {
            practiceId: ctx.practiceId,
            journalId: journal.id,
            sourceKind: s.sourceKind,
            sourceId: s.sourceId,
            fingerprint: s.fingerprint,
            snapshot: json(s.snapshot),
            href: s.href,
            recordedAt: new Date(s.recordedAt),
          },
        });
      for (const [index, l] of preview.lines.entries())
        await tx.accountingJournalLine.create({
          data: {
            practiceId: ctx.practiceId,
            journalId: journal.id,
            ordinal: index + 1,
            accountId: l.accountId,
            accountSnapshot: json(l.account),
            mappingId: l.mappingId,
            mappingVersion: l.mappingVersion,
            sourceKind: l.sourceKind,
            sourceId: l.sourceId,
            originalLineId: l.originalLineId,
            debitMinor: BigInt(l.debitMinor),
            creditMinor: BigInt(l.creditMinor),
          },
        });
      return {
        result: { id: journal.id },
        snapshot: {
          journalId: journal.id,
          sourceFingerprint: source.sourceFingerprint,
          previewFingerprint: preview.fingerprint,
          adapterVersion,
        },
      };
    },
    { inventoryLock: true },
  );
}
async function journalDetail(tx: Tx, ctx: Context, id: string) {
  const j = await tx.accountingJournal.findFirst({ where: { practiceId: ctx.practiceId, id } });
  if (!j) throw new AccountingNotFoundError("Journal is unavailable in this practice.");
  const lines = await tx.accountingJournalLine.findMany({
    where: { practiceId: ctx.practiceId, journalId: j.id },
    orderBy: { ordinal: "asc" },
  });
  const sources = await tx.accountingJournalSource.findMany({
    where: { practiceId: ctx.practiceId, journalId: j.id },
    orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
  });
  return {
    ...j,
    debitMinor: Number(j.debitMinor),
    creditMinor: Number(j.creditMinor),
    createdAt: j.createdAt.toISOString(),
    lines: lines.map((l) => ({
      ...l,
      debitMinor: Number(l.debitMinor),
      creditMinor: Number(l.creditMinor),
      account: l.accountSnapshot as ReturnType<typeof accountSnapshot>,
    })),
    sources: sources.map((s) => ({
      ...s,
      recordedAt: s.recordedAt.toISOString(),
      snapshot: s.snapshot as Record<string, unknown>,
    })),
  };
}
export async function accountingWorkspace(ctx: Context, q: Record<string, string> = {}) {
  await authorize(ctx, "accounting");
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await access(tx, ctx);
      const c = await config(tx, ctx),
        today = todayKey(ctx.timezone),
        from = q.from || today.slice(0, 7) + "-01",
        through = q.through || today;
      const window = clinicWindow(from, through, ctx.timezone);
      if (through > today) throw new Error("Accounting source dates cannot be in the future.");
      const sourceKind =
          q.kind === "OPTICAL_EVENT"
            ? "OPTICAL_EVENT"
            : q.kind === "INVENTORY_RECEIPT"
              ? "INVENTORY_RECEIPT"
              : "BILLING_OPERATION",
        sourcePage = page(q.sourcePage),
        journalPage = page(q.journalPage),
        mappingPage = page(q.mappingPage),
        operationPage = page(q.operationPage);
      const where = {
        practiceId: ctx.practiceId,
        createdAt: { gte: new Date(window.start), lt: new Date(window.endExclusive) },
      };
      let sources: { id: string; kind: string; createdAt: Date }[], sourceTotal: number;
      if (sourceKind === "BILLING_OPERATION") {
        const filter = { ...where, OR: [{ entries: { some: {} } }, { allocations: { some: {} } }] };
        sourceTotal = await tx.billingOperation.count({ where: filter });
        sources = await tx.billingOperation.findMany({
          where: filter,
          select: { id: true, kind: true, createdAt: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          skip: (sourcePage - 1) * 20,
          take: 20,
        });
      } else if (sourceKind === "OPTICAL_EVENT") {
        const filter = {
          ...where,
          kind: { in: ["DELIVERED", "RETURN"] },
          snapshot: { path: ["effects", "stockOperationIds"], not: [] },
        };
        sourceTotal = await tx.opticalEvent.count({ where: filter });
        sources = await tx.opticalEvent.findMany({
          where: filter,
          select: { id: true, kind: true, createdAt: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          skip: (sourcePage - 1) * 20,
          take: 20,
        });
      } else {
        sourceTotal = await tx.inventoryReceipt.count({ where });
        sources = (
          await tx.inventoryReceipt.findMany({
            where,
            select: { id: true, reference: true, createdAt: true },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            skip: (sourcePage - 1) * 20,
            take: 20,
          })
        ).map((r) => ({ ...r, kind: r.reference }));
      }
      const posted = await tx.accountingJournal.findMany({
        where: {
          practiceId: ctx.practiceId,
          sourceKind,
          sourceId: { in: sources.map((s) => s.id) },
        },
        select: { id: true, sourceId: true },
      });
      const journalTotal = await tx.accountingJournal.count({
        where: { practiceId: ctx.practiceId },
      });
      const journals = await tx.accountingJournal.findMany({
        where: { practiceId: ctx.practiceId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (journalPage - 1) * 20,
        take: 20,
      });
      const operationTotal = await tx.accountingOperation.count({
        where: { practiceId: ctx.practiceId },
      });
      const operations = await tx.accountingOperation.findMany({
        where: { practiceId: ctx.practiceId },
        select: { id: true, kind: true, actorName: true, reason: true, createdAt: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (operationPage - 1) * 20,
        take: 20,
      });
      const mappingTotal = c.history.length;
      return {
        accounts: c.accounts.map((a) => ({ ...accountSnapshot(a), active: a.active })),
        mappings: c.mappings.map((m) => ({
          ...m,
          current: m.current
            ? { ...m.current, createdAt: m.current.createdAt.toISOString() }
            : null,
        })),
        mappingHistory: c.history
          .slice((mappingPage - 1) * 20, mappingPage * 20)
          .map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })),
        mappingTotal,
        mappingPage,
        operationTotal,
        operationPage,
        operations: operations.map((o) => ({ ...o, createdAt: o.createdAt.toISOString() })),
        timezone: ctx.timezone,
        from,
        through,
        sourceKind,
        focusedSourceId: q.source || "",
        sourcePage,
        sourceTotal,
        sources: sources.map((s) => ({
          ...s,
          createdAt: s.createdAt.toISOString(),
          journalId: posted.find((p) => p.sourceId === s.id)?.id || null,
        })),
        journalTotal,
        journalPage,
        journals: journals.map((j) => ({
          id: j.id,
          sourceKind: j.sourceKind,
          sourceId: j.sourceId,
          sourceDate: j.sourceDate,
          createdAt: j.createdAt.toISOString(),
          actorName: j.actorName,
          debitMinor: Number(j.debitMinor),
        })),
        selected: q.journal ? await journalDetail(tx, ctx, q.journal) : null,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type AccountingWorkspace = Awaited<ReturnType<typeof accountingWorkspace>>;
