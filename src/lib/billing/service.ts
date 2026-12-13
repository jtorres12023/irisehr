import { randomUUID, createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { formatInTimeZone } from "date-fns-tz";
import { authorize, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { todayKey } from "../format";
import { textPdf } from "../pdf";
import { daySchema } from "../scheduling/calendar";
import {
  id,
  moneySchema,
  parseMoney,
  money,
  sumMoney,
  MAX_MONEY_MINOR,
  lineInputSchema,
  draftSchema,
  invoiceBalance,
  paymentAvailable,
  accountTotals,
  type InvoiceDraft,
  type InvoiceView,
  type InvoiceSnapshot,
  type LedgerEntry,
  type Allocation,
  type CatalogData,
  type AccountData,
  type InvoiceWorkspace,
} from "./contract";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const refVersion = z.number().int().nonnegative();
const actor = (ctx: Pick<Context, "practiceId" | "userId" | "name">) => ({
  actorId: ctx.userId,
  actorName: ctx.name,
});
export async function patientLock(tx: Tx, ctx: Pick<Context, "practiceId">, patientId: string) {
  await tx.$queryRaw`SELECT id FROM "Patient" WHERE id=${patientId} AND "practiceId"=${ctx.practiceId} FOR UPDATE`;
  const p = await tx.patient.findFirst({ where: { id: patientId, practiceId: ctx.practiceId } });
  if (!p) throw new Error("Patient not found.");
  return p;
}
async function event(
  tx: Tx,
  ctx: Context,
  invoice: { id: string; patientId: string },
  kind: string,
  snapshot: unknown,
) {
  await tx.billingInvoiceEvent.create({
    data: {
      practiceId: ctx.practiceId,
      patientId: invoice.patientId,
      invoiceId: invoice.id,
      kind,
      snapshot: json(snapshot),
      ...actor(ctx),
    },
  });
  await audit(tx, ctx, `BILLING_${kind}`, "Patient", invoice.patientId, { invoiceId: invoice.id });
}
export async function billingCatalog(ctx: Context): Promise<CatalogData> {
  await authorize(ctx, "billing");
  return inPractice(ctx.practiceId, async (tx) => catalog(tx, ctx));
}
async function catalog(tx: Tx, ctx: Context): Promise<CatalogData> {
  const services = await tx.billingService.findMany({
      where: { practiceId: ctx.practiceId },
      orderBy: { name: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        procedureCode: true,
        active: true,
        version: true,
      },
    }),
    schedules = await tx.billingFeeSchedule.findMany({
      where: { practiceId: ctx.practiceId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, active: true, version: true },
    }),
    rates = await tx.billingFeeRate.findMany({
      where: { practiceId: ctx.practiceId },
      orderBy: [{ effectiveFrom: "desc" }, { revision: "desc" }],
    });
  return {
    services,
    schedules,
    rates: rates.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
  };
}
export async function saveBillingService(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveBillingServiceTx(tx, ctx, input));
}
export async function saveBillingServiceTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "billingCatalog");
  const d = z
    .strictObject({
      id: id.optional(),
      version: refVersion,
      code: z
        .string()
        .trim()
        .min(1)
        .max(30)
        .regex(/^[A-Za-z0-9._-]+$/),
      name: z.string().trim().min(1).max(150),
      procedureCode: z.string().trim().max(30),
      active: z.boolean(),
    })
    .parse(input);
  return (async () => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":billing-catalog"}))`;
    const before = d.id
      ? await tx.billingService.findFirst({ where: { id: d.id, practiceId: ctx.practiceId } })
      : null;
    if ((d.id && (!before || before.version !== d.version)) || (!d.id && d.version !== 0))
      throw new Error("The service changed. Reload before editing.");
    if (
      await tx.billingService.findFirst({
        where: { practiceId: ctx.practiceId, code: d.code, ...(d.id ? { id: { not: d.id } } : {}) },
      })
    )
      throw new Error("That local service code is already in use.");
    const values = { code: d.code, name: d.name, procedureCode: d.procedureCode, active: d.active };
    const row = before
      ? await tx.billingService.update({
          where: { id: before.id },
          data: { ...values, version: { increment: 1 } },
        })
      : await tx.billingService.create({ data: { practiceId: ctx.practiceId, ...values } });
    await tx.billingCatalogRevision.create({
      data: {
        practiceId: ctx.practiceId,
        entityId: row.id,
        before: json(before || {}),
        after: json(row),
        ...actor(ctx),
      },
    });
    await audit(tx, ctx, "BILLING_SERVICE_SAVED", "BillingService", row.id, {
      version: row.version,
    });
    return { id: row.id };
  })();
}
export async function createFeeSchedule(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => createFeeScheduleTx(tx, ctx, input));
}
export async function createFeeScheduleTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "billingCatalog");
  const d = z.strictObject({ name: z.string().trim().min(1).max(100) }).parse(input);
  return (async () => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":billing-catalog"}))`;
    if (
      await tx.billingFeeSchedule.findFirst({ where: { practiceId: ctx.practiceId, name: d.name } })
    )
      throw new Error("A fee schedule with this name already exists.");
    const row = await tx.billingFeeSchedule.create({
      data: { practiceId: ctx.practiceId, name: d.name },
    });
    await tx.billingCatalogRevision.create({
      data: {
        practiceId: ctx.practiceId,
        entityId: row.id,
        before: {},
        after: json(row),
        ...actor(ctx),
      },
    });
    await audit(tx, ctx, "BILLING_FEE_SCHEDULE_CREATED", "BillingFeeSchedule", row.id);
    return { id: row.id };
  })();
}
export async function setFeeRate(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => setFeeRateTx(tx, ctx, input));
}
export async function setFeeRateTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "billingCatalog");
  const d = z
    .strictObject({
      scheduleId: id,
      serviceId: id,
      version: refVersion,
      effectiveFrom: daySchema,
      amount: moneySchema,
    })
    .parse(input);
  return (async () => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":billing-catalog"}))`;
    const schedule = await tx.billingFeeSchedule.findFirst({
        where: { id: d.scheduleId, practiceId: ctx.practiceId, active: true },
      }),
      service = await tx.billingService.findFirst({
        where: { id: d.serviceId, practiceId: ctx.practiceId, active: true },
      });
    if (!schedule || !service)
      throw new Error("Choose an active service and fee schedule in this practice.");
    if (schedule.version !== d.version)
      throw new Error("Fee schedule changed. Reload before changing prices.");
    const previous = await tx.billingFeeRate.findFirst({
      where: {
        practiceId: ctx.practiceId,
        scheduleId: schedule.id,
        serviceId: service.id,
        effectiveFrom: d.effectiveFrom,
      },
      orderBy: { revision: "desc" },
    });
    const row = await tx.billingFeeRate.create({
      data: {
        practiceId: ctx.practiceId,
        scheduleId: schedule.id,
        serviceId: service.id,
        effectiveFrom: d.effectiveFrom,
        amountMinor: parseMoney(d.amount),
        revision: (previous?.revision || 0) + 1,
        supersedesId: previous?.id,
        ...actor(ctx),
      },
    });
    await tx.billingFeeSchedule.update({
      where: { id: schedule.id },
      data: { version: { increment: 1 } },
    });
    await tx.billingCatalogRevision.create({
      data: {
        practiceId: ctx.practiceId,
        entityId: schedule.id,
        before: json(previous || {}),
        after: json(row),
        ...actor(ctx),
      },
    });
    await audit(tx, ctx, "BILLING_FEE_RATE_SET", "BillingFeeSchedule", schedule.id, {
      rateId: row.id,
    });
    return { id: row.id };
  })();
}
export async function createInvoiceDraft(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => createInvoiceDraftTx(tx, ctx, input));
}
export async function createInvoiceDraftTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "billing");
  const d = z
    .strictObject({ patientId: id, encounterId: id.optional(), createKey: z.uuid() })
    .parse(input);
  return (async () => {
    await patientLock(tx, ctx, d.patientId);
    const existing = await tx.billingInvoice.findUnique({
      where: { practiceId_createKey: { practiceId: ctx.practiceId, createKey: d.createKey } },
    });
    if (existing) {
      if (existing.patientId !== d.patientId || existing.encounterId !== (d.encounterId || null))
        throw new Error("This invoice request key was used for another visit.");
      return { id: existing.id, patientId: d.patientId };
    }
    let source: InvoiceDraft["source"] = null;
    if (d.encounterId) {
      const visit = await tx.encounter.findFirst({
        where: {
          id: d.encounterId,
          patientId: d.patientId,
          practiceId: ctx.practiceId,
          status: "SIGNED",
        },
      });
      if (!visit) throw new Error("Choose a signed visit belonging to this patient.");
      const current = await tx.billingInvoice.findFirst({
        where: { practiceId: ctx.practiceId, encounterId: visit.id, status: { not: "VOID" } },
      });
      if (current) return { id: current.id, patientId: d.patientId };
      source = {
        encounterId: visit.id,
        encounterVersion: visit.version,
        providerId: visit.providerId,
        providerName: visit.signedBy || "Recorded provider",
        signedAt: visit.signedAt!.toISOString(),
        serviceDate: visit.clinicalOn
          ? visit.clinicalOn.toISOString().slice(0, 10)
          : formatInTimeZone(visit.createdAt, ctx.timezone, "yyyy-MM-dd"),
        procedureText: visit.procedureCodes,
        diagnosisText: visit.diagnosis,
      };
    }
    const data: InvoiceDraft = {
      currency: "USD",
      feeScheduleId: "",
      feeScheduleName: "",
      lines: [],
      notes: "",
      responsibilityNote: "",
      source,
    };
    const row = await tx.billingInvoice.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        encounterId: d.encounterId,
        createKey: d.createKey,
        data: json(data),
      },
    });
    await event(tx, ctx, row, "INVOICE_DRAFT_CREATED", data);
    return { id: row.id, patientId: row.patientId };
  })();
}
const saveInput = z.strictObject({
  patientId: id,
  invoiceId: id,
  version: z.number().int().positive(),
  feeScheduleId: id,
  lines: z.array(lineInputSchema).min(1).max(50),
  notes: z.string().max(3000),
  responsibilityNote: z.string().max(1000),
  reprice: z.boolean(),
});
export async function saveInvoiceDraft(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveInvoiceDraftTx(tx, ctx, input));
}
export async function saveInvoiceDraftTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "billing");
  const d = saveInput.parse(input);
  if (new Set(d.lines.map((l) => l.id)).size !== d.lines.length)
    throw new Error("Charge lines must have unique identifiers.");
  return (async () => {
    await patientLock(tx, ctx, d.patientId);
    const invoice = await tx.billingInvoice.findFirst({
      where: { id: d.invoiceId, patientId: d.patientId, practiceId: ctx.practiceId },
    });
    if (
      !invoice ||
      !["DRAFT", "REVIEWED"].includes(invoice.status) ||
      invoice.version !== d.version
    )
      throw new Error(
        "The invoice changed or was issued. Your entries remain here. Reload before saving.",
      );
    const old = draftSchema.parse(invoice.data),
      schedule = await tx.billingFeeSchedule.findFirst({
        where: { id: d.feeScheduleId, practiceId: ctx.practiceId, active: true },
      });
    if (!schedule) throw new Error("Choose an active fee schedule.");
    const lines: InvoiceDraft["lines"] = [];
    for (const line of d.lines) {
      let providerName: string;
      const provider = await tx.membership.findFirst({
        where: {
          practiceId: ctx.practiceId,
          userId: line.providerId,
          active: true,
          roles: { has: "OPTOMETRIST" },
          user: { active: true },
        },
        include: { user: { select: { name: true } } },
      });
      if (provider) providerName = provider.user.name;
      else if (old.source?.providerId === line.providerId) providerName = old.source.providerName;
      else throw new Error("Choose a provider in this practice for each charge.");
      const previous = old.lines.find((l) => l.id === line.id);
      const retain =
        previous &&
        previous.serviceId === line.serviceId &&
        previous.serviceDate === line.serviceDate &&
        old.feeScheduleId === schedule.id &&
        !d.reprice;
      if (retain) {
        const amountMinor = previous.unitPriceMinor * line.units;
        if (amountMinor > MAX_MONEY_MINOR)
          throw new Error("Charge amount exceeds the supported limit.");
        lines.push({ ...previous, ...line, providerName, amountMinor });
      } else {
        const service = await tx.billingService.findFirst({
            where: { id: line.serviceId, practiceId: ctx.practiceId, active: true },
          }),
          rate = await tx.billingFeeRate.findFirst({
            where: {
              practiceId: ctx.practiceId,
              scheduleId: schedule.id,
              serviceId: line.serviceId,
              effectiveFrom: { lte: line.serviceDate },
            },
            orderBy: [{ effectiveFrom: "desc" }, { revision: "desc" }],
          });
        if (!service || !rate)
          throw new Error(
            "A selected service has no active fee for its service date. Configure the fee before saving.",
          );
        const amountMinor = rate.amountMinor * line.units;
        if (amountMinor > MAX_MONEY_MINOR)
          throw new Error("Charge amount exceeds the supported limit.");
        lines.push({
          ...line,
          serviceCode: service.code,
          description: service.name,
          serviceVersion: service.version,
          providerName,
          feeRateId: rate.id,
          unitPriceMinor: rate.amountMinor,
          amountMinor,
        });
      }
    }
    const totalMinor = sumMoney(lines.map((l) => l.amountMinor));
    if (totalMinor > MAX_MONEY_MINOR) throw new Error("Invoice total exceeds the supported limit.");
    const data = draftSchema.parse({
      currency: "USD",
      feeScheduleId: schedule.id,
      feeScheduleName: schedule.name,
      lines,
      notes: d.notes,
      responsibilityNote: d.responsibilityNote,
      source: old.source,
    });
    await tx.billingInvoice.update({
      where: { id: invoice.id },
      data: {
        data: json(data),
        totalMinor,
        status: "DRAFT",
        reviewedSnapshot: Prisma.DbNull,
        version: { increment: 1 },
      },
    });
    await event(tx, ctx, invoice, "INVOICE_DRAFT_SAVED", { before: old, after: data });
    return { id: invoice.id, patientId: d.patientId };
  })();
}
export async function reviewInvoice(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => reviewInvoiceTx(tx, ctx, input));
}
export async function reviewInvoiceTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "billing");
  const d = z
    .strictObject({
      patientId: id,
      invoiceId: id,
      version: z.number().int().positive(),
      reviewed: z.literal(true),
    })
    .parse(input);
  const patient = await patientLock(tx, ctx, d.patientId),
    invoice = await tx.billingInvoice.findFirst({
      where: { id: d.invoiceId, patientId: d.patientId, practiceId: ctx.practiceId },
    });
  if (!invoice || !["DRAFT", "REVIEWED"].includes(invoice.status) || invoice.version !== d.version)
    throw new Error("The invoice changed. Reload and review again.");
  const data = draftSchema.parse(invoice.data);
  if (!data.lines.length || data.lines.some((l) => l.responsibility === "UNASSIGNED"))
    throw new Error(
      "Add charge lines and explicitly assign patient or insurance-pending responsibility for every line.",
    );
  if (data.responsibilityNote.trim().length < 3)
    throw new Error("Record the basis for patient responsibility or pending insurance review.");
  if (data.lines.some((l) => l.serviceDate > todayKey(ctx.timezone)))
    throw new Error(
      "Future services cannot be issued as completed-visit charges. Correct the service dates.",
    );
  const reviewedSnapshot = {
    data,
    patient: {
      firstName: patient.firstName,
      lastName: patient.lastName,
      mrn: patient.mrn,
      dateOfBirth: patient.dateOfBirth.toISOString().slice(0, 10),
    },
    demographicsVersion: patient.demographicsVersion,
    reviewedBy: ctx.name,
    reviewedAt: new Date().toISOString(),
  };
  await tx.billingInvoice.update({
    where: { id: invoice.id },
    data: {
      status: "REVIEWED",
      reviewedSnapshot: json(reviewedSnapshot),
      version: { increment: 1 },
    },
  });
  await event(tx, ctx, invoice, "INVOICE_REVIEWED", reviewedSnapshot);
  return { id: invoice.id, patientId: d.patientId };
}

function entryViews(rows: Awaited<ReturnType<Tx["billingEntry"]["findMany"]>>): LedgerEntry[] {
  return rows.map((e) => ({
    id: e.id,
    invoiceId: e.invoiceId,
    lineId: e.lineId,
    remittancePostingId: e.remittancePostingId,
    kind: e.kind,
    responsibility: e.responsibility,
    amountMinor: e.amountMinor,
    description: e.description,
    method: e.method,
    reference: e.reference,
    receiptNumber: e.receiptNumber,
    reversesId: e.reversesId,
    actorName: e.actorName,
    createdAt: e.createdAt.toISOString(),
  }));
}
function allocationViews(
  rows: Awaited<ReturnType<Tx["billingAllocation"]["findMany"]>>,
): Allocation[] {
  return rows.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() }));
}
export async function ledger(tx: Tx, ctx: Pick<Context, "practiceId">, patientId: string) {
  const entries = entryViews(
      await tx.billingEntry.findMany({
        where: { practiceId: ctx.practiceId, patientId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
    ),
    allocations = allocationViews(
      await tx.billingAllocation.findMany({
        where: { practiceId: ctx.practiceId, patientId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
    );
  return { entries, allocations };
}
export async function invoiceViews(
  tx: Tx,
  ctx: Pick<Context, "practiceId">,
  patientId: string,
): Promise<InvoiceView[]> {
  return (
    await tx.billingInvoice.findMany({
      where: { practiceId: ctx.practiceId, patientId },
      include: { events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
      orderBy: { createdAt: "desc" },
    })
  ).map((i) => ({
    id: i.id,
    patientId: i.patientId,
    encounterId: i.encounterId,
    status: i.status,
    version: i.version,
    number: i.number,
    totalMinor: i.totalMinor,
    data: draftSchema.parse(i.data),
    issuedSnapshot: i.issuedSnapshot as InvoiceSnapshot | null,
    reviewedBy: (i.reviewedSnapshot as { reviewedBy?: string } | null)?.reviewedBy || null,
    issuedAt: i.issuedAt?.toISOString() || null,
    voidedAt: i.voidedAt?.toISOString() || null,
    voidReason: i.voidReason,
    createdAt: i.createdAt.toISOString(),
    events: i.events.map((e) => ({
      id: e.id,
      kind: e.kind,
      actorName: e.actorName,
      createdAt: e.createdAt.toISOString(),
    })),
  }));
}
export async function billingAccount(ctx: Context, patientId: string): Promise<AccountData> {
  await authorize(ctx, "billing");
  id.parse(patientId);
  return inPractice(ctx.practiceId, async (tx) => {
    const locked = await patientLock(tx, ctx, patientId),
      p = {
        id: locked.id,
        firstName: locked.firstName,
        lastName: locked.lastName,
        mrn: locked.mrn,
        dateOfBirth: locked.dateOfBirth,
        billingVersion: locked.billingVersion,
      };
    const data = await ledger(tx, ctx, p.id);
    await audit(tx, ctx, "BILLING_ACCOUNT_VIEWED", "Patient", p.id);
    return {
      patient: { ...p, dateOfBirth: p.dateOfBirth.toISOString().slice(0, 10) },
      invoices: await invoiceViews(tx, ctx, p.id),
      ...data,
      totals: accountTotals(data.entries, data.allocations),
      remittances: (
        await tx.remittance.findMany({
          where: { practiceId: ctx.practiceId, patientId: p.id },
          select: { id: true, status: true, normalized: true, postings: { select: { id: true } } },
          orderBy: { createdAt: "desc" },
        })
      ).map((r) => ({
        id: r.id,
        status: r.status,
        reference: (r.normalized as { reference?: string } | null)?.reference || "Invalid source",
        postingIds: r.postings.map((p) => p.id),
      })),
    };
  });
}
export async function invoiceWorkspace(ctx: Context, invoiceId: string): Promise<InvoiceWorkspace> {
  await authorize(ctx, "billing");
  id.parse(invoiceId);
  const info = await inPractice(ctx.practiceId, (tx) =>
    tx.billingInvoice.findFirst({
      where: { id: invoiceId, practiceId: ctx.practiceId },
      select: { patientId: true },
    }),
  );
  if (!info) throw new Error("Invoice not found.");
  const account = await billingAccount(ctx, info.patientId),
    invoice = account.invoices.find((i) => i.id === invoiceId)!;
  const providers = await inPractice(ctx.practiceId, async (tx) =>
    (
      await tx.membership.findMany({
        where: {
          practiceId: ctx.practiceId,
          active: true,
          roles: { has: "OPTOMETRIST" },
          user: { active: true },
        },
        include: { user: { select: { id: true, name: true } } },
      })
    ).map((m) => m.user),
  );
  if (invoice.data.source && !providers.some((p) => p.id === invoice.data.source!.providerId))
    providers.push({ id: invoice.data.source.providerId, name: invoice.data.source.providerName });
  return { invoice, account, catalog: await billingCatalog(ctx), providers };
}
const financialBase = { patientId: id, accountVersion: refVersion, operationKey: z.uuid() };
type FinancialInput = {
  patientId: string;
  accountVersion: number;
  operationKey: string;
  invoiceId?: string;
};
export async function financial(
  ctx: Pick<Context, "practiceId" | "userId" | "name">,
  kind: string,
  data: FinancialInput,
  handler: (
    tx: Tx,
    p: Awaited<ReturnType<typeof patientLock>>,
    operationId: string,
  ) => Promise<void>,
) {
  return inPractice(ctx.practiceId, (tx) => financialTx(tx, ctx, kind, data, handler));
}
export async function financialTx(
  tx: Tx,
  ctx: Pick<Context, "practiceId" | "userId" | "name">,
  kind: string,
  data: FinancialInput,
  handler: (
    tx: Tx,
    p: Awaited<ReturnType<typeof patientLock>>,
    operationId: string,
  ) => Promise<void>,
) {
  const fingerprint = createHash("sha256").update(JSON.stringify({ kind, data })).digest("hex");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":billing-operation:" + data.operationKey}))`;
  const existing = await tx.billingOperation.findUnique({
    where: {
      practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: data.operationKey },
    },
  });
  if (existing) {
    if (existing.patientId !== data.patientId || existing.fingerprint !== fingerprint)
      throw new Error(
        "This financial operation key was used for different details. Reload before starting a new operation.",
      );
    return existing.result as { patientId: string; id?: string; entryId?: string };
  }
  const patient = await patientLock(tx, ctx, data.patientId);
  if (patient.billingVersion !== data.accountVersion)
    throw new Error(
      "This account changed in another session. Your entries remain here. Reload the latest balance before posting.",
    );
  const operationId = randomUUID(),
    result = {
      patientId: data.patientId,
      ...(data.invoiceId ? { id: data.invoiceId } : {}),
      ...(kind === "PAYMENT" ? { entryId: operationId } : {}),
    };
  await tx.billingOperation.create({
    data: {
      id: operationId,
      practiceId: ctx.practiceId,
      patientId: data.patientId,
      operationKey: data.operationKey,
      kind,
      fingerprint,
      result,
      ...actor(ctx),
    },
  });
  await handler(tx, patient, operationId);
  const amounts = await ledger(tx, ctx, data.patientId);
  accountTotals(amounts.entries, amounts.allocations);
  await tx.patient.update({
    where: { id: data.patientId },
    data: { billingVersion: { increment: 1 } },
  });
  return result;
}
export async function nextNumber(
  tx: Tx,
  ctx: Pick<Context, "practiceId">,
  kind: "invoice" | "receipt",
) {
  const row = await tx.billingCounter.upsert({
    where: { practiceId: ctx.practiceId },
    create: { practiceId: ctx.practiceId, [kind]: 1 },
    update: { [kind]: { increment: 1 } },
  });
  return `${kind === "invoice" ? "INV" : "RCPT"}-${String(row[kind]).padStart(6, "0")}`;
}
export async function issueInvoice(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => issueInvoiceTx(tx, ctx, input));
}
export async function issueInvoiceTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "billing");
  const d = z
    .strictObject({
      ...financialBase,
      invoiceId: id,
      version: z.number().int().positive(),
      confirmed: z.literal(true),
    })
    .parse(input);
  return financialTx(tx, ctx, "ISSUE", d, async (tx, patient, operationId) => {
    const invoice = await tx.billingInvoice.findFirst({
      where: { id: d.invoiceId, practiceId: ctx.practiceId, patientId: d.patientId },
    });
    if (
      !invoice ||
      invoice.status !== "REVIEWED" ||
      invoice.version !== d.version ||
      !invoice.reviewedSnapshot
    )
      throw new Error("Review the latest invoice before issuing it.");
    const reviewed = invoice.reviewedSnapshot as {
      data: InvoiceDraft;
      patient: InvoiceSnapshot["patient"];
      demographicsVersion: number;
      reviewedBy: string;
      reviewedAt: string;
    };
    if (reviewed.demographicsVersion !== patient.demographicsVersion)
      throw new Error(
        "Patient details changed after review. Review the invoice again before issuing.",
      );
    const data = draftSchema.parse(invoice.data),
      number = await nextNumber(tx, ctx, "invoice"),
      issuedAt = new Date();
    const patientMinor = sumMoney(
        data.lines.filter((l) => l.responsibility === "PATIENT").map((l) => l.amountMinor),
      ),
      insuranceMinor = sumMoney(
        data.lines
          .filter((l) => l.responsibility === "INSURANCE_PENDING")
          .map((l) => l.amountMinor),
      );
    const snapshot: InvoiceSnapshot = {
      number,
      patient: reviewed.patient,
      practice: { name: ctx.practiceName, address: ctx.address },
      data,
      totalMinor: invoice.totalMinor,
      patientMinor,
      insuranceMinor,
      issuedBy: ctx.name,
      issuedAt: issuedAt.toISOString(),
      reviewedBy: reviewed.reviewedBy,
      reviewedAt: reviewed.reviewedAt,
    };
    const pdf = await textPdf(ctx.practiceName, ctx.address, [
      ["Invoice", `${number} | Issued ${snapshot.issuedAt}`],
      [
        "Patient",
        `${snapshot.patient.firstName} ${snapshot.patient.lastName} | ${snapshot.patient.mrn}`,
      ],
      ...data.lines.map((l): [string, string] => [
        `${l.serviceDate} | ${l.description}`,
        `${l.procedureCode || "No procedure code"} ${l.modifiers} | Provider ${l.providerName} | ${l.units} x ${money(l.unitPriceMinor)} = ${money(l.amountMinor)} | ${l.responsibility === "PATIENT" ? "Patient responsibility confirmed" : "Insurance pending; not confirmed patient responsibility"}`,
      ]),
      ["Total recorded charges", money(invoice.totalMinor)],
      ["Patient-assigned charges", money(patientMinor)],
      ["Insurance-pending charges", money(insuranceMinor)],
      ["Responsibility basis", data.responsibilityNote],
      ["Notes", data.notes || "None"],
      [
        "Review and issuance",
        `${snapshot.reviewedBy} reviewed ${snapshot.reviewedAt}; ${ctx.name} issued ${snapshot.issuedAt}`,
      ],
      [
        "Record",
        "Original invoice. Later payments, corrections and voids are recorded separately in the account ledger.",
      ],
    ]);
    await tx.billingInvoice.update({
      where: { id: invoice.id },
      data: {
        status: "ISSUED",
        number,
        issuedAt,
        issuedSnapshot: json(snapshot),
        pdfBytes: pdf,
        version: { increment: 1 },
      },
    });
    for (const line of data.lines)
      if (line.amountMinor)
        await tx.billingEntry.create({
          data: {
            practiceId: ctx.practiceId,
            patientId: d.patientId,
            operationId,
            invoiceId: invoice.id,
            lineId: line.id,
            kind: "CHARGE",
            responsibility: line.responsibility,
            amountMinor: line.amountMinor,
            description: line.description,
            ...actor(ctx),
          },
        });
    await event(tx, ctx, invoice, "INVOICE_ISSUED", {
      number,
      totalMinor: invoice.totalMinor,
      patientMinor,
      insuranceMinor,
    });
  });
}
export async function recordPayment(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => recordPaymentTx(tx, ctx, input));
}
export async function recordPaymentTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "billing");
  const d = z
      .strictObject({
        ...financialBase,
        invoiceId: id.optional(),
        amount: moneySchema,
        method: z.enum(["CASH", "CHECK", "EXTERNAL_CARD", "BANK_TRANSFER", "OTHER"]),
        reference: z.string().trim().max(120),
        note: z.string().trim().min(3).max(1000),
        received: z.literal(true),
      })
      .parse(input),
    amount = parseMoney(d.amount);
  if (!amount) throw new Error("Payment amount must be greater than zero.");
  if (d.method !== "CASH" && d.reference.length < 3)
    throw new Error("Record an external receipt or payment reference.");
  if (d.method === "EXTERNAL_CARD" && /(?:\d[ -]?){13,19}/.test(d.reference))
    throw new Error("Use the processor receipt reference, not a card number.");
  return financialTx(tx, ctx, "PAYMENT", d, async (tx, p, operationId) => {
    let applied = 0,
      invoiceNumber: string | null = null;
    if (d.invoiceId) {
      const invoice = await tx.billingInvoice.findFirst({
        where: {
          id: d.invoiceId,
          patientId: d.patientId,
          practiceId: ctx.practiceId,
          status: "ISSUED",
        },
      });
      if (!invoice) throw new Error("Choose an issued invoice belonging to this patient.");
      const rows = await ledger(tx, ctx, d.patientId),
        balance = invoiceBalance(invoice.id, rows.entries, rows.allocations);
      if (balance.patientMinor <= 0)
        throw new Error(
          "This invoice has no confirmed patient balance. Record unapplied account credit instead.",
        );
      applied = Math.min(amount, balance.patientMinor);
      invoiceNumber = invoice.number;
    }
    const receiptNumber = await nextNumber(tx, ctx, "receipt"),
      receiptAt = new Date().toISOString(),
      snapshot = {
        receiptNumber,
        patient: { firstName: p.firstName, lastName: p.lastName, mrn: p.mrn },
        practice: { name: ctx.practiceName, address: ctx.address },
        amountMinor: amount,
        appliedMinor: applied,
        unallocatedMinor: amount - applied,
        invoiceId: d.invoiceId || null,
        invoiceNumber,
        method: d.method,
        reference: d.reference,
        note: d.note,
        recordedBy: ctx.name,
        recordedAt: receiptAt,
      };
    const pdf = await textPdf(ctx.practiceName, ctx.address, [
      ["Manual payment receipt", `${receiptNumber} | ${receiptAt}`],
      ["Patient", `${p.firstName} ${p.lastName} | ${p.mrn}`],
      ["Payment recorded", `${money(amount)} | ${d.method.toLowerCase().replaceAll("_", " ")}`],
      ["External reference", d.reference || "Cash received"],
      ["Applied at receipt", `${money(applied)}${invoiceNumber ? ` to ${invoiceNumber}` : ""}`],
      ["Unallocated credit at receipt", money(amount - applied)],
      ["Recorded by", ctx.name],
      ["Note", d.note],
      [
        "Scope",
        "This records a payment received outside this application. It does not process a card charge or transfer funds. Later allocation or correction history remains in the account ledger.",
      ],
    ]);
    await tx.billingEntry.create({
      data: {
        id: operationId,
        practiceId: ctx.practiceId,
        patientId: p.id,
        operationId,
        kind: "PAYMENT",
        amountMinor: -amount,
        description: d.note,
        method: d.method,
        reference: d.reference,
        receiptNumber,
        receiptSnapshot: json(snapshot),
        pdfBytes: pdf,
        ...actor(ctx),
      },
    });
    if (applied && d.invoiceId)
      await tx.billingAllocation.create({
        data: {
          practiceId: ctx.practiceId,
          patientId: p.id,
          operationId,
          invoiceId: d.invoiceId,
          sourceEntryId: operationId,
          amountMinor: applied,
          reason: "Applied when the manual payment was recorded",
          ...actor(ctx),
        },
      });
    await audit(tx, ctx, "BILLING_PAYMENT_RECORDED", "Patient", p.id, {
      entryId: operationId,
      receiptNumber,
      amountMinor: amount,
    });
  });
}
export async function allocateCredit(ctx: Context, input: unknown) {
  await authorize(ctx, "billing");
  const d = z
      .strictObject({ ...financialBase, invoiceId: id, sourceEntryId: id, amount: moneySchema })
      .parse(input),
    amount = parseMoney(d.amount);
  if (!amount) throw new Error("Allocation must be greater than zero.");
  return financial(ctx, "ALLOCATE", d, async (tx, p, operationId) => {
    const invoice = await tx.billingInvoice.findFirst({
      where: { id: d.invoiceId, patientId: p.id, practiceId: ctx.practiceId, status: "ISSUED" },
    });
    if (!invoice) throw new Error("Choose an issued invoice belonging to this patient.");
    const data = await ledger(tx, ctx, p.id);
    if (amount > paymentAvailable(d.sourceEntryId, data.entries, data.allocations))
      throw new Error("The payment no longer has enough unallocated credit.");
    if (amount > invoiceBalance(invoice.id, data.entries, data.allocations).patientMinor)
      throw new Error("Allocation exceeds the confirmed patient balance.");
    const row = await tx.billingAllocation.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        operationId,
        invoiceId: invoice.id,
        sourceEntryId: d.sourceEntryId,
        amountMinor: amount,
        reason: "Staff applied existing account credit",
        ...actor(ctx),
      },
    });
    await audit(tx, ctx, "BILLING_CREDIT_ALLOCATED", "Patient", p.id, {
      invoiceId: invoice.id,
      allocationId: row.id,
      amountMinor: amount,
    });
  });
}
export async function adjustInvoice(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => adjustInvoiceTx(tx, ctx, input));
}
export async function adjustInvoiceTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "billingAdjust");
  const d = z
      .strictObject({
        ...financialBase,
        invoiceId: id,
        responsibility: z.enum(["PATIENT", "INSURANCE_PENDING"]),
        amount: moneySchema,
        reason: z.string().trim().min(3).max(1000),
      })
      .parse(input),
    amount = parseMoney(d.amount);
  if (!amount) throw new Error("Adjustment must be greater than zero.");
  return financialTx(tx, ctx, "ADJUST", d, async (tx, p, operationId) => {
    const invoice = await tx.billingInvoice.findFirst({
      where: { id: d.invoiceId, patientId: p.id, practiceId: ctx.practiceId, status: "ISSUED" },
    });
    if (!invoice) throw new Error("Choose an issued invoice belonging to this patient.");
    if (
      d.responsibility === "INSURANCE_PENDING" &&
      (await tx.remittance.findFirst({
        where: { practiceId: ctx.practiceId, invoiceId: invoice.id, status: "POSTED" },
      }))
    )
      throw new Error(
        "Reverse the active remittance posting before correcting insurance-pending charges.",
      );
    if (
      d.responsibility === "INSURANCE_PENDING" &&
      (await tx.claim.findFirst({
        where: {
          practiceId: ctx.practiceId,
          invoiceId: invoice.id,
          status: { in: ["QUEUED", "UNKNOWN", "ACCEPTED"] },
        },
      }))
    )
      throw new Error(
        "Close the active claim simulation before correcting its insurance-pending charges.",
      );
    const data = await ledger(tx, ctx, p.id),
      balance = invoiceBalance(invoice.id, data.entries, data.allocations);
    if (amount > (d.responsibility === "PATIENT" ? balance.patientMinor : balance.insuranceMinor))
      throw new Error(
        "Credit exceeds the remaining balance in that responsibility bucket. Unapply payments before correcting paid charges.",
      );
    await tx.billingEntry.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        operationId,
        invoiceId: invoice.id,
        kind: "ADJUSTMENT",
        responsibility: d.responsibility,
        amountMinor: -amount,
        description: d.reason,
        ...actor(ctx),
      },
    });
    await audit(tx, ctx, "BILLING_ADJUSTMENT_RECORDED", "Patient", p.id, {
      invoiceId: invoice.id,
      amountMinor: amount,
      responsibility: d.responsibility,
    });
  });
}
export async function reverseAllocation(ctx: Context, input: unknown) {
  await authorize(ctx, "billingAdjust");
  const d = z
    .strictObject({
      ...financialBase,
      allocationId: id,
      reason: z.string().trim().min(3).max(1000),
    })
    .parse(input);
  return financial(ctx, "UNALLOCATE", d, async (tx, p, operationId) => {
    const original = await tx.billingAllocation.findFirst({
      where: { id: d.allocationId, patientId: p.id, practiceId: ctx.practiceId },
    });
    if (
      !original ||
      original.reversesId ||
      (await tx.billingAllocation.findFirst({
        where: { practiceId: ctx.practiceId, reversesId: original.id },
      }))
    )
      throw new Error("This allocation is unavailable or already reversed.");
    await tx.billingAllocation.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        operationId,
        invoiceId: original.invoiceId,
        sourceEntryId: original.sourceEntryId,
        amountMinor: -original.amountMinor,
        reversesId: original.id,
        reason: d.reason,
        ...actor(ctx),
      },
    });
    await audit(tx, ctx, "BILLING_ALLOCATION_REVERSED", "Patient", p.id, {
      allocationId: original.id,
    });
  });
}
export async function reverseEntry(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => reverseEntryTx(tx, ctx, input));
}
export async function reverseEntryTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "billingAdjust");
  const d = z
    .strictObject({ ...financialBase, entryId: id, reason: z.string().trim().min(3).max(1000) })
    .parse(input);
  return financialTx(tx, ctx, "REVERSE", d, async (tx, p, operationId) => {
    const data = await ledger(tx, ctx, p.id),
      original = data.entries.find((e) => e.id === d.entryId);
    if (
      !original ||
      !["PAYMENT", "ADJUSTMENT"].includes(original.kind) ||
      data.entries.some((e) => e.reversesId === original.id)
    )
      throw new Error("Only an unreversed payment or adjustment can be corrected this way.");
    if (
      original.kind === "PAYMENT" &&
      paymentAvailable(original.id, data.entries, data.allocations) !== -original.amountMinor
    )
      throw new Error("Unapply this payment’s allocations before reversing the payment record.");
    if (
      original.invoiceId &&
      !(await tx.billingInvoice.findFirst({
        where: {
          id: original.invoiceId,
          practiceId: ctx.practiceId,
          patientId: p.id,
          status: "ISSUED",
        },
      }))
    )
      throw new Error("Corrections cannot alter a voided invoice.");
    await tx.billingEntry.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        operationId,
        invoiceId: original.invoiceId,
        kind: "REVERSAL",
        responsibility: original.responsibility,
        amountMinor: -original.amountMinor,
        description: d.reason,
        reversesId: original.id,
        ...actor(ctx),
      },
    });
    await audit(tx, ctx, "BILLING_ENTRY_REVERSED", "Patient", p.id, { entryId: original.id });
  });
}
export async function voidInvoice(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => voidInvoiceTx(tx, ctx, input));
}
export async function voidInvoiceTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "billing");
  const d = z
    .strictObject({
      ...financialBase,
      invoiceId: id,
      version: z.number().int().positive(),
      reason: z.string().trim().min(3).max(1000),
    })
    .parse(input);
  return financialTx(tx, ctx, "VOID", d, async (tx, p, operationId) => {
    const invoice = await tx.billingInvoice.findFirst({
      where: { id: d.invoiceId, patientId: p.id, practiceId: ctx.practiceId },
    });
    if (!invoice || invoice.status === "VOID" || invoice.version !== d.version)
      throw new Error("The invoice changed or is already void. Reload before continuing.");
    if (invoice.status === "ISSUED") await authorize(ctx, "billingAdjust");
    if (
      await tx.remittance.findFirst({
        where: { practiceId: ctx.practiceId, invoiceId: invoice.id, status: "POSTED" },
      })
    )
      throw new Error("Reverse the active remittance posting before voiding this invoice.");
    if (
      await tx.claim.findFirst({
        where: {
          practiceId: ctx.practiceId,
          invoiceId: invoice.id,
          status: { in: ["QUEUED", "UNKNOWN", "ACCEPTED"] },
        },
      })
    )
      throw new Error(
        "A claim simulation is queued, accepted, or unresolved for this invoice. An administrator must close the local simulation before voiding the invoice.",
      );
    const data = await ledger(tx, ctx, p.id);
    for (const allocation of data.allocations.filter(
      (a) =>
        a.invoiceId === invoice.id &&
        !a.reversesId &&
        !data.allocations.some((b) => b.reversesId === a.id),
    ))
      await tx.billingAllocation.create({
        data: {
          practiceId: ctx.practiceId,
          patientId: p.id,
          operationId,
          invoiceId: invoice.id,
          sourceEntryId: allocation.sourceEntryId,
          amountMinor: -allocation.amountMinor,
          reversesId: allocation.id,
          reason: `Invoice void: ${d.reason}`,
          ...actor(ctx),
        },
      });
    for (const responsibility of ["PATIENT", "INSURANCE_PENDING"]) {
      const amount = sumMoney(
        data.entries
          .filter((e) => e.invoiceId === invoice.id && e.responsibility === responsibility)
          .map((e) => e.amountMinor),
      );
      if (amount > 0)
        await tx.billingEntry.create({
          data: {
            practiceId: ctx.practiceId,
            patientId: p.id,
            operationId,
            invoiceId: invoice.id,
            kind: "VOID",
            responsibility,
            amountMinor: -amount,
            description: d.reason,
            ...actor(ctx),
          },
        });
    }
    await tx.billingInvoice.update({
      where: { id: invoice.id },
      data: {
        status: "VOID",
        voidedAt: new Date(),
        voidReason: d.reason,
        version: { increment: 1 },
      },
    });
    await event(tx, ctx, invoice, "INVOICE_VOIDED", {
      reason: d.reason,
      originalNumber: invoice.number,
    });
  });
}
export async function billingDashboard(ctx: Context, query = "") {
  await authorize(ctx, "billing");
  z.string().max(100).parse(query);
  return inPractice(ctx.practiceId, async (tx) => {
    const name = query.trim();
    const patientFilter = name
      ? {
          OR: [
            { firstName: { contains: name, mode: "insensitive" as const } },
            { lastName: { contains: name, mode: "insensitive" as const } },
            { mrn: { contains: name, mode: "insensitive" as const } },
          ],
        }
      : {};
    const visits = await tx.encounter.findMany({
      where: {
        practiceId: ctx.practiceId,
        status: "SIGNED",
        patient: patientFilter,
        billingInvoices: { none: { status: { not: "VOID" } } },
      },
      select: {
        id: true,
        patientId: true,
        createdAt: true,
        signedAt: true,
        signedBy: true,
        procedureCodes: true,
        diagnosis: true,
        patient: { select: { firstName: true, lastName: true, mrn: true } },
      },
      orderBy: { signedAt: "desc" },
      take: 101,
    });
    const invoices = await tx.billingInvoice.findMany({
      where: { practiceId: ctx.practiceId, patient: patientFilter },
      select: {
        id: true,
        patientId: true,
        number: true,
        status: true,
        totalMinor: true,
        createdAt: true,
        patient: { select: { firstName: true, lastName: true, mrn: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 101,
    });
    await audit(tx, ctx, "BILLING_WORKSPACE_VIEWED", "Billing", ctx.practiceId);
    return {
      visits: visits.slice(0, 100).map((v) => ({
        ...v,
        createdAt: v.createdAt.toISOString(),
        signedAt: v.signedAt?.toISOString() || null,
      })),
      invoices: invoices.slice(0, 100).map((i) => ({ ...i, createdAt: i.createdAt.toISOString() })),
      moreVisits: visits.length > 100,
      moreInvoices: invoices.length > 100,
    };
  });
}
export async function billingPdf(ctx: Context, kind: "INVOICE" | "RECEIPT", recordId: string) {
  await authorize(ctx, "billing");
  id.parse(recordId);
  return inPractice(ctx.practiceId, async (tx) => {
    if (kind === "INVOICE") {
      const row = await tx.billingInvoice.findFirst({
        where: { id: recordId, practiceId: ctx.practiceId },
      });
      if (!row?.pdfBytes) throw new Error("Original invoice PDF unavailable.");
      await audit(tx, ctx, "BILLING_INVOICE_PDF_VIEWED", "Patient", row.patientId, {
        invoiceId: row.id,
      });
      return { bytes: row.pdfBytes, name: `${row.number}-original.pdf` };
    }
    const row = await tx.billingEntry.findFirst({
      where: { id: recordId, practiceId: ctx.practiceId, kind: "PAYMENT" },
    });
    if (!row?.pdfBytes) throw new Error("Receipt PDF unavailable.");
    await audit(tx, ctx, "BILLING_RECEIPT_PDF_VIEWED", "Patient", row.patientId, {
      entryId: row.id,
    });
    return { bytes: row.pdfBytes, name: `${row.receiptNumber}-original.pdf` };
  });
}
