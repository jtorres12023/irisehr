import { createHash } from "node:crypto";
import { formatInTimeZone } from "date-fns-tz";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authorize, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { patientLock, ledger, invoiceViews } from "../billing/service";
import {
  accountTotals,
  invoiceBalance,
  parseMoney,
  money,
  type AccountData,
} from "../billing/contract";
import { todayKey } from "../format";
import { daySchema } from "../scheduling/calendar";
import { maskRecipient } from "../scheduling/notifications";
import { textPdf } from "../pdf";
import {
  taskInputSchema,
  consentStatuses,
  collectionSummary,
  activeTask,
  publicEntryLabel,
  type TaskView,
  type StatementSnapshot,
  type StatementView,
  type ContactPreference,
  type CheckoutWorkspace,
  type StatementDetail,
  type DeliveryView,
} from "./contract";
import { statementSimulator, statementMessage } from "./notifications";
const id = z.string().min(1).max(200),
  version = z.number().int().nonnegative(),
  base = { patientId: id, operationKey: z.uuid() },
  json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue,
  hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex"),
  actor = (ctx: Context) => ({ actorId: ctx.userId, actorName: ctx.name });
const taskViews = (rows: Awaited<ReturnType<Tx["collectionTask"]["findMany"]>>): TaskView[] =>
  rows.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    termsEffectiveAt: r.termsEffectiveAt.toISOString(),
  }));
async function event(
  tx: Tx,
  ctx: Context,
  patientId: string,
  kind: string,
  data: unknown,
  taskId?: string,
) {
  await tx.collectionEvent.create({
    data: { practiceId: ctx.practiceId, patientId, taskId, kind, data: json(data), ...actor(ctx) },
  });
  await audit(tx, ctx, `BILLING_COLLECTION_${kind}`, "Patient", patientId, {
    ...(taskId ? { taskId } : {}),
  });
}
async function statementEvent(
  tx: Tx,
  ctx: Context,
  s: { id: string; patientId: string },
  kind: string,
  data: unknown,
) {
  await tx.billingStatementEvent.create({
    data: {
      practiceId: ctx.practiceId,
      patientId: s.patientId,
      statementId: s.id,
      kind,
      data: json(data),
      ...actor(ctx),
    },
  });
  await audit(tx, ctx, `BILLING_STATEMENT_${kind}`, "Patient", s.patientId, { statementId: s.id });
}
export async function mutate(
  ctx: Context,
  kind: string,
  input: { patientId: string; operationKey: string },
  run: (tx: Tx, p: Awaited<ReturnType<typeof patientLock>>) => Promise<{ id: string }>,
) {
  return inPractice(ctx.practiceId, (tx) => mutateTx(tx, ctx, kind, input, run));
}
export async function mutateTx(
  tx: Tx,
  ctx: Context,
  kind: string,
  input: { patientId: string; operationKey: string },
  run: (tx: Tx, p: Awaited<ReturnType<typeof patientLock>>) => Promise<{ id: string }>,
) {
  const fingerprint = hash({ kind, input });
  return (async () => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":collections:" + input.operationKey}))`;
    const old = await tx.collectionsRequest.findUnique({
      where: {
        practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: input.operationKey },
      },
    });
    if (old) {
      if (old.patientId !== input.patientId || old.fingerprint !== fingerprint)
        throw new Error("This request key was already used for different details.");
      return old.result as { id: string };
    }
    const p = await patientLock(tx, ctx, input.patientId),
      result = await run(tx, p);
    await tx.collectionsRequest.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        operationKey: input.operationKey,
        fingerprint,
        kind,
        result,
        ...actor(ctx),
      },
    });
    return result;
  })();
}
export async function accountSource(
  tx: Tx,
  ctx: Pick<Context, "practiceId" | "timezone">,
  p: Awaited<ReturnType<typeof patientLock>>,
) {
  const rows = await ledger(tx, ctx, p.id),
    invoices = await invoiceViews(tx, ctx, p.id),
    tasks = taskViews(
      await tx.collectionTask.findMany({
        where: { practiceId: ctx.practiceId, patientId: p.id },
        orderBy: { createdAt: "desc" },
      }),
    ),
    today = todayKey(ctx.timezone),
    summary = collectionSummary(
      invoices,
      rows.entries,
      rows.allocations,
      tasks,
      today,
      ctx.timezone,
    ),
    controls = tasks
      .filter((t) => activeTask(t) && ["DISPUTE", "PAYMENT_ARRANGEMENT"].includes(t.kind))
      .map((t) => ({
        id: t.id,
        invoiceId: t.invoiceId,
        kind: t.kind,
        status: t.status,
        dueOn: t.dueOn,
        installmentMinor: t.installmentMinor,
        termsEffectiveAt: t.termsEffectiveAt,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  const sourceFingerprint = hash({
    patientId: p.id,
    demographicsVersion: p.demographicsVersion,
    billingVersion: p.billingVersion,
    today,
    controls,
  });
  const account: AccountData = {
    patient: {
      id: p.id,
      firstName: p.firstName,
      lastName: p.lastName,
      mrn: p.mrn,
      dateOfBirth: p.dateOfBirth.toISOString().slice(0, 10),
      billingVersion: p.billingVersion,
    },
    invoices,
    ...rows,
    totals: accountTotals(rows.entries, rows.allocations),
  };
  return { account, tasks, today, summary, sourceFingerprint };
}
const statementView = (s: {
  id: string;
  number: string;
  status: string;
  version: number;
  createdAt: Date;
  actorName: string;
  voidReason: string | null;
  sourceFingerprint: string;
  snapshot: unknown;
}): StatementView => ({
  id: s.id,
  number: s.number,
  status: s.status,
  version: s.version,
  createdAt: s.createdAt.toISOString(),
  actorName: s.actorName,
  voidReason: s.voidReason,
  sourceFingerprint: s.sourceFingerprint,
  requestedMinor: (s.snapshot as StatementSnapshot).summary.requestedMinor,
});
export async function checkoutWorkspace(
  ctx: Context,
  patientId: string,
): Promise<CheckoutWorkspace> {
  await authorize(ctx, "collections");
  id.parse(patientId);
  return inPractice(ctx.practiceId, async (tx) => {
    const p = await patientLock(tx, ctx, patientId),
      s = await accountSource(tx, ctx, p),
      prefs = await tx.billingContactPreference.findUnique({
        where: { practiceId_patientId: { practiceId: ctx.practiceId, patientId: p.id } },
      }),
      staff = await tx.membership.findMany({
        where: {
          practiceId: ctx.practiceId,
          active: true,
          roles: { hasSome: ["ADMIN", "FRONT_DESK", "OPTOMETRIST"] },
          user: { active: true },
        },
        select: { user: { select: { id: true, name: true } } },
        orderBy: { userId: "asc" },
      }),
      events = await tx.collectionEvent.findMany({
        where: { practiceId: ctx.practiceId, patientId: p.id },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      statements = await tx.billingStatement.findMany({
        where: { practiceId: ctx.practiceId, patientId: p.id },
        omit: { pdfBytes: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
    await audit(tx, ctx, "BILLING_CHECKOUT_VIEWED", "Patient", p.id);
    return {
      ...s,
      patient: {
        id: p.id,
        firstName: p.firstName,
        lastName: p.lastName,
        mrn: p.mrn,
        email: p.email,
        phone: p.phone,
        demographicsVersion: p.demographicsVersion,
        collectionsVersion: p.collectionsVersion,
      },
      statements: statements.map(statementView),
      preferences: {
        version: prefs?.version || 0,
        data: (prefs?.data as unknown as ContactPreference | null) || null,
      },
      staff: staff.map((m) => m.user),
      events: events.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
    };
  });
}
export async function saveCollectionTask(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveCollectionTaskTx(tx, ctx, input));
}
export async function saveCollectionTaskTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "collections");
  const d = z
    .strictObject({
      ...base,
      taskId: id.optional(),
      version,
      collectionsVersion: version,
      task: taskInputSchema,
    })
    .parse(input);
  return mutateTx(tx, ctx, "TASK_SAVE", d, async (tx, p) => {
    const old = d.taskId
      ? await tx.collectionTask.findFirst({
          where: { id: d.taskId, practiceId: ctx.practiceId, patientId: p.id },
        })
      : null;
    if (
      (d.taskId && (!old || old.version !== d.version)) ||
      (!d.taskId && (d.version !== 0 || d.collectionsVersion !== p.collectionsVersion))
    )
      throw new Error(
        "The task or follow-up workspace changed. Your entries remain here; reload before saving.",
      );
    if (old && (old.invoiceId !== (d.task.invoiceId || null) || old.kind !== d.task.kind))
      throw new Error(
        "Task kind and invoice are fixed. Close this task and create another for a different scope.",
      );
    if (
      d.task.assigneeId &&
      !(await tx.membership.findFirst({
        where: {
          practiceId: ctx.practiceId,
          userId: d.task.assigneeId,
          active: true,
          roles: { hasSome: ["ADMIN", "FRONT_DESK", "OPTOMETRIST"] },
          user: { active: true },
        },
      }))
    )
      throw new Error("Choose an active billing staff member in this practice.");
    const isControl = ["DISPUTE", "PAYMENT_ARRANGEMENT"].includes(d.task.kind);
    if (isControl && !d.task.invoiceId)
      throw new Error("Choose an invoice for a dispute or payment arrangement.");
    let installmentMinor: number | null = null;
    const invoice = d.task.invoiceId
      ? await tx.billingInvoice.findFirst({
          where: { id: d.task.invoiceId, patientId: p.id, practiceId: ctx.practiceId },
        })
      : null;
    if (d.task.invoiceId && !invoice) throw new Error("Invoice not found for this patient.");
    if (isControl && activeTask(d.task)) {
      if (invoice?.status !== "ISSUED")
        throw new Error("Choose an issued invoice for an active dispute or arrangement.");
      const data = await ledger(tx, ctx, p.id),
        balance = invoiceBalance(invoice!.id, data.entries, data.allocations);
      if (balance.patientMinor <= 0)
        throw new Error("The invoice has no confirmed patient balance for this control.");
      if (
        await tx.collectionTask.findFirst({
          where: {
            practiceId: ctx.practiceId,
            invoiceId: invoice!.id,
            kind: d.task.kind,
            status: { in: ["OPEN", "IN_PROGRESS"] },
            ...(old ? { id: { not: old.id } } : {}),
          },
        })
      )
        throw new Error("This invoice already has an active task of this kind.");
      if (d.task.kind === "PAYMENT_ARRANGEMENT") {
        installmentMinor = d.task.installment ? parseMoney(d.task.installment) : 0;
        if (!installmentMinor || installmentMinor > balance.patientMinor)
          throw new Error(
            "Enter a positive installment no greater than the current patient balance.",
          );
      }
    }
    if (d.task.kind === "PAYMENT_ARRANGEMENT" && installmentMinor === null) {
      installmentMinor = d.task.installment ? parseMoney(d.task.installment) : 0;
      if (!installmentMinor) throw new Error("An arrangement needs a positive installment amount.");
    }
    if (d.task.kind !== "PAYMENT_ARRANGEMENT" && d.task.installment)
      throw new Error("Installments belong only to payment arrangements.");
    const assignee = d.task.assigneeId
        ? await tx.user.findUniqueOrThrow({
            where: { id: d.task.assigneeId },
            select: { name: true },
          })
        : null,
      values = {
        invoiceId: d.task.invoiceId || null,
        kind: d.task.kind,
        status: d.task.status,
        title: d.task.title,
        note: d.task.note,
        dueOn: d.task.dueOn,
        installmentMinor,
        termsEffectiveAt:
          !old ||
          old.dueOn !== d.task.dueOn ||
          old.installmentMinor !== installmentMinor ||
          (!activeTask(old) && activeTask(d.task))
            ? new Date()
            : old.termsEffectiveAt,
        assigneeId: d.task.assigneeId || null,
        assigneeName: assignee?.name || null,
        ...actor(ctx),
      };
    const row = old
      ? await tx.collectionTask.update({
          where: { id: old.id },
          data: { ...values, version: { increment: 1 } },
        })
      : await tx.collectionTask.create({
          data: { practiceId: ctx.practiceId, patientId: p.id, ...values },
        });
    await tx.patient.update({
      where: { id: p.id },
      data: { collectionsVersion: { increment: 1 } },
    });
    await event(
      tx,
      ctx,
      p.id,
      old ? "TASK_UPDATED" : "TASK_CREATED",
      { before: old || {}, after: row },
      row.id,
    );
    return { id: row.id };
  });
}
export async function recordContactAttempt(ctx: Context, input: unknown) {
  await authorize(ctx, "collections");
  const d = z
    .strictObject({
      ...base,
      taskId: id,
      version,
      method: z.enum(["PHONE", "EMAIL", "SMS", "IN_PERSON", "OTHER"]),
      outcome: z.enum([
        "NO_ANSWER",
        "LEFT_MESSAGE",
        "SPOKE",
        "PATIENT_DISPUTED",
        "PROMISE_TO_PAY",
        "OTHER",
      ]),
      occurredOn: daySchema,
      note: z.string().trim().min(3).max(2000),
      occurred: z.literal(true),
    })
    .parse(input);
  return mutate(ctx, "CONTACT_ATTEMPT", d, async (tx, p) => {
    const task = await tx.collectionTask.findFirst({
      where: { id: d.taskId, patientId: p.id, practiceId: ctx.practiceId },
    });
    if (!task || task.version !== d.version || !activeTask(task))
      throw new Error("Choose the latest active task before recording contact.");
    if (d.occurredOn > todayKey(ctx.timezone))
      throw new Error("A contact attempt cannot be recorded in the future.");
    await tx.collectionTask.update({ where: { id: task.id }, data: { version: { increment: 1 } } });
    await event(
      tx,
      ctx,
      p.id,
      "CONTACT_RECORDED",
      {
        method: d.method,
        outcome: d.outcome,
        occurredOn: d.occurredOn,
        note: d.note,
        attestedOccurred: true,
      },
      task.id,
    );
    return { id: task.id };
  });
}
export async function saveBillingPreferences(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveBillingPreferencesTx(tx, ctx, input));
}
export async function saveBillingPreferencesTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "collections");
  const d = z
    .strictObject({
      ...base,
      version,
      demographicsVersion: version,
      emailConsent: z.enum(consentStatuses),
      smsConsent: z.enum(consentStatuses),
      reference: z.string().trim().min(3).max(1000),
      recipientsVerified: z.boolean(),
    })
    .parse(input);
  return mutateTx(tx, ctx, "PREFERENCES", d, async (tx, p) => {
    const old = await tx.billingContactPreference.findUnique({
      where: { practiceId_patientId: { practiceId: ctx.practiceId, patientId: p.id } },
    });
    if ((old?.version || 0) !== d.version || p.demographicsVersion !== d.demographicsVersion)
      throw new Error(
        "Contact details or preferences changed. Reload and verify the current recipients.",
      );
    if ([d.emailConsent, d.smsConsent].includes("GRANTED") && !d.recipientsVerified)
      throw new Error(
        "Explicitly verify the current recipient and the recorded billing notification consent.",
      );
    if (d.emailConsent === "GRANTED" && !z.email().safeParse(p.email).success)
      throw new Error(
        "Record a valid email address in Patient details before granting email consent.",
      );
    if (d.smsConsent === "GRANTED" && !/^\+[1-9]\d{7,14}$/.test(p.phone))
      throw new Error(
        "Record a phone number in international +country format in Patient details before granting SMS consent.",
      );
    const data: ContactPreference = {
      email: { status: d.emailConsent, recipient: p.email },
      sms: { status: d.smsConsent, recipient: p.phone },
      demographicsVersion: p.demographicsVersion,
      reference: d.reference,
      recordedBy: ctx.name,
      recordedAt: new Date().toISOString(),
    };
    const row = old
      ? await tx.billingContactPreference.update({
          where: { id: old.id },
          data: { data: json(data), version: { increment: 1 }, ...actor(ctx) },
        })
      : await tx.billingContactPreference.create({
          data: { practiceId: ctx.practiceId, patientId: p.id, data: json(data), ...actor(ctx) },
        });
    await tx.patient.update({
      where: { id: p.id },
      data: { collectionsVersion: { increment: 1 } },
    });
    await event(tx, ctx, p.id, "PREFERENCES_UPDATED", {
      before: old?.data || {},
      after: data,
      version: row.version,
    });
    return { id: row.id };
  });
}
export async function createStatement(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => createStatementTx(tx, ctx, input));
}
export async function createStatementTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "collections");
  const d = z
    .strictObject({
      ...base,
      accountVersion: version,
      collectionsVersion: version,
      sourceFingerprint: z.string().length(64),
      note: z.string().trim().max(1000),
      reviewed: z.literal(true),
    })
    .parse(input);
  return mutateTx(tx, ctx, "STATEMENT_CREATE", d, async (tx, p) => {
    const s = await accountSource(tx, ctx, p);
    if (
      p.billingVersion !== d.accountVersion ||
      p.collectionsVersion !== d.collectionsVersion ||
      s.sourceFingerprint !== d.sourceFingerprint
    )
      throw new Error(
        "Account, patient details, or collection controls changed. Reload and review a fresh statement preview.",
      );
    const count = await tx.billingCounter.upsert({
        where: { practiceId: ctx.practiceId },
        create: { practiceId: ctx.practiceId, statement: 1 },
        update: { statement: { increment: 1 } },
      }),
      number = `STMT-${String(count.statement).padStart(6, "0")}`,
      numberFor = (id: string | null) =>
        s.account.invoices.find((i) => i.id === id)?.number || null;
    const snapshot: StatementSnapshot = {
      schemaVersion: 1,
      currency: "USD",
      number,
      asOf: new Date().toISOString(),
      day: s.today,
      practice: { name: ctx.practiceName, address: ctx.address },
      patient: { id: p.id, firstName: p.firstName, lastName: p.lastName, mrn: p.mrn },
      summary: s.summary,
      invoices: s.account.invoices
        .filter((i) => !!i.number)
        .map((i) => {
          const b = s.summary.balances.find((b) => b.invoiceId === i.id)!;
          return {
            id: i.id,
            number: i.number!,
            status: i.status,
            patientMinor: b.patientMinor,
            insuranceMinor: b.insuranceMinor,
            heldMinor: b.heldMinor,
            deferredMinor: b.deferredMinor,
            services: i.data.lines.map((l) => ({
              date: l.serviceDate,
              description: l.description,
              units: l.units,
              amountMinor: l.amountMinor,
            })),
          };
        }),
      entries: s.account.entries.map((e) => ({
        id: e.id,
        invoiceNumber: numberFor(e.invoiceId),
        label: publicEntryLabel(e.kind),
        responsibility: e.responsibility,
        amountMinor: e.amountMinor,
        date: formatInTimeZone(new Date(e.createdAt), ctx.timezone, "yyyy-MM-dd"),
        receiptNumber: e.receiptNumber,
        reversesId: e.reversesId,
      })),
      allocations: s.account.allocations.map((a) => ({
        id: a.id,
        invoiceNumber: numberFor(a.invoiceId) || "Invoice",
        receiptNumber:
          s.account.entries.find((e) => e.id === a.sourceEntryId)?.receiptNumber || "Payment",
        amountMinor: a.amountMinor,
        date: formatInTimeZone(new Date(a.createdAt), ctx.timezone, "yyyy-MM-dd"),
      })),
      note: d.note,
      reviewedBy: ctx.name,
    };
    const pdf = await textPdf(ctx.practiceName, ctx.address, [
      [
        "Patient statement",
        `${number} | ${p.firstName} ${p.lastName} | ${p.mrn} | As of ${s.today}`,
      ],
      ["Additional payment requested", money(s.summary.requestedMinor)],
      ["Confirmed patient balances", money(s.summary.patientMinor)],
      [
        "Unallocated patient credit",
        `${money(s.summary.creditMinor)} available. ${money(s.summary.creditOffsetMinor)} reduces the additional payment requested. Invoice payment allocations are listed below.`,
      ],
      [
        "Amounts excluded from this request",
        `Insurance pending: ${money(s.summary.insuranceMinor)} (not confirmed patient responsibility). Disputed/on hold: ${money(s.summary.heldMinor)}. Deferred under active arrangements: ${money(s.summary.deferredMinor)}.`,
      ],
      ...snapshot.invoices.map((i): [string, string] => [
        `${i.number} | ${i.status}`,
        `${i.services.map((l) => `${l.date} | ${l.description} | ${l.units} units | billed ${money(l.amountMinor)}`).join("\n")}\nCurrent patient balance ${money(i.patientMinor)}; insurance pending ${money(i.insuranceMinor)}; hold ${money(i.heldMinor)}; deferred ${money(i.deferredMinor)}`,
      ]),
      [
        "Account entries",
        snapshot.entries
          .map(
            (e) =>
              `${e.date.slice(0, 10)} | ${e.invoiceNumber || e.receiptNumber || "Account"} | ${e.label} | ${e.responsibility === "PATIENT" ? "Patient responsibility" : e.responsibility === "INSURANCE_PENDING" ? "Insurance pending" : "Patient payment credit"} | ${money(e.amountMinor)}${e.reversesId ? " | correction of prior entry" : ""}`,
          )
          .join("\n") || "No posted entries",
      ],
      [
        "Payment allocation history",
        snapshot.allocations
          .map(
            (a) =>
              `${a.date.slice(0, 10)} | ${a.receiptNumber} to ${a.invoiceNumber} | ${money(a.amountMinor)}`,
          )
          .join("\n") || "No allocations recorded",
      ],
      [
        "Statement note",
        d.note || "Please contact the practice with questions about your statement.",
      ],
      [
        "Record",
        "Original statement as of the date shown. Later payments, disputes, arrangements, corrections or voids may change the amount requested. Please contact the practice to confirm current account details.",
      ],
    ]);
    const row = await tx.billingStatement.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        number,
        snapshot: json(snapshot),
        sourceFingerprint: s.sourceFingerprint,
        pdfBytes: pdf,
        ...actor(ctx),
      },
    });
    await statementEvent(tx, ctx, row, "ISSUED", {
      number,
      requestedMinor: s.summary.requestedMinor,
      sourceFingerprint: s.sourceFingerprint,
    });
    return { id: row.id };
  });
}
async function statementScope(ctx: Context, statementId: string) {
  id.parse(statementId);
  const s = await inPractice(ctx.practiceId, (tx) =>
    tx.billingStatement.findFirst({
      where: { id: statementId, practiceId: ctx.practiceId },
      omit: { pdfBytes: true },
    }),
  );
  if (!s) throw new Error("Statement not found.");
  return s;
}
export async function voidStatement(ctx: Context, input: unknown) {
  await authorize(ctx, "collections");
  const d = z
    .strictObject({ ...base, statementId: id, version, reason: z.string().trim().min(3).max(1000) })
    .parse(input);
  return mutate(ctx, "STATEMENT_VOID", d, async (tx, p) => {
    const s = await tx.billingStatement.findFirst({
      where: { id: d.statementId, patientId: p.id, practiceId: ctx.practiceId },
    });
    if (!s || s.version !== d.version || s.status !== "ISSUED")
      throw new Error("Choose the latest issued statement.");
    await tx.billingStatement.update({
      where: { id: s.id },
      data: {
        status: "VOID",
        voidReason: d.reason,
        voidedAt: new Date(),
        version: { increment: 1 },
      },
    });
    await statementEvent(tx, ctx, s, "VOIDED", { reason: d.reason });
    return { id: s.id };
  });
}
function consentIssue(
  data: ContactPreference | null,
  p: { demographicsVersion: number; email: string; phone: string },
  channel: "EMAIL" | "SMS",
) {
  if (!data) return "Billing notification consent has not been recorded.";
  const consent = channel === "EMAIL" ? data.email : data.sms,
    recipient = channel === "EMAIL" ? p.email : p.phone;
  if (consent.status !== "GRANTED") return "Billing notification consent is unknown or revoked.";
  if (data.demographicsVersion !== p.demographicsVersion || consent.recipient !== recipient)
    return "Patient contact or identity changed after consent. Reverify preferences.";
  if (
    channel === "EMAIL"
      ? !z.email().safeParse(recipient).success
      : !/^\+[1-9]\d{7,14}$/.test(recipient)
  )
    return "The current recipient is invalid.";
  return null;
}
export async function prepareStatementDelivery(ctx: Context, input: unknown) {
  await authorize(ctx, "collections");
  const d = z
    .strictObject({
      ...base,
      statementId: id,
      channel: z.enum(["EMAIL", "SMS"]),
      confirmed: z.literal(true),
    })
    .parse(input);
  return mutate(ctx, "DELIVERY_PREPARE", d, async (tx, p) => {
    const s = await tx.billingStatement.findFirst({
      where: { id: d.statementId, patientId: p.id, practiceId: ctx.practiceId },
    });
    if (!s || s.status !== "ISSUED") throw new Error("Choose an issued statement.");
    const source = await accountSource(tx, ctx, p);
    if (source.sourceFingerprint !== s.sourceFingerprint)
      throw new Error("The statement is stale. Issue a fresh statement before preparing delivery.");
    const prefs = await tx.billingContactPreference.findUnique({
        where: { practiceId_patientId: { practiceId: ctx.practiceId, patientId: p.id } },
      }),
      data = prefs?.data as unknown as ContactPreference | null,
      issue = consentIssue(data, p, d.channel);
    if (issue) throw new Error(issue);
    const row = await tx.statementDelivery.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        statementId: s.id,
        channel: d.channel,
        environment: "SANDBOX",
        recipient: d.channel === "EMAIL" ? p.email : p.phone,
        body: statementMessage(ctx.practiceName),
        consentSnapshot: json({ version: prefs!.version, data }),
        ...actor(ctx),
      },
    });
    await statementEvent(tx, ctx, s, "DELIVERY_PREPARED", {
      deliveryId: row.id,
      channel: d.channel,
      recipientMasked: maskRecipient(row.recipient, d.channel),
      scope: "No message sent",
    });
    return { id: row.id };
  });
}
export async function simulateStatementDelivery(ctx: Context, input: unknown) {
  await authorize(ctx, "collections");
  const d = z.strictObject({ ...base, deliveryId: id, confirmed: z.literal(true) }).parse(input);
  return mutate(ctx, "DELIVERY_SIMULATE", d, async (tx, p) => {
    const row = await tx.statementDelivery.findFirst({
      where: { id: d.deliveryId, patientId: p.id, practiceId: ctx.practiceId },
    });
    if (!row) throw new Error("Delivery not found for this patient.");
    if (row.status !== "PREPARED") return { id: row.id };
    const s = await tx.billingStatement.findFirstOrThrow({
        where: { id: row.statementId, patientId: p.id, practiceId: ctx.practiceId },
      }),
      prefs = await tx.billingContactPreference.findUnique({
        where: { practiceId_patientId: { practiceId: ctx.practiceId, patientId: p.id } },
      }),
      source = await accountSource(tx, ctx, p);
    const channel = row.channel as "EMAIL" | "SMS",
      issue =
        s.status !== "ISSUED"
          ? "The statement was voided."
          : source.sourceFingerprint !== s.sourceFingerprint
            ? "Account or collection controls changed after statement issuance."
            : consentIssue(prefs?.data as unknown as ContactPreference | null, p, channel) ||
              ((channel === "EMAIL" ? p.email : p.phone) !== row.recipient
                ? "The recipient changed."
                : null);
    if (issue) {
      await tx.statementDelivery.update({
        where: { id: row.id },
        data: { status: "BLOCKED", reason: issue, completedAt: new Date() },
      });
      await statementEvent(tx, ctx, s, "DELIVERY_BLOCKED", { deliveryId: row.id, reason: issue });
      return { id: row.id };
    }
    if (statementSimulator.environment !== "SANDBOX")
      throw new Error("Live statement delivery is disabled.");
    const result = statementSimulator.send({
      id: row.id,
      recipient: row.recipient,
      body: row.body,
      channel,
    });
    await tx.statementDelivery.update({
      where: { id: row.id },
      data: { status: "SIMULATED", providerReference: result.reference, completedAt: new Date() },
    });
    await statementEvent(tx, ctx, s, "DELIVERY_SIMULATED", {
      deliveryId: row.id,
      scope: "Local transport simulation only; not delivered externally",
      consentVersion: prefs!.version,
      demographicsVersion: p.demographicsVersion,
    });
    return { id: row.id };
  });
}
export async function statementWorkspace(
  ctx: Context,
  statementId: string,
): Promise<StatementDetail> {
  await authorize(ctx, "collections");
  const info = await statementScope(ctx, statementId);
  return inPractice(ctx.practiceId, async (tx) => {
    const p = await patientLock(tx, ctx, info.patientId),
      s = await tx.billingStatement.findFirstOrThrow({
        where: { id: info.id, practiceId: ctx.practiceId },
        include: {
          events: { orderBy: { createdAt: "asc" } },
          deliveries: { orderBy: { createdAt: "desc" } },
        },
      }),
      source = await accountSource(tx, ctx, p),
      prefs = await tx.billingContactPreference.findUnique({
        where: { practiceId_patientId: { practiceId: ctx.practiceId, patientId: p.id } },
      });
    await audit(tx, ctx, "BILLING_STATEMENT_VIEWED", "Patient", p.id, { statementId: s.id });
    const deliveries: DeliveryView[] = s.deliveries.map((d) => ({
      id: d.id,
      channel: d.channel,
      recipientMasked: maskRecipient(d.recipient, d.channel),
      body: d.body,
      status: d.status,
      reason: d.reason,
      providerReference: d.providerReference,
      actorName: d.actorName,
      createdAt: d.createdAt.toISOString(),
      completedAt: d.completedAt?.toISOString() || null,
    }));
    return {
      statement: statementView(s),
      snapshot: s.snapshot as unknown as StatementSnapshot,
      stale: source.sourceFingerprint !== s.sourceFingerprint,
      preferences: {
        version: prefs?.version || 0,
        data: (prefs?.data as unknown as ContactPreference | null) || null,
      },
      deliveries,
      events: s.events.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
    };
  });
}
export async function statementFile(ctx: Context, statementId: string, kind: "PDF" | "JSON") {
  await authorize(ctx, "collections");
  const info = await statementScope(ctx, statementId);
  return inPractice(ctx.practiceId, async (tx) => {
    const s = await tx.billingStatement.findFirstOrThrow({
      where: { id: info.id, practiceId: ctx.practiceId },
      include: { events: true, deliveries: true },
    });
    await audit(tx, ctx, `BILLING_STATEMENT_${kind}_DOWNLOADED`, "Patient", s.patientId, {
      statementId: s.id,
    });
    return kind === "PDF"
      ? { bytes: new Uint8Array(s.pdfBytes), name: `${s.number}-original.pdf` }
      : { source: { ...s, pdfBytes: undefined }, name: `${s.number}-source.json` };
  });
}
export async function collectionsQueue(ctx: Context, q = "", filter = "patient") {
  await authorize(ctx, "collections");
  z.string().max(100).parse(q);
  z.enum(["patient", "insurance", "tasks", "holds", "all"]).parse(filter);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      const query = q.trim(),
        patients = await tx.patient.findMany({
          where: {
            practiceId: ctx.practiceId,
            OR: [{ billingEntries: { some: {} } }, { collectionTasks: { some: {} } }],
            ...(query
              ? {
                  AND: [
                    {
                      OR: [
                        { firstName: { contains: query, mode: "insensitive" as const } },
                        { lastName: { contains: query, mode: "insensitive" as const } },
                        { mrn: { contains: query, mode: "insensitive" as const } },
                      ],
                    },
                  ],
                }
              : {}),
          },
          select: { id: true, firstName: true, lastName: true, mrn: true },
          orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
          take: 201,
        }),
        ids = patients.slice(0, 200).map((p) => p.id),
        invoices = await tx.billingInvoice.findMany({
          where: { practiceId: ctx.practiceId, patientId: { in: ids } },
          select: { id: true, patientId: true, status: true },
        }),
        entries = await tx.billingEntry.findMany({
          where: { practiceId: ctx.practiceId, patientId: { in: ids } },
          select: {
            id: true,
            patientId: true,
            invoiceId: true,
            lineId: true,
            kind: true,
            responsibility: true,
            amountMinor: true,
            reversesId: true,
            createdAt: true,
          },
        }),
        allocations = await tx.billingAllocation.findMany({
          where: { practiceId: ctx.practiceId, patientId: { in: ids } },
          select: {
            patientId: true,
            invoiceId: true,
            sourceEntryId: true,
            amountMinor: true,
            id: true,
            createdAt: true,
            reversesId: true,
          },
        }),
        tasks = taskViews(
          await tx.collectionTask.findMany({
            where: {
              practiceId: ctx.practiceId,
              patientId: { in: ids },
              status: { in: ["OPEN", "IN_PROGRESS"] },
            },
            orderBy: { dueOn: "asc" },
          }),
        );
      const today = todayKey(ctx.timezone),
        rows = patients
          .slice(0, 200)
          .map((p) => {
            const patientTasks = tasks.filter((t) => t.patientId === p.id),
              summary = collectionSummary(
                invoices.filter((i) => i.patientId === p.id),
                entries
                  .filter((e) => e.patientId === p.id)
                  .map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
                allocations
                  .filter((a) => a.patientId === p.id)
                  .map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
                patientTasks,
                today,
                ctx.timezone,
              );
            return { patient: p, summary, tasks: patientTasks };
          })
          .filter(
            (r) =>
              filter === "all" ||
              (filter === "patient" && r.summary.patientMinor > 0) ||
              (filter === "insurance" && r.summary.insuranceMinor > 0) ||
              (filter === "tasks" && r.tasks.length > 0) ||
              (filter === "holds" && r.summary.heldMinor > 0),
          );
      await audit(tx, ctx, "BILLING_COLLECTIONS_QUEUE_VIEWED", "Billing", ctx.practiceId);
      return { today, rows: rows.slice(0, 100), more: patients.length > 200 || rows.length > 100 };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
