import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { createPatient, startEncounter } from "../src/lib/services";
import { saveWorkTask, workWorkspace, workTaskDetail } from "../src/lib/work/service";
import { patientActivity } from "../src/lib/patient-activity";
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const base = {
  name: "Synthetic Worker",
  practiceId: `work-${suffix}`,
  practiceName: "Work Tests",
  address: "Synthetic",
  timezone: "America/Boise",
};
const doctor: Context = {
  ...base,
  userId: `doctor-${suffix}`,
  email: `doctor-${suffix}@example.test`,
  roles: ["OPTOMETRIST", "ADMIN"],
};
const tech: Context = {
  ...base,
  userId: `tech-${suffix}`,
  email: `tech-${suffix}@example.test`,
  roles: ["TECHNICIAN"],
};
const front: Context = {
  ...base,
  userId: `front-${suffix}`,
  email: `front-${suffix}@example.test`,
  roles: ["FRONT_DESK"],
};
const admin: Context = {
  ...base,
  userId: `admin-${suffix}`,
  email: `admin-${suffix}@example.test`,
  roles: ["ADMIN"],
};
const other = { ...doctor, practiceId: `other-${suffix}` };
beforeAll(async () => {
  for (const practiceId of [doctor.practiceId, other.practiceId])
    await owner.practice.create({
      data: { id: practiceId, name: "Synthetic Work", address: "Synthetic" },
    });
  for (const ctx of [doctor, tech, front, admin]) {
    await owner.user.create({
      data: { id: ctx.userId, name: ctx.name, email: ctx.email, passwordHash: "unused" },
    });
    await owner.membership.create({
      data: { practiceId: ctx.practiceId, userId: ctx.userId, roles: ctx.roles },
    });
  }
  await owner.membership.create({
    data: { practiceId: other.practiceId, userId: doctor.userId, roles: doctor.roles },
  });
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function patient(ctx = doctor) {
  return createPatient(ctx, {
    firstName: "Synthetic",
    lastName: randomUUID(),
    dateOfBirth: "1990-01-01",
    phone: "",
    email: "",
    guardian: "",
    insurance: "",
    allergies: "Unknown",
    medications: "Unknown",
    medicalHistory: "",
    ocularHistory: "",
  });
}
async function input(extra = {}) {
  const p = await patient();
  return {
    patientId: p.id,
    encounterId: "",
    visibility: "CLINICAL",
    version: 0,
    operationKey: randomUUID(),
    reason: "Synthetic follow-up instruction",
    task: {
      title: "Review synthetic result",
      note: "Private clinical task text",
      assigneeId: doctor.userId,
      dueOn: "2026-01-01",
      priority: "HIGH",
      status: "OPEN",
    },
    ...extra,
  };
}
async function edit(id: string, patch: Record<string, unknown> = {}) {
  const { task: t } = await workTaskDetail(doctor, id);
  return {
    patientId: t.patientId,
    taskId: t.id,
    encounterId: t.encounterId || "",
    visibility: t.visibility,
    version: t.version,
    operationKey: randomUUID(),
    reason: "Synthetic reviewed task change",
    task: {
      title: t.title,
      note: t.note,
      assigneeId: t.assigneeId || "",
      dueOn: t.dueOn,
      priority: t.priority,
      status: t.status,
      ...patch,
    },
  };
}
it("creates attributed tasks once and rejects changed reuse of an operation key", async () => {
  const d = await input(),
    r = await saveWorkTask(doctor, d);
  expect(await saveWorkTask(doctor, d)).toEqual(r);
  expect(await Promise.all([saveWorkTask(doctor, d), saveWorkTask(doctor, d)])).toEqual([r, r]);
  await expect(saveWorkTask(doctor, { ...d, reason: "Different request" })).rejects.toThrow(
    "different details",
  );
  const w = await workTaskDetail(doctor, r.id);
  expect(w.events).toHaveLength(1);
  expect(w.events[0].actorId).toBe(doctor.userId);
});
it("separates operational and clinical work for front desk and nonclinical administrators", async () => {
  const d = await input(),
    r = await saveWorkTask(doctor, d);
  await expect(saveWorkTask(front, { ...d, operationKey: randomUUID() })).rejects.toThrow("role");
  for (const ctx of [front, admin]) {
    await expect(workTaskDetail(ctx, r.id)).rejects.toThrow("not found");
    const w = await workWorkspace(ctx, { scope: "TEAM", patient: d.patientId });
    expect(w.tasks).toHaveLength(0);
    expect(w.charts).toHaveLength(0);
    expect(w.encounters).toHaveLength(0);
    expect(JSON.stringify(w)).not.toContain("Private clinical task");
  }
  const op = await input({ visibility: "OPERATIONS" });
  op.task.note = "Call regarding scheduling";
  op.task.assigneeId = front.userId;
  const t = await saveWorkTask(front, op);
  expect((await workTaskDetail(front, t.id)).task.visibility).toBe("OPERATIONS");
});
it("filters Mine, Team, Unassigned, overdue and closed tasks without deleting history", async () => {
  const d = await input();
  d.task.assigneeId = tech.userId;
  const r = await saveWorkTask(doctor, d);
  expect((await workWorkspace(doctor, { scope: "MINE", patient: d.patientId })).taskCount).toBe(0);
  expect(
    (await workWorkspace(tech, { scope: "MINE", patient: d.patientId, overdue: "yes" })).taskCount,
  ).toBe(1);
  await saveWorkTask(doctor, await edit(r.id, { assigneeId: "" }));
  expect(
    (await workWorkspace(doctor, { scope: "UNASSIGNED", patient: d.patientId })).taskCount,
  ).toBe(1);
  await saveWorkTask(doctor, await edit(r.id, { status: "COMPLETED" }));
  expect((await workWorkspace(doctor, { scope: "TEAM", patient: d.patientId })).taskCount).toBe(0);
  expect(
    (await workWorkspace(doctor, { scope: "TEAM", state: "COMPLETED", patient: d.patientId }))
      .taskCount,
  ).toBe(1);
  await saveWorkTask(doctor, await edit(r.id, { status: "IN_PROGRESS" }));
  expect((await workTaskDetail(doctor, r.id)).events[0].kind).toBe("REOPENED");
});
it("rejects competing edits and preserves the winning version and immutable event", async () => {
  const r = await saveWorkTask(doctor, await input()),
    a = await edit(r.id, { title: "First synthetic update" }),
    b = { ...a, operationKey: randomUUID(), task: { ...a.task, title: "Second synthetic update" } };
  const result = await Promise.allSettled([saveWorkTask(doctor, a), saveWorkTask(doctor, b)]);
  expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const w = await workTaskDetail(doctor, r.id);
  expect(w.task.version).toBe(2);
  expect(w.events).toHaveLength(2);
  await expect(
    owner.workTaskEvent.update({
      where: { id: w.events[0].id },
      data: { reason: "Alter original" },
    }),
  ).rejects.toThrow();
});
it("validates patient/encounter/assignee boundaries, inactive members and scope immutability", async () => {
  const d = await input(),
    p = await patient(),
    e = await startEncounter(doctor, { patientId: p.id, template: "PROBLEM" });
  await expect(saveWorkTask(doctor, { ...d, encounterId: e.id })).rejects.toThrow("Encounter");
  await expect(
    saveWorkTask(doctor, { ...d, task: { ...d.task, assigneeId: front.userId } }),
  ).rejects.toThrow("active staff");
  await expect(
    saveWorkTask(doctor, { ...d, task: { ...d.task, assigneeId: "foreign" } }),
  ).rejects.toThrow("active staff");
  await expect(
    saveWorkTask(front, { ...d, visibility: "OPERATIONS", encounterId: e.id }),
  ).rejects.toThrow("Only clinical");
  const r = await saveWorkTask(doctor, d);
  await expect(
    saveWorkTask(doctor, { ...(await edit(r.id)), visibility: "OPERATIONS" }),
  ).rejects.toThrow("changed");
  await owner.membership.update({
    where: { userId_practiceId: { practiceId: tech.practiceId, userId: tech.userId } },
    data: { active: false },
  });
  await expect(
    saveWorkTask(doctor, {
      ...d,
      operationKey: randomUUID(),
      task: { ...d.task, assigneeId: tech.userId },
    }),
  ).rejects.toThrow("active staff");
  await expect(workWorkspace(tech, {})).rejects.toThrow("access changed");
  await owner.membership.update({
    where: { userId_practiceId: { practiceId: tech.practiceId, userId: tech.userId } },
    data: { active: true },
  });
});
it("keeps complete unsigned charts paginated and derived without creating tasks", async () => {
  const p = await patient();
  await inPractice(doctor.practiceId, (tx) =>
    tx.encounter.createMany({
      data: Array.from({ length: 105 }, (_, i) => ({
        practiceId: doctor.practiceId,
        patientId: p.id,
        providerId: doctor.userId,
        template: "PROBLEM",
        findings: {},
        createdAt: new Date(Date.UTC(2025, 0, i + 1)),
      })),
    }),
  );
  const before = await owner.workTask.count(),
    a = await workWorkspace(doctor, { patient: p.id }),
    b = await workWorkspace(doctor, { patient: p.id, chartPage: 2 });
  expect(a.chartCount).toBe(105);
  expect(a.charts).toHaveLength(20);
  expect(b.charts).toHaveLength(20);
  const rows = [...a.charts, ...b.charts];
  for (let page = 3; page <= 6; page++)
    rows.push(...(await workWorkspace(doctor, { patient: p.id, chartPage: page })).charts);
  expect(new Set(rows.map((c) => c.id)).size).toBe(105);
  const source = await workWorkspace(doctor, { patient: p.id, encounter: a.charts[0].id });
  expect(source.encounters.some((e) => e.id === a.charts[0].id)).toBe(true);
  expect((await workWorkspace(tech, { scope: "TEAM", patient: p.id })).chartCount).toBe(105);
  expect((await workWorkspace(front, { scope: "TEAM", patient: p.id })).chartCount).toBe(0);
  expect(await owner.workTask.count()).toBe(before);
});
it("paginates tasks and full event history with stable identifiers", async () => {
  const d = await input();
  for (let i = 0; i < 22; i++)
    await saveWorkTask(doctor, {
      ...d,
      operationKey: randomUUID(),
      task: { ...d.task, title: `Synthetic task ${i}` },
    });
  const a = await workWorkspace(doctor, { scope: "TEAM", patient: d.patientId }),
    b = await workWorkspace(doctor, { scope: "TEAM", patient: d.patientId, taskPage: 2 });
  expect(a.taskCount).toBe(22);
  expect(b.tasks).toHaveLength(2);
  expect(new Set([...a.tasks, ...b.tasks].map((t) => t.id)).size).toBe(22);
  const id = a.tasks[0].id;
  for (let i = 0; i < 21; i++)
    await saveWorkTask(doctor, await edit(id, { title: `Revision ${i}` }));
  expect((await workTaskDetail(doctor, id)).eventCount).toBe(22);
  expect((await workTaskDetail(doctor, id, 2)).events).toHaveLength(2);
});
it("enforces tenant and portal database boundaries and patient activity links", async () => {
  const d = await input(),
    r = await saveWorkTask(doctor, d);
  await expect(workTaskDetail(other, r.id)).rejects.toThrow("not found");
  await expect(saveWorkTask(other, d)).rejects.toThrow("Patient not found");
  expect(await inPractice(other.practiceId, (tx) => tx.workTask.findMany())).toEqual([]);
  expect(
    await inPractice(doctor.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${d.patientId},true)`;
      return tx.workTask.findMany();
    }),
  ).toEqual([]);
  const activity = await patientActivity(doctor, d.patientId);
  expect(
    activity.items.some((i) => i.action === "WORK_TASK_CREATED" && i.category === "changes"),
  ).toBe(true);
});

it("matches full patient names and keeps closed tasks out of overdue-only views", async () => {
  const d = await input(),
    r = await saveWorkTask(doctor, d),
    p = await owner.patient.findUniqueOrThrow({ where: { id: d.patientId } });
  expect(
    (await workWorkspace(doctor, { scope: "TEAM", q: `${p.lastName} ${p.firstName}` })).tasks.map(
      (t) => t.id,
    ),
  ).toContain(r.id);
  expect((await workWorkspace(doctor, { scope: "TEAM", q: p.mrn })).taskCount).toBe(1);
  await saveWorkTask(doctor, await edit(r.id, { status: "COMPLETED" }));
  expect(
    (
      await workWorkspace(doctor, {
        scope: "TEAM",
        patient: p.id,
        state: "COMPLETED",
        overdue: "yes",
      })
    ).taskCount,
  ).toBe(0);
  await expect(
    owner.workTask.update({
      where: { id: r.id },
      data: { visibility: "OPERATIONS", version: { increment: 1 } },
    }),
  ).rejects.toThrow("immutable");
  await expect(
    saveWorkTask(doctor, {
      ...d,
      operationKey: randomUUID(),
      task: { ...d.task, dueOn: "invalid-date" },
    }),
  ).rejects.toThrow();
});
