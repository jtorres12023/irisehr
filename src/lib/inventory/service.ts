import { stockPurchasingQuantities } from "./purchasing-service";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { authorize, audit, can, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";
import { todayKey } from "../format";
import { inventoryInput, inventoryFilters, parseQuantity } from "./contract";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export async function saveInventory(ctx: Context, input: unknown) {
  await authorize(ctx, "inventoryManage");
  return inPractice(ctx.practiceId, (tx) => saveInventoryTx(tx, ctx, input));
}
export async function saveInventoryTx(tx: Tx, ctx: Context, input: unknown, recordedAt?: Date) {
  await authorize(ctx, "inventoryManage");
  const d = inventoryInput.parse(input),
    fingerprint = createHash("sha256").update(JSON.stringify(d)).digest("hex");

  await assertWorkStaff(tx, ctx);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":inventory"}))`;
  const retry = await tx.inventoryEvent.findUnique({
    where: {
      practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: d.operationKey },
    },
  });
  if (retry) {
    if (retry.fingerprint !== fingerprint)
      throw new Error("This request key was used for different inventory details.");
    const after = (retry.snapshot as { after: { version: number } }).after;
    return { id: retry.entityId, itemId: retry.itemId, version: after.version };
  }
  const itemId = d.kind === "ITEM" ? d.id : d.itemId,
    item = itemId
      ? await tx.inventoryItem.findFirst({ where: { practiceId: ctx.practiceId, id: itemId } })
      : null;
  let before: unknown = null,
    after: { id: string; version: number },
    id: string,
    revisionItemId: string,
    movement: unknown = null;
  if (d.kind === "ITEM") {
    if (d.id ? !item || item.version !== d.version : d.version !== 0)
      throw new Error("Catalog item changed. Reload before saving; your draft is kept.");
    if (
      await tx.inventoryItem.findFirst({
        where: { practiceId: ctx.practiceId, sku: d.item.sku, id: { not: d.id || "" } },
      })
    )
      throw new Error(
        "This SKU is already in the catalog, including inactive items. Use a distinct SKU for each variant.",
      );
    if (
      item &&
      (item.sku !== d.item.sku || item.stockUnit !== d.item.stockUnit) &&
      ((await tx.inventoryMovement.findFirst({
        where: { practiceId: ctx.practiceId, itemId: item.id },
      })) ||
        (await tx.inventoryOrderLine.findFirst({
          where: { practiceId: ctx.practiceId, itemId: item.id },
        })))
    )
      throw new Error(
        "SKU and stock unit are fixed after a movement or issued order, including a zero opening. Create a distinct item for a different unit.",
      );
    before = item;
    after = item
      ? await tx.inventoryItem.update({
          where: { id: item.id },
          data: { ...d.item, version: item.version + 1, actorName: ctx.name },
        })
      : await tx.inventoryItem.create({
          data: { practiceId: ctx.practiceId, ...d.item, actorName: ctx.name },
        });
    id = after.id;
    revisionItemId = id;
  } else {
    if (!item || item.version !== d.itemVersion)
      throw new Error("Catalog item changed or is unavailable. Reload and review before saving.");
    if (!item.active)
      throw new Error("Reactivate the catalog item before adding stock or recording an opening.");
    revisionItemId = item.id;
    if (d.kind === "LOCATION") {
      if (
        !(await tx.location.findFirst({
          where: { practiceId: ctx.practiceId, id: d.locationId },
        }))
      )
        throw new Error("Choose a location in this practice.");
      if (
        await tx.inventoryStock.findUnique({
          where: {
            practiceId_itemId_locationId: {
              practiceId: ctx.practiceId,
              itemId: item.id,
              locationId: d.locationId,
            },
          },
        })
      )
        throw new Error(
          "This item is already tracked at that location. Review the existing stock record.",
        );
      after = await tx.inventoryStock.create({
        data: {
          practiceId: ctx.practiceId,
          itemId: item.id,
          locationId: d.locationId,
          actorName: ctx.name,
        },
      });
      id = after.id;
    } else {
      const stock = await tx.inventoryStock.findFirst({
        where: { practiceId: ctx.practiceId, id: d.stockId, itemId: item.id },
      });
      if (!stock || stock.version !== d.stockVersion)
        throw new Error(
          "Stock record changed or is unavailable. Reload and review before posting.",
        );
      if (
        await tx.inventoryMovement.findFirst({
          where: { practiceId: ctx.practiceId, stockId: stock.id },
        })
      )
        throw new Error(
          "An opening has already been recorded here. Later changes require an attributed adjustment workflow.",
        );
      if (d.effectiveOn > todayKey(ctx.timezone))
        throw new Error("An opening balance cannot be dated in the future.");
      const location = await tx.location.findFirstOrThrow({
        where: { practiceId: ctx.practiceId, id: stock.locationId },
      });
      before = stock;
      movement = await tx.inventoryMovement.create({
        data: {
          createdAt: recordedAt,
          practiceId: ctx.practiceId,
          itemId: item.id,
          stockId: stock.id,
          locationId: stock.locationId,
          kind: "OPENING",
          quantity: parseQuantity(d.quantity),
          stockUnit: item.stockUnit,
          itemSnapshot: json({ ...item, locationName: location.name }),
          effectiveOn: new Date(d.effectiveOn + "T00:00:00Z"),
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
          operationKey: d.operationKey,
        },
      });
      after = await tx.inventoryStock.update({
        where: { id: stock.id },
        data: { version: stock.version + 1, actorName: ctx.name },
      });
      id = stock.id;
    }
  }
  await tx.inventoryEvent.create({
    data: {
      practiceId: ctx.practiceId,
      itemId: revisionItemId,
      entityId: id,
      kind: d.kind,
      operationKey: d.operationKey,
      fingerprint,
      snapshot: json({ before, after, ...(movement ? { movement } : {}) }),
      reason: d.reason,
      actorId: ctx.userId,
      actorName: ctx.name,
    },
  });
  await audit(tx, ctx, "INVENTORY_" + d.kind, "InventoryItem", revisionItemId, {
    version: after.version,
  });
  return { id, itemId: revisionItemId, version: after.version };
}
async function balances(tx: Tx, ctx: Context, stockIds: string[]) {
  const groups = stockIds.length
    ? await tx.inventoryMovement.groupBy({
        by: ["stockId"],
        where: { practiceId: ctx.practiceId, stockId: { in: stockIds } },
        _sum: { quantity: true },
        _count: { _all: true },
      })
    : [];
  const holds = stockIds.length
    ? await tx.opticalReservation.groupBy({
        by: ["stockId"],
        where: { practiceId: ctx.practiceId, stockId: { in: stockIds } },
        _sum: { quantity: true },
      })
    : [];
  return new Map(
    groups.map((g) => {
      const quantity = g._sum.quantity || 0;
      if (!Number.isSafeInteger(quantity)) throw new Error("Stock total exceeds safe precision.");
      const reserved = holds.find((h) => h.stockId === g.stockId)?._sum.quantity ?? 0;
      return [
        g.stockId,
        { quantity, reserved, available: quantity - reserved, count: g._count._all },
      ] as const;
    }),
  );
}
const serialItem = (i: Awaited<ReturnType<Tx["inventoryItem"]["findMany"]>>[number]) => ({
  ...i,
  createdAt: i.createdAt.toISOString(),
  updatedAt: i.updatedAt.toISOString(),
});
export async function inventoryWorkspace(ctx: Context, input: unknown = {}) {
  await authorize(ctx, "inventoryRead");
  const f = inventoryFilters.parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await assertWorkStaff(tx, ctx);
      const locations = await tx.location.findMany({
        where: { practiceId: ctx.practiceId },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      });
      if (f.location && !locations.some((l) => l.id === f.location))
        throw new Error("Location unavailable.");
      const scopedIds = f.location
        ? (
            await tx.inventoryStock.findMany({
              where: { practiceId: ctx.practiceId, locationId: f.location },
              select: { itemId: true },
            })
          ).map((s) => s.itemId)
        : null;
      const where: Prisma.InventoryItemWhereInput = {
        practiceId: ctx.practiceId,
        ...(f.inactive === "yes" ? {} : { active: true }),
        ...(f.category ? { category: f.category } : {}),
        ...(scopedIds ? { id: { in: scopedIds } } : {}),
        AND: f.q
          .split(/\s+/)
          .filter(Boolean)
          .map((word) => ({
            OR: ["sku", "name", "manufacturer", "model", "variant"].map((field) => ({
              [field]: { contains: word, mode: "insensitive" },
            })),
          })),
      };
      const items = await tx.inventoryItem.findMany({
          where,
          orderBy: [{ name: "asc" }, { id: "asc" }],
          skip: (f.page - 1) * 20,
          take: 20,
        }),
        count = await tx.inventoryItem.count({ where });
      const stocks = await tx.inventoryStock.findMany({
          where: {
            practiceId: ctx.practiceId,
            itemId: { in: items.map((i) => i.id) },
            ...(f.location ? { locationId: f.location } : {}),
          },
        }),
        sums = await balances(
          tx,
          ctx,
          stocks.map((s) => s.id),
        );
      return {
        filters: f,
        manager: can(ctx, "inventoryManage"),
        locations,
        count,
        pageSize: 20,
        items: items.map((i) => {
          const positions = stocks.filter((s) => s.itemId === i.id),
            known = positions.filter((s) => sums.has(s.id)),
            quantity = known.reduce((n, s) => n + sums.get(s.id)!.quantity, 0);
          if (!Number.isSafeInteger(quantity))
            throw new Error("Stock total exceeds safe precision.");
          return {
            ...serialItem(i),
            locationCount: positions.length,
            unknownCount: positions.length - known.length,
            quantity: known.length ? quantity : null,
            reserved: known.reduce((n, s) => n + sums.get(s.id)!.reserved, 0),
            available: known.length
              ? known.reduce((n, s) => n + sums.get(s.id)!.available, 0)
              : null,
          };
        }),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export async function inventoryDetail(ctx: Context, id: string, input: unknown = {}) {
  await authorize(ctx, "inventoryRead");
  const f = inventoryFilters.parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await assertWorkStaff(tx, ctx);
      const item = await tx.inventoryItem.findFirst({ where: { practiceId: ctx.practiceId, id } });
      if (!item) throw new Error("Inventory item unavailable.");
      const locations = await tx.location.findMany({
          where: { practiceId: ctx.practiceId },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
        allStocks = await tx.inventoryStock.findMany({
          where: { practiceId: ctx.practiceId, itemId: id },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        }),
        sums = await balances(
          tx,
          ctx,
          allStocks.map((s) => s.id),
        );
      const returnOps = await tx.inventoryOperation.findMany({
        where: { practiceId: ctx.practiceId, itemId: id, kind: { in: ["RETURN", "REVERSAL"] } },
        select: { id: true, kind: true, stockId: true, quantity: true, reversalOfId: true },
      });
      const purchasing = await stockPurchasingQuantities(
        tx,
        ctx,
        allStocks.map((s) => s.id),
      );
      const movementWhere = { practiceId: ctx.practiceId, itemId: id },
        movementCount = await tx.inventoryMovement.count({ where: movementWhere }),
        movements = await tx.inventoryMovement.findMany({
          where: movementWhere,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (f.movementPage - 1) * 20,
          take: 20,
        });
      const eventCount = await tx.inventoryEvent.count({ where: movementWhere }),
        events = await tx.inventoryEvent.findMany({
          where: movementWhere,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (f.historyPage - 1) * 20,
          take: 20,
        });
      const labels: Record<string, string> = {
        sku: "SKU",
        name: "Item name",
        category: "Category",
        stockUnit: "Stock unit",
        manufacturer: "Manufacturer",
        model: "Model",
        variant: "Variant",
        notes: "Catalog notes",
        active: "Active",
        locationId: "Location",
        version: "Revision",
        enabled: "Reorder guidance enabled",
        minimum: "Reorder minimum",
        target: "Reorder target",
      };
      const describe = (key: string, value: unknown) =>
        value === null || value === undefined
          ? "—"
          : key === "locationId"
            ? locations.find((l) => l.id === value)?.name || "Historical location"
            : typeof value === "boolean"
              ? value
                ? "Yes"
                : "No"
              : String(value);
      return {
        item: serialItem(item),
        manager: can(ctx, "inventoryManage"),
        timezone: ctx.timezone,
        today: todayKey(ctx.timezone),
        filters: f,
        locations,
        availableLocations: locations.filter((l) => !allStocks.some((s) => s.locationId === l.id)),
        stockCount: allStocks.length,
        movementCount,
        eventCount,
        unitLocked:
          movementCount > 0 ||
          !!(await tx.inventoryOrderLine.findFirst({
            where: { practiceId: ctx.practiceId, itemId: id },
          })),
        stocks: allStocks.slice((f.stockPage - 1) * 20, f.stockPage * 20).map((s) => ({
          ...s,
          createdAt: s.createdAt.toISOString(),
          updatedAt: s.updatedAt.toISOString(),
          quantity: sums.get(s.id)?.quantity ?? null,
          reserved: sums.get(s.id)?.reserved ?? 0,
          available: sums.get(s.id)?.available ?? null,
          movementCount: sums.get(s.id)?.count || 0,
          purchasing: purchasing.get(s.id) || { ordered: 0, received: 0, outstanding: 0 },
          returned: returnOps
            .filter(
              (o) =>
                o.kind === "RETURN" &&
                o.stockId === s.id &&
                !returnOps.some((r) => r.reversalOfId === o.id),
            )
            .reduce((n, o) => n - o.quantity, 0),
        })),
        movements: movements.map((m) => {
          const snapshot = m.itemSnapshot as {
            sku: string;
            name: string;
            stockUnit: string;
            locationName: string;
          };
          return {
            id: m.id,
            kind: m.kind,
            quantity: m.quantity,
            stockUnit: m.stockUnit,
            sku: snapshot.sku,
            name: snapshot.name,
            locationName: snapshot.locationName,
            effectiveOn: m.effectiveOn.toISOString().slice(0, 10),
            reason: m.reason,
            actorName: m.actorName,
            createdAt: m.createdAt.toISOString(),
          };
        }),
        events: events.map((e) => {
          const snapshot = e.snapshot as {
            before: Record<string, unknown> | null;
            after: Record<string, unknown>;
          };
          return {
            id: e.id,
            kind: e.kind,
            actorName: e.actorName,
            createdAt: e.createdAt.toISOString(),
            reason: e.reason,
            changes: Object.entries(labels)
              .filter(
                ([k]) =>
                  k in snapshot.after &&
                  JSON.stringify(snapshot.before?.[k]) !== JSON.stringify(snapshot.after[k]),
              )
              .map(([k, label]) => ({
                label,
                before: describe(k, snapshot.before?.[k]),
                after: describe(k, snapshot.after[k]),
              })),
          };
        }),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type InventoryWorkspace = Awaited<ReturnType<typeof inventoryWorkspace>>;
export type InventoryDetail = Awaited<ReturnType<typeof inventoryDetail>>;
