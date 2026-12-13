import { rxAccess } from "../prescriptions/lifecycle";
import { assertWorkStaff } from "./access";
import { readinessSummaries } from "../readiness/service";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { authorize, audit, can, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { patientLock } from "../billing/service";
import { todayKey } from "../format";
import { taskInput, workFilters } from "./contract";
const pageSize = 20;
const patientSelect = { id: true, firstName: true, lastName: true, mrn: true } as const;
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const visible = (ctx: Context) => (can(ctx, "readChart") ? {} : { visibility: "OPERATIONS" });
export async function saveWorkTask(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveWorkTaskTx(tx, ctx, input));
}
export async function saveWorkTaskTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "patients");
  const d = taskInput.parse(input);
  if (d.visibility === "CLINICAL") await authorize(ctx, "chart");
  if (d.visibility === "OPERATIONS" && d.encounterId)
    throw new Error("Only clinical tasks may link an encounter.");
  const fingerprint = createHash("sha256").update(JSON.stringify(d)).digest("hex");
  await assertWorkStaff(tx, ctx);
  await patientLock(tx, ctx, d.patientId);
  const oldEvent = await tx.workTaskEvent.findUnique({
    where: {
      practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: d.operationKey },
    },
  });
  if (oldEvent) {
    if (oldEvent.fingerprint !== fingerprint)
      throw new Error("This request key was used for different details.");
    return { id: oldEvent.taskId };
  }
  const old = d.taskId
    ? await tx.workTask.findFirst({
        where: {
          id: d.taskId,
          patientId: d.patientId,
          practiceId: ctx.practiceId,
          ...visible(ctx),
        },
      })
    : null;
  if (d.taskId && !old) throw new Error("Task not found.");
  if (
    old
      ? old.version !== d.version ||
        old.visibility !== d.visibility ||
        (old.encounterId || "") !== d.encounterId
      : d.version !== 0
  )
    throw new Error("Task changed. Reload before saving; your edits have been retained.");
  if (!old && d.task.status !== "OPEN") throw new Error("New tasks must start open.");
  if (
    d.encounterId &&
    !(await tx.encounter.findFirst({
      where: { id: d.encounterId, practiceId: ctx.practiceId, patientId: d.patientId },
    }))
  )
    throw new Error("Encounter not found for this patient.");
  const assignee = d.task.assigneeId
    ? await tx.membership.findFirst({
        where: {
          practiceId: ctx.practiceId,
          userId: d.task.assigneeId,
          active: true,
          user: { active: true },
        },
        include: { user: { select: { name: true } } },
      })
    : null;
  if (
    d.task.assigneeId &&
    (!assignee ||
      !assignee.roles.length ||
      (d.visibility === "CLINICAL" && !can(assignee, "chart")))
  )
    throw new Error(
      "Choose an active staff member with permission for this task, or leave it unassigned.",
    );
  const values = {
    ...d.task,
    assigneeId: d.task.assigneeId || null,
    assigneeName: assignee?.user.name || null,
    actorId: ctx.userId,
    actorName: ctx.name,
  };
  const row = old
    ? await tx.workTask.update({
        where: { id: old.id },
        data: { ...values, version: { increment: 1 } },
      })
    : await tx.workTask.create({
        data: {
          practiceId: ctx.practiceId,
          patientId: d.patientId,
          encounterId: d.encounterId || null,
          visibility: d.visibility,
          ...values,
        },
      });
  const kind = !old
    ? "CREATED"
    : old.status !== row.status
      ? ["COMPLETED", "CANCELLED"].includes(old.status) &&
        ["OPEN", "IN_PROGRESS"].includes(row.status)
        ? "REOPENED"
        : row.status
      : old.assigneeId !== row.assigneeId
        ? "REASSIGNED"
        : "UPDATED";
  await tx.workTaskEvent.create({
    data: {
      practiceId: ctx.practiceId,
      patientId: d.patientId,
      taskId: row.id,
      operationKey: d.operationKey,
      fingerprint,
      kind,
      snapshot: json({ before: old, after: row }),
      reason: d.reason,
      actorId: ctx.userId,
      actorName: ctx.name,
    },
  });
  await audit(tx, ctx, `WORK_TASK_${kind}`, "Patient", d.patientId, {
    taskId: row.id,
    visibility: row.visibility,
    version: row.version,
  });
  return { id: row.id };
}

export async function workWorkspace(ctx: Context, input: unknown) {
  await authorize(ctx, "patients");
  const f = workFilters.parse(input),
    today = todayKey(ctx.timezone);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await rxAccess(tx, ctx, "patients");
      const patients: Prisma.PatientWhereInput = f.patient
        ? { id: f.patient }
        : {
            AND: f.q
              .split(/\s+/)
              .filter(Boolean)
              .map((word) => ({
                OR: [
                  { firstName: { contains: word, mode: "insensitive" } },
                  { lastName: { contains: word, mode: "insensitive" } },
                  { mrn: { contains: word, mode: "insensitive" } },
                ],
              })),
          };
      const scope =
        f.scope === "MINE"
          ? { assigneeId: ctx.userId }
          : f.scope === "UNASSIGNED"
            ? { assigneeId: null }
            : {};
      const where: Prisma.WorkTaskWhereInput = {
        practiceId: ctx.practiceId,
        ...visible(ctx),
        ...scope,
        ...(f.state === "ACTIVE"
          ? { status: { in: ["OPEN", "IN_PROGRESS"] } }
          : f.state === "ALL"
            ? {}
            : { status: f.state }),
        ...(f.overdue
          ? { AND: [{ dueOn: { lt: today } }, { status: { in: ["OPEN", "IN_PROGRESS"] } }] }
          : {}),
        patient: patients,
      };
      const chartWhere: Prisma.EncounterWhereInput = {
        practiceId: ctx.practiceId,
        status: "DRAFT",
        patient: patients,
        ...(f.scope === "MINE" ? { providerId: ctx.userId } : {}),
        ...(f.scope === "UNASSIGNED" ? { id: { in: [] } } : {}),
      };
      const tasks = await tx.workTask.findMany({
        where,
        orderBy: [{ dueOn: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        skip: (f.taskPage - 1) * pageSize,
        take: pageSize,
      });
      const patientRows = await tx.patient.findMany({
        where: { id: { in: tasks.map((t) => t.patientId) } },
        select: patientSelect,
      });
      const charts = can(ctx, "readChart")
        ? await tx.encounter.findMany({
            where: chartWhere,
            select: {
              id: true,
              patientId: true,
              providerId: true,
              template: true,
              createdAt: true,
              updatedAt: true,
              patient: { select: patientSelect },
            },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            skip: (f.chartPage - 1) * pageSize,
            take: pageSize,
          })
        : [];
      const checkoutWhere: Prisma.EncounterWhereInput = {
        practiceId: ctx.practiceId,
        patient: patients,
        AND: [
          {
            OR: [
              { status: "SIGNED" },
              { appointment: { status: { in: ["IN_PROGRESS", "COMPLETED"] } } },
              { closure: { isNot: null } },
            ],
          },
          {
            OR: [
              { closure: { is: null } },
              { closure: { state: "OPEN" } },
              {
                AND: [
                  { closure: { state: "CLOSED" } },
                  {
                    OR: [
                      { status: "DRAFT" },
                      { workTasks: { some: { status: { in: ["OPEN", "IN_PROGRESS"] } } } },
                      {
                        patient: {
                          prescriptions: {
                            some: {
                              release: { is: null },
                              disposition: { is: null },
                              expiresAt: { gte: new Date(today + "T00:00:00.000Z") },
                            },
                          },
                        },
                      },
                      ...["followUp", "documents", "billing"].map((key) => ({
                        closure: { items: { path: [key, "status"], equals: "PENDING" } },
                      })),
                    ],
                  },
                ],
              },
            ],
          },
          ...(f.scope === "MINE"
            ? [{ OR: [{ providerId: ctx.userId }, { closure: { actorId: ctx.userId } }] }]
            : f.scope === "UNASSIGNED"
              ? [{ closure: { is: null } }]
              : []),
        ],
      };
      const checkouts = await tx.encounter.findMany({
        where: checkoutWhere,
        select: {
          id: true,
          createdAt: true,
          patient: { select: patientSelect },
          closure: { select: { state: true } },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        skip: (f.closurePage - 1) * pageSize,
        take: pageSize,
      });
      const checkoutCount = await tx.encounter.count({ where: checkoutWhere });
      const preparation = await readinessSummaries(
        tx,
        ctx.practiceId,
        charts.map((c) => c.id),
      );
      const staff = await tx.membership.findMany({
        where: { practiceId: ctx.practiceId, active: true, user: { active: true } },
        select: { roles: true, user: { select: { id: true, name: true } } },
      });
      const selected = f.patient
        ? await tx.patient.findFirst({
            where: { id: f.patient, practiceId: ctx.practiceId },
            select: patientSelect,
          })
        : null;
      const encounters =
        selected && can(ctx, "chart")
          ? await tx.encounter.findMany({
              where: { practiceId: ctx.practiceId, patientId: selected.id },
              select: { id: true, status: true, createdAt: true },
              orderBy: { createdAt: "desc" },
              take: 100,
            })
          : [];
      if (
        selected &&
        can(ctx, "chart") &&
        f.encounter &&
        !encounters.some((e) => e.id === f.encounter)
      ) {
        const source = await tx.encounter.findFirst({
          where: { id: f.encounter, patientId: selected.id, practiceId: ctx.practiceId },
          select: { id: true, status: true, createdAt: true },
        });
        if (source) encounters.unshift(source);
      }
      const matches =
        f.q && !f.patient
          ? await tx.patient.findMany({
              where: { practiceId: ctx.practiceId, ...patients },
              select: patientSelect,
              orderBy: [{ lastName: "asc" }, { id: "asc" }],
              take: 20,
            })
          : [];
      await audit(tx, ctx, "WORK_QUEUE_VIEWED", "Practice", ctx.practiceId, { scope: f.scope });
      return {
        filters: f,
        checkouts: checkouts.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
        checkoutCount,
        today,
        pageSize,
        clinical: can(ctx, "chart"),
        selected,
        encounters: encounters.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
        matches,
        staff: staff.map((m) => ({ ...m.user, clinical: can(m, "chart") })),
        tasks: tasks.map((t) => ({
          ...t,
          createdAt: t.createdAt.toISOString(),
          updatedAt: t.updatedAt.toISOString(),
          patient: patientRows.find((p) => p.id === t.patientId)!,
        })),
        taskCount: await tx.workTask.count({ where }),
        chartCount: can(ctx, "readChart") ? await tx.encounter.count({ where: chartWhere }) : 0,
        charts: charts.map((c) => ({
          ...c,
          preparation: preparation.find((r) => r.encounterId === c.id)!,
          createdAt: c.createdAt.toISOString(),
          updatedAt: c.updatedAt.toISOString(),
          providerName:
            staff.find((m) => m.user.id === c.providerId)?.user.name ||
            "Inactive or unavailable provider",
        })),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type WorkWorkspace = Awaited<ReturnType<typeof workWorkspace>>;
export async function workTaskDetail(ctx: Context, id: string, page = 1) {
  await authorize(ctx, "patients");
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await assertWorkStaff(tx, ctx);
      const task = await tx.workTask.findFirst({
        where: { id, practiceId: ctx.practiceId, ...visible(ctx) },
      });
      if (!task) throw new Error("Task not found.");
      const patient = await tx.patient.findUniqueOrThrow({
        where: { id: task.patientId },
        select: patientSelect,
      });
      const staff = await tx.membership.findMany({
        where: { practiceId: ctx.practiceId, active: true, user: { active: true } },
        select: { roles: true, user: { select: { id: true, name: true } } },
      });
      const events = await tx.workTaskEvent.findMany({
        where: { practiceId: ctx.practiceId, taskId: id },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      await audit(tx, ctx, "WORK_TASK_VIEWED", "Patient", task.patientId, { taskId: id });
      return {
        task: {
          ...task,
          createdAt: task.createdAt.toISOString(),
          updatedAt: task.updatedAt.toISOString(),
        },
        patient,
        staff: staff.map((m) => ({ ...m.user, clinical: can(m, "chart") })),
        events: events.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
        eventCount: await tx.workTaskEvent.count({
          where: { practiceId: ctx.practiceId, taskId: id },
        }),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
