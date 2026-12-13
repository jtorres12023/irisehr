import { valuationEvidence } from "../inventory/valuation-service";
import { createHash } from "node:crypto";
import { formatInTimeZone } from "date-fns-tz";
import type { Context } from "../auth";
import type { Tx } from "../db";
import { cents, type sourceInput } from "./contract";
import type { z } from "zod";
export const hash = (v: unknown) =>
  createHash("sha256")
    .update(
      JSON.stringify(v, (_key, value) => (typeof value === "bigint" ? value.toString() : value)),
    )
    .digest("hex");
export type Evidence = {
  sourceKind: string;
  sourceId: string;
  recordedAt: string;
  href: string;
  snapshot: Record<string, unknown>;
  fingerprint: string;
};
export type Effect = {
  sourceKind: string;
  sourceId: string;
  sourceClass: string;
  signedMinor: number;
  reversesId?: string;
};
export type Source = {
  sourceKind: string;
  sourceId: string;
  sourceDate: string;
  sourceFingerprint: string;
  evidence: Evidence[];
  effects: Effect[];
  issues: string[];
};
const entrySelect = {
  id: true,
  practiceId: true,
  patientId: true,
  operationId: true,
  invoiceId: true,
  lineId: true,
  kind: true,
  amountMinor: true,
  responsibility: true,
  method: true,
  remittancePostingId: true,
  reversesId: true,
  createdAt: true,
} as const;
export async function accountingSource(
  tx: Tx,
  ctx: Context,
  input: z.infer<typeof sourceInput>,
): Promise<Source> {
  const where = { practiceId: ctx.practiceId },
    evidence: Evidence[] = [],
    effects: Effect[] = [],
    issues: string[] = [];
  let createdAt: Date;
  function add(
    sourceKind: string,
    sourceId: string,
    when: Date,
    href: string,
    snapshot: Record<string, unknown>,
  ) {
    evidence.push({
      sourceKind,
      sourceId,
      recordedAt: when.toISOString(),
      href,
      snapshot,
      fingerprint: hash(snapshot),
    });
  }
  if (input.sourceKind === "BILLING_OPERATION") {
    const op = await tx.billingOperation.findFirst({
      where: { ...where, id: input.sourceId },
      select: { id: true, kind: true, patientId: true, createdAt: true, fingerprint: true },
    });
    if (!op) throw new Error("Source transaction is unavailable in this practice.");
    createdAt = op.createdAt;
    const entries = await tx.billingEntry.findMany({
      where: { ...where, operationId: op.id },
      select: entrySelect,
      orderBy: { id: "asc" },
      take: 101,
    });
    const allocations = await tx.billingAllocation.findMany({
      where: { ...where, operationId: op.id },
      select: {
        id: true,
        practiceId: true,
        patientId: true,
        operationId: true,
        invoiceId: true,
        sourceEntryId: true,
        amountMinor: true,
        reversesId: true,
        createdAt: true,
      },
      orderBy: { id: "asc" },
      take: 101,
    });
    if (entries.length + allocations.length > 100)
      throw new Error(
        "This transaction exceeds 100 source components; no partial journal can be posted.",
      );
    if (!entries.length && !allocations.length)
      issues.push("This transaction has no posted monetary source records.");
    const href = `/patients/${op.patientId}/billing`;
    add(input.sourceKind, op.id, op.createdAt, href, {
      ...op,
      createdAt: op.createdAt.toISOString(),
      sourceSchemaVersion: 1,
    });
    let transferTotal = 0,
      transferCount = 0;
    for (const e of entries) {
      if (e.patientId !== op.patientId)
        throw new Error("Source patient linkage does not reconcile.");
      let provenance = "MANUAL_SYNTHETIC",
        sourceClass = "",
        original = null;
      if (e.reversesId) {
        original = await tx.billingEntry.findFirst({
          where: { ...where, id: e.reversesId },
          select: entrySelect,
        });
        if (
          !original ||
          original.reversesId ||
          e.kind !== "REVERSAL" ||
          original.patientId !== e.patientId ||
          original.invoiceId !== e.invoiceId ||
          original.lineId !== e.lineId ||
          original.responsibility !== e.responsibility ||
          original.amountMinor !== -e.amountMinor ||
          original.createdAt > e.createdAt
        )
          throw new Error("Source correction does not match the original billing entry.");
      } else if (e.kind === "REVERSAL") throw new Error("A reversal requires its original source.");
      const root = original || e;
      if (root.kind === "RESPONSIBILITY_TRANSFER") {
        transferTotal += e.amountMinor;
        transferCount++;
      }
      if (root.remittancePostingId) {
        const post = await tx.remittancePosting.findFirst({
          where: { ...where, id: root.remittancePostingId, patientId: e.patientId },
          select: { id: true, direction: true, data: true },
        });
        if (
          !post ||
          post.direction !== "POST" ||
          (post.data as { environment?: string }).environment !== "SANDBOX"
        )
          throw new Error("Payer source provenance is unavailable.");
        provenance = "REMITTANCE_SANDBOX";
      } else if (
        ["INSURANCE_PAYMENT", "INSURANCE_ADJUSTMENT", "RESPONSIBILITY_TRANSFER"].includes(root.kind)
      )
        throw new Error("Payer source requires immutable sandbox remittance evidence.");
      if (root.kind === "PAYMENT") {
        if (root.amountMinor >= 0 || root.invoiceId || root.responsibility)
          throw new Error("Patient receipt source is inconsistent.");
        if (root.method === "PORTAL_SANDBOX") {
          const receipt = await tx.billingEntry.findFirst({
            where: { ...where, id: root.id },
            select: { receiptSnapshot: true },
          });
          if (
            (receipt?.receiptSnapshot as { environment?: string } | null)?.environment !== "SANDBOX"
          )
            throw new Error("Portal source provenance is unavailable.");
          provenance = "PORTAL_SANDBOX";
        } else if (
          !["CASH", "CHECK", "EXTERNAL_CARD", "BANK_TRANSFER", "OTHER"].includes(root.method || "")
        )
          throw new Error("Receipt method is unsupported; review the source.");
        sourceClass = `RECEIPT_${root.method}`;
      } else if (
        [
          "CHARGE",
          "ADJUSTMENT",
          "VOID",
          "INSURANCE_ADJUSTMENT",
          "RESPONSIBILITY_TRANSFER",
          "INSURANCE_PAYMENT",
        ].includes(root.kind)
      ) {
        if (
          !root.invoiceId ||
          !["PATIENT", "INSURANCE_PENDING"].includes(root.responsibility || "")
        )
          throw new Error("Receivable source requires invoice and responsibility linkage.");
        const r = root.responsibility === "PATIENT" ? "PATIENT" : "INSURANCE";
        if (root.kind === "CHARGE") {
          if (root.amountMinor <= 0) throw new Error("Charge source must be positive.");
          sourceClass = `CHARGE_${r}`;
        } else if (root.kind === "INSURANCE_PAYMENT") {
          if (root.responsibility !== "INSURANCE_PENDING" || root.amountMinor >= 0)
            throw new Error("Payer receipt source is inconsistent.");
          sourceClass = "INSURANCE_PAYMENT";
        } else
          sourceClass =
            root.kind === "RESPONSIBILITY_TRANSFER" ? `TRANSFER_${r}` : `ADJUSTMENT_${r}`;
      } else
        issues.push(
          `Unsupported billing source kind ${root.kind}; this transaction cannot be posted.`,
        );
      const snapshot = {
        ...e,
        createdAt: e.createdAt.toISOString(),
        provenance,
        sourceSchemaVersion: 1,
      };
      add(
        "BILLING_ENTRY",
        e.id,
        e.createdAt,
        e.invoiceId ? `/billing/invoices/${e.invoiceId}` : href,
        snapshot,
      );
      effects.push({
        sourceKind: "BILLING_ENTRY",
        sourceId: e.id,
        sourceClass,
        signedMinor: cents(
          ["PAYMENT", "INSURANCE_PAYMENT"].includes(root.kind) ? -e.amountMinor : e.amountMinor,
        ),
        ...(original ? { reversesId: original.id } : {}),
      });
    }
    if (transferCount && transferTotal !== 0)
      issues.push("Responsibility transfer legs do not net to zero.");
    for (const a of allocations) {
      const payment = await tx.billingEntry.findFirst({
        where: { ...where, id: a.sourceEntryId, patientId: a.patientId },
        select: entrySelect,
      });
      if (
        !payment ||
        payment.kind !== "PAYMENT" ||
        payment.createdAt > a.createdAt ||
        a.patientId !== op.patientId
      )
        throw new Error("Allocation payment linkage is inconsistent.");
      if (a.reversesId) {
        const original = await tx.billingAllocation.findFirst({
          where: { ...where, id: a.reversesId },
          select: {
            patientId: true,
            invoiceId: true,
            sourceEntryId: true,
            amountMinor: true,
            reversesId: true,
            createdAt: true,
          },
        });
        if (
          !original ||
          original.reversesId ||
          original.patientId !== a.patientId ||
          original.invoiceId !== a.invoiceId ||
          original.sourceEntryId !== a.sourceEntryId ||
          original.amountMinor !== -a.amountMinor ||
          original.createdAt > a.createdAt
        )
          throw new Error("Allocation correction does not match the original source.");
      } else if (a.amountMinor <= 0)
        throw new Error("Allocation source must be positive or linked to its reversal.");
      add("BILLING_ALLOCATION", a.id, a.createdAt, `/billing/invoices/${a.invoiceId}`, {
        ...a,
        createdAt: a.createdAt.toISOString(),
        provenance: "NONCASH_ALLOCATION",
        sourceSchemaVersion: 1,
      });
      effects.push({
        sourceKind: "BILLING_ALLOCATION",
        sourceId: a.id,
        sourceClass: "ALLOCATION",
        signedMinor: a.amountMinor,
        ...(a.reversesId ? { reversesId: a.reversesId } : {}),
      });
    }
  } else if (input.sourceKind === "OPTICAL_EVENT") {
    const event = await tx.opticalEvent.findFirst({
      where: { ...where, id: input.sourceId, kind: { in: ["DELIVERED", "RETURN"] } },
    });
    if (!event) throw new Error("Optical cost source is unavailable.");
    createdAt = event.createdAt;
    const body = event.snapshot as { effects: { stockOperationIds: string[] } };
    const operationIds = body.effects.stockOperationIds;
    if (!operationIds.length)
      throw new Error("This optical event has no physical stock cost effects.");
    if (operationIds.length > 20)
      throw new Error("Optical cost source exceeds the complete component limit.");
    const day = formatInTimeZone(createdAt, ctx.timezone, "yyyy-MM-dd"),
      valuation = await valuationEvidence(tx, ctx, day, day),
      href = `/optical/${event.orderId}`;
    add("OPTICAL_EVENT", event.id, event.createdAt, href, {
      id: event.id,
      orderId: event.orderId,
      kind: event.kind,
      version: event.version,
      stockOperationIds: operationIds,
    });
    const moves = await tx.inventoryMovement.findMany({
      where: { ...where, operationId: { in: operationIds } },
      orderBy: { id: "asc" },
    });
    if (moves.length !== operationIds.length)
      throw new Error("Incomplete optical inventory movement evidence.");
    for (const movement of moves) {
      const cost = valuation.events.find((e) => e.movementId === movement.id),
        operation = await tx.inventoryOperation.findFirstOrThrow({
          where: { ...where, id: movement.operationId! },
        });
      let cogsMinor =
        cost?.valueMinor === null || cost?.valueMinor === undefined ? null : -cost.valueMinor;
      let reversesId: string | undefined;
      if (event.kind === "RETURN") {
        const original = await tx.inventoryMovement.findFirst({
          where: { ...where, operationId: operation.reversalOfId ?? "", stockId: movement.stockId },
        });
        if (!original)
          throw new Error("Restock must reference its exact optical delivery movement.");
        reversesId = original.id;
        const originalSource = await tx.accountingJournalSource.findFirst({
          where: { ...where, sourceKind: "OPTICAL_MOVEMENT", sourceId: original.id },
        });
        if (!originalSource) {
          issues.push("Post the original optical delivery cost before its return cost reversal.");
          cogsMinor = null;
        } else cogsMinor = -Number((originalSource.snapshot as { cogsMinor: number }).cogsMinor);
      }
      if (cogsMinor === null)
        issues.push(
          `Acquisition cost is unknown for optical movement ${movement.id}; review cost evidence before posting.`,
        );
      if (!valuation.policy)
        issues.push("Adopt the reviewed inventory cost policy before posting optical cost.");
      add("OPTICAL_MOVEMENT", movement.id, event.createdAt, href, {
        movementId: movement.id,
        operationId: operation.id,
        orderId: event.orderId,
        stockId: movement.stockId,
        quantity: movement.quantity,
        cogsMinor,
        costPieces: cost?.costPieces ?? [],
        valuationFingerprint: valuation.fingerprint,
      });
      effects.push({
        sourceKind: "OPTICAL_MOVEMENT",
        sourceId: movement.id,
        sourceClass: "OPTICAL_COGS",
        signedMinor: cogsMinor ?? 0,
        ...(reversesId ? { reversesId } : {}),
      });
    }
  } else {
    const receipt = await tx.inventoryReceipt.findFirst({
      where: { ...where, id: input.sourceId },
      select: {
        id: true,
        orderId: true,
        supplierId: true,
        reference: true,
        receivedOn: true,
        createdAt: true,
      },
    });
    if (!receipt) throw new Error("Purchase receipt is unavailable in this practice.");
    createdAt = receipt.createdAt;
    const lines = await tx.inventoryReceiptLine.findMany({
      where: { ...where, receiptId: receipt.id },
      orderBy: { id: "asc" },
      take: 101,
    });
    if (lines.length > 100) throw new Error("This receipt exceeds 100 source components.");
    if (!lines.length) issues.push("Receipt has no recorded lines.");
    const href = `/inventory/purchasing?order=${receipt.orderId}`;
    add(input.sourceKind, receipt.id, receipt.createdAt, href, {
      ...receipt,
      receivedOn: receipt.receivedOn.toISOString().slice(0, 10),
      createdAt: receipt.createdAt.toISOString(),
      provenance: "GROSS_RECORDED_ACQUISITION_COST",
      sourceSchemaVersion: 1,
    });
    for (const line of lines) {
      const issued = await tx.inventoryOrderLine.findFirst({
        where: { ...where, id: line.orderLineId, orderId: receipt.orderId },
        select: { stockId: true, itemId: true, itemSnapshot: true },
      });
      if (!issued) throw new Error("Receipt line requires its issued order line.");
      const item = issued.itemSnapshot as { sku?: string; stockUnit?: string };
      const amount = cents(line.quantity * line.unitCostMinor);
      if (line.quantity <= 0 || line.unitCostMinor < 0)
        throw new Error("Received cost source is invalid.");
      add("INVENTORY_RECEIPT_LINE", line.id, line.createdAt, href, {
        id: line.id,
        receiptId: receipt.id,
        orderLineId: line.orderLineId,
        quantity: line.quantity,
        unitCostMinor: line.unitCostMinor,
        amountMinor: amount,
        stockId: issued.stockId,
        itemId: issued.itemId,
        sku: item.sku || "",
        stockUnit: item.stockUnit || "",
        createdAt: line.createdAt.toISOString(),
        sourceSchemaVersion: 1,
      });
      effects.push({
        sourceKind: "INVENTORY_RECEIPT_LINE",
        sourceId: line.id,
        sourceClass: "INVENTORY_RECEIPT",
        signedMinor: amount,
      });
    }
  }
  const sourceDate = formatInTimeZone(createdAt!, ctx.timezone, "yyyy-MM-dd");
  return { ...input, sourceDate, sourceFingerprint: hash(evidence), evidence, effects, issues };
}
