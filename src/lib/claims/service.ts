import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authorize, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { draftSchema, sumMoney, type InvoiceView } from "../billing/contract";
import { policySchema } from "../insurance/contract";
import { policyViews } from "../insurance/service";
import {
  adapterId,
  scenarios,
  blankClaim,
  claimDataSchema,
  claimIssues,
  validateAck,
  type ClaimSnapshot,
  type ClaimView,
  type ClaimWorkspace,
  type ClaimAck,
  type ClaimData,
} from "./contract";
import { claimsAdapter } from "./adapters";
const id = z.string().min(1).max(200),
  version = z.number().int().positive();
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const actor = (ctx: Context) => ({ actorId: ctx.userId, actorName: ctx.name });
async function lockPatient(tx: Tx, ctx: Context, patientId: string) {
  await tx.$queryRaw`SELECT id FROM "Patient" WHERE id=${patientId} AND "practiceId"=${ctx.practiceId} FOR UPDATE`;
  const p = await tx.patient.findFirst({ where: { id: patientId, practiceId: ctx.practiceId } });
  if (!p) throw new Error("Patient not found.");
  return p;
}
export async function claimScope(ctx: Context, claimId: string) {
  return inPractice(ctx.practiceId, (tx) => claimScopeTx(tx, ctx, claimId));
}
export async function claimScopeTx(tx: Tx, ctx: Context, claimId: string) {
  id.parse(claimId);
  const row = await (async () => {
    return tx.claim.findFirst({
      where: { id: claimId, practiceId: ctx.practiceId },
      select: { patientId: true },
    });
  })();
  if (!row) throw new Error("Claim not found.");
  return row;
}
async function event(
  tx: Tx,
  ctx: Context,
  c: { id: string; patientId: string },
  kind: string,
  data: unknown,
) {
  await tx.claimEvent.create({
    data: {
      practiceId: ctx.practiceId,
      patientId: c.patientId,
      claimId: c.id,
      kind,
      data: json(data),
      ...actor(ctx),
    },
  });
  await audit(tx, ctx, `BILLING_CLAIM_${kind}`, "Patient", c.patientId, { claimId: c.id });
}
async function source(
  tx: Tx,
  ctx: Context,
  c: { id: string; patientId: string; invoiceId: string; data: unknown },
) {
  const p = await tx.patient.findFirstOrThrow({
      where: { id: c.patientId, practiceId: ctx.practiceId },
    }),
    invoice = await tx.billingInvoice.findFirstOrThrow({
      where: { id: c.invoiceId, patientId: c.patientId, practiceId: ctx.practiceId },
    }),
    data = claimDataSchema.parse(c.data),
    invoiceData = draftSchema.parse(invoice.data),
    services = invoiceData.lines.filter((l) => l.responsibility === "INSURANCE_PENDING"),
    policy = data.policyId
      ? await tx.insurancePolicy.findFirst({
          where: { id: data.policyId, patientId: c.patientId, practiceId: ctx.practiceId },
        })
      : null,
    coverage = policy ? policySchema.parse(policy.data) : null;
  const entries = await tx.billingEntry.findMany({
      where: {
        practiceId: ctx.practiceId,
        patientId: c.patientId,
        invoiceId: invoice.id,
        responsibility: "INSURANCE_PENDING",
      },
      orderBy: { id: "asc" },
      select: { id: true, amountMinor: true },
    }),
    pending = sumMoney(entries.map((e) => e.amountMinor)),
    original = sumMoney(services.map((l) => l.amountMinor));
  const previous = await tx.claimSubmission.findFirst({
      where: { claimId: c.id, practiceId: ctx.practiceId },
      orderBy: { sequence: "desc" },
    }),
    issues = claimIssues(
      data,
      services,
      coverage,
      (await tx.claimResponse.count({
        where: { practiceId: ctx.practiceId, claimId: c.id, outcome: "REJECTED" },
      })) > 0,
    );
  if (invoice.status !== "ISSUED")
    issues.unshift("The source invoice must remain issued and unvoided.");
  if (original <= 0) issues.push("A positive insurance-pending amount is required.");
  if (pending !== original)
    issues.push(
      "Insurance-pending charges were adjusted. Correct the invoice through the replacement workflow before preparing a claim.",
    );
  const patient = {
    id: p.id,
    firstName: p.firstName,
    lastName: p.lastName,
    mrn: p.mrn,
    dateOfBirth: p.dateOfBirth.toISOString().slice(0, 10),
    demographicsVersion: p.demographicsVersion,
    insuranceVersion: p.insuranceVersion,
  };
  const sourceFingerprint = hash({
    patient,
    invoice: { id: invoice.id, version: invoice.version, status: invoice.status },
    policy: policy ? { id: policy.id, version: policy.version, data: coverage } : null,
    entries,
  });
  return {
    p,
    patient,
    invoice,
    invoiceData,
    data,
    services,
    policy,
    coverage,
    previous,
    issues,
    sourceFingerprint,
    original,
  };
}
export async function createClaim(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => createClaimTx(tx, ctx, input));
}
export async function createClaimTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "claims");
  const d = z.strictObject({ invoiceId: id }).parse(input);
  return (async () => {
    const invoice = await tx.billingInvoice.findFirst({
      where: { id: d.invoiceId, practiceId: ctx.practiceId },
    });
    if (!invoice) throw new Error("Invoice not found.");
    await lockPatient(tx, ctx, invoice.patientId);
    const existing = await tx.claim.findUnique({
      where: { practiceId_invoiceId: { practiceId: ctx.practiceId, invoiceId: invoice.id } },
    });
    if (existing) return { id: existing.id };
    const current = await tx.billingInvoice.findFirstOrThrow({
        where: { id: invoice.id, practiceId: ctx.practiceId },
      }),
      data = draftSchema.parse(current.data);
    if (
      current.status !== "ISSUED" ||
      !data.lines.some((l) => l.responsibility === "INSURANCE_PENDING" && l.amountMinor > 0)
    )
      throw new Error("Choose an issued invoice with insurance-pending charges.");
    const row = await tx.claim.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: invoice.patientId,
        invoiceId: invoice.id,
        data: json(blankClaim(data, ctx.practiceName)),
      },
    });
    await event(tx, ctx, row, "DRAFT_CREATED", { invoiceId: invoice.id, data: row.data });
    return { id: row.id };
  })();
}
export async function mutate(
  ctx: Context,
  claimId: string,
  expectedVersion: number,
  run: (tx: Tx, c: Awaited<ReturnType<Tx["claim"]["findFirstOrThrow"]>>) => Promise<void>,
) {
  return inPractice(ctx.practiceId, (tx) => mutateTx(tx, ctx, claimId, expectedVersion, run));
}
export async function mutateTx(
  tx: Tx,
  ctx: Context,
  claimId: string,
  expectedVersion: number,
  run: (tx: Tx, c: Awaited<ReturnType<Tx["claim"]["findFirstOrThrow"]>>) => Promise<void>,
) {
  const scope = await claimScopeTx(tx, ctx, claimId);
  return (async () => {
    await lockPatient(tx, ctx, scope.patientId);
    const c = await tx.claim.findFirstOrThrow({
      where: { id: claimId, practiceId: ctx.practiceId },
    });
    if (c.version !== expectedVersion)
      throw new Error(
        "This claim changed in another session. Your entries remain here; reload before continuing.",
      );
    await run(tx, c);
    return { id: c.id };
  })();
}
export async function saveClaim(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveClaimTx(tx, ctx, input));
}
export async function saveClaimTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "claims");
  const d = z.strictObject({ claimId: id, version, data: claimDataSchema }).parse(input);
  return mutateTx(tx, ctx, d.claimId, d.version, async (tx, c) => {
    if (!["DRAFT", "REVIEWED", "REJECTED"].includes(c.status))
      throw new Error("Queued, uncertain, accepted, or closed claims cannot be edited.");
    if (
      d.data.policyId &&
      !(await tx.insurancePolicy.findFirst({
        where: { id: d.data.policyId, patientId: c.patientId, practiceId: ctx.practiceId },
      }))
    )
      throw new Error("Select coverage belonging to this patient.");
    const draft = draftSchema.parse(
        (
          await tx.billingInvoice.findFirstOrThrow({
            where: { id: c.invoiceId, practiceId: ctx.practiceId },
          })
        ).data,
      ),
      expected = draft.lines
        .filter((l) => l.responsibility === "INSURANCE_PENDING")
        .map((l) => l.id)
        .sort();
    if (
      JSON.stringify(expected) !== JSON.stringify(d.data.lines.map((l) => l.invoiceLineId).sort())
    )
      throw new Error("Claim services must match insurance-pending invoice lines exactly once.");
    await tx.claim.update({
      where: { id: c.id },
      data: {
        data: json(d.data),
        status: "DRAFT",
        reviewedSnapshot: Prisma.DbNull,
        sourceFingerprint: null,
        version: { increment: 1 },
      },
    });
    await event(tx, ctx, c, "DRAFT_SAVED", { before: c.data, after: d.data });
  });
}
export async function reviewClaim(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => reviewClaimTx(tx, ctx, input));
}
export async function reviewClaimTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "claims");
  const d = z
    .strictObject({
      claimId: id,
      version,
      demographicsVersion: z.number().int().nonnegative(),
      insuranceVersion: z.number().int().nonnegative(),
      invoiceVersion: version,
      reviewed: z.literal(true),
    })
    .parse(input);
  return mutateTx(tx, ctx, d.claimId, d.version, async (tx, c) => {
    if (!["DRAFT", "REVIEWED", "REJECTED"].includes(c.status))
      throw new Error("This claim cannot be reviewed in its current state.");
    const s = await source(tx, ctx, c);
    if (
      s.p.demographicsVersion !== d.demographicsVersion ||
      s.p.insuranceVersion !== d.insuranceVersion ||
      s.invoice.version !== d.invoiceVersion
    )
      throw new Error(
        "Patient, coverage, or invoice details changed. Reload and review the latest source records.",
      );
    if (s.issues.length) throw new Error(s.issues.join("\n"));
    const snapshot: ClaimSnapshot = {
      schemaVersion: 1,
      environment: "SANDBOX",
      claimId: c.id,
      claimVersion: c.version,
      invoiceId: c.invoiceId,
      invoiceNumber: s.invoice.number!,
      patient: s.patient,
      policy: { id: s.policy!.id, version: s.policy!.version, data: s.coverage! },
      invoiceVersion: s.invoice.version,
      data: s.data,
      services: s.services,
      totalMinor: s.original,
      currency: "USD",
      reviewedBy: ctx.name,
      reviewedAt: new Date().toISOString(),
      sourceFingerprint: s.sourceFingerprint,
    };
    await tx.claim.update({
      where: { id: c.id },
      data: {
        status: "REVIEWED",
        reviewedSnapshot: json(snapshot),
        sourceFingerprint: s.sourceFingerprint,
        version: { increment: 1 },
      },
    });
    await event(tx, ctx, c, "REVIEWED", snapshot);
  });
}
export async function queueClaim(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => queueClaimTx(tx, ctx, input));
}
export async function queueClaimTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "claims");
  const d = z
      .strictObject({
        claimId: id,
        version,
        idempotencyKey: z.uuid(),
        adapterId: z.literal(adapterId),
        scenario: z.enum(scenarios),
        sandboxConfirmed: z.literal(true),
      })
      .parse(input),
    fingerprint = hash(d);
  const scope = await claimScopeTx(tx, ctx, d.claimId);
  return (async () => {
    await lockPatient(tx, ctx, scope.patientId);
    const previous = await tx.claimSubmission.findUnique({
      where: {
        practiceId_idempotencyKey: { practiceId: ctx.practiceId, idempotencyKey: d.idempotencyKey },
      },
    });
    if (previous) {
      if (previous.fingerprint !== fingerprint)
        throw new Error("This submission key was used for different details.");
      return { id: d.claimId, submissionId: previous.id };
    }
    const c = await tx.claim.findFirstOrThrow({
      where: { id: d.claimId, practiceId: ctx.practiceId },
    });
    if (c.version !== d.version || c.status !== "REVIEWED" || !c.reviewedSnapshot)
      throw new Error("Review the latest saved claim before queuing it.");
    const s = await source(tx, ctx, c);
    if (s.issues.length || s.sourceFingerprint !== c.sourceFingerprint)
      throw new Error("Claim source records changed after review. Reload and review again.");
    if (s.previous && !["DONE", "BLOCKED"].includes(s.previous.status))
      throw new Error("Resolve the previous submission before resubmitting.");
    const adapter = claimsAdapter(d.adapterId);
    if (adapter.environment !== "SANDBOX") throw new Error("Live claim submission is disabled.");
    const row = await tx.claimSubmission.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: c.patientId,
        claimId: c.id,
        sequence: (s.previous?.sequence || 0) + 1,
        idempotencyKey: d.idempotencyKey,
        fingerprint,
        adapterId: adapter.id,
        environment: "SANDBOX",
        scenario: d.scenario,
        previousSubmissionId: s.previous?.id,
        snapshot: c.reviewedSnapshot as Prisma.InputJsonValue,
        ...actor(ctx),
      },
    });
    await tx.claim.update({
      where: { id: c.id },
      data: { status: "QUEUED", version: { increment: 1 } },
    });
    await event(tx, ctx, c, "QUEUED", {
      submissionId: row.id,
      sequence: row.sequence,
      scenario: d.scenario,
      previousSubmissionId: row.previousSubmissionId,
    });
    return { id: c.id, submissionId: row.id };
  })();
}
export async function processClaimSubmission(ctx: Context, input: unknown) {
  return processClaimSubmissionWithin(undefined, ctx, input);
}
export async function processClaimSubmissionTx(tx: Tx, ctx: Context, input: unknown) {
  return processClaimSubmissionWithin(tx, ctx, input);
}
async function processClaimSubmissionWithin(boundTx: Tx | undefined, ctx: Context, input: unknown) {
  const scope = <T>(work: (tx: Tx) => Promise<T>) =>
    boundTx ? work(boundTx) : inPractice(ctx.practiceId, work);

  await authorize(ctx, "claims");
  const d = z.strictObject({ submissionId: id, reconcile: z.boolean() }).parse(input),
    info = await scope((tx) =>
      tx.claimSubmission.findFirst({ where: { id: d.submissionId, practiceId: ctx.practiceId } }),
    );
  if (!info) throw new Error("Submission not found.");
  const prepared = await scope(async (tx: Tx) => {
    await lockPatient(tx, ctx, info.patientId);
    const row = await tx.claimSubmission.findFirstOrThrow({
        where: { id: info.id, practiceId: ctx.practiceId },
      }),
      c = await tx.claim.findFirstOrThrow({
        where: { id: row.claimId, practiceId: ctx.practiceId },
      });
    if (["DONE", "CANCELLED", "BLOCKED"].includes(row.status)) return null;
    const expired = row.status === "RUNNING" && row.startedAt! < new Date(Date.now() - 5 * 60000);
    if (row.status === "RUNNING" && !expired) return null;
    if (d.reconcile) {
      if (row.status !== "UNKNOWN" && !expired)
        throw new Error("Only uncertain transmissions need reconciliation.");
    } else {
      if (row.status !== "QUEUED")
        throw new Error(
          "Transmission is uncertain. Check its status instead of sending another claim.",
        );
      const s = await source(tx, ctx, c);
      if (s.sourceFingerprint !== c.sourceFingerprint || s.issues.length) {
        await tx.claimSubmission.update({
          where: { id: row.id },
          data: { status: "BLOCKED", completedAt: new Date() },
        });
        await tx.claim.update({
          where: { id: c.id },
          data: {
            status: "DRAFT",
            reviewedSnapshot: Prisma.DbNull,
            sourceFingerprint: null,
            version: { increment: 1 },
          },
        });
        await event(tx, ctx, c, "DISPATCH_BLOCKED", {
          submissionId: row.id,
          message: "Source details changed before dispatch; review again.",
        });
        return null;
      }
    }
    const token = randomUUID();
    await tx.claimSubmission.update({
      where: { id: row.id },
      data: { status: "RUNNING", leaseToken: token, startedAt: new Date() },
    });
    await event(tx, ctx, c, d.reconcile ? "STATUS_CHECK_STARTED" : "DISPATCH_STARTED", {
      submissionId: row.id,
    });
    return { row, token };
  });
  if (!prepared) return { id: info.claimId };
  const { row, token } = prepared,
    snapshot = row.snapshot as unknown as ClaimSnapshot,
    adapter = claimsAdapter(row.adapterId);
  let raw = "",
    message = "",
    ack: ClaimAck | null = null,
    outcome = "UNKNOWN";
  try {
    raw = await (d.reconcile
      ? adapter.lookup(row.id, snapshot, row.scenario)
      : adapter.send(row.id, snapshot, row.scenario));
    ack = validateAck(raw, row.id, snapshot);
    outcome = ack.events.at(-1)!.status === "REJECTED" ? "REJECTED" : "ACCEPTED";
    message = ack.events.at(-1)!.message;
  } catch {
    message =
      "Receipt or acknowledgment is uncertain. Reconcile this submission before any resubmission.";
  }
  await scope(async (tx: Tx) => {
    await lockPatient(tx, ctx, row.patientId);
    const current = await tx.claimSubmission.findFirstOrThrow({
      where: { id: row.id, practiceId: ctx.practiceId },
    });
    if (current.leaseToken !== token || current.status !== "RUNNING") return;
    await tx.claimResponse.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: row.patientId,
        claimId: row.claimId,
        submissionId: row.id,
        kind: d.reconcile ? "LOOKUP" : "SEND",
        outcome,
        rawPayload: raw.slice(0, 64000),
        sha256: createHash("sha256").update(raw.slice(0, 64000)).digest("hex"),
        normalized: ack ? json(ack) : Prisma.DbNull,
        message,
        ...actor(ctx),
      },
    });
    await tx.claimSubmission.update({
      where: { id: row.id },
      data: {
        status: outcome === "UNKNOWN" ? "UNKNOWN" : "DONE",
        leaseToken: null,
        completedAt: new Date(),
      },
    });
    await tx.claim.update({
      where: { id: row.claimId },
      data: { status: outcome, version: { increment: 1 } },
    });
    await event(tx, ctx, { id: row.claimId, patientId: row.patientId }, `SIMULATION_${outcome}`, {
      submissionId: row.id,
      message,
    });
  });
  return { id: row.claimId };
}
export async function closeClaimSimulation(ctx: Context, input: unknown) {
  await authorize(ctx, "billingAdjust");
  const d = z
    .strictObject({
      claimId: id,
      version,
      reason: z.string().trim().min(3).max(1000),
      confirmed: z.literal(true),
    })
    .parse(input);
  return mutate(ctx, d.claimId, d.version, async (tx, c) => {
    if (c.status === "CLOSED") throw new Error("This simulation is closed.");
    if (
      await tx.remittance.findFirst({
        where: { practiceId: ctx.practiceId, claimId: c.id, status: "POSTED" },
      })
    )
      throw new Error("Reverse the active remittance posting before closing its claim simulation.");
    const active = await tx.claimSubmission.findFirst({
      where: { claimId: c.id, practiceId: ctx.practiceId, status: "RUNNING" },
    });
    if (active)
      throw new Error("Wait for processing or reconcile an abandoned transmission before closing.");
    await tx.claimSubmission.updateMany({
      where: { claimId: c.id, practiceId: ctx.practiceId, status: { in: ["QUEUED", "UNKNOWN"] } },
      data: { status: "CANCELLED", completedAt: new Date() },
    });
    await tx.claim.update({
      where: { id: c.id },
      data: { status: "CLOSED", version: { increment: 1 } },
    });
    await event(tx, ctx, c, "SIMULATION_CLOSED", {
      reason: d.reason,
      scope: "Local simulation closed only. No external cancellation was sent.",
    });
  });
}
function view(c: Awaited<ReturnType<typeof claimRows>>[number]): ClaimView {
  return {
    id: c.id,
    invoiceId: c.invoiceId,
    patientId: c.patientId,
    version: c.version,
    status: c.status,
    data: claimDataSchema.parse(c.data),
    reviewedSnapshot: c.reviewedSnapshot as unknown as ClaimSnapshot | null,
    events: c.events.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
    submissions: c.submissions.map((s) => ({
      id: s.id,
      sequence: s.sequence,
      status: s.status,
      scenario: s.scenario,
      previousSubmissionId: s.previousSubmissionId,
      actorName: s.actorName,
      createdAt: s.createdAt.toISOString(),
      responses: s.responses.map((r) => ({
        id: r.id,
        kind: r.kind,
        outcome: r.outcome,
        message: r.message,
        normalized: r.normalized as ClaimAck | null,
        actorName: r.actorName,
        createdAt: r.createdAt.toISOString(),
      })),
    })),
  };
}
const claimRows = (tx: Tx, practiceId: string, claimId: string) =>
  tx.claim.findMany({
    where: { id: claimId, practiceId },
    include: {
      events: { orderBy: { createdAt: "asc" } },
      submissions: {
        orderBy: { sequence: "desc" },
        include: { responses: { orderBy: { createdAt: "asc" } } },
      },
    },
  });
export async function claimWorkspace(ctx: Context, claimId: string): Promise<ClaimWorkspace> {
  await authorize(ctx, "claims");
  const scope = await claimScope(ctx, claimId);
  return inPractice(ctx.practiceId, async (tx) => {
    await lockPatient(tx, ctx, scope.patientId);
    const c = (await claimRows(tx, ctx.practiceId, claimId))[0];
    if (!c) throw new Error("Claim not found.");
    const s = await source(tx, ctx, c),
      i = s.invoice;
    const invoice: InvoiceView = {
      id: i.id,
      patientId: i.patientId,
      encounterId: i.encounterId,
      status: i.status,
      version: i.version,
      number: i.number,
      totalMinor: i.totalMinor,
      data: s.invoiceData,
      issuedSnapshot: null,
      reviewedBy: null,
      issuedAt: i.issuedAt?.toISOString() || null,
      voidedAt: i.voidedAt?.toISOString() || null,
      voidReason: i.voidReason,
      createdAt: i.createdAt.toISOString(),
      events: [],
    };
    const policies = policyViews(
      await tx.insurancePolicy.findMany({
        where: { practiceId: ctx.practiceId, patientId: c.patientId },
        orderBy: { createdAt: "asc" },
      }),
    );
    await audit(tx, ctx, "BILLING_CLAIM_VIEWED", "Patient", c.patientId, { claimId: c.id });
    return {
      claim: view(c),
      invoice,
      patient: s.patient,
      policies,
      issues: s.issues,
      providers: [
        ...new Map(
          s.services.map((l) => [l.providerId, { id: l.providerId, name: l.providerName }]),
        ).values(),
      ],
    };
  });
}
export async function claimsQueue(ctx: Context, query = "", status = "ALL") {
  await authorize(ctx, "claims");
  z.string().max(100).parse(query);
  z.enum(["ALL", "DRAFT", "REVIEWED", "QUEUED", "REJECTED", "ACCEPTED", "UNKNOWN", "CLOSED"]).parse(
    status,
  );
  return inPractice(ctx.practiceId, async (tx) => {
    const q = query.trim(),
      filter = q
        ? {
            OR: [
              { firstName: { contains: q, mode: "insensitive" as const } },
              { lastName: { contains: q, mode: "insensitive" as const } },
              { mrn: { contains: q, mode: "insensitive" as const } },
            ],
          }
        : {};
    const claims = await tx.claim.findMany({
      where: {
        practiceId: ctx.practiceId,
        ...(status !== "ALL" ? { status } : {}),
        invoice: { patient: filter },
      },
      orderBy: { updatedAt: "desc" },
      take: 101,
      select: {
        id: true,
        status: true,
        updatedAt: true,
        invoice: {
          select: {
            id: true,
            number: true,
            patient: { select: { firstName: true, lastName: true, mrn: true } },
          },
        },
      },
    });
    const ready = await tx.billingInvoice.findMany({
      where: {
        practiceId: ctx.practiceId,
        status: "ISSUED",
        claims: { none: {} },
        patient: filter,
        entries: { some: { responsibility: "INSURANCE_PENDING", amountMinor: { gt: 0 } } },
      },
      select: {
        id: true,
        number: true,
        patient: { select: { firstName: true, lastName: true, mrn: true } },
      },
      take: 101,
      orderBy: { issuedAt: "desc" },
    });
    await audit(tx, ctx, "BILLING_CLAIMS_QUEUE_VIEWED", "Billing", ctx.practiceId);
    return {
      claims: claims.slice(0, 100).map((c) => ({ ...c, updatedAt: c.updatedAt.toISOString() })),
      ready: ready.slice(0, 100),
      moreClaims: claims.length > 100,
      moreReady: ready.length > 100,
    };
  });
}
export async function claimSubmissionSource(ctx: Context, submissionId: string) {
  await authorize(ctx, "claims");
  id.parse(submissionId);
  return inPractice(ctx.practiceId, async (tx) => {
    const row = await tx.claimSubmission.findFirst({
      where: { id: submissionId, practiceId: ctx.practiceId },
      include: { responses: true },
    });
    if (!row) throw new Error("Submission not found.");
    await audit(tx, ctx, "BILLING_CLAIM_SOURCE_DOWNLOADED", "Patient", row.patientId, {
      submissionId: row.id,
    });
    return row;
  });
}

export { source as claimSourceTx };
