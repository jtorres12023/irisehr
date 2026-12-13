import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { parse } from "csv-parse/sync";
import { authorize, audit, can, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";
import { todayKey } from "../format";
import { daySchema, shiftDay } from "../scheduling/calendar";
import { parseQuantity } from "./contract";
import { stockPurchasingQuantities } from "./purchasing-service";
import { postStockOperation, stockOperationSource } from "./operations-service";
import { lotQuantity } from "./lots";
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const count = z
  .string()
  .trim()
  .refine((s) => {
    try {
      parseQuantity(s);
      return true;
    } catch {
      return false;
    }
  }, "Enter a whole quantity from 0 to 1,000,000,000.");
const common = {
  operationKey: z.uuid(),
  reason: z.string().trim().min(3).max(500),
  sourceFingerprint: z.string().length(64),
  reviewed: z.literal(true),
};
export const reportingInput = z.discriminatedUnion("kind", [
  z.strictObject({
    ...common,
    kind: z.literal("POLICY"),
    stockId: z.string().min(1),
    version: z.number().int().min(0),
    enabled: z.boolean(),
    minimum: count,
    target: count,
  }),
  z.strictObject({
    ...common,
    kind: z.literal("LOT"),
    itemId: z.string().min(1),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9._/-]{0,79}$/),
    expiresOn: z.union([daySchema, z.literal("")]),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("ALLOCATE"),
    stockId: z.string().min(1),
    lotId: z.string().min(1),
    direction: z.enum(["ASSIGN", "RELEASE"]),
    quantity: count.refine((s) => parseQuantity(s) > 0),
  }),
  z.strictObject({
    kind: z.literal("PREVIEW"),
    operationKey: z.uuid(),
    csv: z.string().max(100000).min(1),
  }),
  z.strictObject({
    kind: z.literal("COMMIT"),
    operationKey: z.uuid(),
    previewId: z.string().min(1),
    reason: z.string().trim().min(3).max(500),
    reviewed: z.literal(true),
  }),
]);
export async function inventoryReportSource(tx: Tx, ctx: Context) {
  const where = { practiceId: ctx.practiceId };
  const items = await tx.inventoryItem.findMany({ where, orderBy: { id: "asc" } }),
    stocks = await tx.inventoryStock.findMany({ where, orderBy: { id: "asc" } }),
    locations = await tx.location.findMany({
      where,
      select: { id: true, name: true },
      orderBy: { id: "asc" },
    }),
    movements = await tx.inventoryMovement.findMany({ where, orderBy: { id: "asc" } }),
    policies = await tx.inventoryPolicy.findMany({ where, orderBy: { id: "asc" } }),
    lots = await tx.inventoryLot.findMany({ where, orderBy: { id: "asc" } }),
    lotMovements = await tx.inventoryLotMovement.findMany({ where, orderBy: { id: "asc" } });
  const purchase = await stockPurchasingQuantities(
    tx,
    ctx,
    stocks.map((s) => s.id),
  );
  const state = {
    items,
    stocks,
    locations,
    movements,
    policies,
    lots,
    lotMovements,
    purchase: [...purchase],
    date: todayKey(ctx.timezone),
    timezone: ctx.timezone,
  };
  return { ...state, fingerprint: hash(state) };
}
type Source = Awaited<ReturnType<typeof inventoryReportSource>>;
function balance(s: Source, id: string) {
  const m = s.movements.filter((m) => m.stockId === id);
  return m.some((m) => m.kind === "OPENING") ? m.reduce((n, m) => n + m.quantity, 0) : null;
}
const pageNumber = (v?: string) => Math.max(1, Math.min(100000, Number(v) || 1)) | 0;
export function reportRows(s: Source, q: Record<string, string> = {}) {
  const from = daySchema.catch(s.date.slice(0, 7) + "-01").parse(q.from),
    through = daySchema.catch(s.date).parse(q.through);
  if (from > through || through > s.date)
    throw new Error("Choose a report interval ending no later than the current clinic date.");
  const rows = s.stocks
    .map((stock) => {
      const item = s.items.find((i) => i.id === stock.itemId)!,
        location = s.locations.find((l) => l.id === stock.locationId)!,
        policy = s.policies.find((p) => p.stockId === stock.id),
        onHand = balance(s, stock.id),
        onOrder = s.purchase.find(([id]) => id === stock.id)![1].outstanding;
      const lots = s.lots
        .filter((l) => l.itemId === item.id)
        .map((l) => ({
          id: l.id,
          code: l.code,
          expiresOn: l.expiresOn?.toISOString().slice(0, 10) || "",
          quantity: lotQuantity(s.lotMovements, stock.id, l.id),
        }));
      const expired = lots
          .filter((l) => l.expiresOn && l.expiresOn < s.date)
          .reduce((n, l) => n + l.quantity, 0),
        expiring = lots
          .filter((l) => l.expiresOn >= s.date && l.expiresOn <= shiftDay(s.date, 30))
          .reduce((n, l) => n + l.quantity, 0),
        unassigned = onHand === null ? null : onHand - lots.reduce((n, l) => n + l.quantity, 0),
        position = onHand === null ? null : onHand - expired + onOrder;
      const suggested =
        item.active && policy?.enabled && position !== null && position <= policy.minimum
          ? Math.max(0, policy.target - position)
          : 0;
      const moves = s.movements.filter((m) => m.stockId === stock.id),
        before = moves
          .filter((m) => m.effectiveOn.toISOString().slice(0, 10) < from)
          .reduce((n, m) => n + m.quantity, 0),
        period = moves.filter((m) => {
          const d = m.effectiveOn.toISOString().slice(0, 10);
          return d >= from && d <= through;
        }),
        change = period.reduce((n, m) => n + m.quantity, 0),
        closing = before + change;
      const status = !item.active
        ? "inactive"
        : onHand === null
          ? "unknown"
          : !policy?.enabled
            ? "unconfigured"
            : suggested > 0
              ? "reorder"
              : onHand - expired <= policy.minimum && onOrder > 0
                ? "on-order"
                : "healthy";
      return {
        stockId: stock.id,
        itemId: item.id,
        locationId: location.id,
        location: location.name,
        sku: item.sku,
        name: item.name,
        unit: item.stockUnit,
        active: item.active,
        onHand,
        onOrder,
        expired,
        expiring,
        unassigned,
        position,
        suggested,
        status,
        lots,
        policy: policy
          ? {
              version: policy.version,
              enabled: policy.enabled,
              minimum: policy.minimum,
              target: policy.target,
              actorName: policy.actorName,
              updatedAt: policy.updatedAt.toISOString(),
            }
          : null,
        before,
        change,
        closing: moves.some(
          (m) => m.kind === "OPENING" && m.effectiveOn.toISOString().slice(0, 10) <= through,
        )
          ? closing
          : null,
        period: period.map((m) => ({
          id: m.id,
          kind: m.kind,
          quantity: m.quantity,
          date: m.effectiveOn.toISOString().slice(0, 10),
          reason: m.reason,
          actorName: m.actorName,
          recordedAt: m.createdAt.toISOString(),
        })),
      };
    })
    .filter(
      (r) =>
        (!q.location || r.locationId === q.location) &&
        (!q.q || [r.sku, r.name].some((v) => v.toLowerCase().includes(q.q.toLowerCase()))) &&
        (!q.status || (q.status === "expiry" ? r.expired + r.expiring > 0 : r.status === q.status)),
    );
  return { from, through, rows };
}
export type CountRow = {
  row: number;
  stockId: string;
  sku: string;
  unit: string;
  locationId: string;
  observed: string;
  lotId: string;
  book: number | null;
  error: string;
};
function previewRows(s: Source, csv: string): CountRow[] {
  let data: string[][];
  try {
    data = parse(csv, { bom: true, skip_empty_lines: true, max_record_size: 10000 });
  } catch {
    return [
      {
        row: 1,
        stockId: "",
        sku: "",
        unit: "",
        locationId: "",
        observed: "",
        lotId: "",
        book: null,
        error: "Malformed CSV. Check quoting and column counts.",
      },
    ];
  }
  const headers = ["stock_id", "sku", "unit", "location_id", "observed", "lot_id"];
  if (
    !data.length ||
    data[0].join(",") !== headers.join(",") ||
    data.length < 2 ||
    data.length > 201
  )
    return [
      {
        row: 1,
        stockId: "",
        sku: "",
        unit: "",
        locationId: "",
        observed: "",
        lotId: "",
        book: null,
        error: "Use the exact six-column count template and 1–200 data rows.",
      },
    ];
  const ids = data.slice(1).map((r) => r[0]?.trim());
  return data.slice(1).map((r, i) => {
    const [stockId = "", sku = "", unit = "", locationId = "", observed = "", lotId = ""] = r.map(
        (v) => v.trim(),
      ),
      stock = s.stocks.find((x) => x.id === stockId),
      item = stock ? s.items.find((x) => x.id === stock.itemId) : null,
      book = stock ? balance(s, stockId) : null;
    let error = "";
    try {
      if (r.length !== 6) throw new Error("Expected six columns.");
      if (
        !stock ||
        !item ||
        stock.locationId !== locationId ||
        item.sku !== sku.toUpperCase() ||
        !(
          item.stockUnit === unit ||
          (unit === "'" + item.stockUnit && /^[\s]*[=+\-@\t\r]/.test(item.stockUnit))
        )
      )
        throw new Error("Stock, SKU, unit or location does not match this practice.");
      if (!item.active || book === null) throw new Error("Use active stock with a known opening.");
      if (ids.filter((id) => id === stockId).length > 1)
        throw new Error("Duplicate stock record in this file.");
      const qty = parseQuantity(observed),
        delta = qty - book;
      if (Math.abs(delta) > 1000000000) throw new Error("Difference exceeds the movement limit.");
      if (lotId && !s.lots.some((l) => l.id === lotId && l.itemId === item.id))
        throw new Error("Lot does not match this item.");
      const available = lotId
        ? lotQuantity(s.lotMovements, stockId, lotId)
        : book - lotQuantity(s.lotMovements, stockId);
      if (available + delta < 0)
        throw new Error("Count difference exceeds the selected lot/unassigned quantity.");
    } catch (e) {
      error = e instanceof Error ? e.message : "Review this row.";
    }
    return { row: i + 2, stockId, sku, unit, locationId, observed, lotId, book, error };
  });
}
export async function saveInventoryReporting(ctx: Context, input: unknown) {
  await authorize(ctx, "inventoryManage");
  return inPractice(ctx.practiceId, (tx) => saveInventoryReportingTx(tx, ctx, input));
}
export async function saveInventoryReportingTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "inventoryManage");
  const d = reportingInput.parse(input),
    fingerprint = hash(d);

  await assertWorkStaff(tx, ctx);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":inventory"}))`;
  const where = {
    practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: d.operationKey },
  };
  const retry =
    d.kind === "LOT"
      ? await tx.inventoryLot.findUnique({ where })
      : d.kind === "ALLOCATE"
        ? await tx.inventoryLotMovement.findUnique({ where })
        : d.kind === "PREVIEW"
          ? await tx.inventoryCountPreview.findUnique({ where })
          : d.kind === "COMMIT"
            ? await tx.inventoryCountCommit.findUnique({ where })
            : await tx.inventoryEvent.findUnique({ where });
  if (retry) {
    if (retry.fingerprint !== fingerprint)
      throw new Error("This request key was used for different details.");
    return {
      id: d.kind === "POLICY" ? (retry as { entityId: string }).entityId : retry.id,
      kind: d.kind,
    };
  }
  const s = await inventoryReportSource(tx, ctx);
  if ("sourceFingerprint" in d && d.sourceFingerprint !== s.fingerprint)
    throw new Error("Inventory source changed. Reload and review; your draft is kept.");
  let id: string,
    itemId: string | null = null;
  if (d.kind === "PREVIEW") {
    const p = await tx.inventoryCountPreview.create({
      data: {
        practiceId: ctx.practiceId,
        operationKey: d.operationKey,
        fingerprint,
        sourceFingerprint: s.fingerprint,
        date: s.date,
        rows: json(previewRows(s, d.csv)),
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    id = p.id;
  } else if (d.kind === "COMMIT") {
    const p = await tx.inventoryCountPreview.findFirst({
      where: { practiceId: ctx.practiceId, id: d.previewId },
    });
    if (!p) throw new Error("Preview unavailable.");
    if (
      await tx.inventoryCountCommit.findFirst({
        where: { practiceId: ctx.practiceId, previewId: p.id },
      })
    )
      throw new Error("This preview was already posted.");
    if (p.sourceFingerprint !== s.fingerprint || p.date !== s.date)
      throw new Error("Preview source changed. Create a new preview before posting.");
    const rows = p.rows as CountRow[];
    if (!rows.length || rows.some((r) => r.error))
      throw new Error("Resolve every row exception and create a new preview.");
    for (const r of rows) {
      const stock = s.stocks.find((x) => x.id === r.stockId)!;
      const current = await stockOperationSource(tx, ctx, stock.itemId);
      await postStockOperation(tx, ctx, {
        kind: "COUNT",
        itemId: stock.itemId,
        stockId: stock.id,
        date: s.date,
        sourceFingerprint: current.fingerprint,
        observed: r.observed,
        lotId: r.lotId,
        reference: "CSV-" + p.id.toUpperCase(),
        reviewed: true,
        operationKey: randomUUID(),
        reason: d.reason,
      });
    }
    id = (
      await tx.inventoryCountCommit.create({
        data: {
          practiceId: ctx.practiceId,
          previewId: p.id,
          operationKey: d.operationKey,
          fingerprint,
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
        },
      })
    ).id;
  } else if (d.kind === "LOT") {
    const item = s.items.find((i) => i.id === d.itemId && i.active);
    if (!item) throw new Error("Choose an active inventory item.");
    itemId = item.id;
    if (s.lots.some((l) => l.itemId === item.id && l.code === d.code))
      throw new Error("This lot code is already recorded. Original lot metadata is retained.");
    id = (
      await tx.inventoryLot.create({
        data: {
          practiceId: ctx.practiceId,
          itemId: item.id,
          code: d.code,
          expiresOn: d.expiresOn ? new Date(d.expiresOn + "T00:00Z") : null,
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
          operationKey: d.operationKey,
          fingerprint,
        },
      })
    ).id;
  } else {
    const stock = s.stocks.find((x) => x.id === d.stockId),
      item = stock ? s.items.find((i) => i.id === stock.itemId && i.active) : null;
    if (!stock || !item) throw new Error("Choose active stock in this practice.");
    itemId = item.id;
    if (d.kind === "POLICY") {
      const old = s.policies.find((p) => p.stockId === stock.id);
      if ((old?.version || 0) !== d.version)
        throw new Error("Reorder policy changed. Reload and review.");
      const minimum = parseQuantity(d.minimum),
        target = parseQuantity(d.target);
      if (target < minimum) throw new Error("Target must be at least the minimum.");
      const data = { enabled: d.enabled, minimum, target, actorName: ctx.name };
      const policy = old
        ? await tx.inventoryPolicy.update({
            where: { id: old.id },
            data: { ...data, version: old.version + 1 },
          })
        : await tx.inventoryPolicy.create({
            data: { ...data, practiceId: ctx.practiceId, stockId: stock.id },
          });
      id = policy.id;
      await tx.inventoryEvent.create({
        data: {
          practiceId: ctx.practiceId,
          itemId: item.id,
          entityId: id,
          kind: "POLICY",
          operationKey: d.operationKey,
          fingerprint,
          snapshot: json({ before: old || null, after: policy }),
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
        },
      });
    } else {
      const lot = s.lots.find((l) => l.id === d.lotId && l.itemId === item.id),
        book = balance(s, stock.id),
        assigned = lotQuantity(s.lotMovements, stock.id),
        amount = parseQuantity(d.quantity),
        delta = amount * (d.direction === "ASSIGN" ? 1 : -1);
      if (!lot || book === null)
        throw new Error("Choose a matching lot and stock with a known opening.");
      if (
        (delta > 0 && amount > book - assigned) ||
        (delta < 0 && amount > lotQuantity(s.lotMovements, stock.id, lot.id))
      )
        throw new Error("Not enough stock in the unassigned bucket or selected lot.");
      id = (
        await tx.inventoryLotMovement.create({
          data: {
            practiceId: ctx.practiceId,
            itemId: item.id,
            stockId: stock.id,
            lotId: lot.id,
            quantity: delta,
            reason: d.reason,
            actorId: ctx.userId,
            actorName: ctx.name,
            operationKey: d.operationKey,
            fingerprint,
          },
        })
      ).id;
      await tx.inventoryStock.update({
        where: { id: stock.id },
        data: { version: stock.version + 1, actorName: ctx.name },
      });
    }
  }
  await audit(
    tx,
    ctx,
    "INVENTORY_" + d.kind,
    itemId ? "InventoryItem" : "InventoryCountPreview",
    itemId || id,
    { id },
  );
  return { id, kind: d.kind };
}
export async function inventoryReportingWorkspace(ctx: Context, q: Record<string, string> = {}) {
  await authorize(ctx, "inventoryRead");
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await assertWorkStaff(tx, ctx);
      const s = await inventoryReportSource(tx, ctx),
        r = reportRows(s, q),
        page = pageNumber(q.page),
        lotPage = pageNumber(q.lotPage),
        historyPage = pageNumber(q.historyPage),
        stock = s.stocks.find((x) => x.id === q.stock),
        selected = stock ? reportRows(s).rows.find((r) => r.stockId === stock.id) || null : null;
      const manager = can(ctx, "inventoryManage"),
        p =
          manager && q.preview
            ? await tx.inventoryCountPreview.findFirst({
                where: { practiceId: ctx.practiceId, id: q.preview },
              })
            : null,
        commit = p
          ? await tx.inventoryCountCommit.findFirst({
              where: { practiceId: ctx.practiceId, previewId: p.id },
            })
          : null;
      const lots = r.rows
        .flatMap((row) =>
          row.lots
            .filter((l) => l.quantity !== 0)
            .map((l) => ({
              ...l,
              stockId: row.stockId,
              sku: row.sku,
              location: row.location,
              unit: row.unit,
            })),
        )
        .sort(
          (a, b) =>
            (a.expiresOn || "9999").localeCompare(b.expiresOn || "9999") ||
            a.code.localeCompare(b.code),
        );
      const importPage = pageNumber(q.importPage);
      const importTotal = manager
        ? await tx.inventoryCountPreview.count({ where: { practiceId: ctx.practiceId } })
        : 0;
      const imports = manager
        ? await tx.inventoryCountPreview.findMany({
            where: { practiceId: ctx.practiceId },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip: (importPage - 1) * 20,
            take: 20,
          })
        : [];
      const imported = await tx.inventoryCountCommit.findMany({
        where: { practiceId: ctx.practiceId, previewId: { in: imports.map((p) => p.id) } },
        select: { previewId: true, actorName: true, createdAt: true },
      });
      const history = stock
        ? s.lotMovements
            .filter((m) => m.stockId === stock.id)
            .sort((a, b) => +b.createdAt - +a.createdAt || b.id.localeCompare(a.id))
        : [];
      return {
        manager,
        date: s.date,
        timezone: ctx.timezone,
        sourceFingerprint: s.fingerprint,
        filters: {
          q: q.q || "",
          location: q.location || "",
          status: q.status || "",
          from: r.from,
          through: r.through,
        },
        locations: s.locations,
        page,
        total: r.rows.length,
        rows: r.rows.slice((page - 1) * 20, page * 20),
        summary: {
          reorder: r.rows.filter((r) => r.suggested > 0).length,
          unknown: r.rows.filter((r) => r.onHand === null).length,
          expiry: r.rows.filter((r) => r.expired + r.expiring > 0).length,
        },
        lotPage,
        lotTotal: lots.length,
        lots: lots.slice((lotPage - 1) * 20, lotPage * 20),
        selected,
        historyPage,
        historyTotal: history.length,
        history: history.slice((historyPage - 1) * 20, historyPage * 20).map((m) => ({
          id: m.id,
          code: s.lots.find((l) => l.id === m.lotId)!.code,
          quantity: m.quantity,
          movementId: m.movementId,
          reason: m.reason,
          actorName: m.actorName,
          createdAt: m.createdAt.toISOString(),
        })),
        importPage,
        importTotal,
        imports: imports.map((p) => {
          const commit = imported.find((c) => c.previewId === p.id),
            rows = p.rows as CountRow[];
          return {
            id: p.id,
            createdAt: p.createdAt.toISOString(),
            actorName: p.actorName,
            rowCount: rows.length,
            exceptions: rows.filter((r) => r.error).length,
            posted: commit
              ? { actorName: commit.actorName, createdAt: commit.createdAt.toISOString() }
              : null,
          };
        }),
        preview: p
          ? {
              id: p.id,
              date: p.date,
              rows: p.rows as CountRow[],
              actorName: p.actorName,
              createdAt: p.createdAt.toISOString(),
              stale: p.sourceFingerprint !== s.fingerprint || p.date !== s.date,
              committed: !!commit,
            }
          : null,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type InventoryReportingWorkspace = Awaited<ReturnType<typeof inventoryReportingWorkspace>>;
export function csvCell(value: string | number | null) {
  const s = value === null ? "" : String(value),
    safe = typeof value === "string" && /^[\s]*[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export async function inventoryCsv(ctx: Context, q: Record<string, string>, kind: string) {
  await authorize(ctx, "inventoryRead");
  if (!["balances", "movements", "counts", "lots"].includes(kind))
    throw new Error("Unknown inventory export.");
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await assertWorkStaff(tx, ctx);
      const s = await inventoryReportSource(tx, ctx),
        r = reportRows(s, q);
      let rows: (string | number | null)[][];
      if (kind === "counts") {
        await authorize(ctx, "inventoryManage");
        rows = [
          ["stock_id", "sku", "unit", "location_id", "observed", "lot_id"],
          ...r.rows
            .filter((r) => r.active && r.onHand !== null)
            .map((r) => [r.stockId, r.sku, r.unit, r.locationId, "", ""]),
        ];
      } else if (kind === "balances")
        rows = [
          [
            "stock_id",
            "sku",
            "name",
            "unit",
            "location_id",
            "location",
            "from",
            "through",
            "before",
            "period_change",
            "closing",
            "current_on_hand",
            "on_order",
            "expired_current",
            "unassigned_current",
            "suggested",
          ],
          ...r.rows.map((x) => [
            x.stockId,
            x.sku,
            x.name,
            x.unit,
            x.locationId,
            x.location,
            r.from,
            r.through,
            x.before,
            x.change,
            x.closing,
            x.onHand,
            x.onOrder,
            x.expired,
            x.unassigned,
            x.suggested,
          ]),
        ];
      else if (kind === "lots")
        rows = [
          [
            "stock_id",
            "sku",
            "unit",
            "location",
            "lot_id",
            "lot_code",
            "expires_on",
            "quantity_current",
          ],
          ...r.rows.flatMap((x) =>
            x.lots
              .filter((l) => l.quantity !== 0)
              .map((l) => [
                x.stockId,
                x.sku,
                x.unit,
                x.location,
                l.id,
                l.code,
                l.expiresOn,
                l.quantity,
              ]),
          ),
        ];
      else
        rows = [
          [
            "stock_id",
            "sku",
            "unit",
            "movement_id",
            "kind",
            "effective_on",
            "quantity",
            "reason",
            "actor",
            "recorded_at",
          ],
          ...r.rows.flatMap((x) =>
            x.period.map((m) => [
              x.stockId,
              x.sku,
              x.unit,
              m.id,
              m.kind,
              m.date,
              m.quantity,
              m.reason,
              m.actorName,
              m.recordedAt,
            ]),
          ),
        ];
      await audit(tx, ctx, "INVENTORY_EXPORT", "InventoryReport", kind, {
        rows: rows.length - 1,
        from: r.from,
        through: r.through,
      });
      return rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
