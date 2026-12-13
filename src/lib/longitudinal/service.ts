import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { formatInTimeZone } from "date-fns-tz";
import { audit, can, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { hash } from "../accounting/sources";
import {
  problemAccess,
  problemState,
  clinicalChartMutation,
  clinicalChartMutationTx,
} from "../problems/service";
import { saveWorkTaskTx } from "../work/service";
import { longitudinalInput, reconciliationInput, medicationFields, careFields } from "./contract";
const json = (x: unknown) => JSON.parse(JSON.stringify(x)) as Prisma.InputJsonValue;
export async function longitudinalState(tx: Tx, ctx: Context, patientId: string) {
  const patient = await tx.patient.findFirst({
    where: { practiceId: ctx.practiceId, id: patientId },
    select: { medications: true },
  });
  if (!patient) throw new Error("Patient not found.");
  const rows = await tx.patientClinicalRevision.findMany({
    where: { practiceId: ctx.practiceId, patientId },
    orderBy: [{ version: "desc" }, { id: "asc" }],
    take: 5001,
  });
  if (rows.length > 5000)
    throw new Error(
      "Clinical history exceeds the 5,000-revision limit; no partial result was returned.",
    );
  const revisions = rows.map((r) => ({
    ...r,
    payload:
      r.kind === "MEDICATION"
        ? { kind: "MEDICATION" as const, ...medicationFields.parse(r.payload) }
        : { kind: "CARE_PLAN" as const, ...careFields.parse(r.payload) },
    createdAt: r.createdAt.toISOString(),
  }));
  const current = revisions
    .filter((r, i, a) => a.findIndex((n) => n.recordId === r.recordId) === i)
    .sort((a, b) => a.recordId.localeCompare(b.recordId));
  if (current.length > 500) throw new Error("Clinical list exceeds the 500-entry limit.");
  const medications = current.filter((r) => r.payload.kind === "MEDICATION"),
    plans = current.filter((r) => r.payload.kind === "CARE_PLAN");
  const basisFingerprint = hash({
    medications: medications.map((r) => ({ id: r.id, recordId: r.recordId, version: r.version })),
    legacy: patient.medications,
  });
  const reconciliationRows = await tx.medicationReconciliation.findMany({
      where: { practiceId: ctx.practiceId, patientId },
      orderBy: { version: "desc" },
      take: 20,
    }),
    reconciliations = reconciliationRows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    }));
  const tasks = await tx.workTask.findMany({
    where: {
      practiceId: ctx.practiceId,
      patientId,
      visibility: "CLINICAL",
      id: { in: plans.map((p) => p.workTaskId).filter((s): s is string => !!s) },
    },
    orderBy: { id: "asc" },
  });
  return {
    patientId,
    legacyMedications: patient.medications,
    revisions,
    current,
    medications,
    plans,
    basisFingerprint,
    reconciliations,
    reconciliation: reconciliations[0] || null,
    reconciliationCurrent:
      !!reconciliations[0] && reconciliations[0].basisFingerprint === basisFingerprint,
    tasks: tasks.map((t) => ({
      ...t,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    })),
  };
}
function signedSource(
  e: {
    id: string;
    version: number;
    signedSnapshot: Prisma.JsonValue;
    signedAt: Date | null;
    signedBy: string | null;
  },
  field: "MEDICATIONS" | "PLAN",
) {
  const s = e.signedSnapshot as {
      patient?: { medications?: string };
      encounter?: { findings?: { plan?: string } };
    } | null,
    text = field === "MEDICATIONS" ? s?.patient?.medications : s?.encounter?.findings?.plan;
  if (typeof text !== "string" || !text.trim()) return null;
  const p = {
    encounterId: e.id,
    encounterVersion: e.version,
    field,
    text,
    signedAt: e.signedAt?.toISOString() || null,
    signedBy: e.signedBy,
  };
  return { ...p, fingerprint: hash(p) };
}
export async function longitudinalWorkspace(ctx: Context, patientId: string) {
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await problemAccess(tx, ctx);
      const state = await longitudinalState(tx, ctx, patientId),
        problems = await problemState(tx, ctx, patientId);
      const signed = await tx.encounter.findMany({
        where: { practiceId: ctx.practiceId, patientId, status: "SIGNED" },
        orderBy: [{ signedAt: "desc" }, { id: "desc" }],
        take: 100,
        select: { id: true, version: true, signedAt: true, signedBy: true, signedSnapshot: true },
      });
      const sources = signed.flatMap((e) =>
        (["MEDICATIONS", "PLAN"] as const).flatMap((field) => {
          const s = signedSource(e, field);
          return s ? [s] : [];
        }),
      );
      const members = ctx.roles.includes("OPTOMETRIST")
        ? await tx.membership.findMany({
            where: { practiceId: ctx.practiceId, active: true, user: { active: true } },
            select: { userId: true, roles: true, user: { select: { name: true } } },
            orderBy: { userId: "asc" },
            take: 501,
          })
        : [];
      if (members.length > 500)
        throw new Error("Clinical assignee directory exceeds the review limit.");
      await audit(tx, ctx, "LONGITUDINAL_VIEWED", "Patient", patientId);
      return {
        ...state,
        sources,
        canEdit: ctx.roles.includes("OPTOMETRIST"),
        problems: problems.current.map((p) => ({
          recordId: p.problemId,
          label: p.label,
          status: p.status,
        })),
        assignees: members
          .filter((m) => can(m, "chart"))
          .map((m) => ({ id: m.userId, name: m.user.name })),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type LongitudinalWorkspace = Awaited<ReturnType<typeof longitudinalWorkspace>>;
export async function saveLongitudinalEntry(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveLongitudinalEntryTx(tx, ctx, input));
}
export async function saveLongitudinalEntryTx(tx: Tx, ctx: Context, input: unknown) {
  const d = longitudinalInput.parse(input);
  return clinicalChartMutationTx(
    tx,
    ctx,
    d,
    d.kind === "MEDICATION" ? "MEDICATION_CHANGED" : "CARE_PLAN_CHANGED",
    async (tx, now) => {
      const s = await longitudinalState(tx, ctx, d.patientId),
        old = d.recordId ? s.current.find((r) => r.recordId === d.recordId) : null;
      if (d.recordId ? !old || old.version !== d.version || old.kind !== d.kind : d.version !== 0)
        throw new Error(
          "Clinical entry changed. Reload and review its latest revision; your draft has been kept.",
        );
      if (
        old?.payload.status === "ENTERED_IN_ERROR" ||
        (!old && d.fields.status === "ENTERED_IN_ERROR")
      )
        throw new Error(
          "Entered-in-error entries retain terminal history; document a new entry if needed.",
        );
      if (s.revisions.length >= 5000 || (!old && s.current.length >= 500))
        throw new Error("Clinical history has reached its review limit.");
      let sourceEncounterId = old?.sourceEncounterId || null,
        sourceField = old?.sourceField || d.sourceField,
        sourceSnapshot = old?.sourceSnapshot || {};
      if (old) {
        if (
          (old.sourceEncounterId || "") !== d.sourceEncounterId ||
          old.sourceField !== d.sourceField
        )
          throw new Error("Preserve this entry's original source.");
      } else if (d.sourceField !== "MANUAL") {
        if (d.sourceField !== (d.kind === "MEDICATION" ? "MEDICATIONS" : "PLAN"))
          throw new Error("Choose the source field for this clinical entry type.");
        const e = await tx.encounter.findFirst({
            where: {
              practiceId: ctx.practiceId,
              patientId: d.patientId,
              id: d.sourceEncounterId,
              status: "SIGNED",
            },
          }),
          source = e ? signedSource(e, d.sourceField) : null;
        if (!source || source.fingerprint !== d.sourceFingerprint)
          throw new Error("Signed source evidence changed or is unavailable for this patient.");
        sourceEncounterId = e!.id;
        sourceSnapshot = source;
      } else if (d.sourceEncounterId || d.sourceFingerprint)
        throw new Error("Manual entries cannot claim signed encounter evidence.");
      let workTaskId = old?.workTaskId || null,
        taskDisposition = "NONE",
        taskSnapshot: unknown = {};
      if (d.kind === "MEDICATION") {
        const today = formatInTimeZone(now, ctx.timezone, "yyyy-MM-dd");
        if ([d.fields.startedOn, d.fields.stoppedOn].some((x) => x && x > today))
          throw new Error("Medication history dates cannot be in the future.");
        if (
          ["ACTIVE", "ON_HOLD"].includes(d.fields.status) &&
          s.medications.some(
            (r) =>
              r.recordId !== d.recordId &&
              r.payload.kind === "MEDICATION" &&
              ["ACTIVE", "ON_HOLD"].includes(r.payload.status) &&
              [r.payload.name, r.payload.strength, r.payload.route, r.payload.eye]
                .map((x) => x.trim().toLowerCase())
                .join("|") ===
                [d.fields.name, d.fields.strength, d.fields.route, d.fields.eye]
                  .map((x) => x.trim().toLowerCase())
                  .join("|"),
          )
        )
          throw new Error(
            "A matching current medication is already recorded; reconcile that entry instead.",
          );
      } else {
        if (d.fields.relatedProblemId) {
          const p = (await problemState(tx, ctx, d.patientId)).current.find(
            (p) => p.problemId === d.fields.relatedProblemId,
          );
          if (!p || p.status === "ENTERED_IN_ERROR")
            throw new Error(
              "Choose a current problem for this patient that is not entered in error.",
            );
        }
        const task = workTaskId ? s.tasks.find((t) => t.id === workTaskId) : null;
        if (workTaskId ? !task || task.version !== d.taskVersion : d.taskVersion !== 0)
          throw new Error(
            "Linked work changed. Reload the plan and review the current task before acting.",
          );
        if (
          (workTaskId && !["SYNC", "KEEP"].includes(d.taskMode)) ||
          (!workTaskId && !["NONE", "CREATE"].includes(d.taskMode))
        )
          throw new Error("Choose explicitly whether to create, update or keep the linked task.");
        taskDisposition = d.taskMode;
        if (d.taskMode === "CREATE" || d.taskMode === "SYNC") {
          if (!d.fields.followUpOn)
            throw new Error(
              "An explicit follow-up date is required to create or update linked work.",
            );
          if (
            (d.fields.status === "ENTERED_IN_ERROR" && d.taskStatus !== "CANCELLED") ||
            (["COMPLETED", "CANCELLED"].includes(d.fields.status) &&
              ["OPEN", "IN_PROGRESS"].includes(d.taskStatus))
          )
            throw new Error(
              "Choose completed/cancelled work for an ended plan, or explicitly keep its existing task unchanged.",
            );
          if (d.taskMode === "CREATE" && (d.fields.status !== "ACTIVE" || d.taskStatus !== "OPEN"))
            throw new Error("New linked work requires an active plan and an open task.");
          const result = await saveWorkTaskTx(tx, ctx, {
            patientId: d.patientId,
            ...(workTaskId ? { taskId: workTaskId } : {}),
            encounterId: task?.encounterId || sourceEncounterId || "",
            visibility: "CLINICAL",
            operationKey: randomUUID(),
            version: task?.version || 0,
            reason: d.reason,
            task: {
              title: d.fields.title,
              note: d.fields.description,
              assigneeId: d.assigneeId,
              dueOn: d.fields.followUpOn,
              priority: d.priority,
              status: d.taskStatus,
            },
          });
          workTaskId = result.id;
          const after = await tx.workTask.findFirstOrThrow({
            where: { practiceId: ctx.practiceId, patientId: d.patientId, id: workTaskId },
          });
          taskSnapshot = { before: task, after };
        } else taskSnapshot = { unchanged: task };
      }
      const id = randomUUID();
      await tx.patientClinicalRevision.create({
        data: {
          id,
          practiceId: ctx.practiceId,
          patientId: d.patientId,
          recordId: old?.recordId || id,
          kind: d.kind,
          version: (old?.version || 0) + 1,
          supersedesId: old?.id || null,
          payload: json(d.fields),
          sourceEncounterId,
          sourceField,
          sourceSnapshot: json(sourceSnapshot),
          workTaskId,
          taskDisposition,
          taskSnapshot: json(taskSnapshot),
          reason: d.reason,
          actorId: ctx.userId,
          actorName: ctx.name,
          createdAt: now,
        },
      });
      return { id };
    },
  );
}
export async function reconcileMedications(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => reconcileMedicationsTx(tx, ctx, input));
}
export async function reconcileMedicationsTx(tx: Tx, ctx: Context, input: unknown) {
  const d = reconciliationInput.parse(input);
  return clinicalChartMutationTx(tx, ctx, d, "MEDICATIONS_RECONCILED", async (tx, now) => {
    const s = await longitudinalState(tx, ctx, d.patientId);
    if (s.basisFingerprint !== d.basisFingerprint)
      throw new Error(
        "Medication entries or the original narrative changed. Reconcile the current evidence again.",
      );
    if (
      d.state === "NO_CURRENT_MEDICATIONS" &&
      s.medications.some((r) => ["ACTIVE", "ON_HOLD"].includes(r.payload.status))
    )
      throw new Error(
        "Resolve current and on-hold entries before confirming no current medications.",
      );
    const r = await tx.medicationReconciliation.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        version: (s.reconciliation?.version || 0) + 1,
        basisFingerprint: s.basisFingerprint,
        state: d.state,
        legacySnapshot: s.legacyMedications,
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        createdAt: now,
      },
    });
    return { id: r.id };
  });
}
export async function longitudinalRecord(ctx: Context, patientId: string) {
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await problemAccess(tx, ctx);
      const s = await longitudinalState(tx, ctx, patientId),
        reviews = await tx.medicationReconciliation.findMany({
          where: { practiceId: ctx.practiceId, patientId },
          orderBy: { version: "asc" },
          take: 5001,
        });
      if (reviews.length > 5000)
        throw new Error("Complete reconciliation history exceeds the export limit.");
      return { ...s, reconciliations: reviews };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
