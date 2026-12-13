import { Prisma } from "@prisma/client";
import { authorize, type Context } from "../auth";
import { inPractice } from "../db";
import { todayKey } from "../format";
import { shiftMonth, shiftDay } from "../scheduling/calendar";
import { access } from "./service";
import { bounded } from "./statement-service";
import { AccountingNotFoundError } from "./contract";
import { readPeriodCapture } from "./period-service";
const page = (v?: string) => Math.max(1, Math.min(100000, Number(v) || 1)) | 0;
export async function accountingPeriodsWorkspace(ctx: Context, q: Record<string, string> = {}) {
  await authorize(ctx, "accounting");
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await access(tx, ctx);
      const where = { practiceId: ctx.practiceId },
        periodPage = page(q.page),
        eventPage = page(q.eventPage),
        linePage = page(q.linePage),
        sourcePage = page(q.sourcePage),
        bankPage = page(q.bankPage),
        today = todayKey(ctx.timezone),
        month = today.slice(0, 7) + "-01";
      const periods = await tx.accountingPeriod.findMany({
        where,
        orderBy: [{ from: "desc" }, { id: "desc" }],
        skip: (periodPage - 1) * 20,
        take: 20,
      });
      let selected = null;
      if (q.period) {
        const p = await tx.accountingPeriod.findFirst({ where: { ...where, id: q.period } });
        if (!p) throw new AccountingNotFoundError("Period is unavailable in this practice.");
        const events = await tx.accountingPeriodEvent.findMany({
          where: { ...where, periodId: p.id },
          select: {
            id: true,
            version: true,
            kind: true,
            reason: true,
            actorName: true,
            createdAt: true,
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (eventPage - 1) * 20,
          take: 20,
        });
        let capture = null;
        const id =
          q.capture ||
          (
            await tx.accountingPeriodEvent.findFirst({
              where: { ...where, periodId: p.id, kind: { in: ["CLOSE", "SNAPSHOT"] } },
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              select: { id: true },
            })
          )?.id;
        if (id) {
          const { event, p: s } = await readPeriodCapture(tx, ctx, id);
          if (event.periodId !== p.id)
            throw new AccountingNotFoundError("Capture does not belong to this period.");
          const originalLineIds = s.lines.map((l) => l.id),
            corrections = bounded(
              await tx.accountingJournalLine.findMany({
                where: { ...where, originalLineId: { in: originalLineIds } },
                select: {
                  id: true,
                  journalId: true,
                  originalLineId: true,
                  debitMinor: true,
                  creditMinor: true,
                },
                orderBy: { id: "asc" },
                take: 5001,
              }),
            );
          // Invoice voids and adjustments reference an invoice family rather than an exact journal line.
          const invoiceIds = [
            ...new Set(
              s.sources
                .map((source) => source.snapshot.invoiceId)
                .filter((id): id is string => typeof id === "string"),
            ),
          ];
          const familyCorrections = bounded(
            await tx.billingEntry.findMany({
              where: {
                ...where,
                invoiceId: { in: invoiceIds },
                kind: { in: ["VOID", "ADJUSTMENT", "INSURANCE_ADJUSTMENT"] },
                createdAt: { gte: new Date(s.window.endExclusive) },
              },
              select: { operationId: true },
              take: 5001,
            }),
          );
          const later = await tx.accountingJournal.findMany({
            where: {
              ...where,
              OR: [
                { id: { in: corrections.map((l) => l.journalId) } },
                {
                  sourceKind: "BILLING_OPERATION",
                  sourceId: { in: familyCorrections.map((e) => e.operationId) },
                },
              ],
              sourceDate: { gt: s.period.through },
            },
            select: { id: true, sourceDate: true, actorName: true, reason: true },
            orderBy: [{ sourceDate: "asc" }, { id: "asc" }],
          });
          capture = {
            id: event.id,
            kind: event.kind,
            version: event.version,
            createdAt: event.createdAt.toISOString(),
            actorName: event.actorName,
            reason: event.reason,
            fingerprint: s.fingerprint,
            period: s.period,
            closeStatus: s.closeStatus,
            accounts: s.accounts,
            totals: s.totals,
            bankEvidence: s.reconciliation.bankEvidence,
            activity: s.reconciliation.period,
            exceptions: [
              ...s.reconciliation.exceptions,
              ...s.blockers.filter(
                (b) => !s.reconciliation.exceptions.some((e) => e.key === b.key),
              ),
            ],
            acknowledgedKeys: s.acknowledgedExceptionKeys,
            lineTotal: s.lines.length,
            lines: s.lines.slice((linePage - 1) * 20, linePage * 20),
            sourceTotal: s.sources.length,
            sources: s.sources.slice((sourcePage - 1) * 20, sourcePage * 20),
            bankTotal: s.bankRows.length,
            bankRows: s.bankRows.slice((bankPage - 1) * 20, bankPage * 20),
            laterCorrections: later,
          };
        }
        selected = {
          ...p,
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
          eventTotal: await tx.accountingPeriodEvent.count({ where: { ...where, periodId: p.id } }),
          events: events.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
          capture,
        };
      }
      return {
        today,
        timezone: ctx.timezone,
        defaultFrom: shiftMonth(month, -1),
        defaultThrough: shiftDay(month, -1),
        periodPage,
        eventPage,
        linePage,
        sourcePage,
        bankPage,
        total: await tx.accountingPeriod.count({ where }),
        periods: periods.map((p) => ({
          ...p,
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
        })),
        selected,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type AccountingPeriodsWorkspace = Awaited<ReturnType<typeof accountingPeriodsWorkspace>>;
