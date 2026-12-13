import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { formatInTimeZone } from "date-fns-tz";
import { audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { shiftDay } from "../scheduling/calendar";
import { clockNow } from "./service";
import { change, changeTx, reviewAccess } from "./review-service";
import { timeExportInput, timeReportInput, TimeExportNotFoundError } from "./export-contract";
import { timeReportSource, timeReportView, type TimeReport } from "./export-source";
import { timeExportFiles, exportFileBytes } from "./export-artifacts";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export async function previewTimeReport(ctx: Context, input: unknown) {
  const d = timeReportInput.parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await reviewAccess(tx, ctx, ctx.userId, true);
      return timeReportSource(tx, ctx, d, (await clockNow(tx)).toISOString());
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export async function captureTimeExport(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => captureTimeExportTx(tx, ctx, input));
}
export async function captureTimeExportTx(tx: Tx, ctx: Context, input: unknown) {
  const d = timeExportInput.parse(input);
  return changeTx(
    tx,
    ctx,
    "PAYROLL_EXPORT",
    d,
    ctx.userId,
    async (tx) => {
      for (const id of d.employeeIds.filter((id) => id !== ctx.userId))
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"time-clock:" + id}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":staffing"}))`;
      await reviewAccess(tx, ctx, ctx.userId, true);
      const selection = timeReportInput.parse({
        from: d.from,
        through: d.through,
        timezone: d.timezone,
        employeeIds: d.employeeIds,
      });
      const captureNow = (await clockNow(tx)).toISOString();
      const p = await timeReportSource(tx, ctx, selection, captureNow);
      if (p.previewFingerprint !== d.previewFingerprint)
        throw new Error(
          "Time, staffing, approval or export history changed. Review a fresh report before capturing.",
        );
      if (!p.ready)
        throw new Error(
          "Resolve every selected employee's approval, classification and reconciliation exceptions before export.",
        );
      if ((p.latest?.id || "") !== d.supersedesId)
        throw new Error("Use the latest export version for this fixed employee/date selection.");
      if (p.latest?.fingerprint === p.fingerprint)
        throw new Error(
          "This evidence already has a saved export. Download it again without creating a duplicate.",
        );
      const id = randomUUID(),
        meta = {
          id,
          groupId: p.latest?.groupId || id,
          version: (p.latest?.version || 0) + 1,
          supersedesId: p.latest?.id || null,
          createdAt: captureNow,
          actorId: ctx.userId,
          actorName: ctx.name,
          reason: d.reason,
        };
      const files = timeExportFiles(p, meta);
      await tx.timePayrollExport.create({
        data: {
          ...meta,
          createdAt: new Date(captureNow),
          practiceId: ctx.practiceId,
          selectionKey: p.selectionKey,
          from: d.from,
          through: d.through,
          timezone: d.timezone,
          employeeIds: d.employeeIds,
          fingerprint: p.fingerprint,
          snapshot: json(p),
          files: json(files),
        },
      });
      for (const s of p.approvedSheets)
        await tx.timePayrollExportSheet.create({
          data: {
            practiceId: ctx.practiceId,
            exportId: id,
            userId: s.userId,
            sheetId: s.id,
            sheetVersion: s.version,
            approvalEventId: s.approvalEventId,
            fingerprint: s.fingerprint,
          },
        });
      return {
        id,
        snapshot: {
          id,
          version: meta.version,
          supersedesId: meta.supersedesId,
          sourceFingerprint: p.fingerprint,
          sheetIds: p.approvedSheets.map((s) => s.id),
        },
      };
    },
    true,
  );
}
async function savedExport(tx: Tx, ctx: Context, id: string) {
  const e = await tx.timePayrollExport.findFirst({ where: { practiceId: ctx.practiceId, id } });
  if (!e) throw new TimeExportNotFoundError("Time export unavailable in this practice.");
  const refs = await tx.timePayrollExportSheet.findMany({
    where: { practiceId: ctx.practiceId, exportId: e.id },
    orderBy: { sheetId: "asc" },
  });
  const current = await tx.timeSheet.findMany({
    where: { practiceId: ctx.practiceId, id: { in: refs.map((r) => r.sheetId) } },
    select: { id: true, version: true, state: true, fingerprint: true },
  });
  const needsRevision = refs.some(
    (r) =>
      !current.some(
        (s) =>
          s.id === r.sheetId &&
          s.version === r.sheetVersion &&
          s.state === "APPROVED" &&
          s.fingerprint === r.fingerprint,
      ),
  );
  const latest = await tx.timePayrollExport.findFirst({
    where: { practiceId: ctx.practiceId, groupId: e.groupId },
    orderBy: { version: "desc" },
    select: { id: true, version: true },
  });
  return {
    id: e.id,
    groupId: e.groupId,
    version: e.version,
    supersedesId: e.supersedesId,
    from: e.from,
    through: e.through,
    timezone: e.timezone,
    employeeIds: e.employeeIds,
    reason: e.reason,
    actorName: e.actorName,
    createdAt: e.createdAt.toISOString(),
    fingerprint: e.fingerprint,
    report: timeReportView(e.snapshot as unknown as TimeReport),
    latest,
    needsRevision,
  };
}
export async function timeExportWorkspace(ctx: Context, q: Record<string, string> = {}) {
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await reviewAccess(tx, ctx, ctx.userId, true);
      const now = (await clockNow(tx)).toISOString(),
        today = formatInTimeZone(now, ctx.timezone, "yyyy-MM-dd");
      const employees = await tx.staffProfile.findMany({
        where: { practiceId: ctx.practiceId, userId: { not: null } },
        select: { id: true, userId: true, displayName: true, active: true },
        orderBy: { displayName: "asc" },
        take: 501,
      });
      if (employees.length > 500) throw new Error("Employee directory exceeds the report limit.");
      const page = Math.min(100000, Math.max(1, Number(q.page) || 1)) | 0;
      const exports = await tx.timePayrollExport.findMany({
        where: { practiceId: ctx.practiceId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * 20,
        take: 20,
        select: {
          id: true,
          groupId: true,
          version: true,
          supersedesId: true,
          from: true,
          through: true,
          timezone: true,
          employeeIds: true,
          actorName: true,
          createdAt: true,
        },
      });
      const selected = q.export ? await savedExport(tx, ctx, q.export) : null;
      return {
        employees,
        timezone: ctx.timezone,
        today,
        defaultFrom: shiftDay(today, -7),
        defaultThrough: shiftDay(today, -1),
        page,
        count: await tx.timePayrollExport.count({ where: { practiceId: ctx.practiceId } }),
        exports: exports.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
        selected,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type TimeExportWorkspace = Awaited<ReturnType<typeof timeExportWorkspace>>;
export async function downloadTimeExport(ctx: Context, id: string, kind = "bundle") {
  return inPractice(ctx.practiceId, async (tx) => {
    await reviewAccess(tx, ctx, ctx.userId, true);
    const e = await tx.timePayrollExport.findFirst({ where: { practiceId: ctx.practiceId, id } });
    if (!e) throw new TimeExportNotFoundError("Time export unavailable.");
    const files = e.files as Record<string, string>,
      r = exportFileBytes(files, kind);
    await audit(tx, ctx, "TIMEKEEPING_EXPORT_DOWNLOAD", "TimePayrollExport", id, {
      kind,
      version: e.version,
    });
    return { ...r, filename: `timekeeping-${e.id}-v${e.version}-${kind}.${r.extension}` };
  });
}
