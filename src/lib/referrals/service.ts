import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { audit, can, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { patientLock } from "../billing/service";
import { todayKey } from "../format";
import { hash } from "../accounting/sources";
import {
  orderAccess,
  orderSource,
  createClinicalOrderTx,
  orderCatalogState,
} from "../orders/service";
import { orderFollowSource, orderInboxSnapshotTx } from "../orders/follow-service";
import {
  referralInput,
  referralActionInput,
  referralFilters,
  type ReferralData,
  type ReferralEventData,
  type ReferralKind,
} from "./contract";
import { referralState } from "./state";
import { buildReferralPacket, packetBasis, packetSelect } from "./packet";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
async function retry(tx: Tx, ctx: Context, key: string, fp: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":referral-operation:" + ctx.userId + ":" + key}))`;
  const old = await tx.clinicalReferralEvent.findUnique({
    where: {
      practiceId_actorId_operationKey: {
        practiceId: ctx.practiceId,
        actorId: ctx.userId,
        operationKey: key,
      },
    },
  });
  if (old && old.fingerprint !== fp)
    throw new Error("Retry key was used for different referral details.");
  return old;
}
export async function referralSource(tx: Tx, ctx: Context, patientId: string, id: string) {
  const referral = await tx.clinicalReferral.findFirst({
    where: { practiceId: ctx.practiceId, patientId, id },
  });
  if (!referral) throw new Error("Referral not found for this patient.");
  const source = await orderSource(tx, ctx, patientId, referral.orderId),
    follow = await orderFollowSource(tx, ctx, patientId, referral.orderId, source),
    events = await tx.clinicalReferralEvent.findMany({
      where: { practiceId: ctx.practiceId, referralId: id },
      orderBy: { version: "asc" },
      take: 1001,
    }),
    packets = await tx.clinicalReferralPacket.findMany({
      where: { practiceId: ctx.practiceId, referralId: id },
      select: packetSelect,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 1001,
    });
  if (events.length > 1000 || packets.length > 1000)
    throw new Error("Referral exceeds complete-history limits.");
  const patient = await tx.patient.findFirstOrThrow({
      where: { practiceId: ctx.practiceId, id: patientId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        mrn: true,
        dateOfBirth: true,
        demographicsVersion: true,
      },
    }),
    documents = await tx.document.findMany({
      where: { practiceId: ctx.practiceId, patientId, status: "CLEAN", category: "CLINICAL" },
      select: {
        id: true,
        name: true,
        sha256: true,
        mimeType: true,
        size: true,
        status: true,
        category: true,
      },
      orderBy: { id: "asc" },
      take: 1001,
    }),
    encounters = await tx.encounter.findMany({
      where: { practiceId: ctx.practiceId, patientId, status: "SIGNED" },
      select: {
        id: true,
        version: true,
        status: true,
        createdAt: true,
        clinicalOn: true,
        signedAt: true,
        signedBy: true,
        addenda: { select: { id: true, createdAt: true }, orderBy: { id: "asc" }, take: 101 },
      },
      orderBy: { id: "asc" },
      take: 101,
    });
  if (
    documents.length > 1000 ||
    encounters.length > 100 ||
    encounters.some((e) => e.addenda.length > 100)
  )
    throw new Error(
      "Packet selection exceeds complete limits (1,000 clean documents / 100 signed exams).",
    );
  const state = referralState(
      {
        stage: follow.stage,
        reviewId: follow.review?.id ?? null,
        exceptionId: follow.exception?.id ?? null,
        resultsComplete: !!follow.decision.resultsComplete,
      },
      events,
    ),
    lastPacketId = (
      events.filter((e) => e.kind === "PACKET_PREPARED").at(-1)?.data as
        ReferralEventData | undefined
    )?.packetId,
    lastPacket = packets.find((p) => p.id === lastPacketId) ?? null;
  let packetCurrent = false;
  if (lastPacket) {
    try {
      packetCurrent =
        lastPacket.sourceBasis === (await packetBasis(tx, ctx, referral, lastPacket.manifest));
    } catch {
      packetCurrent = false;
    }
  }
  const receiptEvidence = follow.evidence,
    proof = { receiptEvidence };
  return {
    referral,
    source,
    follow,
    events,
    packets,
    patient,
    documents,
    encounters,
    ...state,
    overdue: state.active && !!follow.dueOn && follow.dueOn < todayKey(ctx.timezone),
    lastPacket,
    packetCurrent,
    proof,
    version: events.at(-1)?.version ?? 1,
    basisFingerprint: hash({
      referral,
      source: source.basisFingerprint,
      follow: follow.basisFingerprint,
      events,
      packets,
      patient,
      documents,
      encounters,
      packetCurrent,
    }),
  };
}
export async function createReferral(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => createReferralTx(tx, ctx, input));
}
export async function createReferralTx(tx: Tx, ctx: Context, input: unknown) {
  const d = referralInput.parse(input),
    fp = hash(d);

  await orderAccess(tx, ctx, "clinician");
  const old = await retry(tx, ctx, d.operationKey, fp);
  if (old) return { id: old.referralId };
  await patientLock(tx, ctx, d.patientId);
  const { destination, requestedRecords, ...order } = d;
  const created = await createClinicalOrderTx(
      tx,
      ctx,
      { ...order, operationKey: randomUUID(), destination: destination.name },
      true,
    ),
    r = await tx.clinicalReferral.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        orderId: created.id,
        data: json({ schemaVersion: 1, destination, requestedRecords } satisfies ReferralData),
      },
    }),
    s = await orderSource(tx, ctx, d.patientId, created.id),
    f = await orderFollowSource(tx, ctx, d.patientId, created.id, s);
  await tx.clinicalReferralEvent.create({
    data: {
      practiceId: ctx.practiceId,
      patientId: d.patientId,
      referralId: r.id,
      version: 1,
      orderVersion: s.order.version,
      followVersion: f.version,
      kind: "CREATED",
      source: json({ receiptEvidence: f.evidence }),
      data: json({ referral: r }),
      reason: d.reason,
      actorId: ctx.userId,
      actorName: ctx.name,
      operationKey: d.operationKey,
      fingerprint: fp,
    },
  });
  await audit(tx, ctx, "CLINICAL_REFERRAL_CREATED", "Patient", d.patientId, {
    referralId: r.id,
    orderId: created.id,
    reason: d.reason,
  });
  return { id: r.id };
}

export async function mutateReferral(ctx: Context, kind: ReferralKind, input: unknown) {
  const d = referralActionInput.parse({ ...(input as object), kind }),
    fp = hash(d);
  return inPractice(ctx.practiceId, async (tx) => {
    await orderAccess(
      tx,
      ctx,
      ["PACKET_PREPARED", "DISPATCH_RECORDED"].includes(kind) ? "read" : "clinician",
    );
    const old = await retry(tx, ctx, d.operationKey, fp);
    if (old) return { id: old.referralId };
    await patientLock(tx, ctx, d.patientId);
    const s = await referralSource(tx, ctx, d.patientId, d.referralId);
    if (s.version !== d.version || s.basisFingerprint !== d.basisFingerprint)
      throw new Error(
        "Referral, patient, packet or response evidence changed. Reload and review; your entries are kept.",
      );
    if (s.stage === "CANCELLED")
      throw new Error("Cancelled referrals retain their history and cannot change.");
    if (s.closedCurrent && !["REOPENED", "DISPATCH_VOIDED"].includes(kind))
      throw new Error("Reopen tracking before changing a closed referral.");
    if (s.version >= 999 && kind !== "CLOSED")
      throw new Error("Referral history limit reached; a clinician must review closure.");
    const eventId = randomUUID();
    let data: ReferralEventData = {};
    if (d.kind === "PACKET_PREPARED") {
      const packet = await buildReferralPacket(
        tx,
        ctx,
        s.referral,
        eventId,
        d.documentIds,
        d.encounterIds,
      );
      data = { packetId: packet.id, sha256: packet.sha256 };
    } else if (d.kind === "DISPATCH_RECORDED") {
      if (!s.lastPacket || s.lastPacket.id !== d.packetId || !s.packetCurrent)
        throw new Error(
          "Prepare a current packet before recording dispatch; the reviewed packet sources changed.",
        );
      if (new Date(d.occurredAt).getTime() > Date.now())
        throw new Error("Record actual past dispatch, not a future time.");
      data = {
        packetId: d.packetId,
        channel: d.channel,
        occurredAt: new Date(d.occurredAt).toISOString(),
        recipient: d.recipient,
        reference: d.reference,
        confirmed: d.confirmed,
      };
    } else if (d.kind === "DISPATCH_VOIDED") {
      if (!s.dispatches.some((e) => e.id === d.dispatchId))
        throw new Error("Choose current retained dispatch evidence from this referral.");
      data = { dispatchId: d.dispatchId, note: d.note };
    } else if (d.kind === "REOPENED") data = { note: d.note };
    else if (d.kind === "CLOSED") {
      if (d.mode === "COMPLETED" ? s.follow.stage !== "COMPLETE" : s.follow.stage !== "EXCEPTION")
        throw new Error(
          "Closure requires completed current review/follow-through or an explicit current clinician exception.",
        );
      data = {
        mode: d.mode,
        note: d.note,
        reviewId: s.follow.review?.id ?? null,
        exceptionId: s.follow.exception?.id ?? null,
      };
    }
    await tx.clinicalReferralEvent.create({
      data: {
        id: eventId,
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        referralId: s.referral.id,
        version: s.version + 1,
        orderVersion: s.source.order.version,
        followVersion: s.follow.version,
        kind: d.kind,
        source: json(s.proof),
        data: json(data),
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: fp,
      },
    });
    await audit(tx, ctx, "CLINICAL_REFERRAL_" + d.kind, "Patient", d.patientId, {
      referralId: s.referral.id,
      orderId: s.referral.orderId,
      reason: d.reason,
      version: s.version + 1,
    });
    return { id: s.referral.id };
  });
}
export async function referralWorkspace(
  ctx: Context,
  patientId: string,
  q: { referral?: string; encounter?: string; page?: string } = {},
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
      where = { practiceId: ctx.practiceId, patientId },
      total = await tx.clinicalReferral.count({ where }),
      referrals = await tx.clinicalReferral.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 25,
        skip: (page - 1) * 25,
      }),
      selected = q.referral ? await referralSource(tx, ctx, patientId, q.referral) : null;
    const encounters = await tx.encounter.findMany({
      where,
      select: { id: true, version: true, status: true, createdAt: true, clinicalOn: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
    });
    if (q.encounter && !encounters.some((e) => e.id === q.encounter)) {
      const older = await tx.encounter.findFirst({
        where: { ...where, id: q.encounter },
        select: { id: true, version: true, status: true, createdAt: true, clinicalOn: true },
      });
      if (!older) throw new Error("Selected encounter must belong to this patient.");
      encounters.push(older);
    }
    await audit(tx, ctx, "CLINICAL_REFERRALS_VIEWED", "Patient", patientId);
    return {
      patient,
      referrals,
      total,
      page,
      selected,
      catalog: catalog.current.filter((c) => c.active && c.kind === "REFERRAL"),
      encounters,
      initialEncounter: q.encounter ?? "",
      canCreate: can(ctx, "sign"),
      canCatalog: can(ctx, "settings"),
    };
  });
}
export type ReferralWorkspace = Awaited<ReturnType<typeof referralWorkspace>>;
export async function referralInbox(ctx: Context, input: unknown) {
  const filters = referralFilters.parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await orderAccess(tx, ctx);
      const snapshot = await orderInboxSnapshotTx(tx, ctx, true),
        referrals = await tx.clinicalReferral.findMany({
          where: {
            practiceId: ctx.practiceId,
            orderId: { in: snapshot.rows.map((r) => r.order.id) },
          },
          orderBy: { id: "asc" },
          take: 2001,
        }),
        events = await tx.clinicalReferralEvent.findMany({
          where: { practiceId: ctx.practiceId, referralId: { in: referrals.map((r) => r.id) } },
          orderBy: [{ referralId: "asc" }, { version: "asc" }],
          take: 10001,
        });
      if (referrals.length > 2000 || events.length > 10000)
        throw new Error(
          "Referral inbox exceeds complete evidence limits; no partial counts returned.",
        );
      const rows = snapshot.rows
        .map((row) => {
          const referral = referrals.find((r) => r.orderId === row.order.id)!;
          const tracked = referralState(
            row,
            events.filter((e) => e.referralId === referral.id),
          );
          return {
            ...row,
            referral,
            ...tracked,
            overdue: tracked.active && !!row.dueOn && row.dueOn < snapshot.today,
          };
        })
        .filter((r) => {
          const words = filters.q.toLocaleLowerCase().split(/\s+/).filter(Boolean),
            d = r.referral.data as ReferralData,
            hay =
              `${r.patient.firstName} ${r.patient.lastName} ${r.patient.mrn} ${d.destination.name} ${d.destination.specialty}`.toLocaleLowerCase();
          return (
            words.every((w) => hay.includes(w)) &&
            (filters.scope === "TEAM" ||
              (filters.scope === "MINE" ? r.owner?.id === ctx.userId : !r.owner)) &&
            (filters.stage === "ALL" ||
              (filters.stage === "ACTIVE" ? r.active : r.stage === filters.stage)) &&
            (!filters.overdue || (r.overdue && r.active))
          );
        })
        .sort(
          (a, b) =>
            Number((b.order.data as { priority: string }).priority === "URGENT") -
              Number((a.order.data as { priority: string }).priority === "URGENT") ||
            Number(b.overdue) - Number(a.overdue) ||
            (a.dueOn || "9999").localeCompare(b.dueOn || "9999") ||
            a.referral.id.localeCompare(b.referral.id),
        );
      await audit(tx, ctx, "CLINICAL_REFERRAL_INBOX_VIEWED", "Practice", ctx.practiceId);
      return {
        filters,
        total: rows.length,
        rows: rows.slice((filters.page - 1) * 25, filters.page * 25),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export async function referralRecordTx(tx: Tx, ctx: Context, patientId: string) {
  await orderAccess(tx, ctx);
  const where = { practiceId: ctx.practiceId, patientId },
    referrals = await tx.clinicalReferral.findMany({ where, orderBy: { id: "asc" }, take: 1001 }),
    events = await tx.clinicalReferralEvent.findMany({
      where,
      orderBy: [{ referralId: "asc" }, { version: "asc" }],
      take: 5001,
    }),
    packets = await tx.clinicalReferralPacket.findMany({
      where,
      select: packetSelect,
      orderBy: { id: "asc" },
      take: 1001,
    });
  if (referrals.length > 1000 || events.length > 5000 || packets.length > 1000)
    throw new Error("Referral export exceeds complete evidence limits.");
  return {
    schemaVersion: 1,
    referrals,
    events,
    packets,
    packetPolicy:
      "Immutable packet metadata retained; retrieve current-source packets through the protected download route.",
  };
}
