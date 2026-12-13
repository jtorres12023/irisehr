import { followState } from "./follow-state";
import type { FollowData } from "./follow-contract";
import { clinicalOwners, orderFollowSource } from "./follow-service";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { authorize, audit, can, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";
import { patientLock } from "../billing/service";
import { hash } from "../accounting/sources";
import { todayKey } from "../format";
import { verifiedDocument } from "../documents";
import {
  catalogInput,
  createOrderInput,
  resultInput,
  cancelInput,
  voidResultInput,
  type OrderData,
} from "./contract";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export function orderDocumentEvidence(d: {
  id: string;
  name: string;
  sha256: string;
  mimeType: string;
  size: number;
  status: string;
  category: string;
}) {
  return {
    id: d.id,
    name: d.name,
    sha256: d.sha256,
    mimeType: d.mimeType,
    size: d.size,
    status: d.status,
    category: d.category,
  };
}
export async function orderAccess(
  tx: Tx,
  ctx: Context,
  mode: "read" | "clinician" | "catalog" = "read",
) {
  await authorize(
    ctx,
    mode === "catalog" ? "settings" : mode === "clinician" ? "sign" : "readChart",
  );
  await assertWorkStaff(tx, ctx);
  const portal = await tx.$queryRaw<
    { value: string | null }[]
  >`SELECT current_setting('app.portal_patient_id',true) AS value`;
  if (portal[0]?.value) throw new Error("Patient portal sessions cannot access clinical orders.");
  await tx.$executeRaw`SELECT set_config('app.clinical_order_actor',${ctx.userId},true)`;
}
export async function orderCatalogState(tx: Tx, ctx: Context) {
  const revisions = await tx.clinicalOrderCatalogVersion.findMany({
    where: { practiceId: ctx.practiceId },
    orderBy: [{ version: "desc" }, { id: "asc" }],
    take: 5001,
  });
  if (revisions.length > 5000)
    throw new Error("Catalog history exceeds the complete-history limit.");
  const current = revisions
    .filter((r, i, a) => a.findIndex((n) => n.catalogId === r.catalogId) === i)
    .sort((a, b) => a.name.localeCompare(b.name));
  if (current.length > 500) throw new Error("Catalog exceeds the complete selector limit.");
  return { current, revisions };
}
export async function orderCatalogWorkspace(ctx: Context) {
  return inPractice(ctx.practiceId, async (tx) => {
    await orderAccess(tx, ctx, "catalog");
    return orderCatalogState(tx, ctx);
  });
}
export async function saveOrderCatalog(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveOrderCatalogTx(tx, ctx, input));
}
export async function saveOrderCatalogTx(tx: Tx, ctx: Context, input: unknown) {
  const d = catalogInput.parse(input),
    fp = hash(d);

  await orderAccess(tx, ctx, "catalog");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":clinical-order-catalog"}))`;
  const old = await tx.clinicalOrderCatalogVersion.findUnique({
    where: {
      practiceId_actorId_operationKey: {
        practiceId: ctx.practiceId,
        actorId: ctx.userId,
        operationKey: d.operationKey,
      },
    },
  });
  if (old) {
    if (old.fingerprint !== fp)
      throw new Error("Retry key was used for different catalog details.");
    return { id: old.id };
  }
  const state = await orderCatalogState(tx, ctx),
    before = state.current.find((c) => c.catalogId === d.catalogId);
  if ((d.catalogId && !before) || (before?.version ?? 0) !== d.version)
    throw new Error("Catalog changed. Reload and review; your entries are kept.");
  if (state.revisions.length >= 5000 || (!before && state.current.length >= 500))
    throw new Error("Catalog complete-history limit reached.");
  if (before && before.code !== d.code)
    throw new Error("Preserve the catalog code; create another item for a different code.");
  if (state.current.some((c) => c.code === d.code && c.catalogId !== d.catalogId))
    throw new Error("Catalog code already exists.");
  const r = await tx.clinicalOrderCatalogVersion.create({
    data: {
      practiceId: ctx.practiceId,
      catalogId: before?.catalogId ?? randomUUID(),
      version: d.version + 1,
      code: d.code,
      name: d.name,
      kind: d.kind,
      instructions: d.instructions,
      active: d.active,
      reason: d.reason,
      actorId: ctx.userId,
      actorName: ctx.name,
      operationKey: d.operationKey,
      fingerprint: fp,
    },
  });
  await audit(tx, ctx, "CLINICAL_ORDER_CATALOG_CHANGED", "ClinicalOrderCatalogVersion", r.id, {
    version: r.version,
  });
  return { id: r.id };
}

async function oldRequest(tx: Tx, ctx: Context, key: string, fp: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":clinical-order-operation:" + ctx.userId + ":" + key}))`;
  const old = await tx.clinicalOrderEvent.findUnique({
    where: {
      practiceId_actorId_operationKey: {
        practiceId: ctx.practiceId,
        actorId: ctx.userId,
        operationKey: key,
      },
    },
  });
  if (old && old.fingerprint !== fp)
    throw new Error("Retry key was used for different order details.");
  return old;
}
export async function orderRecordTx(tx: Tx, ctx: Context, patientId: string) {
  await orderAccess(tx, ctx);
  const where = { practiceId: ctx.practiceId, patientId };
  const orders = await tx.clinicalOrder.findMany({ where, orderBy: { id: "asc" }, take: 1001 }),
    events = await tx.clinicalOrderEvent.findMany({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 5001,
    }),
    results = await tx.clinicalOrderResult.findMany({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 5001,
    });
  if (orders.length > 1000 || events.length > 5000 || results.length > 5000)
    throw new Error("Order record exceeds complete export limits; no partial record returned.");
  const followThrough = await tx.clinicalOrderFollowEvent.findMany({
    where,
    orderBy: [{ orderId: "asc" }, { version: "asc" }],
    take: 5001,
  });
  if (followThrough.length > 5000)
    throw new Error("Follow-through export exceeds complete-history limits.");
  const taskIds = followThrough.flatMap((e) => {
      const id = (e.data as FollowData).taskId;
      return id ? [id] : [];
    }),
    followTasks = await tx.workTask.findMany({
      where: { ...where, visibility: "CLINICAL", id: { in: taskIds } },
      orderBy: { id: "asc" },
    }),
    owners = await clinicalOwners(tx, ctx),
    docs = await tx.document.findMany({
      where: { ...where, id: { in: results.flatMap((r) => (r.documentId ? [r.documentId] : [])) } },
      select: { id: true, name: true, status: true, sha256: true, category: true },
      orderBy: { id: "asc" },
    });
  const followThroughState = orders.map((order) => {
    const ev = events.filter((e) => e.orderId === order.id).sort((a, b) => a.version - b.version),
      rs = results.filter((r) => r.orderId === order.id),
      fe = followThrough.filter((e) => e.orderId === order.id),
      taskId = (fe.filter((e) => e.kind === "REVIEW").at(-1)?.data as FollowData | undefined)
        ?.taskId,
      state = followState(
        {
          order,
          events: ev,
          results: rs,
          documents: docs,
          voided: ev.filter((e) => e.kind === "RESULT_VOIDED").map((e) => e.targetResultId),
        },
        fe,
        owners,
        followTasks.find((t) => t.id === taskId) ?? null,
        todayKey(ctx.timezone),
      );
    return {
      orderId: order.id,
      stage: state.stage,
      owner: state.owner,
      dueOn: state.dueOn,
      overdue: state.overdue,
      reviewId: state.review?.id ?? null,
      contactId: state.contact?.id ?? null,
      taskId: state.task?.id ?? null,
      taskVersion: state.task?.version ?? null,
      evidence: state.evidence,
    };
  });
  return {
    schemaVersion: 1,
    followThrough,
    followTasks,
    followThroughState,
    reviewStatus: "Receipt is not clinical review or patient notification",
    orders,
    events,
    results,
  };
}
export async function orderSource(tx: Tx, ctx: Context, patientId: string, orderId: string) {
  const order = await tx.clinicalOrder.findFirst({
    where: { practiceId: ctx.practiceId, patientId, id: orderId },
  });
  if (!order) throw new Error("Order not found for this patient.");
  const events = await tx.clinicalOrderEvent.findMany({
      where: { practiceId: ctx.practiceId, orderId },
      orderBy: { version: "asc" },
      take: 1001,
    }),
    results = await tx.clinicalOrderResult.findMany({
      where: { practiceId: ctx.practiceId, orderId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 1001,
    });
  if (events.length > 1000 || results.length > 1000)
    throw new Error("Order exceeds complete-history limit; no partial history returned.");
  const voided = events.filter((e) => e.kind === "RESULT_VOIDED").map((e) => e.targetResultId),
    documentIds = results.flatMap((r) => (r.documentId ? [r.documentId] : [])),
    documents = await tx.document.findMany({
      where: { practiceId: ctx.practiceId, patientId, id: { in: documentIds } },
      select: { id: true, name: true, status: true, sha256: true, category: true },
      orderBy: { id: "asc" },
    });
  const followRevision =
    (
      await tx.clinicalOrderFollowEvent.aggregate({
        where: { practiceId: ctx.practiceId, orderId },
        _max: { version: true },
      })
    )._max.version ?? 0;
  const referral = await tx.clinicalReferral.findUnique({
    where: { practiceId_orderId: { practiceId: ctx.practiceId, orderId } },
    select: { id: true },
  });
  const referralRevision = referral
    ? ((
        await tx.clinicalReferralEvent.aggregate({
          where: { practiceId: ctx.practiceId, referralId: referral.id },
          _max: { version: true },
        })
      )._max.version ?? 0)
    : 0;
  const state = { order, events, results, documents, voided, followRevision, referralRevision };
  return { ...state, basisFingerprint: hash(state) };
}
async function recordEvent(
  tx: Tx,
  ctx: Context,
  d: { operationKey: string; reason: string },
  kind: string,
  fp: string,
  before: unknown,
  after: { id: string; patientId: string; version: number },
  extra: { id?: string; targetResultId?: string; result?: unknown } = {},
) {
  const e = await tx.clinicalOrderEvent.create({
    data: {
      id: extra.id,
      practiceId: ctx.practiceId,
      patientId: after.patientId,
      orderId: after.id,
      version: after.version,
      kind,
      targetResultId: extra.targetResultId,
      snapshot: json({ before, after, ...(extra.result ? { result: extra.result } : {}) }),
      reason: d.reason,
      actorId: ctx.userId,
      actorName: ctx.name,
      operationKey: d.operationKey,
      fingerprint: fp,
    },
  });
  await audit(tx, ctx, "CLINICAL_ORDER_" + kind, "Patient", after.patientId, {
    orderId: after.id,
    version: after.version,
    reason: d.reason,
    eventId: e.id,
  });
  return { id: after.id };
}
export async function createClinicalOrder(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => createClinicalOrderTx(tx, ctx, input));
}
export async function createClinicalOrderTx(
  tx: Tx,
  ctx: Context,
  input: unknown,
  referral = false,
) {
  const d = createOrderInput.parse(input),
    fp = hash({ kind: "CREATED", d });
  await orderAccess(tx, ctx, "clinician");
  const old = await oldRequest(tx, ctx, d.operationKey, fp);
  if (old) return { id: old.orderId };
  await patientLock(tx, ctx, d.patientId);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":clinical-order-catalog"}))`;
  const state = await orderCatalogState(tx, ctx),
    c = state.current.find((c) => c.id === d.catalogVersionId && c.active);
  if (!c) throw new Error("Catalog selection changed or is inactive. Reload and review.");
  if ((c.kind === "REFERRAL") !== referral)
    throw new Error("Use the referral workflow and a referral catalog definition for referrals.");
  const e = d.encounterId
    ? await tx.encounter.findFirst({
        where: { practiceId: ctx.practiceId, patientId: d.patientId, id: d.encounterId },
      })
    : null;
  if (
    (d.encounterId && (!e || e.version !== d.encounterVersion)) ||
    (!d.encounterId && d.encounterVersion !== 0)
  )
    throw new Error("Encounter must belong to this patient and match the reviewed version.");
  if (["EXTERNAL_TEST", "REFERRAL"].includes(c.kind) && !d.destination)
    throw new Error("Record the external test destination.");
  if (d.expectedOn && d.expectedOn < todayKey(ctx.timezone))
    throw new Error("Expected result date cannot precede today when ordering.");
  const data: OrderData = {
    schemaVersion: 1,
    catalog: {
      id: c.id,
      catalogId: c.catalogId,
      version: c.version,
      code: c.code,
      name: c.name,
      kind: c.kind,
      instructions: c.instructions,
    },
    encounter: e
      ? { id: e.id, version: e.version, status: e.status, createdAt: e.createdAt.toISOString() }
      : null,
    eye: d.eye,
    priority: d.priority,
    indication: d.indication,
    instructions: d.instructions,
    destination: d.destination,
    expectedOn: d.expectedOn,
    orderedBy: { id: ctx.userId, name: ctx.name },
  };
  const after = await tx.clinicalOrder.create({
    data: {
      practiceId: ctx.practiceId,
      patientId: d.patientId,
      encounterId: e?.id,
      catalogVersionId: c.id,
      data: json(data),
    },
  });
  return recordEvent(tx, ctx, d, "CREATED", fp, null, after);
}
export async function mutateClinicalOrder(
  ctx: Context,
  kind: "RESULT_ADDED" | "RESULT_VOIDED" | "CANCELLED",
  input: unknown,
) {
  return inPractice(ctx.practiceId, (tx) => mutateClinicalOrderTx(tx, ctx, kind, input));
}
export async function mutateClinicalOrderTx(
  tx: Tx,
  ctx: Context,
  kind: "RESULT_ADDED" | "RESULT_VOIDED" | "CANCELLED",
  input: unknown,
) {
  if (!["RESULT_ADDED", "RESULT_VOIDED", "CANCELLED"].includes(kind))
    throw new Error("Unsupported order action.");
  const d = (
      kind === "RESULT_ADDED"
        ? resultInput
        : kind === "RESULT_VOIDED"
          ? voidResultInput
          : cancelInput
    ).parse(input),
    fp = hash({ kind, d });

  await orderAccess(tx, ctx, kind === "RESULT_ADDED" ? "read" : "clinician");
  const old = await oldRequest(tx, ctx, d.operationKey, fp);
  if (old) return { id: old.orderId };
  await patientLock(tx, ctx, d.patientId);
  const s = await orderSource(tx, ctx, d.patientId, d.orderId),
    before = s.order;
  if (before.version !== d.version || s.basisFingerprint !== d.basisFingerprint)
    throw new Error("Order or result evidence changed. Reload and review; your entries are kept.");
  if (before.status === "CANCELLED")
    throw new Error(
      "Cancelled orders retain their history and cannot receive changes. Create a new order.",
    );
  if (s.events.length >= 999 && kind !== "CANCELLED")
    throw new Error("Order history limit reached; cancel and create a new order.");
  let status = kind === "CANCELLED" ? "CANCELLED" : before.status,
    targetResultId: string | undefined,
    result: Awaited<ReturnType<typeof tx.clinicalOrderResult.create>> | undefined;
  const eventId = randomUUID();
  if (kind === "RESULT_ADDED") {
    const r = resultInput.parse(d);
    if (r.observedOn && r.observedOn > todayKey(ctx.timezone))
      throw new Error("Observed date cannot be in the future.");
    let document = null;
    if (r.documentId) {
      await tx.$queryRaw`SELECT id FROM "Document" WHERE "practiceId"=${ctx.practiceId} AND id=${r.documentId} FOR SHARE`;
      document = await tx.document.findFirst({
        where: {
          practiceId: ctx.practiceId,
          patientId: d.patientId,
          id: r.documentId,
          status: "CLEAN",
          category: "CLINICAL",
        },
      });
      if (!document) throw new Error("Choose a clean clinical document belonging to this patient.");
      if (r.documentBasis !== hash(orderDocumentEvidence(document)))
        throw new Error(
          "Selected document evidence changed. Reload and review; your entries are kept.",
        );
      await verifiedDocument(document);
    }
    result = await tx.clinicalOrderResult.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        orderId: before.id,
        eventId,
        title: r.title,
        text: r.text,
        sourceLabel: r.sourceLabel,
        observedOn: r.observedOn,
        documentId: document?.id,
        documentSnapshot: document ? json(orderDocumentEvidence(document)) : Prisma.DbNull,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    status = "RESULTS_RECEIVED";
  } else if (kind === "RESULT_VOIDED") {
    const r = voidResultInput.parse(d);
    if (!s.results.some((n) => n.id === r.resultId) || s.voided.includes(r.resultId))
      throw new Error("Choose a retained current result from this order.");
    targetResultId = r.resultId;
    status = s.results.some((n) => n.id !== r.resultId && !s.voided.includes(n.id))
      ? "RESULTS_RECEIVED"
      : "OPEN";
  }
  const after = await tx.clinicalOrder.update({
    where: { id: before.id },
    data: { status, version: { increment: 1 } },
  });
  return recordEvent(tx, ctx, d, kind, fp, before, after, {
    id: eventId,
    targetResultId,
    result,
  });
}

export async function clinicalOrderWorkspace(
  ctx: Context,
  patientId: string,
  q: { order?: string; page?: string; state?: string; encounter?: string } = {},
) {
  return inPractice(ctx.practiceId, async (tx) => {
    await orderAccess(tx, ctx);
    await patientLock(tx, ctx, patientId);
    const patient = await tx.patient.findFirstOrThrow({
        where: { practiceId: ctx.practiceId, id: patientId },
        select: { id: true, firstName: true, lastName: true, mrn: true, dateOfBirth: true },
      }),
      catalog = await orderCatalogState(tx, ctx),
      page = Math.max(1, Math.min(100000, Math.floor(Number(q.page)) || 1)),
      filter = ["OPEN", "RESULTS_RECEIVED", "CANCELLED"].includes(q.state ?? "")
        ? q.state
        : undefined,
      where = { practiceId: ctx.practiceId, patientId, ...(filter ? { status: filter } : {}) },
      total = await tx.clinicalOrder.count({ where }),
      orders = await tx.clinicalOrder.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * 25,
        take: 25,
      }),
      selected = q.order ? await orderSource(tx, ctx, patientId, q.order) : null;
    const encounters = await tx.encounter.findMany({
      where: { practiceId: ctx.practiceId, patientId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
      select: { id: true, version: true, status: true, createdAt: true, clinicalOn: true },
    });
    if (q.encounter && !encounters.some((e) => e.id === q.encounter)) {
      const older = await tx.encounter.findFirst({
        where: { practiceId: ctx.practiceId, patientId, id: q.encounter },
        select: { id: true, version: true, status: true, createdAt: true, clinicalOn: true },
      });
      if (!older) throw new Error("Selected encounter does not belong to this patient.");
      encounters.push(older);
    }
    const documents = await tx.document.findMany({
      where: { practiceId: ctx.practiceId, patientId, status: "CLEAN", category: "CLINICAL" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 1001,
      select: {
        id: true,
        name: true,
        createdAt: true,
        sha256: true,
        mimeType: true,
        size: true,
        status: true,
        category: true,
      },
    });
    if (documents.length > 1000)
      throw new Error("Document selector exceeds the complete 1,000-document limit.");
    await audit(tx, ctx, "CLINICAL_ORDERS_VIEWED", "Patient", patientId);
    return {
      patient,
      catalog: catalog.current.filter((c) => c.active && c.kind !== "REFERRAL"),
      orders,
      total,
      page,
      filter: filter ?? "ALL",
      selected,
      follow: selected
        ? await orderFollowSource(tx, ctx, patientId, selected.order.id, selected)
        : null,
      encounters,
      documents: documents.map((d) => ({
        id: d.id,
        name: d.name,
        createdAt: d.createdAt,
        basisFingerprint: hash(orderDocumentEvidence(d)),
      })),
      today: todayKey(ctx.timezone),
      canOrder: can(ctx, "sign"),
      canCatalog: can(ctx, "settings"),
      initialEncounter: q.encounter ?? "",
    };
  });
}
export type ClinicalOrderWorkspace = Awaited<ReturnType<typeof clinicalOrderWorkspace>>;
