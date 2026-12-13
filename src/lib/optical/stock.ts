import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { Tx } from "../db";
import type { Context } from "../auth";
import { todayKey } from "../format";
import { fingerprint } from "../prescriptions/lifecycle";
import { stockOperationSource } from "../inventory/operations-service";
import { lotQuantity } from "../inventory/lots";
export const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export async function stockEvidence(tx: Tx, ctx: Context, stockId: string, lotId = "") {
  const stock = await tx.inventoryStock.findFirst({
    where: { practiceId: ctx.practiceId, id: stockId },
  });
  if (!stock) throw new Error("Stock is unavailable.");
  const source = await stockOperationSource(tx, ctx, stock.itemId),
    moves = source.movements.filter((m) => m.stockId === stockId);
  if (!moves.some((m) => m.kind === "OPENING"))
    throw new Error("Stock requires an opening balance.");
  const holds = await tx.opticalReservation.findMany({
    where: { practiceId: ctx.practiceId, stockId },
    orderBy: { id: "asc" },
  });
  const onHand = moves.reduce((n, m) => n + m.quantity, 0),
    reserved = holds.reduce((n, h) => n + h.quantity, 0),
    assigned = lotQuantity(source.lotMovements, stockId),
    bucket = lotId ? lotQuantity(source.lotMovements, stockId, lotId) : onHand - assigned,
    bucketReserved = holds.filter((h) => h.lotId === lotId).reduce((n, h) => n + h.quantity, 0);
  const lot = lotId ? source.lots.find((l) => l.id === lotId) : null;
  if (lotId && !lot) throw new Error("Lot does not belong to this item.");
  return {
    stock,
    item: source.item,
    location: source.locations.find((l) => l.id === stock.locationId)!,
    lot,
    onHand,
    reserved,
    available: onHand - reserved,
    bucket,
    bucketReserved,
    bucketAvailable: bucket - bucketReserved,
    fingerprint: fingerprint({ source: source.fingerprint, holds }),
  };
}
export async function stockLeg(
  tx: Tx,
  ctx: Context,
  options: {
    id: string;
    eventId: string;
    orderId: string;
    stockId: string;
    lotId: string;
    quantity: number;
    reason: string;
    reversalOfId?: string;
  },
) {
  const { stock, item, location, lot } = await stockEvidence(
    tx,
    ctx,
    options.stockId,
    options.lotId,
  );
  if (!item.active) throw new Error("Reactivate the inventory item before a stock movement.");
  if (
    !options.reversalOfId &&
    lot?.expiresOn &&
    lot.expiresOn.toISOString().slice(0, 10) < todayKey(ctx.timezone)
  )
    throw new Error(
      "The selected lot is expired. Resolve the order reservation before dispensing.",
    );
  const original = options.reversalOfId
    ? await tx.inventoryOperation.findFirst({
        where: { practiceId: ctx.practiceId, id: options.reversalOfId },
      })
    : null;
  if (
    options.reversalOfId &&
    (!original ||
      original.kind !== "ADJUST" ||
      original.stockId !== stock.id ||
      original.quantity !== -options.quantity)
  )
    throw new Error("Return must reverse its exact original optical stock movement.");
  const before = stock,
    operation = await tx.inventoryOperation.create({
      data: {
        id: options.id,
        practiceId: ctx.practiceId,
        itemId: item.id,
        stockId: stock.id,
        kind: original ? "REVERSAL" : "ADJUST",
        quantity: options.quantity,
        reversalOfId: original?.id,
        reference: null,
        snapshot: json({
          opticalOrderId: options.orderId,
          opticalEventId: options.eventId,
          item,
          stock,
          legs: [
            {
              stockId: stock.id,
              quantity: options.quantity,
              kind: original ? "REVERSAL" : "ADJUST",
            },
          ],
        }),
        effectiveOn: new Date(todayKey(ctx.timezone) + "T00:00:00Z"),
        reason: options.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: options.id,
        fingerprint: fingerprint(options),
      },
    });
  const movement = await tx.inventoryMovement.create({
    data: {
      practiceId: ctx.practiceId,
      itemId: item.id,
      stockId: stock.id,
      locationId: stock.locationId,
      kind: operation.kind,
      quantity: options.quantity,
      stockUnit: item.stockUnit,
      itemSnapshot: json({ ...item, locationName: location.name }),
      effectiveOn: operation.effectiveOn,
      reason: options.reason,
      actorId: ctx.userId,
      actorName: ctx.name,
      operationKey: options.id,
      operationId: operation.id,
    },
  });
  if (options.lotId)
    await tx.inventoryLotMovement.create({
      data: {
        practiceId: ctx.practiceId,
        itemId: item.id,
        stockId: stock.id,
        lotId: options.lotId,
        movementId: movement.id,
        quantity: options.quantity,
        reason: options.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: options.id,
        fingerprint: fingerprint(options),
      },
    });
  const after = await tx.inventoryStock.update({
    where: { id: stock.id },
    data: { version: { increment: 1 }, actorName: ctx.name },
  });
  await tx.inventoryEvent.create({
    data: {
      practiceId: ctx.practiceId,
      itemId: item.id,
      entityId: stock.id,
      kind: operation.kind,
      snapshot: json({
        before,
        after,
        movement,
        opticalOrderId: options.orderId,
        opticalEventId: options.eventId,
      }),
      reason: options.reason,
      actorId: ctx.userId,
      actorName: ctx.name,
      operationKey: randomUUID(),
      fingerprint: fingerprint(options),
    },
  });
  return operation.id;
}
