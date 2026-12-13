import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authorize, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { todayKey } from "../format";
import { clinicWindow } from "../reporting/contract";
import { daySchema } from "../scheduling/calendar";
import { access, mutation, mutationTx } from "../accounting/service";
import { hash } from "../accounting/sources";
import { bounded } from "../accounting/statement-service";
import { reviewed, fingerprint, signedMoney } from "../accounting/reconciliation-contract";
import { assertPeriodOpen } from "../accounting/period-locks";
import { AccountingNotFoundError, cents } from "../accounting/contract";
import { replayValuation, valuationMethod, type CostMovement } from "./valuation-engine";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const range = z.strictObject({ from: daySchema, through: daySchema });
const captureInput = range.extend({ ...reviewed, previewFingerprint: fingerprint });
const basisInput = z.strictObject({
  ...reviewed,
  from: daySchema,
  through: daySchema,
  movementId: z.string().min(1).max(200),
  version: z.number().int().nonnegative(),
  unitCost: z.string().max(30),
  previewFingerprint: fingerprint,
});
export async function valuationEvidence(tx: Tx, ctx: Context, from: string, through: string) {
  const window = clinicWindow(from, through, ctx.timezone);
  if (through > todayKey(ctx.timezone))
    throw new Error("Valuation cutoff cannot be in the future.");
  const where = { practiceId: ctx.practiceId };
  const policy = await tx.inventoryCostPolicy.findFirst({ where });
  const stocks = bounded(
    await tx.inventoryStock.findMany({ where, orderBy: { id: "asc" }, take: 5001 }),
  );
  const items = bounded(
    await tx.inventoryItem.findMany({
      where,
      select: { id: true, sku: true, name: true, stockUnit: true },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const locations = await tx.location.findMany({
    where,
    select: { id: true, name: true },
    orderBy: { id: "asc" },
  });
  // Load complete canonical groups, including children recorded across a clinic-midnight boundary.
  const movementIds = bounded(
    await tx.$queryRaw<
      { id: string }[]
    >`SELECT m.id FROM "InventoryMovement" m LEFT JOIN "InventoryOperation" o ON o.id=m."operationId" AND o."practiceId"=m."practiceId" LEFT JOIN "InventoryReceiptLine" l ON l.id=m."receiptLineId" AND l."practiceId"=m."practiceId" LEFT JOIN "InventoryReceipt" r ON r.id=l."receiptId" AND r."practiceId"=m."practiceId" WHERE m."practiceId"=${ctx.practiceId} AND COALESCE(o."createdAt",r."createdAt",m."createdAt") < (${window.endExclusive}::timestamptz AT TIME ZONE 'UTC') ORDER BY COALESCE(o."createdAt",r."createdAt",m."createdAt"),m.id LIMIT 5001`,
  );
  const movements = bounded(
    await tx.inventoryMovement.findMany({
      where: { ...where, id: { in: movementIds.map((m) => m.id) } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 5001,
    }),
  );
  const ops = bounded(
    await tx.inventoryOperation.findMany({
      where: {
        ...where,
        id: { in: movements.flatMap((m) => (m.operationId ? [m.operationId] : [])) },
      },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const receiptLines = bounded(
    await tx.inventoryReceiptLine.findMany({
      where: {
        ...where,
        id: { in: movements.flatMap((m) => (m.receiptLineId ? [m.receiptLineId] : [])) },
      },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const receipts = bounded(
    await tx.inventoryReceipt.findMany({
      where: { ...where, id: { in: receiptLines.map((l) => l.receiptId) } },
      select: { id: true, createdAt: true, reference: true },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const bases = bounded(
    await tx.inventoryCostBasis.findMany({
      where: { ...where, movementId: { in: movements.map((m) => m.id) } },
      orderBy: [{ movementId: "asc" }, { version: "desc" }],
      take: 5001,
    }),
  );
  const eligible = movements
    .filter((m) => m.quantity > 0 && ["OPENING", "ADJUST", "COUNT"].includes(m.kind))
    .map((m) => {
      const b = bases.find((b) => b.movementId === m.id),
        op = ops.find((o) => o.id === m.operationId);
      return {
        movementId: m.id,
        stockId: m.stockId,
        itemId: m.itemId,
        kind: m.kind,
        quantity: m.quantity,
        recordedAt: (op?.createdAt || m.createdAt).toISOString(),
        movementRecordedAt: m.createdAt.toISOString(),
        version: b?.version || 0,
        unitCostMinor: b?.unitCostMinor ?? null,
        basisId: b?.id || null,
      };
    });
  const costMovements: CostMovement[] = movements.map((m) => {
    const op = m.operationId ? ops.find((o) => o.id === m.operationId) : null,
      line = m.receiptLineId ? receiptLines.find((l) => l.id === m.receiptLineId) : null,
      header = line ? receipts.find((r) => r.id === line.receiptId) : null,
      b = bases.find((b) => b.movementId === m.id);
    if (
      (m.operationId && !op) ||
      (m.receiptLineId && (!line || !header)) ||
      (line && line.quantity !== m.quantity)
    )
      throw new Error("Incomplete inventory source group; resolve before valuing stock.");
    return {
      id: m.id,
      stockId: m.stockId,
      itemId: m.itemId,
      kind: m.kind,
      quantity: m.quantity,
      recordedAt: m.createdAt.toISOString(),
      groupId: op?.id || header?.id || m.id,
      groupRecordedAt: (op?.createdAt || header?.createdAt || m.createdAt).toISOString(),
      reversalOfId: op?.reversalOfId || null,
      unitCostMinor: line?.unitCostMinor ?? b?.unitCostMinor ?? (m.quantity === 0 ? 0 : null),
      costSourceId: line?.id || b?.id || null,
    };
  });
  const result = replayValuation(
    stocks
      .filter((s) => s.createdAt < new Date(window.endExclusive))
      .map((s) => {
        const i = items.find((i) => i.id === s.itemId);
        if (!i) throw new Error("Inventory identity is unavailable.");
        return {
          id: s.id,
          itemId: i.id,
          sku: i.sku,
          name: i.name,
          unit: i.stockUnit,
          location: locations.find((l) => l.id === s.locationId)?.name || "Historical location",
        };
      }),
    costMovements,
    window.start,
  );
  const receiptCostMinor = cents(
    receiptLines
      .filter((l) => {
        const h = receipts.find((r) => r.id === l.receiptId)!;
        return h.createdAt >= new Date(window.start) && h.createdAt < new Date(window.endExclusive);
      })
      .reduce((n, l) => n + cents(l.quantity * l.unitCostMinor), 0),
  );
  const journals = bounded(
    await tx.accountingJournal.findMany({
      where: {
        ...where,
        sourceKind: "INVENTORY_RECEIPT",
        sourceId: {
          in: receipts
            .filter(
              (r) =>
                r.createdAt >= new Date(window.start) &&
                r.createdAt < new Date(window.endExclusive),
            )
            .map((r) => r.id),
        },
      },
      select: { id: true, sourceId: true, debitMinor: true },
      orderBy: { id: "asc" },
      take: 5001,
    }),
  );
  const journalAcquisitionMinor = cents(journals.reduce((n, j) => n + Number(j.debitMinor), 0));
  const payload = {
    schemaVersion: 1 as const,
    mode: "SYNTHETIC_LOCAL" as const,
    practiceId: ctx.practiceId,
    practiceName: ctx.practiceName,
    window,
    method: valuationMethod,
    policy: policy
      ? {
          id: policy.id,
          method: policy.method,
          actorName: policy.actorName,
          createdAt: policy.createdAt.toISOString(),
          reason: policy.reason,
        }
      : null,
    ...result,
    issues: result.issues.map((i) => ({
      ...i,
      itemId: stocks.find((s) => s.id === i.stockId)!.itemId,
    })),
    eligible,
    costSources: costMovements,
    basisHistory: bases.map((b) => ({ ...b, createdAt: b.createdAt.toISOString() })),
    receiptCostMinor,
    journalAcquisitionMinor,
    unpostedAcquisitionMinor: cents(receiptCostMinor - journalAcquisitionMinor),
    sourceFingerprint: hash({
      policy,
      stocks,
      items,
      locations,
      movements,
      ops,
      receiptLines,
      receipts,
      bases,
      journals,
      timezone: ctx.timezone,
    }),
    cogsStatus: "OPTICAL_DELIVERY_SOURCE_AVAILABLE" as const,
  };
  return { ...payload, fingerprint: hash(payload) };
}
export type ValuationEvidence = Awaited<ReturnType<typeof valuationEvidence>>;
export async function previewValuation(ctx: Context, input: unknown) {
  await authorize(ctx, "accounting");
  const d = range.parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await access(tx, ctx);
      return valuationEvidence(tx, ctx, d.from, d.through);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export async function adoptCostPolicy(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => adoptCostPolicyTx(tx, ctx, input));
}
export async function adoptCostPolicyTx(tx: Tx, ctx: Context, input: unknown) {
  const d = z.strictObject(reviewed).parse(input);
  return mutationTx(
    tx,
    ctx,
    "INVENTORY_COST_POLICY",
    d,
    async (tx) => {
      if (await tx.inventoryCostPolicy.findFirst({ where: { practiceId: ctx.practiceId } }))
        throw new Error("FIFO policy is already adopted; review the existing evidence.");
      const p = await tx.inventoryCostPolicy.create({
        data: {
          practiceId: ctx.practiceId,
          method: valuationMethod,
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
        },
      });
      return { result: { id: p.id }, snapshot: p };
    },
    { inventoryLock: true },
  );
}
export async function saveCostBasis(ctx: Context, input: unknown) {
  const d = basisInput.parse(input),
    unitCostMinor = signedMoney(d.unitCost);
  if (unitCostMinor < 0 || unitCostMinor > 2147483647)
    throw new Error("Use a nonnegative USD unit cost up to 21,474,836.47.");
  return mutation(
    ctx,
    "INVENTORY_COST_BASIS",
    d,
    async (tx) => {
      const p = await valuationEvidence(tx, ctx, d.from, d.through);
      if (!p.policy) throw new Error("Adopt the reviewed FIFO policy first.");
      if (p.fingerprint !== d.previewFingerprint)
        throw new Error(
          "Inventory, costs or valuation evidence changed. Review fresh evidence; your draft is kept.",
        );
      const e = p.eligible.find((e) => e.movementId === d.movementId);
      if (!e || e.version !== d.version)
        throw new Error(
          "Cost source changed or is ineligible. Review a positive opening/count/adjustment movement.",
        );
      await assertPeriodOpen(tx, ctx, "", e.recordedAt);
      await assertPeriodOpen(tx, ctx, "", e.movementRecordedAt);
      const basis = await tx.inventoryCostBasis.create({
        data: {
          practiceId: ctx.practiceId,
          movementId: e.movementId,
          version: e.version + 1,
          unitCostMinor,
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
        },
      });
      return {
        result: { id: basis.id },
        snapshot: { before: e, after: basis, reviewedFingerprint: p.fingerprint },
      };
    },
    { inventoryLock: true },
  );
}
export async function captureValuation(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => captureValuationTx(tx, ctx, input));
}
export async function captureValuationTx(tx: Tx, ctx: Context, input: unknown) {
  const d = captureInput.parse(input);
  return mutationTx(
    tx,
    ctx,
    "INVENTORY_VALUATION_CAPTURE",
    d,
    async (tx) => {
      const p = await valuationEvidence(tx, ctx, d.from, d.through);
      if (!p.policy) throw new Error("Adopt the reviewed FIFO policy before capturing.");
      if (p.fingerprint !== d.previewFingerprint)
        throw new Error("Valuation evidence changed. Review fresh evidence before saving.");
      const c = await tx.inventoryValuationCapture.create({
        data: {
          practiceId: ctx.practiceId,
          from: d.from,
          through: d.through,
          fingerprint: p.fingerprint,
          snapshot: json(p),
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
        },
      });
      return { result: { id: c.id }, snapshot: { captureId: c.id, fingerprint: p.fingerprint } };
    },
    { inventoryLock: true },
  );
}
const page = (s?: string) => Math.min(100000, Math.max(1, Number(s) || 1)) | 0;
export async function valuationWorkspace(ctx: Context, q: Record<string, string> = {}) {
  await authorize(ctx, "accounting");
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await access(tx, ctx);
      const saved = q.capture
        ? await tx.inventoryValuationCapture.findFirst({
            where: { practiceId: ctx.practiceId, id: q.capture },
          })
        : null;
      if (q.capture && !saved)
        throw new AccountingNotFoundError("Valuation capture unavailable in this practice.");
      const evidence = saved
        ? (saved.snapshot as unknown as ValuationEvidence)
        : await valuationEvidence(
            tx,
            ctx,
            q.from || todayKey(ctx.timezone).slice(0, 7) + "-01",
            q.through || todayKey(ctx.timezone),
          );
      if (
        evidence.schemaVersion !== 1 ||
        evidence.practiceId !== ctx.practiceId ||
        (saved && evidence.fingerprint !== saved.fingerprint)
      )
        throw new Error("Unsupported valuation capture.");
      const from = evidence.window.from,
        through = evidence.window.through;
      const stockPage = page(q.page),
        eventPage = page(q.eventPage),
        costPage = page(q.costPage),
        historyPage = page(q.historyPage),
        search = (q.search || "").toLowerCase(),
        rows = evidence.rows.filter(
          (r) => !search || `${r.sku} ${r.name} ${r.location}`.toLowerCase().includes(search),
        );
      const history = await tx.inventoryValuationCapture.findMany({
        where: { practiceId: ctx.practiceId },
        select: {
          id: true,
          from: true,
          through: true,
          actorName: true,
          createdAt: true,
          reason: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (historyPage - 1) * 20,
        take: 20,
      });
      return {
        from,
        through,
        search,
        stockPage,
        eventPage,
        costPage,
        historyPage,
        livePolicy: evidence.policy,
        liveFingerprint: evidence.fingerprint,
        liveEligible: saved
          ? []
          : evidence.eligible.slice((costPage - 1) * 20, costPage * 20).map((e) => ({
              ...e,
              label: evidence.rows.find((r) => r.id === e.stockId)!,
              basis: evidence.basisHistory.find((b) => b.id === e.basisId) || null,
            })),
        eligibleTotal: saved ? 0 : evidence.eligible.length,
        saved: saved
          ? {
              id: saved.id,
              createdAt: saved.createdAt.toISOString(),
              actorName: saved.actorName,
              reason: saved.reason,
            }
          : null,
        evidence: {
          ...evidence,
          rows: rows.slice((stockPage - 1) * 20, stockPage * 20),
          events: evidence.events.slice((eventPage - 1) * 20, eventPage * 20),
          eligible: undefined,
          basisHistory: undefined,
          costSources: undefined,
        },
        rowTotal: rows.length,
        eventTotal: evidence.events.length,
        history: history.map((h) => ({ ...h, createdAt: h.createdAt.toISOString() })),
        historyTotal: await tx.inventoryValuationCapture.count({
          where: { practiceId: ctx.practiceId },
        }),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type ValuationWorkspace = Awaited<ReturnType<typeof valuationWorkspace>>;
export async function valuationCsv(ctx: Context, id: string, kind: string) {
  await authorize(ctx, "accounting");
  if (!["summary", "stocks", "movements", "sources", "exceptions", "cost-inputs"].includes(kind))
    throw new Error("Choose a supported export.");
  return inPractice(ctx.practiceId, async (tx) => {
    await access(tx, ctx);
    const c = await tx.inventoryValuationCapture.findFirst({
      where: { practiceId: ctx.practiceId, id },
    });
    if (!c) throw new AccountingNotFoundError("Valuation capture is unavailable.");
    const p = c.snapshot as unknown as ValuationEvidence;
    if (p.schemaVersion !== 1 || p.practiceId !== ctx.practiceId || p.fingerprint !== c.fingerprint)
      throw new Error("Unsupported capture.");
    let h: string[], rows: unknown[][];
    if (kind === "summary") {
      h = [
        "known_cost_subtotal_minor",
        "complete_value_minor",
        "exception_count",
        "receipt_acquisition_minor",
        "journal_acquisition_minor",
        "acquisition_difference_minor",
        "cogs_status",
      ];
      rows = [
        [
          p.totalKnownMinor,
          p.totalValueMinor,
          p.issues.length,
          p.receiptCostMinor,
          p.journalAcquisitionMinor,
          p.unpostedAcquisitionMinor,
          p.cogsStatus,
        ],
      ];
    } else if (kind === "stocks") {
      h = [
        "stock_id",
        "item_id",
        "sku",
        "name",
        "unit",
        "location",
        "opening_quantity",
        "opening_known_minor",
        "opening_unknown_quantity",
        "quantity_change",
        "known_change_minor",
        "unknown_change_quantity",
        "closing_quantity",
        "closing_known_minor",
        "closing_unknown_quantity",
        "complete_value_minor",
      ];
      rows = p.rows.map((r) => [
        r.id,
        r.itemId,
        r.sku,
        r.name,
        r.unit,
        r.location,
        r.openingQuantity,
        r.openingKnownMinor,
        r.openingUnknownQuantity,
        r.quantityChange,
        r.knownChangeMinor,
        r.unknownChangeQuantity,
        r.quantity,
        r.knownMinor,
        r.unknownQuantity,
        r.valueMinor,
      ]);
    } else if (kind === "movements") {
      h = [
        "movement_id",
        "stock_id",
        "kind",
        "quantity",
        "recorded_at",
        "known_change_minor",
        "unknown_change_quantity",
        "movement_value_minor",
        "cost_source_id",
        "cost_pieces_json",
      ];
      rows = p.events.map((e) => [
        e.movementId,
        e.stockId,
        e.kind,
        e.quantity,
        e.recordedAt,
        e.knownChangeMinor,
        e.unknownChangeQuantity,
        e.valueMinor,
        e.costSourceId,
        JSON.stringify(e.costPieces),
      ]);
    } else if (kind === "sources") {
      h = [
        "movement_id",
        "stock_id",
        "item_id",
        "kind",
        "quantity",
        "movement_recorded_at",
        "canonical_group_id",
        "canonical_recorded_at",
        "reversal_of_group_id",
        "unit_cost_minor",
        "cost_source_id",
      ];
      rows = p.costSources.map((m) => [
        m.id,
        m.stockId,
        m.itemId,
        m.kind,
        m.quantity,
        m.recordedAt,
        m.groupId,
        m.groupRecordedAt,
        m.reversalOfId,
        m.unitCostMinor,
        m.costSourceId,
      ]);
    } else if (kind === "cost-inputs") {
      h = [
        "basis_id",
        "movement_id",
        "version",
        "unit_cost_minor",
        "actor",
        "recorded_at",
        "reason",
      ];
      rows = p.basisHistory.map((b) => [
        b.id,
        b.movementId,
        b.version,
        b.unitCostMinor,
        b.actorName,
        b.createdAt,
        b.reason,
      ]);
    } else {
      h = ["code", "movement_id", "stock_id", "message"];
      rows = p.issues.map((i) => [i.code, i.movementId, i.stockId, i.message]);
    }
    const cell = (v: unknown) => {
      const text = v == null ? "" : String(v),
        safe = typeof v === "string" && /^[\s]*[=+\-@\t\r]/.test(text) ? "'" + text : text;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const meta = [
      c.id,
      p.practiceId,
      p.practiceName,
      p.mode,
      p.method,
      p.window.from,
      p.window.through,
      p.window.timezone,
      c.createdAt.toISOString(),
      c.actorName,
      p.fingerprint,
    ];
    const csv =
      [
        [
          "capture_id",
          "practice_id",
          "practice_name",
          "mode",
          "method",
          "from",
          "through",
          "timezone",
          "captured_at",
          "captured_by",
          "fingerprint",
          ...h,
        ],
        ...rows.map((r) => [...meta, ...r]),
      ]
        .map((r) => r.map(cell).join(","))
        .join("\r\n") + "\r\n";
    await audit(tx, ctx, "INVENTORY_VALUATION_EXPORTED", "InventoryValuationCapture", id, {
      kind,
      fingerprint: p.fingerprint,
    });
    return csv;
  });
}
