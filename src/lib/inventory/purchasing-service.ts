import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { authorize, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";
import { todayKey } from "../format";
import { parseQuantity } from "./contract";
import { parseMoney, MAX_MONEY_MINOR, moneyInput } from "../billing/contract";
import { purchasingInput, draftLine } from "./purchasing-contract";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
function total(lines: { quantity: number; unitCostMinor: number }[]) {
  const value = lines.reduce((n, l) => n + BigInt(l.quantity) * BigInt(l.unitCostMinor), 0n);
  if (value > BigInt(MAX_MONEY_MINOR))
    throw new Error("Order or receipt exceeds the supported USD total limit.");
  return Number(value);
}
const page = (s?: string) => Math.min(100000, Math.max(1, Number(s) || 1)) | 0;
export async function orderSource(tx: Tx, ctx: Context, id: string) {
  const order = await tx.inventoryOrder.findFirst({ where: { practiceId: ctx.practiceId, id } });
  if (!order) throw new Error("Purchase order unavailable.");
  const supplier = await tx.inventorySupplier.findFirstOrThrow({
      where: { practiceId: ctx.practiceId, id: order.supplierId },
    }),
    location = await tx.location.findFirstOrThrow({
      where: { practiceId: ctx.practiceId, id: order.locationId },
    }),
    draft = draftLine.array().parse(order.draft),
    lines = await tx.inventoryOrderLine.findMany({
      where: { practiceId: ctx.practiceId, orderId: id },
      orderBy: { id: "asc" },
    });
  const ids = order.state === "DRAFT" ? draft.map((l) => l.stockId) : lines.map((l) => l.stockId),
    stocks = await tx.inventoryStock.findMany({
      where: { practiceId: ctx.practiceId, id: { in: ids } },
      orderBy: { id: "asc" },
    }),
    items = await tx.inventoryItem.findMany({
      where: { practiceId: ctx.practiceId, id: { in: stocks.map((s) => s.itemId) } },
      orderBy: { id: "asc" },
    });
  const received = await tx.inventoryReceiptLine.groupBy({
      by: ["orderLineId"],
      where: { practiceId: ctx.practiceId, orderLineId: { in: lines.map((l) => l.id) } },
      _sum: { quantity: true },
    }),
    openings = await tx.inventoryMovement.findMany({
      where: { practiceId: ctx.practiceId, stockId: { in: ids }, kind: "OPENING" },
      select: { stockId: true, id: true, effectiveOn: true },
      orderBy: { id: "asc" },
    });
  const s = {
    order,
    supplier,
    location,
    draft,
    lines,
    stocks,
    items,
    received,
    openings,
    timezone: ctx.timezone,
  };
  return { ...s, fingerprint: hash(s) };
}
async function validateDraft(
  tx: Tx,
  ctx: Context,
  supplierId: string,
  locationId: string,
  lines: Prisma.JsonValue | unknown,
) {
  const list = draftLine.array().min(1).max(50).parse(lines);
  if (
    new Set(list.map((l) => l.stockId)).size !== list.length ||
    new Set(list.map((l) => l.key)).size !== list.length
  )
    throw new Error("Use each stock item once per order, with a distinct line identity.");
  const supplier = await tx.inventorySupplier.findFirst({
      where: { practiceId: ctx.practiceId, id: supplierId, active: true },
    }),
    location = await tx.location.findFirst({
      where: { practiceId: ctx.practiceId, id: locationId },
    });
  if (!supplier || !location) throw new Error("Choose an active supplier and a practice location.");
  const stocks = await tx.inventoryStock.findMany({
      where: { practiceId: ctx.practiceId, id: { in: list.map((l) => l.stockId) }, locationId },
    }),
    items = await tx.inventoryItem.findMany({
      where: { practiceId: ctx.practiceId, id: { in: stocks.map((s) => s.itemId) }, active: true },
    });
  if (stocks.length !== list.length || items.length !== list.length)
    throw new Error("Choose active items tracked at the order location.");
  const resolved = list.map((l) => {
    const stock = stocks.find((s) => s.id === l.stockId)!,
      item = items.find((i) => i.id === stock.itemId)!;
    return {
      ...l,
      quantity: parseQuantity(l.quantity),
      unitCostMinor: parseMoney(l.unitCost),
      item,
      stock,
    };
  });
  total(resolved);
  return { resolved, supplier, location };
}
export async function savePurchasing(ctx: Context, input: unknown) {
  await authorize(ctx, "inventoryManage");
  return inPractice(ctx.practiceId, (tx) => savePurchasingTx(tx, ctx, input));
}
export async function savePurchasingTx(tx: Tx, ctx: Context, input: unknown, recordedAt?: Date) {
  await authorize(ctx, "inventoryManage");
  const d = purchasingInput.parse(input),
    fingerprint = hash(d);

  await assertWorkStaff(tx, ctx);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":inventory"}))`;
  const retry = await tx.purchasingEvent.findUnique({
    where: {
      practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: d.operationKey },
    },
  });
  if (retry) {
    if (retry.fingerprint !== fingerprint)
      throw new Error("This request key was used for different purchasing details.");
    const after = (retry.snapshot as { after: { version: number } }).after;
    return { id: retry.entityId, orderId: retry.orderId, version: after.version };
  }
  let before: unknown = null,
    after: { id: string; version: number },
    entityId: string,
    orderId: string | null = null,
    extra: unknown = null;
  if (d.kind === "SUPPLIER") {
    const old = d.id
      ? await tx.inventorySupplier.findFirst({ where: { practiceId: ctx.practiceId, id: d.id } })
      : null;
    if (d.id ? !old || old.version !== d.version : d.version !== 0)
      throw new Error("Supplier changed. Reload before saving; your draft is kept.");
    if (
      await tx.inventorySupplier.findFirst({
        where: { practiceId: ctx.practiceId, code: d.code, id: { not: d.id || "" } },
      })
    )
      throw new Error("This supplier code is already reserved, including inactive suppliers.");
    const data = {
      code: d.code,
      name: d.name,
      contact: d.contact,
      email: d.email,
      phone: d.phone,
      address: d.address,
      notes: d.notes,
      active: d.active,
      version: d.version + 1,
      actorName: ctx.name,
    };
    before = old;
    after = old
      ? await tx.inventorySupplier.update({ where: { id: old.id }, data })
      : await tx.inventorySupplier.create({ data: { practiceId: ctx.practiceId, ...data } });
    entityId = after.id;
  } else if (d.kind === "ORDER") {
    const old = d.id
      ? await tx.inventoryOrder.findFirst({ where: { practiceId: ctx.practiceId, id: d.id } })
      : null;
    if (d.id ? !old || old.version !== d.version : d.version !== 0)
      throw new Error("Purchase order changed. Reload before saving; your draft is kept.");
    if (old && old.state !== "DRAFT")
      throw new Error(
        "Issued order terms cannot be edited. Cancel an unreceived order or close its remainder.",
      );
    await validateDraft(tx, ctx, d.supplierId, d.locationId, d.lines);
    if (
      await tx.inventoryOrder.findFirst({
        where: { practiceId: ctx.practiceId, reference: d.reference, id: { not: d.id || "" } },
      })
    )
      throw new Error("This purchase order reference is already reserved.");
    const data = {
      reference: d.reference,
      supplierId: d.supplierId,
      locationId: d.locationId,
      draft: json(d.lines),
      version: d.version + 1,
      actorName: ctx.name,
    };
    before = old;
    after = old
      ? await tx.inventoryOrder.update({ where: { id: old.id }, data })
      : await tx.inventoryOrder.create({ data: { practiceId: ctx.practiceId, ...data } });
    entityId = after.id;
    orderId = entityId;
  } else {
    const s = await orderSource(tx, ctx, d.orderId),
      o = s.order;
    orderId = o.id;
    if (o.version !== d.version)
      throw new Error("Purchase order changed. Refresh and review again; your draft is kept.");
    if (s.fingerprint !== d.sourceFingerprint)
      throw new Error("Supplier, stock or catalog changed. Reload and review the current source.");
    before = o;
    const received = new Map(s.received.map((r) => [r.orderLineId, r._sum.quantity || 0]));
    if (d.kind === "ORDER_STATE") {
      let state: string;
      if (d.action === "ISSUE") {
        if (o.state !== "DRAFT") throw new Error("Only a draft order can be activated.");
        const valid = await validateDraft(tx, ctx, o.supplierId, o.locationId, o.draft);
        for (const l of valid.resolved)
          await tx.inventoryOrderLine.create({
            data: {
              id: l.key,
              practiceId: ctx.practiceId,
              orderId: o.id,
              itemId: l.item.id,
              stockId: l.stock.id,
              quantity: l.quantity,
              unitCostMinor: l.unitCostMinor,
              itemSnapshot: json({ ...l.item, locationName: s.location.name }),
            },
          });
        const issuedSnapshot = json({
          supplier: valid.supplier,
          location: valid.location,
          lines: valid.resolved.map((l) => ({
            id: l.key,
            stockId: l.stock.id,
            itemId: l.item.id,
            sku: l.item.sku,
            name: l.item.name,
            stockUnit: l.item.stockUnit,
            quantity: l.quantity,
            unitCostMinor: l.unitCostMinor,
          })),
          currency: "USD",
          totalMinor: total(valid.resolved),
          actorName: ctx.name,
          issuedAt: new Date().toISOString(),
        });
        after = await tx.inventoryOrder.update({
          where: { id: o.id },
          data: { state: "OPEN", issuedSnapshot, version: o.version + 1, actorName: ctx.name },
        });
      } else {
        const count = [...received.values()].reduce((a, b) => a + b, 0);
        if (d.action === "CANCEL") {
          if (!["DRAFT", "OPEN"].includes(o.state) || count)
            throw new Error(
              "Only unreceived draft/open orders can be cancelled; close a partially received remainder instead.",
            );
          state = "CANCELLED";
        } else {
          if (
            o.state !== "OPEN" ||
            !count ||
            !s.lines.some((l) => (received.get(l.id) || 0) < l.quantity)
          )
            throw new Error("Only a partially received open order has a remainder to close.");
          if (!d.remainderAcknowledged)
            throw new Error("Acknowledge closing the unreceived remainder.");
          state = "CLOSED";
        }
        after = await tx.inventoryOrder.update({
          where: { id: o.id },
          data: { state, version: o.version + 1, actorName: ctx.name },
        });
      }
      entityId = o.id;
    } else {
      if (o.state !== "OPEN") throw new Error("Only an open order can receive stock.");
      if (!s.supplier.active)
        throw new Error("Reactivate the supplier before receiving its delivery.");
      if (d.receivedOn > todayKey(ctx.timezone))
        throw new Error("Delivery date cannot be in the future.");
      if (
        await tx.inventoryReceipt.findUnique({
          where: {
            practiceId_supplierId_reference: {
              practiceId: ctx.practiceId,
              supplierId: o.supplierId,
              reference: d.reference,
            },
          },
        })
      )
        throw new Error(
          "This supplier delivery reference is already recorded. Review the original receipt; use a distinct reference for each delivery.",
        );
      if (new Set(d.lines.map((l) => l.orderLineId)).size !== d.lines.length)
        throw new Error("Receive each order line once per delivery.");
      const lines = d.lines.map((l) => {
        const original = s.lines.find((x) => x.id === l.orderLineId);
        if (!original) throw new Error("Receipt line is outside this purchase order.");
        const quantity = parseQuantity(l.quantity),
          unitCostMinor = parseMoney(l.unitCost),
          stock = s.stocks.find((x) => x.id === original.stockId)!,
          item = s.items.find((x) => x.id === original.itemId)!;
        if (!item?.active) throw new Error("Reactivate the catalog item before receiving stock.");
        if (quantity > original.quantity - (received.get(original.id) || 0))
          throw new Error("Receipt quantity exceeds the outstanding order quantity.");
        if (!s.openings.some((x) => x.stockId === stock.id))
          throw new Error(
            "Record and review the opening balance at this stock location before receiving.",
          );
        if (
          d.receivedOn <
          s.openings
            .find((x) => x.stockId === stock.id)!
            .effectiveOn.toISOString()
            .slice(0, 10)
        )
          throw new Error(
            "Delivery date precedes this location opening balance. Review the original stock baseline before receiving.",
          );
        if (unitCostMinor !== original.unitCostMinor && !d.costChangesAcknowledged)
          throw new Error("Acknowledge actual unit costs that differ from the purchase order.");
        return { original, quantity, unitCostMinor, stock, item };
      });
      total(lines);
      const receipt = await tx.inventoryReceipt.create({
        data: {
          createdAt: recordedAt,
          practiceId: ctx.practiceId,
          orderId: o.id,
          supplierId: o.supplierId,
          reference: d.reference,
          receivedOn: new Date(d.receivedOn + "T00:00Z"),
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
          operationKey: d.operationKey,
        },
      });
      for (const l of lines) {
        const rl = await tx.inventoryReceiptLine.create({
          data: {
            practiceId: ctx.practiceId,
            receiptId: receipt.id,
            orderLineId: l.original.id,
            quantity: l.quantity,
            unitCostMinor: l.unitCostMinor,
          },
        });
        const movement = await tx.inventoryMovement.create({
          data: {
            practiceId: ctx.practiceId,
            itemId: l.item.id,
            locationId: o.locationId,
            stockId: l.stock.id,
            kind: "RECEIPT",
            quantity: l.quantity,
            stockUnit: l.item.stockUnit,
            itemSnapshot: json({ ...l.item, locationName: s.location.name }),
            effectiveOn: new Date(d.receivedOn + "T00:00Z"),
            reason: "Purchase receipt " + d.reference,
            actorId: ctx.userId,
            actorName: ctx.name,
            operationKey: d.operationKey + ":" + rl.id,
            receiptLineId: rl.id,
          },
        });
        const stock = await tx.inventoryStock.update({
          where: { id: l.stock.id },
          data: { version: l.stock.version + 1, actorName: ctx.name },
        });
        await tx.inventoryEvent.create({
          data: {
            practiceId: ctx.practiceId,
            itemId: l.item.id,
            entityId: stock.id,
            kind: "RECEIPT",
            snapshot: json({ before: l.stock, after: stock, movement }),
            reason: "Purchase receipt recorded",
            actorId: ctx.userId,
            actorName: ctx.name,
            operationKey: d.operationKey + ":" + rl.id,
            fingerprint,
          },
        });
      }
      const complete = s.lines.every(
        (l) =>
          (received.get(l.id) || 0) + (lines.find((x) => x.original.id === l.id)?.quantity || 0) ===
          l.quantity,
      );
      after = await tx.inventoryOrder.update({
        where: { id: o.id },
        data: {
          state: complete ? "RECEIVED" : "OPEN",
          version: o.version + 1,
          actorName: ctx.name,
        },
      });
      entityId = receipt.id;
      extra = {
        receipt,
        lines: lines.map((l) => ({
          orderLineId: l.original.id,
          quantity: l.quantity,
          unitCostMinor: l.unitCostMinor,
        })),
        totalMinor: total(lines),
      };
    }
  }
  await tx.purchasingEvent.create({
    data: {
      practiceId: ctx.practiceId,
      entityId,
      orderId,
      kind: d.kind,
      snapshot: json({ before, after, extra }),
      reason: d.reason,
      actorId: ctx.userId,
      actorName: ctx.name,
      operationKey: d.operationKey,
      fingerprint,
    },
  });
  await audit(tx, ctx, "PURCHASING_" + d.kind, "InventoryPurchasing", entityId, {
    version: after.version,
  });
  return { id: entityId, orderId, version: after.version };
}
export async function stockPurchasingQuantities(tx: Tx, ctx: Context, stockIds: string[]) {
  const lines = await tx.inventoryOrderLine.findMany({
      where: { practiceId: ctx.practiceId, stockId: { in: stockIds } },
    }),
    orders = await tx.inventoryOrder.findMany({
      where: { practiceId: ctx.practiceId, id: { in: lines.map((l) => l.orderId) } },
      select: { id: true, state: true },
    }),
    receipts = await tx.inventoryReceiptLine.groupBy({
      by: ["orderLineId"],
      where: { practiceId: ctx.practiceId, orderLineId: { in: lines.map((l) => l.id) } },
      _sum: { quantity: true },
    });
  return new Map(
    stockIds.map((id) => {
      const selected = lines.filter((l) => l.stockId === id),
        ordered = selected.reduce((n, l) => n + l.quantity, 0),
        received = selected.reduce(
          (n, l) => n + (receipts.find((r) => r.orderLineId === l.id)?._sum.quantity || 0),
          0,
        ),
        outstanding = selected
          .filter((l) => orders.find((o) => o.id === l.orderId)?.state === "OPEN")
          .reduce(
            (n, l) =>
              n + l.quantity - (receipts.find((r) => r.orderLineId === l.id)?._sum.quantity || 0),
            0,
          );
      if (![ordered, received, outstanding].every(Number.isSafeInteger))
        throw new Error("Order quantities exceed safe precision.");
      return [id, { ordered, received, outstanding }];
    }),
  );
}
export async function purchasingWorkspace(ctx: Context, q: Record<string, string> = {}) {
  await authorize(ctx, "inventoryManage");
  const supplierPage = page(q.supplierPage),
    orderPage = page(q.orderPage),
    receiptPage = page(q.receiptPage),
    historyPage = page(q.historyPage),
    search = (q.q || "").trim().slice(0, 100);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await assertWorkStaff(tx, ctx);
      const supplierWhere = {
        practiceId: ctx.practiceId,
        ...(q.inactive === "yes" ? {} : { active: true }),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" as const } },
                { code: { contains: search, mode: "insensitive" as const } },
              ],
            }
          : {}),
      };
      const suppliers = await tx.inventorySupplier.findMany({
          where: supplierWhere,
          orderBy: [{ name: "asc" }, { id: "asc" }],
          skip: (supplierPage - 1) * 20,
          take: 20,
        }),
        supplierCount = await tx.inventorySupplier.count({ where: supplierWhere }),
        supplierOptions = await tx.inventorySupplier.findMany({
          where: { practiceId: ctx.practiceId },
          select: { id: true, name: true, active: true },
          orderBy: { name: "asc" },
        }),
        locations = await tx.location.findMany({
          where: { practiceId: ctx.practiceId },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        });
      const orderWhere = {
        practiceId: ctx.practiceId,
        ...(q.state && ["DRAFT", "OPEN", "RECEIVED", "CANCELLED", "CLOSED"].includes(q.state)
          ? { state: q.state }
          : {}),
        ...(q.orderQ
          ? { reference: { contains: q.orderQ.slice(0, 100), mode: "insensitive" as const } }
          : {}),
      };
      const orders = await tx.inventoryOrder.findMany({
          where: orderWhere,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (orderPage - 1) * 20,
          take: 20,
        }),
        orderCount = await tx.inventoryOrder.count({ where: orderWhere });
      const selected = q.order ? await orderSource(tx, ctx, q.order) : null,
        stockOptions = await tx.inventoryStock.findMany({
          where: { practiceId: ctx.practiceId },
          orderBy: { id: "asc" },
        }),
        items = await tx.inventoryItem.findMany({
          where: { practiceId: ctx.practiceId },
          select: { id: true, sku: true, name: true, stockUnit: true, active: true },
        });
      const receiptWhere = { practiceId: ctx.practiceId, orderId: selected?.order.id || "" },
        receiptCount = selected ? await tx.inventoryReceipt.count({ where: receiptWhere }) : 0,
        receipts = selected
          ? await tx.inventoryReceipt.findMany({
              where: receiptWhere,
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              skip: (receiptPage - 1) * 20,
              take: 20,
            })
          : [],
        receiptLines = await tx.inventoryReceiptLine.findMany({
          where: { practiceId: ctx.practiceId, receiptId: { in: receipts.map((r) => r.id) } },
        });
      const historyId = q.supplier || selected?.order.id || "";
      if (q.supplier && !supplierOptions.some((s) => s.id === q.supplier))
        throw new Error("Supplier unavailable.");
      const eventWhere = {
          practiceId: ctx.practiceId,
          ...(q.supplier ? { entityId: q.supplier } : { orderId: historyId }),
        },
        historyCount = historyId ? await tx.purchasingEvent.count({ where: eventWhere }) : 0,
        history = historyId
          ? await tx.purchasingEvent.findMany({
              where: eventWhere,
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              skip: (historyPage - 1) * 20,
              take: 20,
            })
          : [];
      return {
        supplierPage,
        orderPage,
        receiptPage,
        historyPage,
        search,
        orderQ: q.orderQ || "",
        state: q.state || "",
        includeInactive: q.inactive === "yes",
        selectedSupplier: q.supplier || "",
        timezone: ctx.timezone,
        today: todayKey(ctx.timezone),
        suppliers: suppliers.map((s) => ({
          ...s,
          createdAt: s.createdAt.toISOString(),
          updatedAt: s.updatedAt.toISOString(),
        })),
        supplierCount,
        supplierOptions,
        locations,
        orders: orders.map((o) => ({
          id: o.id,
          reference: o.reference,
          state: o.state,
          supplierId: o.supplierId,
          locationId: o.locationId,
          version: o.version,
          actorName: o.actorName,
          updatedAt: o.updatedAt.toISOString(),
        })),
        orderCount,
        stockOptions: stockOptions.map((s) => {
          const i = items.find((i) => i.id === s.itemId)!;
          return {
            id: s.id,
            locationId: s.locationId,
            itemId: i.id,
            sku: i.sku,
            name: i.name,
            unit: i.stockUnit,
            active: i.active,
          };
        }),
        selected: selected
          ? {
              id: selected.order.id,
              reference: selected.order.reference,
              state: selected.order.state,
              version: selected.order.version,
              supplierId: selected.order.supplierId,
              locationId: selected.order.locationId,
              draft: selected.draft,
              sourceFingerprint: selected.fingerprint,
              supplierName: selected.supplier.name,
              locationName: selected.location.name,
              issuedSnapshot: selected.order.issuedSnapshot,
              issuedSummary: selected.order.issuedSnapshot
                ? (() => {
                    const snap = selected.order.issuedSnapshot as {
                      supplier: { name: string };
                      location: { name: string };
                      issuedAt: string;
                      totalMinor: number;
                    };
                    return {
                      supplierName: snap.supplier.name,
                      locationName: snap.location.name,
                      issuedAt: snap.issuedAt,
                      totalMinor: snap.totalMinor,
                    };
                  })()
                : null,
              lines: selected.lines.map((l) => {
                const snap = l.itemSnapshot as { sku: string; name: string; stockUnit: string };
                return {
                  id: l.id,
                  stockId: l.stockId,
                  itemId: l.itemId,
                  sku: snap.sku,
                  name: snap.name,
                  unit: snap.stockUnit,
                  ordered: l.quantity,
                  received:
                    selected.received.find((r) => r.orderLineId === l.id)?._sum.quantity || 0,
                  outstanding:
                    l.quantity -
                    (selected.received.find((r) => r.orderLineId === l.id)?._sum.quantity || 0),
                  unitCost: moneyInput(l.unitCostMinor),
                  unitCostMinor: l.unitCostMinor,
                  openingRecorded: selected.openings.some((o) => o.stockId === l.stockId),
                };
              }),
            }
          : null,
        receipts: receipts.map((r) => ({
          ...r,
          receivedOn: r.receivedOn.toISOString().slice(0, 10),
          createdAt: r.createdAt.toISOString(),
          lines: receiptLines
            .filter((l) => l.receiptId === r.id)
            .map((l) => {
              const ol = selected!.lines.find((x) => x.id === l.orderLineId)!,
                snap = ol.itemSnapshot as { sku: string; name: string; stockUnit: string };
              return {
                id: l.id,
                quantity: l.quantity,
                unitCostMinor: l.unitCostMinor,
                sku: snap.sku,
                name: snap.name,
                stockUnit: snap.stockUnit,
              };
            }),
          totalMinor: total(receiptLines.filter((l) => l.receiptId === r.id)),
        })),
        receiptCount,
        history: history.map((e) => ({
          id: e.id,
          kind: e.kind,
          reason: e.reason,
          actorName: e.actorName,
          createdAt: e.createdAt.toISOString(),
          snapshot: e.snapshot,
        })),
        historyCount,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type PurchasingWorkspace = Awaited<ReturnType<typeof purchasingWorkspace>>;
