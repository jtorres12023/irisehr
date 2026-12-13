import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { authorize, audit, can, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { todayKey } from "../format";
import {
  rxAccess,
  prescriptionBasis,
  prescriptionStates,
  fingerprint,
  lockPrescription,
} from "../prescriptions/lifecycle";
import { patientLock, reviewInvoiceTx, issueInvoiceTx, voidInvoiceTx } from "../billing/service";
import { draftSchema, sumMoney, MAX_MONEY_MINOR, type InvoiceDraft } from "../billing/contract";
import {
  quoteInput,
  actionInput,
  opticalFilters,
  type OpticalData,
  type OpticalLine,
} from "./contract";
import { stockEvidence, stockLeg, json } from "./stock";
export async function opticalAccess(tx: Tx, ctx: Context) {
  await authorize(ctx, "billing");
  await rxAccess(tx, ctx, "patients");
  await tx.$executeRaw`SELECT set_config('app.optical_actor_id',${ctx.userId},true)`;
}
async function retry(tx: Tx, ctx: Context, key: string, fp: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":optical-operation:" + ctx.userId + ":" + key}))`;
  const event = await tx.opticalEvent.findUnique({
    where: {
      practiceId_actorId_operationKey: {
        practiceId: ctx.practiceId,
        actorId: ctx.userId,
        operationKey: key,
      },
    },
  });
  if (event && event.fingerprint !== fp)
    throw new Error("This retry key was used for different optical details.");
  return event;
}
export async function opticalSource(tx: Tx, ctx: Context, id: string) {
  await opticalAccess(tx, ctx);
  const order = await tx.opticalOrder.findFirst({ where: { practiceId: ctx.practiceId, id } });
  if (!order) throw new Error("Optical order not found.");
  const data = order.data as unknown as OpticalData;
  const rx = await tx.prescription.findFirst({
    where: { practiceId: ctx.practiceId, id: order.prescriptionId },
    include: { release: true },
  });
  if (!rx) throw new Error("Prescription not found.");
  const states = await prescriptionStates(tx, ctx, [rx]);
  const stocks = [];
  for (const line of data.lines)
    if (line.stockId)
      stocks.push({ lineId: line.id, ...(await stockEvidence(tx, ctx, line.stockId, line.lotId)) });
  const patient = await tx.patient.findFirstOrThrow({
    where: { practiceId: ctx.practiceId, id: order.patientId },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      mrn: true,
      dateOfBirth: true,
      billingVersion: true,
      demographicsVersion: true,
    },
  });
  const invoice = order.invoiceId
    ? await tx.billingInvoice.findFirst({
        where: { practiceId: ctx.practiceId, id: order.invoiceId },
        select: { id: true, version: true, status: true, number: true, totalMinor: true },
      })
    : null;
  const state = {
    order,
    stocks,
    patient,
    invoice,
    prescriptionState: states[rx.id],
    releaseRecorded: !!rx.release,
    today: todayKey(ctx.timezone),
  };
  return { ...state, data, basisFingerprint: fingerprint(state) };
}
export async function saveOpticalQuote(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveOpticalQuoteTx(tx, ctx, input));
}
export async function saveOpticalQuoteTx(tx: Tx, ctx: Context, input: unknown) {
  const d = quoteInput.parse(input),
    fp = fingerprint(d);
  if (new Set(d.lines.map((l) => l.id)).size !== d.lines.length)
    throw new Error("Each order line needs its own identity.");
  return (async () => {
    await opticalAccess(tx, ctx);
    const oldRetry = await retry(tx, ctx, d.operationKey, fp);
    if (oldRetry) return { id: oldRetry.orderId };
    await patientLock(tx, ctx, d.patientId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":inventory"}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":billing-catalog"}))`;
    const before = d.id
      ? await tx.opticalOrder.findFirst({
          where: { practiceId: ctx.practiceId, id: d.id, patientId: d.patientId },
        })
      : null;
    if (
      (d.id && (!before || before.version !== d.version || before.status !== "QUOTE")) ||
      (!d.id && d.version !== 0)
    )
      throw new Error("Quote changed or was issued. Reload and review; your draft is kept.");
    if (d.remakeOfId && !before) {
      const parent = await tx.opticalOrder.findFirst({
        where: { practiceId: ctx.practiceId, id: d.remakeOfId, patientId: d.patientId },
      });
      if (
        !parent ||
        parent.version !== d.remakeVersion ||
        !["DELIVERED", "RETURNED"].includes(parent.status)
      )
        throw new Error(
          "A remake must reference a reviewed delivered or returned order for this patient.",
        );
    }
    if (before && before.remakeOfId !== (d.remakeOfId || null))
      throw new Error("Remake provenance cannot change.");
    await lockPrescription(tx, ctx.practiceId, d.prescriptionId);
    const rx = await tx.prescription.findFirst({
      where: { practiceId: ctx.practiceId, id: d.prescriptionId, patientId: d.patientId },
      include: { release: true },
    });
    if (!rx || (await prescriptionStates(tx, ctx, [rx]))[rx.id] !== "CURRENT")
      throw new Error("Choose a current final prescription for this patient.");
    if (d.validUntil < todayKey(ctx.timezone))
      throw new Error("Quote validity cannot end before today.");
    const schedule = await tx.billingFeeSchedule.findFirst({
      where: { practiceId: ctx.practiceId, id: d.feeScheduleId, active: true },
    });
    if (!schedule) throw new Error("Choose an active fee schedule.");
    const lines: OpticalLine[] = [],
      charges: InvoiceDraft["lines"] = [];
    for (const l of d.lines) {
      if (
        (l.category === "FRAME" && rx.kind !== "SPECTACLE") ||
        (l.category === "LENS" && rx.kind !== "SPECTACLE") ||
        (l.category === "CONTACT_LENS" && rx.kind !== "CONTACT_LENS")
      )
        throw new Error("Frame/lens selections must match the final prescription type.");
      if (
        (l.category === "CONTACT_LENS" && l.eye === "NA") ||
        (l.category === "LENS" && l.eye === "NA")
      )
        throw new Error("Specify the eye or both eyes for lenses.");
      let itemSnapshot: Record<string, unknown> | null = null;
      if (l.stockId) {
        const s = await stockEvidence(tx, ctx, l.stockId, l.lotId);
        if (!s.item.active) throw new Error("Choose an active stock item.");
        if (
          (l.category === "FRAME" && s.item.category !== "FRAMES") ||
          (l.category === "CONTACT_LENS" && s.item.category !== "CONTACT_LENSES")
        )
          throw new Error("Stock category does not match the selected optical product.");
        itemSnapshot = {
          ...s.item,
          locationName: s.location.name,
          stockId: s.stock.id,
          lotId: s.lot?.id ?? "",
          lotCode: s.lot?.code ?? "",
          expiresOn: s.lot?.expiresOn?.toISOString() ?? null,
        };
      } else if (l.lotId) throw new Error("A lot requires a stock item.");
      const service = await tx.billingService.findFirst({
          where: { practiceId: ctx.practiceId, id: l.serviceId, active: true },
        }),
        rate = await tx.billingFeeRate.findFirst({
          where: {
            practiceId: ctx.practiceId,
            scheduleId: schedule.id,
            serviceId: l.serviceId,
            effectiveFrom: { lte: todayKey(ctx.timezone) },
          },
          orderBy: [{ effectiveFrom: "desc" }, { revision: "desc" }],
        });
      if (!service || !rate)
        throw new Error("Configure an active billing service and effective fee before quoting.");
      const amount = rate.amountMinor * l.quantity;
      if (amount > MAX_MONEY_MINOR)
        throw new Error("Optical line total exceeds the supported amount.");
      lines.push({ ...l, itemSnapshot });
      charges.push({
        id: l.id,
        serviceId: service.id,
        serviceCode: service.code,
        serviceVersion: service.version,
        description: `${service.name} · ${l.description}`,
        serviceDate: todayKey(ctx.timezone),
        providerId: rx.providerId,
        providerName: rx.providerName,
        units: l.quantity,
        procedureCode: service.procedureCode,
        modifiers: "",
        responsibility: l.responsibility,
        feeRateId: rate.id,
        unitPriceMinor: rate.amountMinor,
        amountMinor: amount,
      });
    }
    const total = sumMoney(charges.map((l) => l.amountMinor));
    if (total > MAX_MONEY_MINOR) throw new Error("Quote total exceeds the supported limit.");
    const snap = rx.issuedSnapshot as Record<string, unknown>;
    const data: OpticalData = {
      schemaVersion: 1,
      prescription: {
        id: rx.id,
        kind: rx.kind,
        parameters: rx.parameters,
        issuedAt: rx.issuedAt.toISOString(),
        expiresAt: rx.expiresAt.toISOString(),
        providerId: rx.providerId,
        providerName: rx.providerName,
        medicalReason: rx.medicalReason,
        issuedSnapshot: { patient: snap.patient, practice: snap.practice, provider: snap.provider },
      },
      prescriptionBasis: prescriptionBasis(rx),
      validUntil: d.validUntil,
      selections: d.selections,
      lines,
      invoiceData: draftSchema.parse({
        currency: "USD",
        feeScheduleId: schedule.id,
        feeScheduleName: schedule.name,
        lines: charges,
        notes: d.notes,
        responsibilityNote: d.responsibilityNote,
        source: null,
      }),
      totalMinor: total,
      notes: d.notes,
    };
    const after = before
      ? await tx.opticalOrder.update({
          where: { id: before.id },
          data: { prescriptionId: rx.id, data: json(data), version: { increment: 1 } },
        })
      : await tx.opticalOrder.create({
          data: {
            practiceId: ctx.practiceId,
            patientId: d.patientId,
            prescriptionId: rx.id,
            remakeOfId: d.remakeOfId || null,
            data: json(data),
          },
        });
    await tx.opticalEvent.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        orderId: after.id,
        version: after.version,
        kind: "QUOTE",
        snapshot: json({
          before,
          after,
          effects: { stockOperationIds: [], billingOperationId: null },
        }),
        reason: d.reason,
        reference: "",
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: fp,
      },
    });
    await audit(tx, ctx, "OPTICAL_QUOTE_SAVED", "Patient", d.patientId, {
      orderId: after.id,
      version: after.version,
    });
    return { id: after.id };
  })();
}
export async function actOptical(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => actOpticalTx(tx, ctx, input));
}
export async function actOpticalTx(tx: Tx, ctx: Context, input: unknown) {
  const d = actionInput.parse(input),
    fp = fingerprint(d);
  return (async () => {
    await opticalAccess(tx, ctx);
    const oldRetry = await retry(tx, ctx, d.operationKey, fp);
    if (oldRetry) return { id: oldRetry.orderId };
    const identity = await tx.opticalOrder.findFirst({
      where: { practiceId: ctx.practiceId, id: d.id },
      select: { patientId: true, prescriptionId: true },
    });
    if (!identity) throw new Error("Optical order not found.");
    const patient = await patientLock(tx, ctx, identity.patientId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":inventory"}))`;
    await lockPrescription(tx, ctx.practiceId, identity.prescriptionId);
    const s = await opticalSource(tx, ctx, d.id),
      before = s.order;
    if (before.version !== d.version || s.basisFingerprint !== d.basisFingerprint)
      throw new Error(
        "Order, stock, prescription or account changed. Reload and review; your entries are kept.",
      );
    if (
      ["ISSUE", "IN_LAB", "READY", "DELIVERED"].includes(d.kind) &&
      s.prescriptionState !== "CURRENT"
    )
      throw new Error(
        "The prescription is no longer current. Cancel this order and review a current prescription.",
      );
    const transitions: Record<string, string[]> = {
      ISSUE: ["QUOTE"],
      IN_LAB: ["ORDERED"],
      READY: ["ORDERED", "IN_LAB"],
      DELIVERED: ["READY"],
      CANCEL: ["QUOTE", "ORDERED", "IN_LAB", "READY"],
      RETURN: ["DELIVERED"],
    };
    if (!transitions[d.kind].includes(before.status))
      throw new Error("This action is not available for the current order state.");
    if (["IN_LAB", "READY", "DELIVERED"].includes(d.kind) && d.reference.length < 3)
      throw new Error("Record a lab, receiving or delivery reference.");
    if (d.kind !== "RETURN" && d.restockLineIds.length)
      throw new Error("Restock choices apply only to a full-order return.");
    const eventId = randomUUID(),
      stockOperations: { lineId: string; operationId: string }[] = [],
      stockOperationIds: string[] = [],
      status =
        d.kind === "ISSUE"
          ? "ORDERED"
          : d.kind === "CANCEL"
            ? "CANCELLED"
            : d.kind === "RETURN"
              ? "RETURNED"
              : d.kind;
    let invoiceId = before.invoiceId,
      billingOperationId: string | null = null;
    if (d.kind === "ISSUE") {
      if (
        s.data.lines.some((l) => l.category === "LENS") &&
        (!s.data.selections.pdOD ||
          !s.data.selections.pdOS ||
          !s.data.selections.lensDesign ||
          !s.data.selections.material)
      )
        throw new Error(
          "Record both monocular PD measurements, lens design and material before ordering spectacle lenses.",
        );
      if (
        s.data.lines.some(
          (l) => (l.category === "LENS" || l.category === "CONTACT_LENS") && !l.stockId,
        ) &&
        s.data.selections.labName.length < 2
      )
        throw new Error("Record the manual lab/supplier name for externally fulfilled lenses.");
      if (s.data.validUntil < todayKey(ctx.timezone))
        throw new Error("The quote expired. Revise and review it before issuing.");
      for (const line of s.data.lines)
        if (line.stockId) {
          const stock = await stockEvidence(tx, ctx, line.stockId, line.lotId);
          if (!stock.item.active || stock.item.version !== line.itemSnapshot?.version)
            throw new Error("The stock catalog changed. Revise the quote before issuing.");
          if (
            stock.lot?.expiresOn &&
            stock.lot.expiresOn.toISOString().slice(0, 10) < todayKey(ctx.timezone)
          )
            throw new Error("The selected lot is expired.");
          if (stock.bucketAvailable < line.quantity || stock.available < line.quantity)
            throw new Error("Not enough unreserved stock in the selected location/lot.");
        }
      const data = draftSchema.parse({
        ...s.data.invoiceData,
        lines: s.data.invoiceData.lines.map((l) => ({ ...l, serviceDate: todayKey(ctx.timezone) })),
      });
      const invoice = await tx.billingInvoice.create({
        data: {
          practiceId: ctx.practiceId,
          patientId: patient.id,
          createKey: eventId,
          data: json(data),
          totalMinor: s.data.totalMinor,
        },
      });
      invoiceId = invoice.id;
      await tx.billingInvoiceEvent.create({
        data: {
          practiceId: ctx.practiceId,
          patientId: patient.id,
          invoiceId: invoice.id,
          kind: "INVOICE_DRAFT_CREATED",
          snapshot: json({ opticalOrderId: before.id, data }),
          actorId: ctx.userId,
          actorName: ctx.name,
        },
      });
      await reviewInvoiceTx(tx, ctx, {
        patientId: patient.id,
        invoiceId: invoice.id,
        version: invoice.version,
        reviewed: true,
      });
      const reviewed = await tx.billingInvoice.findUniqueOrThrow({ where: { id: invoice.id } });
      await issueInvoiceTx(tx, ctx, {
        patientId: patient.id,
        invoiceId: invoice.id,
        version: reviewed.version,
        accountVersion: patient.billingVersion,
        operationKey: eventId,
        confirmed: true,
      });
      billingOperationId = (
        await tx.billingOperation.findUniqueOrThrow({
          where: { practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: eventId } },
        })
      ).id;
    }
    if ((d.kind === "CANCEL" || d.kind === "RETURN") && invoiceId) {
      if (!can(ctx, "billingAdjust"))
        throw new Error("An administrator must review cancellation or return of an issued order.");
      if (!s.invoice || s.invoice.status !== "ISSUED")
        throw new Error("The linked invoice requires review before cancelling or returning.");
      await voidInvoiceTx(tx, ctx, {
        patientId: patient.id,
        invoiceId,
        version: s.invoice.version,
        accountVersion: patient.billingVersion,
        operationKey: eventId,
        reason: d.reason,
      });
      billingOperationId = (
        await tx.billingOperation.findUniqueOrThrow({
          where: { practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: eventId } },
        })
      ).id;
    }
    const after = await tx.opticalOrder.update({
      where: { id: before.id },
      data: { status, invoiceId, version: { increment: 1 } },
    });
    for (const line of s.data.lines)
      if (line.stockId) {
        if (
          d.kind === "ISSUE" ||
          (["CANCEL", "DELIVERED"].includes(d.kind) && before.status !== "QUOTE")
        )
          await tx.opticalReservation.create({
            data: {
              practiceId: ctx.practiceId,
              orderId: before.id,
              eventId,
              lineId: line.id,
              stockId: line.stockId,
              lotId: line.lotId,
              quantity: d.kind === "ISSUE" ? line.quantity : -line.quantity,
            },
          });
        if (d.kind === "DELIVERED") {
          const id = randomUUID();
          await stockLeg(tx, ctx, {
            id,
            eventId,
            orderId: before.id,
            stockId: line.stockId,
            lotId: line.lotId,
            quantity: -line.quantity,
            reason: d.reason,
          });
          stockOperations.push({ lineId: line.id, operationId: id });
          stockOperationIds.push(id);
        }
      }
    if (d.kind === "RETURN") {
      if (new Set(d.restockLineIds).size !== d.restockLineIds.length)
        throw new Error("Restock each line only once.");
      const delivery = await tx.opticalEvent.findFirstOrThrow({
          where: { practiceId: ctx.practiceId, orderId: before.id, kind: "DELIVERED" },
        }),
        effects = (
          delivery.snapshot as {
            effects: { stockOperations: { lineId: string; operationId: string }[] };
          }
        ).effects;
      for (const lineId of d.restockLineIds) {
        const line = s.data.lines.find((l) => l.id === lineId),
          original = effects.stockOperations.find((m) => m.lineId === lineId);
        if (!line?.stockId || !original)
          throw new Error("Choose an original delivered stock line for restocking.");
        const id = randomUUID();
        await stockLeg(tx, ctx, {
          id,
          eventId,
          orderId: before.id,
          stockId: line.stockId,
          lotId: line.lotId,
          quantity: line.quantity,
          reason: d.reason,
          reversalOfId: original.operationId,
        });
        stockOperations.push({ lineId: line.id, operationId: id });
        stockOperationIds.push(id);
      }
    }
    await tx.opticalEvent.create({
      data: {
        id: eventId,
        practiceId: ctx.practiceId,
        patientId: patient.id,
        orderId: before.id,
        version: after.version,
        kind: d.kind,
        snapshot: json({
          before,
          after,
          effects: {
            stockOperations,
            stockOperationIds,
            billingOperationId,
            restockLineIds: d.restockLineIds,
          },
        }),
        reason: d.reason,
        reference: d.reference,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: fp,
      },
    });
    await audit(tx, ctx, "OPTICAL_" + d.kind, "Patient", patient.id, {
      orderId: before.id,
      invoiceId: invoiceId ?? "",
      version: after.version,
      reason: d.reason,
    });
    return { id: before.id };
  })();
}
export async function opticalDetail(ctx: Context, id: string) {
  return inPractice(ctx.practiceId, async (tx) => {
    await opticalAccess(tx, ctx);
    const identity = await tx.opticalOrder.findFirst({
      where: { practiceId: ctx.practiceId, id },
      select: { patientId: true },
    });
    if (!identity) throw new Error("Optical order not found.");
    await patientLock(tx, ctx, identity.patientId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":inventory"}))`;
    const s = await opticalSource(tx, ctx, id),
      events = await tx.opticalEvent.findMany({
        where: { practiceId: ctx.practiceId, orderId: id },
        orderBy: { version: "desc" },
        take: 1001,
      });
    if (events.length > 1000)
      throw new Error(
        "Order history exceeds the complete-history limit; no partial history returned.",
      );
    const remakes = await tx.opticalOrder.findMany({
      where: { practiceId: ctx.practiceId, remakeOfId: id },
      select: { id: true, status: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
    await audit(tx, ctx, "OPTICAL_ORDER_VIEWED", "Patient", s.order.patientId, { orderId: id });
    return { ...s, events, remakes, canAdjust: can(ctx, "billingAdjust") };
  });
}
export async function opticalList(ctx: Context, input: unknown = {}) {
  const f = opticalFilters.parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await opticalAccess(tx, ctx);
      const patients = f.q
        ? await tx.patient.findMany({
            where: {
              practiceId: ctx.practiceId,
              AND: f.q
                .split(/\s+/)
                .filter(Boolean)
                .map((word) => ({
                  OR: [
                    { firstName: { contains: word, mode: "insensitive" as const } },
                    { lastName: { contains: word, mode: "insensitive" as const } },
                    { mrn: { contains: word, mode: "insensitive" as const } },
                  ],
                })),
            },
            select: { id: true },
          })
        : null;
      const where: Prisma.OpticalOrderWhereInput = {
        practiceId: ctx.practiceId,
        ...(f.patient ? { patientId: f.patient } : {}),
        ...(patients
          ? {
              patientId: {
                in: patients.map((p) => p.id),
                ...(f.patient ? { equals: f.patient } : {}),
              },
            }
          : {}),
        ...(f.state === "ALL"
          ? {}
          : f.state === "ACTIVE"
            ? { status: { in: ["QUOTE", "ORDERED", "IN_LAB", "READY"] } }
            : { status: f.state }),
      };
      const rows = await tx.opticalOrder.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          skip: (f.page - 1) * 25,
          take: 25,
        }),
        total = await tx.opticalOrder.count({ where }),
        identities = await tx.patient.findMany({
          where: { practiceId: ctx.practiceId, id: { in: rows.map((r) => r.patientId) } },
          select: { id: true, firstName: true, lastName: true, mrn: true },
        });
      await audit(tx, ctx, "OPTICAL_QUEUE_VIEWED", "Practice", ctx.practiceId);
      return {
        filters: f,
        total,
        rows: rows.map((r) => ({ ...r, patient: identities.find((p) => p.id === r.patientId)! })),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export async function opticalRecordTx(tx: Tx, ctx: Context, patientId: string) {
  await opticalAccess(tx, ctx);
  const orders = await tx.opticalOrder.findMany({
      where: { practiceId: ctx.practiceId, patientId },
      orderBy: { createdAt: "asc" },
      take: 1001,
    }),
    events = await tx.opticalEvent.findMany({
      where: { practiceId: ctx.practiceId, patientId },
      orderBy: { createdAt: "asc" },
      take: 5001,
    });
  if (orders.length > 1000 || events.length > 5000)
    throw new Error("Optical record exceeds the complete-export limit.");
  const reservations = await tx.opticalReservation.findMany({
    where: { practiceId: ctx.practiceId, orderId: { in: orders.map((o) => o.id) } },
    orderBy: { createdAt: "asc" },
  });
  return { schemaVersion: 1, orders, events, reservations };
}

export async function opticalQuoteOptions(
  ctx: Context,
  patientId: string,
  orderId = "",
  remakeId = "",
) {
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await opticalAccess(tx, ctx);
      const patient = await tx.patient.findFirst({
        where: { practiceId: ctx.practiceId, id: patientId },
        select: { id: true, firstName: true, lastName: true, mrn: true, dateOfBirth: true },
      });
      if (!patient) throw new Error("Patient not found.");
      const prescriptions = await tx.prescription.findMany({
        where: { practiceId: ctx.practiceId, patientId },
        select: { id: true, kind: true, expiresAt: true, issuedAt: true, providerName: true },
        orderBy: { issuedAt: "desc" },
        take: 101,
      });
      if (prescriptions.length > 100)
        throw new Error("Use a larger prescription-selector adapter; no partial choices returned.");
      const states = await prescriptionStates(tx, ctx, prescriptions);
      const services = await tx.billingService.findMany({
          where: { practiceId: ctx.practiceId, active: true },
          orderBy: { name: "asc" },
        }),
        schedules = await tx.billingFeeSchedule.findMany({
          where: { practiceId: ctx.practiceId, active: true },
          orderBy: { name: "asc" },
        }),
        rates = await tx.billingFeeRate.findMany({
          where: {
            practiceId: ctx.practiceId,
            scheduleId: { in: schedules.map((s) => s.id) },
            effectiveFrom: { lte: todayKey(ctx.timezone) },
          },
          orderBy: [{ effectiveFrom: "desc" }, { revision: "desc" }],
        });
      const positions = await tx.inventoryStock.findMany({
        where: { practiceId: ctx.practiceId },
        orderBy: { id: "asc" },
        take: 1001,
      });
      if (positions.length > 1000)
        throw new Error("Inventory selector exceeds 1,000 positions. No partial choices returned.");
      const stocks = [];
      for (const pos of positions) {
        if (
          !(await tx.inventoryMovement.findFirst({
            where: { practiceId: ctx.practiceId, stockId: pos.id, kind: "OPENING" },
          }))
        )
          continue;
        const s = await stockEvidence(tx, ctx, pos.id);
        if (!s.item.active) continue;
        const lots = await tx.inventoryLot.findMany({
          where: { practiceId: ctx.practiceId, itemId: s.item.id },
          orderBy: { code: "asc" },
        });
        for (const lotId of ["", ...lots.map((l) => l.id)]) {
          const b = lotId ? await stockEvidence(tx, ctx, pos.id, lotId) : s;
          if (
            b.lot?.expiresOn &&
            b.lot.expiresOn.toISOString().slice(0, 10) < todayKey(ctx.timezone)
          )
            continue;
          stocks.push({
            stockId: s.stock.id,
            lotId,
            sku: s.item.sku,
            name: s.item.name,
            category: s.item.category,
            unit: s.item.stockUnit,
            variant: s.item.variant,
            location: s.location.name,
            lotCode: b.lot?.code ?? "",
            expiresOn: b.lot?.expiresOn?.toISOString().slice(0, 10) ?? "",
            onHand: b.bucket,
            reserved: b.bucketReserved,
            available: Math.min(b.bucketAvailable, b.available),
          });
        }
      }
      const original =
        orderId || remakeId
          ? await tx.opticalOrder.findFirst({
              where: { practiceId: ctx.practiceId, id: orderId || remakeId, patientId },
            })
          : null;
      if ((orderId || remakeId) && !original) throw new Error("Optical order not found.");
      if (orderId && original?.status !== "QUOTE")
        throw new Error("Issued optical selections are immutable.");
      if (remakeId && original && !["DELIVERED", "RETURNED"].includes(original.status))
        throw new Error("Remakes require a delivered or returned source.");
      return {
        patient,
        canConfigureFees: can(ctx, "billingCatalog"),
        today: todayKey(ctx.timezone),
        prescriptions: prescriptions.filter((p) => states[p.id] === "CURRENT"),
        services,
        schedules,
        rates,
        stocks,
        original,
        remake: !!remakeId,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
