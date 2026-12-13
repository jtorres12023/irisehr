import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { inPractice, type Tx } from "../db";
import { authorize, audit, can, type Context } from "../auth";
import { accountSource } from "../collections/service";
import { consentStatuses, type ContactPreference } from "../collections/contract";
import { patientLock } from "../billing/service";
import { parseMoney, moneySchema } from "../billing/contract";
import { todayKey } from "../format";
import { maskRecipient } from "../scheduling/notifications";
import { inPortal, inPortalTx, portalEvent, adult, type PortalContext } from "./auth";
import { messageSchema, operationKey, type PaymentPlan } from "./contract";
export const asJson = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export async function portalMutation(
  ctx: PortalContext,
  kind: string,
  input: { operationKey: string },
  run: (tx: Tx, p: Awaited<ReturnType<typeof patientLock>>) => Promise<{ id: string }>,
  validateReplay?: (tx: Tx) => Promise<void>,
) {
  return inPractice(ctx.practiceId, (tx) =>
    portalMutationTx(tx, ctx, kind, input, run, validateReplay),
  );
}
export async function portalMutationTx(
  tx: Tx,
  ctx: PortalContext,
  kind: string,
  input: { operationKey: string },
  run: (tx: Tx, p: Awaited<ReturnType<typeof patientLock>>) => Promise<{ id: string }>,
  validateReplay?: (tx: Tx) => Promise<void>,
) {
  const fingerprint = hash({ kind, input });
  return (async () => {
    return inPortalTx(tx, ctx, async (tx, p) => {
      await validateReplay?.(tx);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":portal:" + ctx.accessId + ":" + input.operationKey}))`;
      const old = await tx.portalRequest.findUnique({
        where: {
          practiceId_accessId_operationKey: {
            practiceId: ctx.practiceId,
            accessId: ctx.accessId,
            operationKey: input.operationKey,
          },
        },
      });
      if (old) {
        if (old.fingerprint !== fingerprint)
          throw new Error("This request key was used for different details.");
        return old.result as { id: string };
      }
      const result = await run(tx, p);
      await tx.portalRequest.create({
        data: {
          practiceId: ctx.practiceId,
          patientId: ctx.patientId,
          accessId: ctx.accessId,
          operationKey: input.operationKey,
          fingerprint,
          result,
        },
      });
      return result;
    });
  })();
}
export async function portalWorkspace(ctx: PortalContext) {
  return inPortal(ctx, async (tx, p) => {
    const s = await accountSource(tx, ctx, p),
      statements = await tx.billingStatement.findMany({
        where: { practiceId: ctx.practiceId, patientId: p.id },
        select: {
          id: true,
          number: true,
          status: true,
          sourceFingerprint: true,
          createdAt: true,
          snapshot: true,
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prefs = await tx.billingContactPreference.findUnique({
        where: { practiceId_patientId: { practiceId: ctx.practiceId, patientId: p.id } },
      }),
      threads = await tx.portalThread.findMany({
        where: { practiceId: ctx.practiceId, patientId: p.id },
        include: {
          messages: {
            orderBy: { createdAt: "asc" },
            select: { id: true, sender: true, body: true, createdAt: true },
          },
        },
        orderBy: { updatedAt: "desc" },
        take: 50,
      }),
      intents = await tx.portalPaymentIntent.findMany({
        where: { practiceId: ctx.practiceId, patientId: p.id },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: p.id },
      "ACCOUNT_VIEWED",
      {},
      `portal:${ctx.accessId}`,
      ctx.name,
    );
    return {
      name: ctx.name,
      practiceName: ctx.practiceName,
      patientId: p.id,
      summary: {
        requestedMinor: s.summary.requestedMinor,
        patientMinor: s.summary.patientMinor,
        insuranceMinor: s.summary.insuranceMinor,
        creditMinor: s.summary.creditMinor,
        heldMinor: s.summary.heldMinor,
        deferredMinor: s.summary.deferredMinor,
      },
      sourceFingerprint: s.sourceFingerprint,
      preferences: {
        version: prefs?.version || 0,
        email: (prefs?.data as unknown as ContactPreference | null)?.email.status || "UNKNOWN",
        sms: (prefs?.data as unknown as ContactPreference | null)?.sms.status || "UNKNOWN",
        emailMasked: p.email ? maskRecipient(p.email, "EMAIL") : "Not recorded",
        phoneMasked: p.phone ? maskRecipient(p.phone, "SMS") : "Not recorded",
      },
      invoices: s.account.invoices
        .filter((i) => i.number)
        .map((i) => ({
          id: i.id,
          number: i.number!,
          status: i.status,
          patientMinor: s.summary.balances.find((b) => b.invoiceId === i.id)!.patientMinor,
          insuranceMinor: s.summary.balances.find((b) => b.invoiceId === i.id)!.insuranceMinor,
          services: i.data.lines.map((l) => ({
            description: l.description,
            date: l.serviceDate,
            units: l.units,
            billedMinor: l.amountMinor,
          })),
        })),
      receipts: s.account.entries
        .filter((e) => e.kind === "PAYMENT" && e.receiptNumber)
        .map((e) => ({
          id: e.id,
          number: e.receiptNumber!,
          amountMinor: -e.amountMinor,
          createdAt: e.createdAt,
          reversed: s.account.entries.some((r) => r.reversesId === e.id),
        })),
      statements: statements.map((st) => ({
        id: st.id,
        number: st.number,
        status: st.status,
        createdAt: st.createdAt.toISOString(),
        requestedMinor: (st.snapshot as { summary: { requestedMinor: number } }).summary
          .requestedMinor,
        stale: st.sourceFingerprint !== s.sourceFingerprint,
      })),
      threads: threads.map((t) => ({
        id: t.id,
        subject: t.subject,
        kind: t.kind,
        status: t.status,
        version: t.version,
        invoiceNumber: s.account.invoices.find((i) => i.id === t.invoiceId)?.number || null,
        messages: t.messages.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })),
      })),
      payments: intents.map((i) => ({
        id: i.id,
        amountMinor: i.amountMinor,
        status: i.status,
        reason:
          i.status === "REQUIRES_REVIEW"
            ? "This payment needs practice review. Please contact the practice before starting another."
            : i.status === "UNKNOWN"
              ? "The outcome is uncertain. Check this original payment before starting another."
              : i.status === "FAILED"
                ? "The sandbox payment was declined. No ledger payment was posted."
                : i.status === "CANCELLED"
                  ? "This sandbox payment attempt was closed without posting a new payment."
                  : null,
        reversed: Boolean(
          i.receiptEntryId && s.account.entries.some((r) => r.reversesId === i.receiptEntryId),
        ),
        receiptEntryId: i.receiptEntryId,
        createdAt: i.createdAt.toISOString(),
      })),
    };
  });
}
export type PortalWorkspace = Awaited<ReturnType<typeof portalWorkspace>>;
export async function changePortalPreferences(ctx: PortalContext, input: unknown) {
  const d = z
    .strictObject({
      operationKey,
      version: z.number().int().nonnegative(),
      email: z.enum(consentStatuses),
      sms: z.enum(consentStatuses),
      confirmed: z.boolean(),
    })
    .parse(input);
  return portalMutation(ctx, "PREFERENCES", d, async (tx, p) => {
    const old = await tx.billingContactPreference.findUnique({
      where: { practiceId_patientId: { practiceId: ctx.practiceId, patientId: p.id } },
    });
    if ((old?.version || 0) !== d.version)
      throw new Error("Preferences changed. Reload before updating.");
    if ([d.email, d.sms].includes("GRANTED") && !d.confirmed)
      throw new Error("Confirm your contact choices before opting in.");
    if (
      (d.email === "GRANTED" && !z.email().safeParse(p.email).success) ||
      (d.sms === "GRANTED" && !/^\+[1-9]\d{7,14}$/.test(p.phone))
    )
      throw new Error("Contact the practice to verify your current contact details.");
    const data: ContactPreference = {
        email: { status: d.email, recipient: p.email },
        sms: { status: d.sms, recipient: p.phone },
        demographicsVersion: p.demographicsVersion,
        reference: "Patient portal self-service billing notification choice",
        recordedBy: ctx.name,
        recordedAt: new Date().toISOString(),
      },
      values = { data: asJson(data), actorId: `portal:${ctx.accessId}`, actorName: ctx.name };
    const row = old
      ? await tx.billingContactPreference.update({
          where: { id: old.id },
          data: { ...values, version: { increment: 1 } },
        })
      : await tx.billingContactPreference.create({
          data: { practiceId: ctx.practiceId, patientId: p.id, ...values },
        });
    await tx.collectionEvent.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        kind: "PORTAL_PREFERENCES_UPDATED",
        data: asJson({ before: old?.data || {}, after: data }),
        actorId: `portal:${ctx.accessId}`,
        actorName: ctx.name,
      },
    });
    await tx.patient.update({
      where: { id: p.id },
      data: { collectionsVersion: { increment: 1 } },
    });
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: p.id },
      "PREFERENCES_UPDATED",
      { version: row.version },
      `portal:${ctx.accessId}`,
      ctx.name,
    );
    return { id: row.id };
  });
}
export async function createPortalThread(ctx: PortalContext, input: unknown) {
  const d = z
    .strictObject({
      operationKey,
      kind: z.enum(["QUESTION", "DISPUTE"]),
      invoiceId: z.string().max(200),
      subject: z.string().trim().min(3).max(120),
      message: messageSchema,
      holdConfirmed: z.boolean(),
    })
    .parse(input);
  return portalMutation(ctx, "THREAD_CREATE", d, async (tx, p) => {
    if (
      (await tx.portalThread.count({
        where: {
          practiceId: ctx.practiceId,
          patientId: p.id,
          createdAt: { gte: new Date(Date.now() - 86400000) },
        },
      })) >= 20
    )
      throw new Error("Please contact the practice before opening more requests today.");
    const source = await accountSource(tx, ctx, p),
      invoice = d.invoiceId ? source.account.invoices.find((i) => i.id === d.invoiceId) : null;
    if (d.invoiceId && !invoice) throw new Error("Invoice not found.");
    if (
      d.kind === "DISPUTE" &&
      (!d.holdConfirmed ||
        !invoice ||
        invoice.status !== "ISSUED" ||
        source.summary.balances.find((b) => b.invoiceId === invoice.id)!.patientMinor <= 0)
    )
      throw new Error(
        "Choose an issued invoice with patient responsibility and confirm the hold request.",
      );
    if (
      d.kind === "DISPUTE" &&
      (await tx.portalThread.findFirst({
        where: {
          practiceId: ctx.practiceId,
          patientId: p.id,
          invoiceId: d.invoiceId,
          kind: "DISPUTE",
          status: { not: "RESOLVED" },
        },
      }))
    )
      throw new Error("A dispute is already open for this invoice. Add a message to it.");
    const existing =
      d.kind === "DISPUTE"
        ? await tx.collectionTask.findFirst({
            where: {
              practiceId: ctx.practiceId,
              patientId: p.id,
              invoiceId: d.invoiceId,
              kind: "DISPUTE",
              status: { in: ["OPEN", "IN_PROGRESS"] },
            },
          })
        : null;
    const task =
      existing ||
      (await tx.collectionTask.create({
        data: {
          practiceId: ctx.practiceId,
          patientId: p.id,
          invoiceId: d.invoiceId || null,
          kind: d.kind === "DISPUTE" ? "DISPUTE" : "PATIENT_FOLLOWUP",
          title: `Portal: ${d.subject}`,
          note: "Patient portal billing request. Review the patient portal thread before resolving this task or hold.",
          dueOn: todayKey(ctx.timezone),
          actorId: `portal:${ctx.accessId}`,
          actorName: ctx.name,
        },
      }));
    const row = await tx.portalThread.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        invoiceId: d.invoiceId || null,
        kind: d.kind,
        subject: d.subject,
        taskId: task.id,
      },
    });
    await tx.portalMessage.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        threadId: row.id,
        sender: "PATIENT",
        body: d.message,
        actorId: `portal:${ctx.accessId}`,
        actorName: ctx.name,
      },
    });
    await tx.patient.update({
      where: { id: p.id },
      data: { collectionsVersion: { increment: 1 } },
    });
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: p.id },
      "THREAD_CREATED",
      { threadId: row.id, kind: d.kind, taskId: task.id },
      `portal:${ctx.accessId}`,
      ctx.name,
    );
    return { id: row.id };
  });
}
export async function appendPortalMessage(ctx: PortalContext, input: unknown) {
  const d = z
    .strictObject({
      operationKey,
      threadId: z.string().min(1).max(200),
      version: z.number().int().positive(),
      message: messageSchema,
    })
    .parse(input);
  return portalMutation(ctx, "MESSAGE", d, async (tx, p) => {
    const t = await tx.portalThread.findFirst({
      where: { id: d.threadId, practiceId: ctx.practiceId, patientId: p.id },
    });
    if (!t || t.version !== d.version || t.status === "RESOLVED")
      throw new Error("This request changed or is resolved. Reload before replying.");
    if (
      (await tx.portalMessage.count({
        where: {
          practiceId: ctx.practiceId,
          patientId: p.id,
          sender: "PATIENT",
          createdAt: { gte: new Date(Date.now() - 86400000) },
        },
      })) >= 100
    )
      throw new Error("Please contact the practice before sending more messages today.");
    await tx.portalMessage.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        threadId: t.id,
        sender: "PATIENT",
        body: d.message,
        actorId: `portal:${ctx.accessId}`,
        actorName: ctx.name,
      },
    });
    await tx.portalThread.update({ where: { id: t.id }, data: { version: { increment: 1 } } });
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: p.id },
      "MESSAGE_ADDED",
      { threadId: t.id },
      `portal:${ctx.accessId}`,
      ctx.name,
    );
    return { id: t.id };
  });
}
export async function createPortalPayment(ctx: PortalContext, input: unknown) {
  const d = z
    .strictObject({
      operationKey,
      sourceFingerprint: z.string().length(64),
      amount: z.union([moneySchema, z.literal("")]),
    })
    .parse(input);
  return portalMutation(ctx, "PAYMENT_CREATE", d, async (tx, p) => {
    const s = await accountSource(tx, ctx, p),
      amount = d.amount ? parseMoney(d.amount) : s.summary.requestedMinor;
    if (s.sourceFingerprint !== d.sourceFingerprint)
      throw new Error("Your balance or payment arrangements changed. Reload before continuing.");
    if (!amount || amount > s.summary.requestedMinor)
      throw new Error(
        "Payment must be positive and no greater than the current additional amount requested.",
      );
    const pending = await tx.portalPaymentIntent.findFirst({
      where: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        status: { in: ["CREATED", "UNKNOWN", "REQUIRES_REVIEW"] },
      },
    });
    if (pending) {
      if (
        pending.status === "CREATED" &&
        pending.amountMinor === amount &&
        pending.sourceFingerprint === s.sourceFingerprint
      )
        return { id: pending.id };
      throw new Error("Resolve or cancel the existing payment attempt before starting another.");
    }
    let remaining = amount;
    const plan: PaymentPlan = [];
    for (const invoice of [...s.account.invoices].sort((a, b) =>
      (a.issuedAt || a.createdAt).localeCompare(b.issuedAt || b.createdAt),
    )) {
      const eligible = s.summary.balances.find((b) => b.invoiceId === invoice.id)!.eligibleMinor,
        take = Math.min(remaining, eligible);
      if (take) {
        plan.push({ invoiceId: invoice.id, amountMinor: take });
        remaining -= take;
      }
      if (!remaining) break;
    }
    if (remaining) throw new Error("The current payment plan cannot be reconciled.");
    const row = await tx.portalPaymentIntent.create({
      data: {
        id: randomUUID(),
        practiceId: ctx.practiceId,
        patientId: p.id,
        accessId: ctx.accessId,
        amountMinor: amount,
        currency: "USD",
        sourceFingerprint: s.sourceFingerprint,
        accountVersion: p.billingVersion,
        plan: asJson(plan),
      },
    });
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: p.id },
      "PAYMENT_CREATED",
      { intentId: row.id, amountMinor: amount },
      `portal:${ctx.accessId}`,
      ctx.name,
    );
    return { id: row.id };
  });
}
export async function cancelPortalPayment(ctx: PortalContext, input: unknown) {
  const d = z.strictObject({ operationKey, intentId: z.uuid() }).parse(input);
  return portalMutation(ctx, "PAYMENT_CANCEL", d, async (tx, p) => {
    const i = await tx.portalPaymentIntent.findFirst({
      where: { id: d.intentId, practiceId: ctx.practiceId, patientId: p.id },
    });
    if (!i || i.status !== "CREATED")
      throw new Error(
        "Only a payment that has not completed or become uncertain can be cancelled here.",
      );
    await tx.portalPaymentIntent.update({
      where: { id: i.id },
      data: { status: "CANCELLED", reason: "Cancelled before local simulation." },
    });
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: p.id },
      "PAYMENT_CANCELLED",
      { intentId: i.id },
      `portal:${ctx.accessId}`,
      ctx.name,
    );
    return { id: i.id };
  });
}
export async function portalDocument(
  ctx: PortalContext,
  kind: "statement" | "receipt",
  documentId: string,
) {
  z.string().min(1).max(200).parse(documentId);
  return inPortal(ctx, async (tx, p) => {
    let bytes: Uint8Array, name: string;
    if (kind === "statement") {
      const s = await tx.billingStatement.findFirst({
        where: { id: documentId, practiceId: ctx.practiceId, patientId: p.id, status: "ISSUED" },
        select: { pdfBytes: true, number: true },
      });
      if (!s) throw new Error("Document not found.");
      bytes = new Uint8Array(s.pdfBytes);
      name = `${s.number}-original.pdf`;
    } else {
      const r = await tx.billingEntry.findFirst({
        where: { id: documentId, practiceId: ctx.practiceId, patientId: p.id, kind: "PAYMENT" },
        select: { pdfBytes: true, receiptNumber: true },
      });
      if (!r?.pdfBytes) throw new Error("Document not found.");
      bytes = new Uint8Array(r.pdfBytes);
      name = `${r.receiptNumber}-original.pdf`;
    }
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: p.id },
      "DOCUMENT_VIEWED",
      { kind, documentId },
      `portal:${ctx.accessId}`,
      ctx.name,
    );
    return { bytes, name };
  });
}
export async function portalManagement(ctx: Context, patientId: string) {
  await authorize(ctx, "portalManage");
  return inPractice(ctx.practiceId, async (tx) => {
    const p = await patientLock(tx, ctx, patientId),
      access = await tx.portalAccess.findUnique({
        where: { practiceId_patientId: { practiceId: ctx.practiceId, patientId: p.id } },
        select: {
          id: true,
          loginId: true,
          status: true,
          identityVersion: true,
          version: true,
          email: true,
        },
      }),
      threads = await tx.portalThread.findMany({
        where: { practiceId: ctx.practiceId, patientId: p.id },
        include: { messages: { orderBy: { createdAt: "asc" } } },
        orderBy: { updatedAt: "desc" },
      }),
      payments = await tx.portalPaymentIntent.findMany({
        where: { practiceId: ctx.practiceId, patientId: p.id },
        orderBy: { createdAt: "desc" },
        include: { events: true },
      });
    await audit(tx, ctx, "BILLING_PORTAL_MANAGEMENT_VIEWED", "Patient", p.id);
    return {
      canReviewPayments: can(ctx, "billingAdjust"),
      patient: {
        id: p.id,
        name: `${p.firstName} ${p.lastName}`,
        email: p.email,
        demographicsVersion: p.demographicsVersion,
        adult: adult(p.dateOfBirth, todayKey(ctx.timezone)),
      },
      access: access ? { ...access, email: maskRecipient(access.email, "EMAIL") } : null,
      threads: threads.map((t) => ({
        ...t,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
        messages: t.messages.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })),
      })),
      payments: payments.map((i) => ({
        ...i,
        createdAt: i.createdAt.toISOString(),
        updatedAt: i.updatedAt.toISOString(),
        events: i.events.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
      })),
    };
  });
}
export async function replyAsStaff(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => replyAsStaffTx(tx, ctx, input));
}
export async function replyAsStaffTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "portalManage");
  const d = z
    .strictObject({
      patientId: z.string().min(1),
      threadId: z.string().min(1),
      version: z.number().int().positive(),
      status: z.enum(["OPEN", "IN_PROGRESS", "RESOLVED"]),
      message: messageSchema,
    })
    .parse(input);
  return (async () => {
    await patientLock(tx, ctx, d.patientId);
    const t = await tx.portalThread.findFirst({
      where: { id: d.threadId, patientId: d.patientId, practiceId: ctx.practiceId },
    });
    if (!t || t.version !== d.version)
      throw new Error("This request changed. Reload before replying.");
    await tx.portalMessage.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: t.patientId,
        threadId: t.id,
        sender: "STAFF",
        body: d.message,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await tx.portalThread.update({
      where: { id: t.id },
      data: { status: d.status, version: { increment: 1 } },
    });
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: t.patientId },
      "STAFF_REPLIED",
      { threadId: t.id, status: d.status },
      ctx.userId,
      ctx.name,
    );
    await audit(tx, ctx, "BILLING_PORTAL_REPLIED", "Patient", t.patientId);
  })();
}
export async function closePaymentReview(ctx: Context, input: unknown) {
  await authorize(ctx, "billingAdjust");
  const d = z
    .strictObject({
      patientId: z.string().min(1),
      intentId: z.uuid(),
      reason: z.string().trim().min(3).max(1000),
      confirmed: z.literal(true),
    })
    .parse(input);
  return inPractice(ctx.practiceId, async (tx) => {
    await patientLock(tx, ctx, d.patientId);
    const i = await tx.portalPaymentIntent.findFirst({
      where: {
        id: d.intentId,
        patientId: d.patientId,
        practiceId: ctx.practiceId,
        status: "REQUIRES_REVIEW",
      },
    });
    if (!i) throw new Error("Payment review not found.");
    await tx.portalPaymentIntent.update({
      where: { id: i.id },
      data: { status: i.receiptEntryId ? "SUCCEEDED" : "CANCELLED", reason: d.reason },
    });
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: d.patientId },
      "PAYMENT_REVIEW_CLOSED",
      {
        intentId: i.id,
        reason: d.reason,
        scope: "Local simulation only; no refund or external cancellation",
      },
      ctx.userId,
      ctx.name,
    );
  });
}
