import type { Context } from "../auth";
import type { Tx } from "../db";
export async function lotSource(tx: Tx, ctx: Context, itemId: string) {
  const lots = await tx.inventoryLot.findMany({
    where: { practiceId: ctx.practiceId, itemId },
    orderBy: { id: "asc" },
  });
  const lotMovements = await tx.inventoryLotMovement.findMany({
    where: { practiceId: ctx.practiceId, itemId },
    orderBy: { id: "asc" },
  });
  return { lots, lotMovements };
}
export function lotQuantity(
  moves: { stockId: string; lotId: string; quantity: number }[],
  stockId: string,
  lotId?: string,
) {
  return moves
    .filter((m) => m.stockId === stockId && (!lotId || m.lotId === lotId))
    .reduce((n, m) => n + m.quantity, 0);
}
