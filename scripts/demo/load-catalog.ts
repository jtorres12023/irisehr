import { ownershipExpectations } from "../../src/lib/demo/ownership";
import { Prisma } from "@prisma/client";
import { makeClient } from "../../src/lib/client";
import type { Tx } from "../../src/lib/db";
import type { Context } from "../../src/lib/auth";
import { saveInventoryTx } from "../../src/lib/inventory/service";
import { savePurchasingTx, orderSource } from "../../src/lib/inventory/purchasing-service";
import {
  postStockOperation,
  stockOperationSource,
} from "../../src/lib/inventory/operations-service";
import {
  saveInventoryReportingTx,
  inventoryReportSource,
} from "../../src/lib/inventory/reporting-service";
import { moneyInput } from "../../src/lib/billing/contract";
import { todayKey } from "../../src/lib/format";
import { shiftDay } from "../../src/lib/scheduling/calendar";
import { stableUuid, importer } from "../../src/lib/demo/foundation";
import { digest } from "../../src/lib/demo/manifest";
import {
  catalogItem,
  catalogPlan,
  type Catalog,
  type CatalogPlan,
} from "../../src/lib/demo/catalog";
import {
  assertE2EEnvironment,
  localPair,
  targetEnvironment,
  marker,
  type Env,
} from "../../src/lib/demo/environment";
import type { FoundationBundle } from "../../src/lib/demo/foundation-plan";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const tables = [
  "InventoryItem",
  "InventoryStock",
  "InventoryMovement",
  "InventoryEvent",
  "InventorySupplier",
  "InventoryOrder",
  "InventoryOrderLine",
  "InventoryReceipt",
  "InventoryReceiptLine",
  "PurchasingEvent",
  "InventoryOperation",
  "InventoryPolicy",
  "InventoryLot",
  "InventoryLotMovement",
  "BillingService",
  "BillingFeeSchedule",
  "BillingFeeRate",
  "BillingCatalogRevision",
  "AuditEvent",
] as const;
const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
async function guard(tx: Tx) {
  const [d] = await tx.$queryRaw<
    { name: string; marker: string }[]
  >`SELECT current_database() AS name,shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()`;
  if (
    d.name === "iris_test" &&
    process.env.IRIS_RUN_CONTEXT === "test" &&
    process.env.NODE_ENV === "test"
  )
    return;
  if (d.name === "iris_e2e" && d.marker === marker("e2e")) {
    assertE2EEnvironment(process.env);
    return;
  }
  if (d.name !== "iris_demo" || d.marker !== marker("demo"))
    throw new Error("Catalog loading requires the marked isolated demo database.");
}
async function rowFingerprint(tx: Tx, table: string, id: string) {
  const rows = await tx.$queryRawUnsafe<{ fingerprint: string }[]>(
    `SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS fingerprint FROM public.${quote(table)} t WHERE id=$1`,
    id,
  );
  return rows[0]?.fingerprint;
}
export async function inspectCatalogTx(tx: Tx, c: Catalog, p: CatalogPlan) {
  await guard(tx);
  await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'");
  const base = await tx.demoDataset.findUnique({ where: { id: p.foundationDatasetId } });
  const blockers: string[] = [];
  if (
    !base ||
    base.manifestFingerprint !== p.foundationFingerprint ||
    base.environmentFingerprint !== p.environmentFingerprint
  )
    blockers.push("The exact prepared foundation contract is missing or differs.");
  for (const [table, id] of [
    ["Practice", p.practiceId],
    ...p.locations.map((id) => ["Location", id]),
  ]) {
    const claim = await tx.demoOwnedRecord.findUnique({
      where: { tableName_recordId: { tableName: table, recordId: id } },
    });
    if (
      !claim ||
      claim.datasetId !== p.foundationDatasetId ||
      (await rowFingerprint(tx, table, id)) !== claim.seedFingerprint
    )
      blockers.push("A required practice/location is missing, edited or unowned.");
  }
  const dataset = await tx.demoDataset.findUnique({ where: { id: p.datasetId } });
  if (
    dataset &&
    (dataset.manifestFingerprint !== p.manifestFingerprint ||
      dataset.environmentFingerprint !== p.environmentFingerprint)
  )
    blockers.push("Catalog contract differs from its immutable prepared version.");
  const claims = await tx.demoOwnedRecord.findMany({
    where: { datasetId: p.datasetId },
    orderBy: [{ tableName: "asc" }, { recordId: "asc" }],
  });
  const expected = ownershipExpectations(claims, await tx.demoRecordAdvance.findMany());
  const records = [];
  for (const r of claims) {
    if (![...tables, "User", "Membership"].includes(r.tableName as (typeof tables)[number]))
      throw new Error("Unsupported catalog ownership table.");
    const current = await rowFingerprint(tx, r.tableName, r.recordId);
    records.push({
      table: r.tableName,
      id: r.recordId,
      status: !current
        ? "MISSING_PRESERVE"
        : current === expected.get(r.id)
          ? expected.get(r.id) === r.seedFingerprint
            ? "OWNED_UNCHANGED"
            : "OWNED_ADVANCED"
          : "CHANGED_PRESERVE",
    });
  }
  if (records.some((r) => !["OWNED_UNCHANGED", "OWNED_ADVANCED"].includes(r.status)))
    blockers.push("An owned catalog/workflow row is changed or missing; preserve it.");
  if (dataset && !claims.length)
    blockers.push("Incomplete catalog registry; no automatic adoption or repair.");
  if (!dataset) {
    if (
      (await tx.inventoryItem.count({
        where: { practiceId: p.practiceId, sku: { in: c.items.map((i) => i.sku) } },
      })) ||
      (await tx.billingService.count({
        where: { practiceId: p.practiceId, code: { in: c.items.map((i) => i.sku) } },
      })) ||
      (await tx.billingFeeSchedule.count({
        where: { practiceId: p.practiceId, name: "Demo optical retail · USD" },
      })) ||
      (await tx.user.count({ where: { OR: [{ id: p.systemUserId }, { email: p.systemEmail }] } }))
    )
      blockers.push(
        "Unclaimed catalog codes, retail schedule or importer identity conflict with this load.",
      );
  }
  return {
    phase: "16.1C",
    database: p.target.database,
    datasetId: p.datasetId,
    foundationDatasetId: p.foundationDatasetId,
    anchorOn: p.anchorOn,
    catalogFingerprint: p.manifestFingerprint,
    blocked: blockers.length > 0,
    blockers,
    alreadyLoaded: !!dataset,
    planned: {
      items: p.items,
      stocks: p.stocks,
      zeroOpenings: p.stocks,
      contactVariants: p.contactVariants,
      frameVariants: p.frameVariants,
      supplyVariants: p.supplyVariants,
      retailRates: p.retailRates,
      frameModels: new Set(
        c.items.filter((i) => i.category === "FRAMES").map((i) => i.manufacturer + ":" + i.model),
      ).size,
    },
    records,
    willDelete: false,
    willOverwrite: false,
    externalDelivery: false,
  };
}
export async function applyCatalogTx(tx: Tx, c: Catalog, p: CatalogPlan) {
  await guard(tx);
  await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('iris-demo-foundation'))`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${p.practiceId + ":inventory"}))`;
  const preview = await inspectCatalogTx(tx, c, p);
  if (preview.blocked) throw new Error(preview.blockers.join(" "));
  if (preview.alreadyLoaded) return { ...preview, created: 0, claimsCreated: 0 };
  if (p.anchorOn > todayKey("America/Boise"))
    throw new Error("Inventory baseline and receipts cannot be future-dated.");
  await tx.demoDataset.create({
    data: {
      id: p.datasetId,
      packId: p.packId,
      packVersion: p.packVersion,
      snapshotId: p.snapshotId,
      mode: p.mode,
      anchorOn: new Date(p.anchorOn),
      timezone: "America/Boise",
      manifestFingerprint: p.manifestFingerprint,
      environmentFingerprint: p.environmentFingerprint,
      manifest: json({
        catalog: c,
        foundationDatasetId: p.foundationDatasetId,
        workflowVersion: 1,
      }),
    },
  });
  await tx.user.create({
    data: {
      id: p.systemUserId,
      name: importer,
      email: p.systemEmail,
      passwordHash: "non-interactive-demo-importer-no-password",
      active: true,
    },
  });
  await tx.membership.create({
    data: {
      id: "member-" + digest(p.datasetId).slice(0, 28),
      practiceId: p.practiceId,
      userId: p.systemUserId,
      roles: ["ADMIN"],
    },
  });
  const practice = await tx.practice.findUniqueOrThrow({ where: { id: p.practiceId } });
  const ctx: Context = {
    userId: p.systemUserId,
    name: importer,
    email: p.systemEmail,
    practiceId: p.practiceId,
    practiceName: practice.name,
    address: practice.address,
    timezone: practice.timezone,
    roles: ["ADMIN"],
  };
  await tx.$executeRaw`SELECT set_config('app.tenant_id',${p.practiceId},true)`;
  const key = (s: string) => stableUuid(p.datasetId + ":" + s),
    reason =
      "Fictional optical practice pack import; quantities and USD costs/prices are demo assumptions.";
  const common = (s: string) => ({ operationKey: key(s), reason });
  const initial = shiftDay(p.anchorOn, -30),
    receivedOn = shiftDay(p.anchorOn, -7);
  const stocks: Array<{
    item: Catalog["items"][number];
    itemId: string;
    stockId: string;
    locationId: string;
    quantity: number;
    group: string;
  }> = [];
  const itemRefs = new Map<string, Catalog["items"][number]>();
  const fee = await tx.billingFeeSchedule.create({
    data: { practiceId: p.practiceId, name: "Demo optical retail · USD" },
  });
  for (const [index, i] of c.items.entries()) {
    const item = await saveInventoryTx(tx, ctx, {
      ...common("item:" + i.key),
      kind: "ITEM",
      version: 0,
      item: catalogItem(c, i),
    });
    itemRefs.set(item.id, i);
    if (i.retailMinor !== null) {
      const service = await tx.billingService.create({
        data: { practiceId: p.practiceId, code: i.sku, name: catalogItem(c, i).name },
      });
      await tx.billingFeeRate.create({
        data: {
          practiceId: p.practiceId,
          serviceId: service.id,
          scheduleId: fee.id,
          effectiveFrom: initial,
          amountMinor: i.retailMinor,
          revision: 1,
          actorId: ctx.userId,
          actorName: ctx.name,
        },
      });
      await tx.billingCatalogRevision.create({
        data: {
          practiceId: p.practiceId,
          entityId: service.id,
          before: {},
          after: json({
            ...service,
            demoInventorySku: i.sku,
            priceAssumption: "FICTIONAL_USD",
            unit: catalogItem(c, i).stockUnit,
          }),
          actorId: ctx.userId,
          actorName: ctx.name,
        },
      });
    }
    for (const [locIndex, locationId] of p.locations.entries()) {
      const stock = await saveInventoryTx(tx, ctx, {
        ...common(`stock:${i.key}:${locIndex}`),
        kind: "LOCATION",
        itemId: item.id,
        itemVersion: 1,
        locationId,
      });
      await saveInventoryTx(
        tx,
        ctx,
        {
          ...common(`opening:${i.key}:${locIndex}`),
          kind: "OPENING",
          itemId: item.id,
          itemVersion: 1,
          stockId: stock.id,
          stockVersion: 1,
          quantity: "0",
          effectiveOn: initial,
          reviewed: true,
        },
        new Date(),
      );
      stocks.push({
        item: i,
        itemId: item.id,
        stockId: stock.id,
        locationId,
        quantity:
          index === 0 && locIndex === 0
            ? 0
            : i.category === "FRAMES"
              ? 2 + (index % 2)
              : i.parameters.purpose === "TRIAL"
                ? 3
                : 4 + (index % 5),
        group:
          i.category === "FRAMES"
            ? "FR"
            : i.category === "SUPPLIES"
              ? "SU"
              : i.parameters.purpose === "TRIAL"
                ? "TR"
                : "CL",
      });
    }
  }
  const suppliers = new Map<string, string>();
  for (const [group, name] of [
    ["CL", "Canyon Contact Supply"],
    ["TR", "Valley Trial Lens Support"],
    ["FR", "Summit Frame Distribution"],
    ["SU", "Alder Practice Supplies"],
  ]) {
    const supplier = await savePurchasingTx(tx, ctx, {
      ...common("supplier:" + group),
      kind: "SUPPLIER",
      version: 0,
      code: "MV-" + group,
      name,
      contact: "Demo purchasing desk",
      email: group.toLowerCase() + "@suppliers.iris.test",
      phone: "(208) 555-0195",
      address: "",
      notes:
        "Fictional supplier; no account, affiliation, electronic order or delivery connection.",
      active: true,
    });
    suppliers.set(group, supplier.id);
  }
  let orderIndex = 0;
  const receipts: string[] = [];
  async function order(batch: typeof stocks, tag: string, receive: boolean, closeState?: "CANCEL") {
    const lines = batch.map((s, n) => ({
      key: key("line:" + tag + ":" + n),
      stockId: s.stockId,
      quantity: String(Math.max(1, s.quantity) + (tag === "CL-1" && n === 0 ? 4 : 0)),
      unitCost: moneyInput(s.item.costMinor),
    }));
    const saved = await savePurchasingTx(tx, ctx, {
      ...common("order:" + tag),
      kind: "ORDER",
      version: 0,
      reference: "MV-PO-" + tag,
      supplierId: suppliers.get(batch[0].group)!,
      locationId: batch[0].locationId,
      lines,
    });
    if (tag === "DRAFT") return;
    let s = await orderSource(tx, ctx, saved.id);
    await savePurchasingTx(tx, ctx, {
      ...common("issue:" + tag),
      kind: "ORDER_STATE",
      version: s.order.version,
      orderId: saved.id,
      action: closeState || "ISSUE",
      sourceFingerprint: s.fingerprint,
      reviewed: true,
      remainderAcknowledged: false,
    });
    if (!receive || closeState) return;
    s = await orderSource(tx, ctx, saved.id);
    const received = batch.flatMap((stock, n) =>
      stock.quantity > 0
        ? [
            {
              orderLineId: lines[n].key,
              quantity: String(stock.quantity),
              unitCost: moneyInput(stock.item.costMinor),
            },
          ]
        : [],
    );
    if (received.length) {
      const receipt = await savePurchasingTx(
        tx,
        ctx,
        {
          ...common("receive:" + tag),
          kind: "RECEIVE",
          version: s.order.version,
          orderId: saved.id,
          reference: "MV-RCV-" + tag,
          receivedOn,
          sourceFingerprint: s.fingerprint,
          reviewed: true,
          costChangesAcknowledged: false,
          lines: received,
        },
        new Date(),
      );
      receipts.push(receipt.id);
    }
    orderIndex++;
  }
  // Every PO has one delivery location; stock-unit quantities are never converted to individual lenses.
  for (const group of ["CL", "TR", "FR", "SU"])
    for (const [locIndex, location] of p.locations.entries()) {
      const list = stocks.filter((s) => s.group === group && s.locationId === location);
      for (let n = 0; n < list.length; n += 50)
        await order(list.slice(n, n + 50), `${group}-${locIndex + 1}-${n / 50 + 1}`, true);
    }
  await order([stocks[0]], "PENDING", false);
  await order([stocks[2]], "DRAFT", false);
  await order([stocks.at(-1)!], "CANCELLED", false, "CANCEL");
  async function operation(
    stock: (typeof stocks)[number],
    kind: string,
    extra: Record<string, unknown>,
  ) {
    const s = await stockOperationSource(tx, ctx, stock.itemId);
    return postStockOperation(
      tx,
      ctx,
      {
        ...common("operation:" + kind),
        kind,
        itemId: stock.itemId,
        stockId: stock.stockId,
        date: s.date,
        sourceFingerprint: s.fingerprint,
        reviewed: true,
        reference: "MV-" + kind + "-001",
        lotId: "",
        ...extra,
      },
      new Date(),
    );
  }
  const transfer = stocks.find(
    (s) => s.item.key === c.items[1].key && s.locationId === p.locations[0],
  )!;
  await operation(transfer, "TRANSFER", {
    destinationId: stocks.find(
      (s) => s.itemId === transfer.itemId && s.locationId === p.locations[1],
    )!.stockId,
    quantity: "1",
  });
  const frame = stocks.find((s) => s.group === "FR")!;
  await operation(frame, "COUNT", { observed: String(frame.quantity - 1) });
  const damage = stocks.find((s) => s.group === "FR" && s.itemId !== frame.itemId)!;
  await operation(damage, "DAMAGE", { quantity: "1" });
  const returned = stocks.at(-1)!,
    returnLine = await tx.inventoryReceiptLine.findFirstOrThrow({
      where: {
        practiceId: p.practiceId,
        orderLineId: {
          in: (
            await tx.inventoryOrderLine.findMany({
              where: { practiceId: p.practiceId, stockId: returned.stockId },
            })
          ).map((l) => l.id),
        },
      },
    });
  await operation(returned, "RETURN", { receiptLineId: returnLine.id, quantity: "1" });
  for (const stock of stocks.filter((s) => s.locationId === p.locations[0]).slice(0, 16)) {
    const source = await inventoryReportSource(tx, ctx);
    await saveInventoryReportingTx(tx, ctx, {
      ...common("policy:" + stock.item.key),
      kind: "POLICY",
      stockId: stock.stockId,
      version: 0,
      enabled: true,
      minimum: "4",
      target: "12",
      reviewed: true,
      sourceFingerprint: source.fingerprint,
    });
  }
  for (const [n, model] of ["MyDay daily disposable", "Biofinity"].entries()) {
    const stock = stocks.find(
      (s) =>
        s.item.model === model &&
        s.item.parameters.purpose === "RETAIL" &&
        s.locationId === p.locations[0],
    )!;
    let source = await inventoryReportSource(tx, ctx);
    const lot = await saveInventoryReportingTx(tx, ctx, {
      ...common("lot:" + n),
      kind: "LOT",
      itemId: stock.itemId,
      code: `DEMO-INTERNAL-${n + 1}`,
      expiresOn: shiftDay(p.anchorOn, n === 0 ? 14 : 365),
      sourceFingerprint: source.fingerprint,
      reviewed: true,
    });
    for (const locationId of p.locations) {
      source = await inventoryReportSource(tx, ctx);
      await saveInventoryReportingTx(tx, ctx, {
        ...common(`allocate:${n}:${locationId}`),
        kind: "ALLOCATE",
        stockId: stocks.find((s) => s.itemId === stock.itemId && s.locationId === locationId)!
          .stockId,
        lotId: lot.id,
        direction: "ASSIGN",
        quantity: "1",
        sourceFingerprint: source.fingerprint,
        reviewed: true,
      });
    }
  }
  await tx.auditEvent.create({
    data: {
      practiceId: p.practiceId,
      actorId: ctx.userId,
      actorName: ctx.name,
      action: "DEMO_OPTICAL_CATALOG_IMPORTED",
      entityType: "DemoDataset",
      entityId: p.datasetId,
      detail: json({
        catalogFingerprint: p.manifestFingerprint,
        fictionalPricing: true,
        items: c.items.length,
        sourceReferences: c.sources,
        externalDelivery: false,
      }),
    },
  });
  let claimsCreated = 0;
  for (const table of [...tables, "User", "Membership"]) {
    const scope =
      table === "User" ? `id=$1` : table === "Membership" ? `"userId"=$1` : `"practiceId"=$1`;
    const id = table === "User" || table === "Membership" ? p.systemUserId : p.practiceId;
    const rows = await tx.$queryRawUnsafe<{ id: string; itemId?: string; fingerprint: string }[]>(
      `SELECT t.id,to_jsonb(t)->>'itemId' AS "itemId",encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS fingerprint FROM public.${quote(table)} t WHERE ${scope} AND xmin=pg_current_xact_id()::xid`,
      id,
    );
    for (const row of rows) {
      const product = itemRefs.get(table === "InventoryItem" ? row.id : row.itemId || "");
      await tx.demoOwnedRecord.create({
        data: {
          datasetId: p.datasetId,
          tableName: table,
          recordId: row.id,
          recordKey: { id: row.id },
          scenarioKey: "optical-catalog",
          seedFingerprint: row.fingerprint,
          sourceReferences: json([
            {
              kind: "DEMO_SERVICE_WORKFLOW",
              phase: "16.1C",
              catalogFingerprint: p.manifestFingerprint,
              ...(product
                ? {
                    sku: product.sku,
                    parameters: product.parameters,
                    sources: product.sourceIds.map((id) => c.sources.find((s) => s.id === id)),
                  }
                : {}),
            },
          ]),
        },
      });
      claimsCreated++;
    }
  }
  if (
    (await tx.inventoryItem.count({
      where: { practiceId: p.practiceId, id: { in: [...itemRefs.keys()] } },
    })) !== c.items.length
  )
    throw new Error("Catalog import did not reconcile.");
  return {
    ...preview,
    created: claimsCreated,
    claimsCreated,
    orders: orderIndex,
    receiptCount: receipts.length,
  };
}
export async function runCatalog(base: Env, c: Catalog, b: FoundationBundle, apply = false) {
  const p = catalogPlan(c, b),
    { owner } = localPair(targetEnvironment(base, "demo")),
    client = makeClient(owner.toString());
  try {
    return await client.$transaction(
      async (tx) => (apply ? applyCatalogTx(tx, c, p) : inspectCatalogTx(tx, c, p)),
      {
        timeout: 120000,
        maxWait: 10000,
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      },
    );
  } finally {
    await client.$disconnect();
  }
}
