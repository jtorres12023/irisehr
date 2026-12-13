import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { audit, can, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { patientLock } from "../billing/service";
import { hash } from "../accounting/sources";
import { todayKey } from "../format";
import { verifiedDocument } from "../documents";
import { saveWorkTaskTx } from "../work/service";
import { orderAccess, orderSource } from "./service";
import { followInput, inboxFilters, type FollowData, type FollowKind } from "./follow-contract";
import { followState, type ReceiptSource } from "./follow-state";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export async function clinicalOwners(tx: Tx, ctx: Context) {
  const members = await tx.membership.findMany({
    where: {
      practiceId: ctx.practiceId,
      active: true,
      user: { active: true },
      roles: { hasSome: ["OPTOMETRIST", "TECHNICIAN"] },
    },
    include: { user: { select: { name: true } } },
    orderBy: { userId: "asc" },
    take: 1001,
  });
  if (members.length > 1000)
    throw new Error("Clinical owner selector exceeds the complete 1,000-member limit.");
  return members.map((m) => ({ id: m.userId, name: m.user.name }));
}
export async function orderFollowSource(
  tx: Tx,
  ctx: Context,
  patientId: string,
  orderId: string,
  source?: ReceiptSource,
) {
  const s = source ?? (await orderSource(tx, ctx, patientId, orderId)),
    events = await tx.clinicalOrderFollowEvent.findMany({
      where: { practiceId: ctx.practiceId, patientId, orderId },
      orderBy: { version: "asc" },
      take: 1001,
    });
  if (events.length > 1000) throw new Error("Follow-through exceeds the complete-history limit.");
  const taskId = (events.filter((e) => e.kind === "REVIEW").at(-1)?.data as FollowData | undefined)
      ?.taskId,
    task = taskId
      ? await tx.workTask.findFirst({
          where: { practiceId: ctx.practiceId, patientId, id: taskId, visibility: "CLINICAL" },
        })
      : null,
    owners = await clinicalOwners(tx, ctx),
    state = followState(s, events, owners, task, todayKey(ctx.timezone));
  return {
    ...state,
    owners,
    basisFingerprint: hash({ order: s.order, evidence: state.evidence, events, task, owners }),
  };
}
export async function mutateOrderFollow(ctx: Context, kind: FollowKind, input: unknown) {
  const d = followInput.parse({ ...(input as object), kind }),
    fp = hash(d);
  return inPractice(ctx.practiceId, async (tx) => {
    await orderAccess(tx, ctx, ["ASSIGN", "CONTACT"].includes(kind) ? "read" : "clinician");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":order-follow-operation:" + ctx.userId + ":" + d.operationKey}))`;
    const old = await tx.clinicalOrderFollowEvent.findUnique({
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
        throw new Error("Retry key was used for different follow-through details.");
      return { id: old.orderId };
    }
    await patientLock(tx, ctx, d.patientId);
    const s = await orderSource(tx, ctx, d.patientId, d.orderId),
      f = await orderFollowSource(tx, ctx, d.patientId, d.orderId, s);
    if (
      d.orderVersion !== s.order.version ||
      d.followVersion !== f.version ||
      d.basisFingerprint !== f.basisFingerprint
    )
      throw new Error(
        "Order, review, ownership or task evidence changed. Reload and review; your entries are kept.",
      );
    if (s.order.status === "CANCELLED")
      throw new Error(
        "Cancelled orders retain their evidence and cannot receive follow-through changes.",
      );
    if (f.version >= 999 && kind !== "EXCEPTION")
      throw new Error(
        "Follow-through history limit reached; a clinician must record an exception.",
      );
    if (f.stage === "EXCEPTION" && !["ASSIGN", "REOPEN", "VOID_CONTACT"].includes(kind))
      throw new Error(
        "Reopen the order's follow-through before recording another review or contact.",
      );
    let data: FollowData = {};
    if (d.kind === "ASSIGN" || d.kind === "REVIEW") {
      const owner = d.ownerId ? f.owners.find((o) => o.id === d.ownerId) : null;
      if (d.ownerId && !owner)
        throw new Error("Choose an active clinical owner from this practice.");
      data = { ownerId: d.ownerId, ownerName: owner?.name ?? "", dueOn: d.dueOn, note: d.note };
    }
    if (d.kind === "REVIEW") {
      if (!f.evidence.resultIds.length)
        throw new Error("A clinician review requires current result receipts.");
      if (d.notification === "NOT_REQUIRED" && d.notificationReason.length < 3)
        throw new Error("Record why patient contact is not required.");
      if ((d.notification === "REQUIRED" || !d.resultsComplete) && !d.dueOn)
        throw new Error("Outstanding results or communication require an explicit due date.");
      for (const result of s.results.filter(
        (r) => f.evidence.resultIds.includes(r.id) && r.documentId,
      )) {
        await tx.$queryRaw`SELECT id FROM "Document" WHERE "practiceId"=${ctx.practiceId} AND id=${result.documentId} FOR SHARE`;
        const doc = await tx.document.findFirst({
          where: {
            practiceId: ctx.practiceId,
            patientId: d.patientId,
            id: result.documentId!,
            category: "CLINICAL",
            status: "CLEAN",
          },
        });
        if (!doc || doc.sha256 !== (result.documentSnapshot as { sha256: string }).sha256)
          throw new Error(
            "Current linked documents must remain clean and match their retained result evidence.",
          );
        await verifiedDocument(doc);
      }
      const existingId = (f.lastReview?.data as FollowData | undefined)?.taskId ?? "";
      let taskId = "",
        task = f.task;
      if (existingId) {
        if (
          d.taskMode !== "KEEP" ||
          d.taskId !== existingId ||
          !task ||
          task.version !== d.taskVersion
        )
          throw new Error("Retain and review the existing clinical follow-up task link.");
        taskId = existingId;
      } else if (d.taskMode === "KEEP" || d.taskId || d.taskVersion)
        throw new Error("No existing task is linked to this order review.");
      if (d.taskMode === "CREATE") {
        if (existingId || d.taskTitle.length < 3 || !d.taskDueOn)
          throw new Error(
            "A new clinical task needs a title and due date, with no existing linked task.",
          );
        taskId = (
          await saveWorkTaskTx(tx, ctx, {
            patientId: d.patientId,
            encounterId: s.order.encounterId ?? "",
            visibility: "CLINICAL",
            operationKey: randomUUID(),
            version: 0,
            reason: d.reason,
            task: {
              title: d.taskTitle,
              note: d.taskNote,
              assigneeId: d.ownerId,
              dueOn: d.taskDueOn,
              priority:
                (s.order.data as { priority: string }).priority === "URGENT" ? "URGENT" : "ROUTINE",
              status: "OPEN",
            },
          })
        ).id;
        task = await tx.workTask.findUniqueOrThrow({ where: { id: taskId } });
      }
      data = {
        ...data,
        resultsComplete: d.resultsComplete,
        notification: d.notification,
        notificationReason: d.notificationReason,
        taskId,
        ...(task ? { taskSnapshot: task } : {}),
      };
    } else if (d.kind === "CONTACT") {
      if (
        !f.review ||
        !f.decision.resultsComplete ||
        f.decision.notification !== "REQUIRED" ||
        d.reviewId !== f.review.id
      )
        throw new Error(
          "Record contact against the current complete clinician review requiring communication.",
        );
      if (
        f.stage === "COMPLETE" ||
        (f.contact?.data as FollowData | undefined)?.outcome === "REACHED"
      )
        throw new Error("Follow-through is complete. Reopen before recording another attempt.");
      if (!f.owner) throw new Error("Assign an active clinical owner before recording contact.");
      if (new Date(d.occurredAt).getTime() > Date.now())
        throw new Error("Record an actual contact time, not a future time.");
      if (
        d.outcome === "REACHED"
          ? !d.communicated || d.recipient.length < 3
          : d.communicated || !d.nextDueOn
      )
        throw new Error(
          "Successful communication needs confirmation and a recipient; unsuccessful attempts need a next due date and do not confirm communication.",
        );
      data = {
        reviewId: d.reviewId,
        channel: d.channel,
        outcome: d.outcome,
        occurredAt: new Date(d.occurredAt).toISOString(),
        recipient: d.recipient,
        summary: d.summary,
        communicated: d.communicated,
        nextDueOn: d.nextDueOn,
      };
    } else if (d.kind === "EXCEPTION") data = { code: d.code, note: d.note };
    else if (d.kind === "REOPEN") data = { note: d.note };
    else if (d.kind === "VOID_CONTACT") {
      if (!f.contacts.some((e) => e.id === d.contactId))
        throw new Error("Choose retained current contact evidence from this order.");
      data = { contactId: d.contactId, note: d.note };
    }
    const event = await tx.clinicalOrderFollowEvent.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        orderId: d.orderId,
        version: f.version + 1,
        orderVersion: s.order.version,
        kind: d.kind,
        evidence: json(f.evidence),
        data: json(data),
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: fp,
      },
    });
    await audit(tx, ctx, "CLINICAL_ORDER_FOLLOW_" + d.kind, "Patient", d.patientId, {
      orderId: d.orderId,
      followVersion: event.version,
      reason: d.reason,
      eventId: event.id,
    });
    return { id: d.orderId };
  });
}
export async function orderInboxSnapshotTx(tx: Tx, ctx: Context, onlyReferrals = false) {
  const where = { practiceId: ctx.practiceId },
    orders = await tx.clinicalOrder.findMany({
      where: {
        ...where,
        ...(onlyReferrals ? { data: { path: ["catalog", "kind"], equals: "REFERRAL" } } : {}),
      },
      orderBy: { id: "asc" },
      take: 2001,
    });
  if (orders.length > 2000)
    throw new Error(
      "Review inbox exceeds the complete 2,000-order limit; narrow the practice scope in a later scaling pass.",
    );
  const ids = orders.map((o) => o.id),
    ow = { ...where, orderId: { in: ids } },
    [events, results, follow, owners, patients] = await Promise.all([
      tx.clinicalOrderEvent.findMany({
        where: ow,
        orderBy: [{ orderId: "asc" }, { version: "asc" }],
        take: 10001,
      }),
      tx.clinicalOrderResult.findMany({ where: ow, orderBy: { id: "asc" }, take: 10001 }),
      tx.clinicalOrderFollowEvent.findMany({
        where: ow,
        orderBy: [{ orderId: "asc" }, { version: "asc" }],
        take: 10001,
      }),
      clinicalOwners(tx, ctx),
      tx.patient.findMany({
        where: { ...where, id: { in: orders.map((o) => o.patientId) } },
        select: { id: true, firstName: true, lastName: true, mrn: true, demographicsVersion: true },
      }),
    ]);
  if (events.length > 10000 || results.length > 10000 || follow.length > 10000)
    throw new Error("Review inbox exceeds complete evidence bounds; no partial counts returned.");
  const docs = await tx.document.findMany({
      where: {
        ...where,
        id: { in: results.flatMap((r) => (r.documentId ? [r.documentId] : [])) },
      },
      select: { id: true, name: true, status: true, sha256: true, category: true },
    }),
    tasks = await tx.workTask.findMany({
      where: {
        ...where,
        visibility: "CLINICAL",
        id: {
          in: follow.flatMap((e) => {
            const id = (e.data as FollowData).taskId;
            return id ? [id] : [];
          }),
        },
      },
    });
  const today = todayKey(ctx.timezone),
    rows = orders.map((order) => {
      const ev = events.filter((e) => e.orderId === order.id),
        rs = results.filter((r) => r.orderId === order.id),
        fe = follow.filter((e) => e.orderId === order.id),
        taskId = (fe.filter((e) => e.kind === "REVIEW").at(-1)?.data as FollowData | undefined)
          ?.taskId;
      const state = followState(
        {
          order,
          events: ev,
          results: rs,
          documents: docs,
          voided: ev.filter((e) => e.kind === "RESULT_VOIDED").map((e) => e.targetResultId),
        },
        fe,
        owners,
        tasks.find((t) => t.id === taskId && t.patientId === order.patientId) ?? null,
        today,
      );
      const p = patients.find((p) => p.id === order.patientId)!;
      return {
        order,
        patient: p,
        reviewId: state.review?.id ?? null,
        exceptionId: state.exception?.id ?? null,
        resultsComplete: !!state.decision.resultsComplete,
        stage: state.stage,
        active: state.active,
        owner: state.owner,
        dueOn: state.dueOn,
        overdue: state.overdue,
      };
    });
  return { rows, today };
}
export async function orderInbox(ctx: Context, input: unknown) {
  const filters = inboxFilters.parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await orderAccess(tx, ctx);
      const { rows: allRows, today } = await orderInboxSnapshotTx(tx, ctx);
      const rows = allRows
        .filter((r) => {
          const d = r.order.data as { catalog: { name: string; code: string } },
            words = filters.q.toLocaleLowerCase().split(/\s+/).filter(Boolean),
            hay =
              `${r.patient.firstName} ${r.patient.lastName} ${r.patient.mrn} ${d.catalog.name} ${d.catalog.code}`.toLocaleLowerCase();
          return (
            words.every((w) => hay.includes(w)) &&
            (filters.scope === "TEAM" ||
              (filters.scope === "MINE" ? r.owner?.id === ctx.userId : !r.owner)) &&
            (filters.stage === "ALL" ||
              (filters.stage === "ACTIVE" ? r.active : r.stage === filters.stage)) &&
            (!filters.overdue || r.overdue)
          );
        })
        .sort(
          (a, b) =>
            Number((b.order.data as { priority: string }).priority === "URGENT") -
              Number((a.order.data as { priority: string }).priority === "URGENT") ||
            Number(b.overdue) - Number(a.overdue) ||
            (a.dueOn || "9999").localeCompare(b.dueOn || "9999") ||
            a.order.id.localeCompare(b.order.id),
        );
      await audit(tx, ctx, "CLINICAL_ORDER_INBOX_VIEWED", "Practice", ctx.practiceId);
      return {
        filters,
        total: rows.length,
        rows: rows.slice((filters.page - 1) * 25, filters.page * 25),
        today,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
