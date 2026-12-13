import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authorize, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { financial, financialTx, patientLock, ledger } from "../billing/service";
import { invoiceBalance, sumMoney } from "../billing/contract";
import { todayKey } from "../format";
import type { ClaimSnapshot } from "../claims/contract";
import { remittanceAdapter } from "./adapters";
import {
  remittanceAdapterId,
  remittanceSchema,
  remittanceIssues,
  remittanceTotals,
  postingPlan,
  pendingByLine,
  scenarios,
  type RemittanceData,
  type ReviewSnapshot,
  type RemittanceWorkspace,
  type RemittanceView,
} from "./contract";
const id = z.string().min(1).max(200),
  version = z.number().int().positive(),
  accountVersion = z.number().int().nonnegative(),
  json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue,
  hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex"),
  actor = (ctx: Context) => ({ actorId: ctx.userId, actorName: ctx.name });
async function event(
  tx: Tx,
  ctx: Context,
  r: { id: string; patientId: string },
  kind: string,
  data: unknown,
) {
  await tx.remittanceEvent.create({
    data: {
      practiceId: ctx.practiceId,
      patientId: r.patientId,
      remittanceId: r.id,
      kind,
      data: json(data),
      ...actor(ctx),
    },
  });
  await audit(tx, ctx, `BILLING_REMITTANCE_${kind}`, "Patient", r.patientId, {
    remittanceId: r.id,
  });
}
export async function scope(ctx: Context, remittanceId: string) {
  return inPractice(ctx.practiceId, (tx) => scopeTx(tx, ctx, remittanceId));
}
export async function scopeTx(tx: Tx, ctx: Context, remittanceId: string) {
  id.parse(remittanceId);
  const r = await (async () => {
    return tx.remittance.findFirst({ where: { id: remittanceId, practiceId: ctx.practiceId } });
  })();
  if (!r) throw new Error("Remittance not found.");
  return r;
}
export async function simulateRemittance(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => simulateRemittanceTx(tx, ctx, input));
}
export async function simulateRemittanceTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "remittances");
  const d = z
      .strictObject({
        submissionId: id,
        adapterId: z.literal(remittanceAdapterId),
        requestKey: z.uuid(),
        scenario: z.enum(scenarios),
        reference: z.string().trim().max(100),
      })
      .parse(input),
    fingerprint = hash(d);
  return (async () => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":remittance-request:" + d.requestKey}))`;
    const retry = await tx.remittanceRequest.findUnique({
      where: { practiceId_requestKey: { practiceId: ctx.practiceId, requestKey: d.requestKey } },
    });
    if (retry) {
      if (retry.fingerprint !== fingerprint)
        throw new Error("This receipt request key was used for different details.");
      return { id: retry.remittanceId };
    }
    const sub = await tx.claimSubmission.findFirst({
      where: { id: d.submissionId, practiceId: ctx.practiceId },
      include: { claim: true, responses: { orderBy: { createdAt: "desc" } } },
    });
    if (
      !sub ||
      sub.status !== "DONE" ||
      sub.claim.status !== "ACCEPTED" ||
      sub.responses[0]?.outcome !== "ACCEPTED"
    )
      throw new Error("Choose an accepted simulated submission in this practice.");
    const latest = await tx.claimSubmission.findFirst({
      where: { claimId: sub.claimId, practiceId: ctx.practiceId },
      orderBy: { sequence: "desc" },
    });
    if (latest?.id !== sub.id) throw new Error("Choose the latest accepted submission.");
    const s = sub.snapshot as unknown as ClaimSnapshot,
      adapter = remittanceAdapter(d.adapterId);
    if (adapter.environment !== "SANDBOX") throw new Error("Live remittances are disabled.");
    const raw = adapter.receive(
      sub.id,
      s,
      d.scenario,
      d.reference || `SIM-${d.requestKey}`,
      todayKey(ctx.timezone),
    );
    let data: RemittanceData | null = null;
    try {
      data = remittanceSchema.parse(JSON.parse(raw));
    } catch {
      /* Preserve invalid source text; posting remains blocked. */
    }
    const issues = data
        ? remittanceIssues(data, sub.id, s, todayKey(ctx.timezone))
        : ["The source is invalid and cannot be posted. A corrected source is required."],
      matched =
        !!data &&
        data.submissionId === sub.id &&
        data.claimId === sub.claimId &&
        data.invoiceId === s.invoiceId &&
        data.patientId === sub.patientId &&
        data.payerId === s.policy.data.payerId;
    const semanticFingerprint = hash(data || raw),
      externalKey = data
        ? hash({
            adapterId: adapter.id,
            environment: "SANDBOX",
            payerId: data.payerId,
            reference: data.reference,
            submissionId: data.submissionId,
          })
        : null;
    let duplicateOfId: string | undefined;
    if (externalKey) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":remittance-source:" + externalKey}))`;
      const existing = await tx.remittance.findUnique({
        where: { practiceId_externalKey: { practiceId: ctx.practiceId, externalKey } },
      });
      if (existing) {
        if (existing.semanticFingerprint === semanticFingerprint) {
          await tx.remittanceRequest.create({
            data: {
              practiceId: ctx.practiceId,
              patientId: existing.patientId,
              remittanceId: existing.id,
              requestKey: d.requestKey,
              fingerprint,
              ...actor(ctx),
            },
          });
          await event(tx, ctx, existing, "DUPLICATE_RECEIVED", {
            requestKey: d.requestKey,
            sha256: createHash("sha256").update(raw).digest("hex"),
          });
          return { id: existing.id };
        }
        duplicateOfId = existing.id;
        issues.unshift(
          "Conflicting reports use the same payer, remittance reference, and submission. Resolve the source conflict before posting.",
        );
      }
    }
    const row = await tx.remittance.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: sub.patientId,
        invoiceId: s.invoiceId,
        claimId: sub.claimId,
        submissionId: sub.id,
        adapterId: adapter.id,
        environment: "SANDBOX",
        scenario: d.scenario,
        rawPayload: raw,
        sha256: createHash("sha256").update(raw).digest("hex"),
        normalized: data ? json(data) : Prisma.DbNull,
        externalKey: duplicateOfId ? null : externalKey,
        semanticFingerprint,
        duplicateOfId,
        matched,
        exceptionReason: issues.join("\n"),
        status: issues.length ? "EXCEPTION" : "RECEIVED",
        ...actor(ctx),
      },
    });
    await tx.remittanceRequest.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: row.patientId,
        remittanceId: row.id,
        requestKey: d.requestKey,
        fingerprint,
        ...actor(ctx),
      },
    });
    await event(tx, ctx, row, "RECEIVED", {
      matched,
      issues,
      reference: data?.reference || null,
      scope: "Local simulation only; no ledger posting",
    });
    return { id: row.id };
  })();
}
type Remit = Awaited<ReturnType<Tx["remittance"]["findFirstOrThrow"]>>;
async function currentSource(tx: Tx, ctx: Context, r: Remit) {
  const p = await tx.patient.findFirstOrThrow({
      where: { id: r.patientId, practiceId: ctx.practiceId },
    }),
    invoice = await tx.billingInvoice.findFirstOrThrow({
      where: { id: r.invoiceId, patientId: r.patientId, practiceId: ctx.practiceId },
    }),
    claim = await tx.claim.findFirstOrThrow({
      where: { id: r.claimId, patientId: r.patientId, practiceId: ctx.practiceId },
    }),
    sub = await tx.claimSubmission.findFirstOrThrow({
      where: {
        id: r.submissionId,
        claimId: r.claimId,
        patientId: r.patientId,
        practiceId: ctx.practiceId,
      },
    }),
    s = sub.snapshot as unknown as ClaimSnapshot,
    data = r.normalized ? remittanceSchema.parse(r.normalized) : null,
    rows = await ledger(tx, ctx, r.patientId),
    issues: string[] = r.exceptionReason ? [r.exceptionReason] : [];
  if (!r.matched || !data)
    issues.push("The source is not matched and valid. Review the exception; do not post it.");
  if (invoice.status !== "ISSUED") issues.push("The original invoice must remain issued.");
  if (claim.status !== "ACCEPTED")
    issues.push("The claim simulation must remain accepted and open.");
  const latest = await tx.claimSubmission.findFirst({
    where: { claimId: r.claimId, practiceId: ctx.practiceId },
    orderBy: { sequence: "desc" },
  });
  if (latest?.id !== r.submissionId) issues.push("This is not the latest accepted submission.");
  const balance = invoiceBalance(invoice.id, rows.entries, rows.allocations);
  if (
    balance.insuranceMinor !== s.totalMinor ||
    s.services.some((l) => pendingByLine(rows.entries, invoice.id, l.id) !== l.amountMinor)
  )
    issues.push(
      "Current insurance-pending charges no longer match the submitted services. Reverse previous postings or correct the source invoice first.",
    );
  const active = await tx.remittance.findFirst({
    where: { practiceId: ctx.practiceId, claimId: r.claimId, status: "POSTED" },
  });
  if (active)
    issues.push(
      "This claim already has an active remittance posting. Reverse it before reviewing a replacement.",
    );
  const sourceFingerprint = hash({
    patient: {
      id: p.id,
      demographicsVersion: p.demographicsVersion,
      insuranceVersion: p.insuranceVersion,
      billingVersion: p.billingVersion,
    },
    invoice: { id: invoice.id, status: invoice.status, version: invoice.version },
    claim: { id: claim.id, status: claim.status, version: claim.version },
    latestSubmissionId: latest?.id,
    entries: rows.entries,
    allocations: rows.allocations,
    active: active?.id,
  });
  return {
    p,
    invoice,
    claim,
    sub,
    s,
    data,
    rows,
    issues: [...new Set(issues)],
    sourceFingerprint,
    balance,
  };
}
export async function reviewRemittance(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => reviewRemittanceTx(tx, ctx, input));
}
export async function reviewRemittanceTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "remittances");
  const d = z
      .strictObject({
        remittanceId: id,
        version,
        accountVersion,
        sourceFingerprint: z.string().length(64),
        note: z.string().trim().min(3).max(1000),
        reviewed: z.literal(true),
        patientConfirmed: z.boolean(),
      })
      .parse(input),
    info = await scopeTx(tx, ctx, d.remittanceId);
  return (async () => {
    await patientLock(tx, ctx, info.patientId);
    const r = await tx.remittance.findFirstOrThrow({
      where: { id: info.id, practiceId: ctx.practiceId },
    });
    if (r.version !== d.version || !["RECEIVED", "REVIEWED"].includes(r.status))
      throw new Error("The remittance changed or cannot be reviewed. Reload before continuing.");
    const s = await currentSource(tx, ctx, r);
    if (s.p.billingVersion !== d.accountVersion || s.sourceFingerprint !== d.sourceFingerprint)
      throw new Error("Account or source records changed. Reload and review the current balances.");
    if (s.issues.length) throw new Error(s.issues.join("\n"));
    const data = s.data!,
      totals = remittanceTotals(data);
    if (totals.patientMinor > 0 && !d.patientConfirmed)
      throw new Error(
        "Explicitly confirm the payer-assigned patient responsibility before transferring it.",
      );
    const snapshot: ReviewSnapshot = {
      sourceFingerprint: s.sourceFingerprint,
      accountVersion: s.p.billingVersion,
      note: d.note,
      patientConfirmed: d.patientConfirmed,
      reviewedBy: ctx.name,
      reviewedAt: new Date().toISOString(),
      plan: postingPlan(data),
      totals,
    };
    await tx.remittance.update({
      where: { id: r.id },
      data: { status: "REVIEWED", reviewedSnapshot: json(snapshot), version: { increment: 1 } },
    });
    await event(tx, ctx, r, "REVIEWED", snapshot);
    return { id: r.id };
  })();
}
export async function postRemittance(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => postRemittanceTx(tx, ctx, input));
}
export async function postRemittanceTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "remittances");
  const d = z
      .strictObject({
        remittanceId: id,
        version,
        accountVersion,
        operationKey: z.uuid(),
        confirmed: z.literal(true),
      })
      .parse(input),
    info = await scopeTx(tx, ctx, d.remittanceId);
  await financialTx(
    tx,
    ctx,
    "REMITTANCE_POST",
    { ...d, patientId: info.patientId, invoiceId: info.invoiceId },
    async (tx, p, operationId) => {
      const r = await tx.remittance.findFirstOrThrow({
        where: { id: info.id, practiceId: ctx.practiceId },
      });
      if (r.version !== d.version || r.status !== "REVIEWED" || !r.reviewedSnapshot)
        throw new Error("Review the latest remittance before posting.");
      const s = await currentSource(tx, ctx, r),
        reviewed = r.reviewedSnapshot as unknown as ReviewSnapshot;
      if (
        s.issues.length ||
        s.sourceFingerprint !== reviewed.sourceFingerprint ||
        reviewed.accountVersion !== p.billingVersion
      )
        throw new Error(
          "The reviewed account or source changed. Reload and review again before posting.",
        );
      const plan = postingPlan(s.data!);
      if (!isDeepStrictEqual(plan, reviewed.plan))
        throw new Error("The posting preview changed. Review again.");
      await tx.remittancePosting.create({
        data: {
          id: operationId,
          practiceId: ctx.practiceId,
          patientId: p.id,
          invoiceId: r.invoiceId,
          remittanceId: r.id,
          operationId,
          direction: "POST",
          data: json({ reviewed, reference: s.data!.reference, environment: "SANDBOX" }),
          ...actor(ctx),
        },
      });
      for (const entry of plan)
        await tx.billingEntry.create({
          data: {
            practiceId: ctx.practiceId,
            patientId: p.id,
            invoiceId: r.invoiceId,
            operationId,
            remittancePostingId: operationId,
            ...entry,
            reference: s.data!.paymentReference,
            method: "SANDBOX_REMITTANCE",
            ...actor(ctx),
          },
        });
      await tx.remittance.update({
        where: { id: r.id },
        data: { status: "POSTED", postedAt: new Date(), version: { increment: 1 } },
      });
      await event(tx, ctx, r, "POSTED", {
        operationId,
        totals: reviewed.totals,
        scope: "Simulated adjudication; no funds moved",
      });
    },
  );
  return { id: info.id };
}
export async function reverseRemittance(ctx: Context, input: unknown) {
  await authorize(ctx, "billingAdjust");
  const d = z
      .strictObject({
        remittanceId: id,
        version,
        accountVersion,
        operationKey: z.uuid(),
        reason: z.string().trim().min(3).max(1000),
        confirmed: z.literal(true),
      })
      .parse(input),
    info = await scope(ctx, d.remittanceId);
  await financial(
    ctx,
    "REMITTANCE_REVERSE",
    { ...d, patientId: info.patientId, invoiceId: info.invoiceId },
    async (tx, p, operationId) => {
      const r = await tx.remittance.findFirstOrThrow({
        where: { id: info.id, practiceId: ctx.practiceId },
      });
      if (r.status !== "POSTED" || r.version !== d.version)
        throw new Error("Only the latest active posting can be reversed.");
      const posting = await tx.remittancePosting.findFirstOrThrow({
          where: { practiceId: ctx.practiceId, remittanceId: r.id, direction: "POST" },
        }),
        entries = await tx.billingEntry.findMany({
          where: { practiceId: ctx.practiceId, patientId: p.id, remittancePostingId: posting.id },
        }),
        rows = await ledger(tx, ctx, p.id),
        transfer = sumMoney(
          entries.filter((e) => e.responsibility === "PATIENT").map((e) => e.amountMinor),
        );
      if (invoiceBalance(r.invoiceId, rows.entries, rows.allocations).patientMinor < transfer)
        throw new Error(
          "Unapply patient payments and reverse dependent credits before reversing this responsibility transfer.",
        );
      const invoice = await tx.billingInvoice.findFirstOrThrow({
        where: { id: r.invoiceId, practiceId: ctx.practiceId },
      });
      if (invoice.status !== "ISSUED")
        throw new Error("A voided invoice cannot receive a remittance reversal.");
      await tx.remittancePosting.create({
        data: {
          id: operationId,
          practiceId: ctx.practiceId,
          patientId: p.id,
          invoiceId: r.invoiceId,
          remittanceId: r.id,
          operationId,
          direction: "REVERSE",
          reversesId: posting.id,
          data: json({
            reason: d.reason,
            originalPostingId: posting.id,
            scope: "Record correction only; no funds refunded",
          }),
          ...actor(ctx),
        },
      });
      for (const entry of entries)
        await tx.billingEntry.create({
          data: {
            practiceId: ctx.practiceId,
            patientId: p.id,
            invoiceId: r.invoiceId,
            lineId: entry.lineId,
            operationId,
            remittancePostingId: operationId,
            kind: "REVERSAL",
            responsibility: entry.responsibility,
            amountMinor: -entry.amountMinor,
            description: `SANDBOX remittance reversal: ${d.reason}`,
            reversesId: entry.id,
            reference: entry.reference,
            ...actor(ctx),
          },
        });
      await tx.remittance.update({
        where: { id: r.id },
        data: { status: "REVERSED", reversedAt: new Date(), version: { increment: 1 } },
      });
      await event(tx, ctx, r, "REVERSED", {
        originalPostingId: posting.id,
        operationId,
        reason: d.reason,
      });
    },
  );
  return { id: info.id };
}
export async function dismissRemittance(ctx: Context, input: unknown) {
  await authorize(ctx, "remittances");
  const d = z
      .strictObject({ remittanceId: id, version, reason: z.string().trim().min(3).max(1000) })
      .parse(input),
    info = await scope(ctx, d.remittanceId);
  return inPractice(ctx.practiceId, async (tx) => {
    await patientLock(tx, ctx, info.patientId);
    const r = await tx.remittance.findFirstOrThrow({
      where: { id: info.id, practiceId: ctx.practiceId },
    });
    if (r.version !== d.version || !["RECEIVED", "EXCEPTION", "REVIEWED"].includes(r.status))
      throw new Error(
        "Posted or completed remittances cannot be dismissed. Use an attributed reversal for a posting.",
      );
    await tx.remittance.update({
      where: { id: r.id },
      data: { status: "DISMISSED", dismissalReason: d.reason, version: { increment: 1 } },
    });
    await event(tx, ctx, r, "DISMISSED", { reason: d.reason });
    return { id: r.id };
  });
}
export async function remittanceWorkspace(
  ctx: Context,
  remittanceId: string,
): Promise<RemittanceWorkspace & { sourceFingerprint: string }> {
  await authorize(ctx, "remittances");
  const info = await scope(ctx, remittanceId);
  return inPractice(ctx.practiceId, async (tx) => {
    await patientLock(tx, ctx, info.patientId);
    const r = await tx.remittance.findFirstOrThrow({
        where: { id: info.id, practiceId: ctx.practiceId },
        include: {
          events: { orderBy: { createdAt: "asc" } },
          postings: { orderBy: { createdAt: "asc" } },
        },
      }),
      s = await currentSource(tx, ctx, r);
    const remittance: RemittanceView = {
      id: r.id,
      patientId: r.patientId,
      invoiceId: r.invoiceId,
      claimId: r.claimId,
      submissionId: r.submissionId,
      version: r.version,
      status: r.status,
      matched: r.matched,
      reference: s.data?.reference || null,
      scenario: r.scenario,
      exceptionReason: r.exceptionReason,
      duplicateOfId: r.duplicateOfId,
      data: s.data,
      sha256: r.sha256,
      reviewedSnapshot: r.reviewedSnapshot as unknown as ReviewSnapshot | null,
      createdAt: r.createdAt.toISOString(),
      actorName: r.actorName,
      dismissalReason: r.dismissalReason,
      events: r.events.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
      postings: r.postings.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
    };
    await audit(tx, ctx, "BILLING_REMITTANCE_VIEWED", "Patient", r.patientId, {
      remittanceId: r.id,
    });
    return {
      remittance,
      patient: { id: s.p.id, firstName: s.p.firstName, lastName: s.p.lastName, mrn: s.p.mrn },
      invoice: { id: s.invoice.id, number: s.invoice.number, status: s.invoice.status },
      accountVersion: s.p.billingVersion,
      sourceFingerprint: s.sourceFingerprint,
      issues: s.issues,
      entries: s.rows.entries,
      allocations: s.rows.allocations,
      plan: s.data ? postingPlan(s.data) : [],
      services: s.s.services,
    };
  });
}
export async function remittanceInbox(ctx: Context, q = "", filter = "attention") {
  await authorize(ctx, "remittances");
  z.string().max(100).parse(q);
  z.enum(["attention", "all", "exceptions", "posted"]).parse(filter);
  return inPractice(ctx.practiceId, async (tx) => {
    const query = q.trim(),
      rows = await tx.remittance.findMany({
        where: {
          practiceId: ctx.practiceId,
          ...(query
            ? {
                invoice: {
                  patient: {
                    OR: [
                      { firstName: { contains: query, mode: "insensitive" as const } },
                      { lastName: { contains: query, mode: "insensitive" as const } },
                      { mrn: { contains: query, mode: "insensitive" as const } },
                    ],
                  },
                },
              }
            : {}),
          ...(filter === "exceptions"
            ? { status: "EXCEPTION" }
            : filter === "posted"
              ? { status: "POSTED" }
              : filter === "attention"
                ? { status: { in: ["RECEIVED", "REVIEWED", "EXCEPTION", "POSTED"] } }
                : {}),
        },
        include: {
          invoice: {
            select: {
              number: true,
              patient: { select: { firstName: true, lastName: true, mrn: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 501,
      });
    const mapped = rows
      .map((r) => {
        const data = r.normalized ? remittanceSchema.parse(r.normalized) : null;
        return {
          id: r.id,
          reference: data?.reference || "Invalid source",
          status: r.status,
          matched: r.matched,
          exceptionReason: r.exceptionReason,
          createdAt: r.createdAt.toISOString(),
          patient: r.invoice.patient,
          invoiceNumber: r.invoice.number,
          totals: data ? remittanceTotals(data) : null,
        };
      })
      .filter(
        (r) => filter !== "attention" || r.status !== "POSTED" || !!r.totals?.unresolvedMinor,
      );
    await audit(tx, ctx, "BILLING_REMITTANCE_INBOX_VIEWED", "Billing", ctx.practiceId);
    return { rows: mapped.slice(0, 100), more: rows.length > 500 || mapped.length > 100 };
  });
}
export async function remittanceTargets(ctx: Context) {
  await authorize(ctx, "remittances");
  return inPractice(ctx.practiceId, async (tx) => {
    const rows = await tx.claimSubmission.findMany({
      where: {
        practiceId: ctx.practiceId,
        status: "DONE",
        claim: { status: "ACCEPTED", invoice: { status: "ISSUED" } },
      },
      orderBy: [{ createdAt: "desc" }, { sequence: "desc" }],
      distinct: ["claimId"],
      take: 100,
      include: {
        claim: {
          include: {
            invoice: {
              select: {
                number: true,
                patient: { select: { firstName: true, lastName: true, mrn: true } },
              },
            },
          },
        },
      },
    });
    return rows.map((s) => ({
      id: s.id,
      claimId: s.claimId,
      label: `Submission ${s.sequence} · ${s.claim.invoice.number} · ${s.claim.invoice.patient.firstName} ${s.claim.invoice.patient.lastName} · ${s.claim.invoice.patient.mrn}`,
    }));
  });
}
export async function remittanceSource(ctx: Context, remittanceId: string) {
  await authorize(ctx, "remittances");
  const r = await scope(ctx, remittanceId);
  return inPractice(ctx.practiceId, async (tx) => {
    const source = await tx.remittance.findFirstOrThrow({
      where: { id: r.id, practiceId: ctx.practiceId },
      include: { events: true, requests: true, postings: true },
    });
    await audit(tx, ctx, "BILLING_REMITTANCE_SOURCE_DOWNLOADED", "Patient", r.patientId, {
      remittanceId: r.id,
    });
    return source;
  });
}

export { currentSource as remittanceSourceTx };
