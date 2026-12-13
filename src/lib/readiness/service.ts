import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { inPractice, type Tx } from "../db";
import { authorize, audit, can, type Context } from "../auth";
import { assertWorkStaff } from "../work/access";
import {
  blankChecklist,
  checklistSchema,
  readinessInput,
  outstanding,
  type Checklist,
} from "./contract";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export function sourceHash(
  e: {
    id: string;
    patientId: string;
    providerId: string;
    version: number;
    appointment?: { status: string } | null;
    patient: { demographicsVersion: number; historyVersion: number };
  },
  tasks: { id: string; version: number }[],
) {
  return hash({
    encounterId: e.id,
    patientId: e.patientId,
    providerId: e.providerId,
    chartVersion: e.version,
    appointmentCancelled: ["CANCELLED", "NO_SHOW"].includes(e.appointment?.status || ""),
    demographicsVersion: e.patient.demographicsVersion,
    historyVersion: e.patient.historyVersion,
    tasks: tasks
      .map((t) => ({ id: t.id, version: t.version }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
}
const encounterSelect = {
  id: true,
  practiceId: true,
  patientId: true,
  providerId: true,
  status: true,
  version: true,
  template: true,
  appointment: { select: { status: true } },
  patient: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      mrn: true,
      demographicsVersion: true,
      historyVersion: true,
    },
  },
} as const;
async function currentSource(tx: Tx, practiceId: string, encounterId: string) {
  const e = await tx.encounter.findFirst({
    where: { id: encounterId, practiceId },
    select: encounterSelect,
  });
  if (!e) throw new Error("Encounter not found.");
  const tasks = await tx.workTask.findMany({
    where: {
      practiceId,
      encounterId,
      visibility: "CLINICAL",
      status: { in: ["OPEN", "IN_PROGRESS"] },
    },
    select: { id: true, version: true, title: true, assigneeName: true, dueOn: true },
    orderBy: { id: "asc" },
  });
  return { encounter: e, tasks, fingerprint: sourceHash(e, tasks) };
}
export async function readinessWorkspace(ctx: Context, encounterId: string, page = 1) {
  await authorize(ctx, "readChart");
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await assertWorkStaff(tx, ctx);
      const source = await currentSource(tx, ctx.practiceId, encounterId),
        e = source.encounter;
      const row = await tx.visitReadiness.findUnique({
        where: { practiceId_encounterId: { practiceId: ctx.practiceId, encounterId } },
      });
      const provider = await tx.membership.findFirst({
        where: {
          practiceId: ctx.practiceId,
          userId: e.providerId,
          active: true,
          roles: { has: "OPTOMETRIST" },
          user: { active: true },
        },
        select: { user: { select: { name: true } } },
      });
      const items = row ? checklistSchema.parse(row.items) : blankChecklist();
      const events = await tx.readinessEvent.findMany({
        where: { practiceId: ctx.practiceId, encounterId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * 20,
        take: 20,
      });
      await audit(tx, ctx, "READINESS_VIEWED", "Patient", e.patientId, { encounterId });
      return {
        timezone: ctx.timezone,
        encounter: e,
        providerName: provider?.user.name || "Unavailable provider",
        providerAvailable: Boolean(provider),
        canAccept: can(ctx, "sign") && ctx.userId === e.providerId,
        items,
        sourceFingerprint: source.fingerprint,
        sourceChanged: Boolean(row && row.sourceFingerprint !== source.fingerprint),
        tasks: source.tasks,
        unresolved: outstanding(items),
        row: row
          ? {
              state: row.state,
              version: row.version,
              sentAt: row.sentAt?.toISOString() || null,
              sentByName: row.sentByName,
              acceptedAt: row.acceptedAt?.toISOString() || null,
              acceptedByName: row.acceptedByName,
              updatedAt: row.updatedAt.toISOString(),
              actorName: row.actorName,
            }
          : null,
        events: events.map((ev) => ({ ...ev, createdAt: ev.createdAt.toISOString() })),
        eventCount: await tx.readinessEvent.count({
          where: { practiceId: ctx.practiceId, encounterId },
        }),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type ReadinessWorkspace = Awaited<ReturnType<typeof readinessWorkspace>>;
export async function changeReadiness(ctx: Context, input: unknown) {
  await authorize(ctx, "chart");
  const d = readinessInput.parse(input),
    fingerprint = hash(d);
  return inPractice(ctx.practiceId, async (tx) => {
    await assertWorkStaff(tx, ctx);
    // Shared signing lock, followed by a patient lock compatible with FK reads.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${d.encounterId}))`;
    const initial = await tx.encounter.findFirst({
      where: { id: d.encounterId, practiceId: ctx.practiceId },
      select: { patientId: true },
    });
    if (!initial) throw new Error("Encounter not found.");
    await tx.$queryRaw`SELECT id FROM "Patient" WHERE id=${initial.patientId} AND "practiceId"=${ctx.practiceId} FOR NO KEY UPDATE`;
    await tx.$queryRaw`SELECT id FROM "Encounter" WHERE id=${d.encounterId} AND "practiceId"=${ctx.practiceId} FOR UPDATE`;
    const prior = await tx.readinessEvent.findUnique({
      where: {
        practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: d.operationKey },
      },
    });
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new Error("This request key was used for different details.");
      return { encounterId: d.encounterId };
    }
    const source = await currentSource(tx, ctx.practiceId, d.encounterId),
      e = source.encounter;
    if (e.status !== "DRAFT")
      throw new Error("Signed encounters have read-only preparation history.");
    const old = await tx.visitReadiness.findUnique({
      where: { practiceId_encounterId: { practiceId: ctx.practiceId, encounterId: e.id } },
    });
    if ((old?.version || 0) !== d.version)
      throw new Error("Preparation changed. Reload before retrying; your edits are retained.");
    if (d.sourceFingerprint !== source.fingerprint)
      throw new Error(
        "The chart, patient information or linked work changed. Reload and recheck preparation.",
      );
    if (old?.state === "ACCEPTED" && d.operation !== "RETURN")
      throw new Error(
        "The provider accepted this handoff. The assigned provider must return it to preparation before editing.",
      );
    if (
      ["ACCEPT", "RETURN"].includes(d.operation) &&
      (!can(ctx, "sign") || ctx.userId !== e.providerId)
    )
      throw new Error("Only the assigned optometrist may accept or return this handoff.");
    if (d.operation === "RETURN" && old?.state !== "ACCEPTED")
      throw new Error("Only an accepted handoff can be returned to preparation.");
    if (d.operation === "WITHDRAW" && old?.state !== "READY")
      throw new Error("Only a waiting handoff can be withdrawn.");
    if (
      d.operation === "ACCEPT" &&
      (!old || old.state !== "READY" || old.sourceFingerprint !== source.fingerprint)
    )
      throw new Error("This handoff needs rechecking before the provider can accept it.");
    const items =
      "items" in d ? d.items : old ? checklistSchema.parse(old.items) : blankChecklist();
    const unresolved = outstanding(items);
    if (["SEND", "ACCEPT"].includes(d.operation)) {
      if (["CANCELLED", "NO_SHOW"].includes(e.appointment?.status || ""))
        throw new Error(
          "A cancelled appointment cannot be handed off. Review its visit status first.",
        );
      if (!d.reviewed)
        throw new Error(
          "Confirm review of the current patient, saved chart, checklist and outstanding work.",
        );
      if (items.identity.status !== "DONE")
        throw new Error("Patient and encounter identity must be checked before handoff.");
      if ((unresolved.length || source.tasks.length) && !d.unresolvedAcknowledged)
        throw new Error("Explicitly acknowledge unresolved preparation and open linked tasks.");
      const provider = await tx.membership.findFirst({
        where: {
          practiceId: ctx.practiceId,
          userId: e.providerId,
          active: true,
          roles: { has: "OPTOMETRIST" },
          user: { active: true },
        },
        select: { id: true },
      });
      if (!provider)
        throw new Error(
          "The assigned optometrist is unavailable. Resolve provider assignment before handoff.",
        );
    }
    const now = new Date(),
      state =
        d.operation === "SEND" ? "READY" : d.operation === "ACCEPT" ? "ACCEPTED" : "PREPARING";
    const values = {
      state,
      items: json(items),
      sourceFingerprint: source.fingerprint,
      sentAt: d.operation === "SEND" ? now : old?.sentAt || null,
      sentBy: d.operation === "SEND" ? ctx.userId : old?.sentBy || null,
      sentByName: d.operation === "SEND" ? ctx.name : old?.sentByName || null,
      acceptedAt: d.operation === "ACCEPT" ? now : null,
      acceptedBy: d.operation === "ACCEPT" ? ctx.userId : null,
      acceptedByName: d.operation === "ACCEPT" ? ctx.name : null,
      actorId: ctx.userId,
      actorName: ctx.name,
    };
    const row = old
      ? await tx.visitReadiness.update({
          where: { id: old.id },
          data: { ...values, version: { increment: 1 } },
        })
      : await tx.visitReadiness.create({
          data: {
            practiceId: ctx.practiceId,
            patientId: e.patientId,
            encounterId: e.id,
            ...values,
          },
        });
    await tx.readinessEvent.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: e.patientId,
        readinessId: row.id,
        encounterId: e.id,
        operationKey: d.operationKey,
        fingerprint,
        kind: d.operation,
        snapshot: json({
          before: old,
          after: row,
          source: {
            encounterVersion: e.version,
            demographicsVersion: e.patient.demographicsVersion,
            historyVersion: e.patient.historyVersion,
            providerId: e.providerId,
            tasks: source.tasks,
          },
          unresolved,
          reviewed: d.reviewed,
          unresolvedAcknowledged: d.unresolvedAcknowledged,
        }),
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await audit(tx, ctx, `READINESS_${d.operation}`, "Patient", e.patientId, {
      encounterId: e.id,
      version: row.version,
    });
    return { encounterId: e.id };
  });
}
// Internal read helper. Only summary labels leave this function; no checklist or task notes.
export async function readinessSummaries(tx: Tx, practiceId: string, ids: string[]) {
  if (!ids.length) return [];
  const encounters = await tx.encounter.findMany({
    where: { practiceId, id: { in: ids } },
    select: encounterSelect,
  });
  const providers = await tx.membership.findMany({
    where: {
      practiceId,
      userId: { in: encounters.map((e) => e.providerId) },
      active: true,
      roles: { has: "OPTOMETRIST" },
      user: { active: true },
    },
    select: { userId: true },
  });
  const rows = await tx.visitReadiness.findMany({
    where: { practiceId, encounterId: { in: ids } },
  });
  const tasks = await tx.workTask.findMany({
    where: {
      practiceId,
      encounterId: { in: ids },
      visibility: "CLINICAL",
      status: { in: ["OPEN", "IN_PROGRESS"] },
    },
    select: { id: true, version: true, encounterId: true },
  });
  return encounters.map((e) => {
    const r = rows.find((row) => row.encounterId === e.id),
      changed = Boolean(
        r &&
        r.sourceFingerprint !==
          sourceHash(
            e,
            tasks.filter((t) => t.encounterId === e.id),
          ),
      );
    return {
      encounterId: e.id,
      label:
        e.status === "SIGNED"
          ? "Chart signed"
          : !r
            ? "Preparation not started"
            : r.state === "READY"
              ? changed ||
                ["CANCELLED", "NO_SHOW"].includes(e.appointment?.status || "") ||
                !providers.some((p) => p.userId === e.providerId)
                ? "Needs recheck"
                : "Ready for provider"
              : r.state === "ACCEPTED"
                ? "Provider accepted"
                : "Preparing",
      state: r?.state || "PREPARING",
      changed,
    };
  });
}
