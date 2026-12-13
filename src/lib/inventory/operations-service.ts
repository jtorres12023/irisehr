import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { authorize, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";
import { todayKey } from "../format";
import { parseQuantity } from "./contract";
import { stockOperationInput } from "./operations-contract";
import { lotSource, lotQuantity } from "./lots";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const page = (s?: string) => Math.min(100000, Math.max(1, Number(s) || 1)) | 0;
export async function stockOperationSource(tx: Tx, ctx: Context, itemId: string) {
  const item = await tx.inventoryItem.findFirst({
    where: { practiceId: ctx.practiceId, id: itemId },
  });
  if (!item) throw new Error("Inventory item unavailable.");
  const stocks = await tx.inventoryStock.findMany({
      where: { practiceId: ctx.practiceId, itemId },
      orderBy: { id: "asc" },
    }),
    movements = await tx.inventoryMovement.findMany({
      where: { practiceId: ctx.practiceId, itemId },
      orderBy: { id: "asc" },
    }),
    operations = await tx.inventoryOperation.findMany({
      where: { practiceId: ctx.practiceId, itemId },
      orderBy: { id: "asc" },
    }),
    locations = await tx.location.findMany({
      where: { practiceId: ctx.practiceId },
      select: { id: true, name: true },
      orderBy: { id: "asc" },
    });
  const lines = await tx.inventoryOrderLine.findMany({
      where: { practiceId: ctx.practiceId, itemId },
      select: { id: true },
      orderBy: { id: "asc" },
    }),
    receipts = await tx.inventoryReceiptLine.findMany({
      where: { practiceId: ctx.practiceId, orderLineId: { in: lines.map((l) => l.id) } },
      select: { id: true, quantity: true, receiptId: true },
      orderBy: { id: "asc" },
    }),
    headers = await tx.inventoryReceipt.findMany({
      where: { practiceId: ctx.practiceId, id: { in: receipts.map((r) => r.receiptId) } },
      select: { id: true, reference: true, supplierId: true, receivedOn: true },
      orderBy: { id: "asc" },
    });
  const reservations = await tx.opticalReservation.findMany({
    where: { practiceId: ctx.practiceId, stockId: { in: stocks.map((s) => s.id) } },
    orderBy: { id: "asc" },
  });
  const lotState = await lotSource(tx, ctx, itemId);
  const state = {
    ...lotState,
    reservations,
    item,
    stocks,
    movements,
    operations,
    locations,
    receipts,
    headers,
    date: todayKey(ctx.timezone),
    timezone: ctx.timezone,
  };
  return { ...state, fingerprint: hash(state) };
}
type Source = Awaited<ReturnType<typeof stockOperationSource>>;
function quantity(s: Source, stockId: string) {
  const moves = s.movements.filter((m) => m.stockId === stockId);
  if (!moves.some((m) => m.kind === "OPENING")) return null;
  const total = moves.reduce((n, m) => n + m.quantity, 0);
  if (!Number.isSafeInteger(total) || total < 0) throw new Error("Stock ledger requires review.");
  return total;
}
export async function saveStockOperation(ctx: Context, input: unknown) {
  await authorize(ctx, "inventoryManage");
  return inPractice(ctx.practiceId, (tx) => postStockOperation(tx, ctx, input));
}
export async function postStockOperation(tx: Tx, ctx: Context, input: unknown, recordedAt?: Date) {
  await authorize(ctx, "inventoryManage");
  const d = stockOperationInput.parse(input),
    fingerprint = hash(d);
  await assertWorkStaff(tx, ctx);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":inventory"}))`;
  const retry = await tx.inventoryOperation.findUnique({
    where: {
      practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: d.operationKey },
    },
  });
  if (retry) {
    if (retry.fingerprint !== fingerprint)
      throw new Error("This request key was used for different stock details.");
    return { id: retry.id, itemId: retry.itemId };
  }
  const s = await stockOperationSource(tx, ctx, d.itemId),
    stock = s.stocks.find((x) => x.id === d.stockId),
    book = stock ? quantity(s, stock.id) : null;
  if (!stock || book === null) throw new Error("Choose stock with a recorded opening balance.");
  if (!s.item.active) throw new Error("Reactivate this catalog item before changing stock.");
  if (d.date !== s.date)
    throw new Error("Clinic date changed. Reload and review stock before posting.");
  if (d.sourceFingerprint !== s.fingerprint)
    throw new Error(
      "Stock, receipt or catalog changed. Reload and review again; your draft is kept.",
    );
  if (
    d.reference &&
    (await tx.inventoryOperation.findFirst({
      where: { practiceId: ctx.practiceId, stockId: stock.id, reference: d.reference },
    }))
  )
    throw new Error("This stock reference is already recorded, including reversed entries.");
  let delta = 0,
    observed: number | null = null,
    destinationId: string | null = null,
    supplierId: string | null = null,
    receiptLineId: string | null = null,
    relatedMovementId: string | null = null,
    reversalOfId: string | null = null;
  let legs: { stockId: string; quantity: number; kind: string }[] = [];
  if (d.kind === "COUNT") {
    observed = parseQuantity(d.observed);
    delta = observed - book;
    legs = [{ stockId: stock.id, quantity: delta, kind: "COUNT" }];
  }
  if (d.kind === "ADJUST") {
    delta = parseQuantity(d.quantity) * (d.direction === "ADD" ? 1 : -1);
    relatedMovementId = d.relatedMovementId || null;
    if (
      relatedMovementId &&
      !s.movements.some((m) => m.id === relatedMovementId && m.stockId === stock.id)
    )
      throw new Error("Choose an original movement from this stock record.");
    legs = [{ stockId: stock.id, quantity: delta, kind: "ADJUST" }];
  }
  if (d.kind === "DAMAGE") {
    delta = -parseQuantity(d.quantity);
    legs = [{ stockId: stock.id, quantity: delta, kind: "DAMAGE" }];
  }
  if (d.kind === "TRANSFER") {
    const dest = s.stocks.find((x) => x.id === d.destinationId);
    if (!dest || dest.id === stock.id || quantity(s, dest.id) === null)
      throw new Error(
        "Choose a different location tracking this item with its own recorded opening.",
      );
    delta = parseQuantity(d.quantity);
    destinationId = dest.id;
    legs = [
      { stockId: stock.id, quantity: -delta, kind: "TRANSFER_OUT" },
      { stockId: dest.id, quantity: delta, kind: "TRANSFER_IN" },
    ];
  }
  if (d.kind === "RETURN") {
    const receipt = s.receipts.find((r) => r.id === d.receiptLineId),
      header = receipt ? s.headers.find((h) => h.id === receipt.receiptId) : null;
    if (!receipt || !header) throw new Error("Choose a received delivery for this item.");
    const returned = s.operations
        .filter(
          (o) =>
            o.kind === "RETURN" &&
            o.receiptLineId === receipt.id &&
            !s.operations.some((r) => r.reversalOfId === o.id),
        )
        .reduce((n, o) => n - o.quantity, 0),
      amount = parseQuantity(d.quantity);
    if (amount > receipt.quantity - returned)
      throw new Error("Return exceeds the delivery quantity remaining eligible for return.");
    if (
      await tx.inventoryOperation.findFirst({
        where: {
          practiceId: ctx.practiceId,
          supplierId: header.supplierId,
          reference: d.reference,
        },
      })
    )
      throw new Error("This supplier return reference is already recorded.");
    delta = -amount;
    supplierId = header.supplierId;
    receiptLineId = receipt.id;
    legs = [{ stockId: stock.id, quantity: delta, kind: "RETURN" }];
  }
  if (d.kind === "REVERSAL") {
    const original = s.operations.find((o) => o.id === d.originalId && o.stockId === stock.id);
    if (!original || original.kind === "REVERSAL")
      throw new Error("Choose an original operation for this source stock record.");
    if (s.operations.some((o) => o.reversalOfId === original.id))
      throw new Error("This operation was already reversed.");
    reversalOfId = original.id;
    delta = -original.quantity;
    destinationId = original.destinationId;
    legs = s.movements
      .filter((m) => m.operationId === original.id)
      .map((m) => ({ stockId: m.stockId, quantity: -m.quantity, kind: "REVERSAL" }));
    if (legs.length !== (destinationId ? 2 : 1))
      throw new Error("Original operation movement evidence is incomplete.");
  }
  if (!Number.isSafeInteger(delta) || Math.abs(delta) > 1000000000)
    throw new Error("The stock change exceeds the supported movement limit.");
  for (const leg of legs) {
    const current = quantity(s, leg.stockId);
    if (
      current === null ||
      !s.stocks.some((x) => x.id === leg.stockId) ||
      current + leg.quantity < 0
    )
      throw new Error("Not enough recorded stock. This action cannot create a negative balance.");
  }
  if (d.kind === "REVERSAL" && d.lotId) throw new Error("Reversals use the original lot evidence.");
  if (d.lotId && !s.lots.some((l) => l.id === d.lotId))
    throw new Error("Choose a lot for this item.");
  const lotLegs = legs.map((leg) => {
    const originalMove =
      d.kind === "REVERSAL"
        ? s.movements.find((m) => m.operationId === reversalOfId && m.stockId === leg.stockId)
        : null;
    const lotId = originalMove
      ? s.lotMovements.find((m) => m.movementId === originalMove.id)?.lotId || ""
      : d.lotId;
    const available = lotId
      ? lotQuantity(s.lotMovements, leg.stockId, lotId)
      : quantity(s, leg.stockId)! - lotQuantity(s.lotMovements, leg.stockId);
    if (available + leg.quantity < 0)
      throw new Error(
        "Not enough stock in the selected lot or unassigned bucket. Review lot attribution first.",
      );
    return { ...leg, lotId };
  });
  const operation = await tx.inventoryOperation.create({
    data: {
      createdAt: recordedAt,
      practiceId: ctx.practiceId,
      itemId: s.item.id,
      stockId: stock.id,
      destinationId,
      kind: d.kind,
      quantity: delta,
      observed,
      supplierId,
      receiptLineId,
      relatedMovementId,
      reversalOfId,
      reference: d.reference || null,
      snapshot: json({
        bookQuantity: book,
        observed,
        item: s.item,
        stock,
        legs: legs.map((l) => ({
          ...l,
          before: quantity(s, l.stockId),
          after: quantity(s, l.stockId)! + l.quantity,
        })),
        timezone: ctx.timezone,
      }),
      effectiveOn: new Date(d.date + "T00:00Z"),
      reason: d.reason,
      actorId: ctx.userId,
      actorName: ctx.name,
      operationKey: d.operationKey,
      fingerprint,
    },
  });
  for (const leg of lotLegs) {
    const before = s.stocks.find((x) => x.id === leg.stockId)!,
      location = s.locations.find((l) => l.id === before.locationId)!;
    const movement = await tx.inventoryMovement.create({
      data: {
        practiceId: ctx.practiceId,
        itemId: s.item.id,
        stockId: leg.stockId,
        locationId: before.locationId,
        kind: leg.kind,
        quantity: leg.quantity,
        stockUnit: s.item.stockUnit,
        itemSnapshot: json({ ...s.item, locationName: location.name }),
        effectiveOn: new Date(d.date + "T00:00Z"),
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey + ":" + leg.stockId,
        operationId: operation.id,
      },
    });
    if (leg.lotId)
      await tx.inventoryLotMovement.create({
        data: {
          practiceId: ctx.practiceId,
          itemId: s.item.id,
          stockId: leg.stockId,
          lotId: leg.lotId,
          movementId: movement.id,
          quantity: leg.quantity,
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
          operationKey: d.operationKey + ":" + leg.stockId,
          fingerprint,
        },
      });
    const after = await tx.inventoryStock.update({
      where: { id: before.id },
      data: { version: before.version + 1, actorName: ctx.name },
    });
    await tx.inventoryEvent.create({
      data: {
        practiceId: ctx.practiceId,
        itemId: s.item.id,
        entityId: leg.stockId,
        kind: d.kind,
        snapshot: json({ before, after, movement, operationId: operation.id }),
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey + ":" + leg.stockId,
        fingerprint,
      },
    });
  }
  await audit(tx, ctx, "INVENTORY_" + d.kind, "InventoryItem", s.item.id, {
    operationId: operation.id,
  });
  return { id: operation.id, itemId: s.item.id };
}
export async function stockOperationsWorkspace(
  ctx: Context,
  itemId: string,
  q: Record<string, string> = {},
) {
  await authorize(ctx, "inventoryManage");
  const historyPage = page(q.historyPage);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await assertWorkStaff(tx, ctx);
      const s = await stockOperationSource(tx, ctx, itemId),
        stock = q.stock ? s.stocks.find((x) => x.id === q.stock) : s.stocks[0];
      if (q.stock && !stock) throw new Error("Stock record unavailable.");
      const history = s.operations
        .filter((o) => !stock || o.stockId === stock.id || o.destinationId === stock.id)
        .sort((a, b) => +b.createdAt - +a.createdAt || b.id.localeCompare(a.id));
      return {
        item: {
          id: s.item.id,
          sku: s.item.sku,
          name: s.item.name,
          unit: s.item.stockUnit,
          active: s.item.active,
        },
        date: s.date,
        timezone: s.timezone,
        sourceFingerprint: s.fingerprint,
        selectedStock: stock?.id || "",
        historyPage,
        historyCount: history.length,
        stocks: s.stocks.map((x) => ({
          id: x.id,
          locationName:
            s.locations.find((l) => l.id === x.locationId)?.name || "Historical location",
          quantity: quantity(s, x.id),
          version: x.version,
        })),
        lots: s.lots.map((l) => ({
          id: l.id,
          code: l.code,
          expiresOn: l.expiresOn?.toISOString().slice(0, 10) || "",
          quantity: stock ? lotQuantity(s.lotMovements, stock.id, l.id) : 0,
        })),
        unassigned:
          stock && quantity(s, stock.id) !== null
            ? quantity(s, stock.id)! - lotQuantity(s.lotMovements, stock.id)
            : null,
        movements: s.movements
          .filter((m) => m.stockId === stock?.id)
          .map((m) => ({
            id: m.id,
            kind: m.kind,
            quantity: m.quantity,
            effectiveOn: m.effectiveOn.toISOString().slice(0, 10),
            createdAt: m.createdAt.toISOString(),
          })),
        receipts: s.receipts.map((r) => {
          const h = s.headers.find((h) => h.id === r.receiptId)!,
            returned = s.operations
              .filter(
                (o) =>
                  o.kind === "RETURN" &&
                  o.receiptLineId === r.id &&
                  !s.operations.some((x) => x.reversalOfId === o.id),
              )
              .reduce((n, o) => n - o.quantity, 0);
          return {
            id: r.id,
            reference: h.reference,
            date: h.receivedOn.toISOString().slice(0, 10),
            received: r.quantity,
            returned,
            eligible: r.quantity - returned,
          };
        }),
        operations: history.slice((historyPage - 1) * 20, historyPage * 20).map((o) => ({
          id: o.id,
          kind: o.kind,
          stockId: o.stockId,
          destinationId: o.destinationId,
          quantity: o.quantity,
          observed: o.observed,
          reference: o.reference,
          reason: o.reason,
          actorName: o.actorName,
          createdAt: o.createdAt.toISOString(),
          effectiveOn: o.effectiveOn.toISOString().slice(0, 10),
          reversalOfId: o.reversalOfId,
          receipt: o.receiptLineId
            ? (() => {
                const line = s.receipts.find((r) => r.id === o.receiptLineId)!;
                const header = s.headers.find((h) => h.id === line.receiptId)!;
                return {
                  reference: header.reference,
                  date: header.receivedOn.toISOString().slice(0, 10),
                };
              })()
            : null,
          relatedMovement: o.relatedMovementId
            ? (() => {
                const movement = s.movements.find((m) => m.id === o.relatedMovementId)!;
                return {
                  kind: movement.kind,
                  quantity: movement.quantity,
                  createdAt: movement.createdAt.toISOString(),
                };
              })()
            : null,
          original: o.reversalOfId
            ? (() => {
                const original = s.operations.find((x) => x.id === o.reversalOfId)!;
                return {
                  kind: original.kind,
                  reference: original.reference,
                  createdAt: original.createdAt.toISOString(),
                };
              })()
            : null,
          reversedBy: s.operations.find((r) => r.reversalOfId === o.id)?.id || null,
          bookQuantity: (o.snapshot as { bookQuantity: number }).bookQuantity,
          legs: (
            o.snapshot as {
              legs: { stockId: string; before: number; after: number; quantity: number }[];
            }
          ).legs,
        })),
        reversible: s.operations
          .filter(
            (o) =>
              o.kind !== "REVERSAL" &&
              o.stockId === stock?.id &&
              !s.operations.some((r) => r.reversalOfId === o.id),
          )
          .map((o) => ({
            id: o.id,
            kind: o.kind,
            quantity: o.quantity,
            reference: o.reference,
            reason: o.reason,
            createdAt: o.createdAt.toISOString(),
          })),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type StockOperationsWorkspace = Awaited<ReturnType<typeof stockOperationsWorkspace>>;
