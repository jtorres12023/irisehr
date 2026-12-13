import { Prisma } from "@prisma/client";
import { authorize, type Context } from "../auth";
import { inPractice } from "../db";
import { todayKey } from "../format";
import { shiftDay } from "../scheduling/calendar";
import { access, accountSnapshot } from "./service";
import { AccountingNotFoundError } from "./contract";
import { bounded, receiptCandidates } from "./statement-service";
import type { ReconciliationSnapshot } from "./reconciliation-service";
const page = (v?: string) => Math.max(1, Math.min(100000, Number(v) || 1)) | 0;
export async function reconciliationWorkspace(ctx: Context, q: Record<string, string> = {}) {
  await authorize(ctx, "accounting");
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await access(tx, ctx);
      const where = { practiceId: ctx.practiceId },
        today = todayKey(ctx.timezone),
        runPage = page(q.runPage),
        statementPage = page(q.statementPage),
        rowPage = page(q.rowPage),
        exceptionPage = page(q.exceptionPage),
        sourcePage = page(q.sourcePage),
        candidatePage = page(q.candidatePage);
      const accounts = await tx.accountingAccount.findMany({
        where: { ...where, kind: "ASSET" },
        orderBy: { code: "asc" },
        take: 501,
      });
      bounded(accounts, 500);
      const runs = await tx.accountingReconciliation.findMany({
        where,
        select: {
          id: true,
          kind: true,
          from: true,
          through: true,
          actorName: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (runPage - 1) * 20,
        take: 20,
      });
      const statements = await tx.accountingStatement.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (statementPage - 1) * 20,
        take: 20,
      });
      let run = null;
      if (q.run) {
        const r = await tx.accountingReconciliation.findFirst({ where: { ...where, id: q.run } });
        if (!r)
          throw new AccountingNotFoundError(
            "Saved reconciliation is unavailable in this practice.",
          );
        const p = r.snapshot as unknown as ReconciliationSnapshot;
        if (p.schemaVersion !== 1 || p.practiceId !== ctx.practiceId)
          throw new Error("Saved reconciliation format is unavailable.");
        const exceptions = q.code ? p.exceptions.filter((e) => e.code === q.code) : p.exceptions;
        const reviewEvents = bounded(
          await tx.accountingOperation.findMany({
            where: { ...where, kind: "EXCEPTION_REVIEWED" },
            select: { id: true, snapshot: true, reason: true, actorName: true, createdAt: true },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 5001,
          }),
        );
        const rows = exceptions.slice((exceptionPage - 1) * 20, exceptionPage * 20).map((e) => {
          const v = reviewEvents.find((v) => {
            const s = v.snapshot as { exceptionKey?: string; evidenceFingerprint?: string };
            return s.exceptionKey === e.key && s.evidenceFingerprint === e.evidenceFingerprint;
          });
          return {
            ...e,
            latestReview: v
              ? {
                  ...(v.snapshot as { disposition: string; assigneeName: string; dueOn: string }),
                  reason: v.reason,
                  actorName: v.actorName,
                  createdAt: v.createdAt.toISOString(),
                }
              : null,
          };
        });
        run = {
          id: r.id,
          actorName: r.actorName,
          createdAt: r.createdAt.toISOString(),
          reason: r.reason,
          summary: { ...p, exceptions: undefined, sourceChecks: undefined },
          exceptionTotal: exceptions.length,
          allExceptionTotal: p.exceptions.length,
          exceptionCodes: [...new Set(p.exceptions.map((e) => e.code))].sort(),
          exceptions: rows,
          sourceTotal: p.sourceChecks.length,
          sourceChecks: p.sourceChecks.slice((sourcePage - 1) * 20, sourcePage * 20),
        };
      }
      let statement = null;
      if (q.statement) {
        const s = await tx.accountingStatement.findFirst({ where: { ...where, id: q.statement } });
        if (!s) throw new AccountingNotFoundError("Statement is unavailable in this practice.");
        const rows = await tx.accountingStatementLine.findMany({
          where: { ...where, statementId: s.id },
          orderBy: [{ postedOn: "asc" }, { id: "asc" }],
          skip: (rowPage - 1) * 20,
          take: 20,
        });
        const rowIds = rows.map((r) => r.id),
          matches = await tx.accountingBankMatch.findMany({
            where: { ...where, lineId: { in: rowIds } },
          });
        let selectedLine = null;
        if (q.line) {
          const l = await tx.accountingStatementLine.findFirst({
            where: { ...where, statementId: s.id, id: q.line },
          });
          if (!l) throw new AccountingNotFoundError("Statement row is unavailable.");
          const m = await tx.accountingBankMatch.findFirst({ where: { ...where, lineId: l.id } });
          const candidates = await receiptCandidates(
            tx,
            ctx,
            l.accountId,
            shiftDay(l.postedOn, -31),
            shiftDay(l.postedOn, 31),
          );
          candidates.sort(
            (a, b) =>
              Number(b.amountMinor === Number(l.amountMinor)) -
                Number(a.amountMinor === Number(l.amountMinor)) ||
              Math.abs(+new Date(a.date) - +new Date(l.postedOn)) -
                Math.abs(+new Date(b.date) - +new Date(l.postedOn)) ||
              a.id.localeCompare(b.id),
          );
          const legs = m
            ? await tx.accountingBankMatchLeg.findMany({ where: { ...where, matchId: m.id } })
            : [];
          selectedLine = {
            ...l,
            amountMinor: Number(l.amountMinor),
            match: m
              ? {
                  id: m.id,
                  version: m.version,
                  active: m.active,
                  actorName: m.actorName,
                  updatedAt: m.updatedAt.toISOString(),
                  journalLineIds: legs.map((l) => l.journalLineId),
                }
              : null,
            candidateTotal: candidates.length,
            candidates: candidates.slice((candidatePage - 1) * 20, candidatePage * 20),
          };
        }
        statement = {
          ...s,
          openingMinor: Number(s.openingMinor),
          closingMinor: Number(s.closingMinor),
          createdAt: s.createdAt.toISOString(),
          rows: rows.map((r) => ({
            ...r,
            amountMinor: Number(r.amountMinor),
            matched: matches.some((m) => m.lineId === r.id && m.active),
          })),
          selectedLine,
        };
      }
      const administrators = (
        await tx.membership.findMany({
          where: { ...where, active: true, roles: { has: "ADMIN" }, user: { active: true } },
          select: { user: { select: { id: true, name: true } } },
          orderBy: { userId: "asc" },
        })
      ).map((m) => m.user);
      return {
        today,
        timezone: ctx.timezone,
        accounts: accounts.map((a) => ({ ...accountSnapshot(a), active: a.active })),
        administrators,
        runPage,
        statementPage,
        rowPage,
        exceptionPage,
        sourcePage,
        candidatePage,
        code: q.code || "",
        runTotal: await tx.accountingReconciliation.count({ where }),
        statementTotal: await tx.accountingStatement.count({ where }),
        runs: runs.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
        statements: statements.map((s) => ({
          ...s,
          openingMinor: Number(s.openingMinor),
          closingMinor: Number(s.closingMinor),
          createdAt: s.createdAt.toISOString(),
        })),
        run,
        statement,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type ReconciliationWorkspace = Awaited<ReturnType<typeof reconciliationWorkspace>>;
