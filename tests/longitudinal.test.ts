import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { problemFixture } from "./helpers/problem-fixture";
import {
  longitudinalWorkspace,
  saveLongitudinalEntry,
  reconcileMedications,
  longitudinalRecord,
} from "../src/lib/longitudinal/service";
import { savePatientProblem, problemAccess } from "../src/lib/problems/service";
import { saveWorkTask, saveWorkTaskTx } from "../src/lib/work/service";
import { patientActivity, latestPatientChange } from "../src/lib/patient-activity";
import { updateHistory } from "../src/lib/services";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
type F = Awaited<ReturnType<typeof problemFixture>>;
const review = () => ({
  operationKey: randomUUID(),
  reviewed: true,
  reason: "Synthetic clinician reviewed longitudinal care",
});
const med = {
  name: "Synthetic medication",
  strength: "As reported",
  dose: "",
  route: "",
  frequency: "",
  eye: "UNKNOWN",
  status: "ACTIVE",
  verification: "REPORTED",
  reportedBy: "PATIENT",
  startedOn: "",
  stoppedOn: "",
  notes: "Not an order",
};
const care = {
  title: "Synthetic follow-up",
  description: "Clinician documented follow-up plan",
  status: "ACTIVE",
  followUpOn: "2026-12-15",
  relatedProblemId: "",
};
const entry = (f: F, kind = "MEDICATION", extra = {}) => ({
  ...review(),
  patientId: f.patientId,
  recordId: "",
  version: 0,
  kind,
  sourceEncounterId: "",
  sourceField: "MANUAL",
  sourceFingerprint: "",
  fields: kind === "MEDICATION" ? med : care,
  ...(kind === "CARE_PLAN"
    ? { taskMode: "NONE", taskVersion: 0, assigneeId: "", taskStatus: "OPEN", priority: "ROUTINE" }
    : {}),
  ...extra,
});
async function taskUpdate(f: F, id: string, version: number, dueOn = "2026-12-20") {
  return saveWorkTask(f.technician, {
    patientId: f.patientId,
    taskId: id,
    encounterId: "",
    visibility: "CLINICAL",
    operationKey: randomUUID(),
    version,
    reason: "Synthetic independent task change",
    task: {
      title: care.title,
      note: care.description,
      assigneeId: f.technician.userId,
      dueOn,
      status: "IN_PROGRESS",
      priority: "HIGH",
    },
  });
}
it("documents structured reported medication without rewriting original narrative or signed records", async () => {
  const f = await problemFixture(owner),
    before = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } }),
    p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  await saveLongitudinalEntry(f.doctor, entry(f));
  const w = await longitudinalWorkspace(f.technician, f.patientId);
  expect(w.medications[0].payload).toMatchObject(med);
  expect(w.reconciliationCurrent).toBe(false);
  expect((await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } })).medications).toBe(
    p.medications,
  );
  expect(await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } })).toEqual(before);
});
it("distinguishes unable-to-confirm, reconciled and confirmed-none without treating empty data as none", async () => {
  const f = await problemFixture(owner);
  let w = await longitudinalWorkspace(f.doctor, f.patientId);
  expect(w.reconciliation).toBeNull();
  await reconcileMedications(f.doctor, {
    ...review(),
    patientId: f.patientId,
    basisFingerprint: w.basisFingerprint,
    state: "UNABLE_TO_CONFIRM",
    legacyAcknowledged: true,
  });
  expect((await longitudinalWorkspace(f.doctor, f.patientId)).reconciliation?.state).toBe(
    "UNABLE_TO_CONFIRM",
  );
  await reconcileMedications(f.doctor, {
    ...review(),
    patientId: f.patientId,
    basisFingerprint: w.basisFingerprint,
    state: "NO_CURRENT_MEDICATIONS",
    legacyAcknowledged: true,
  });
  await saveLongitudinalEntry(
    f.doctor,
    entry(f, "MEDICATION", { fields: { ...med, status: "ON_HOLD" } }),
  );
  w = await longitudinalWorkspace(f.doctor, f.patientId);
  expect(w.reconciliationCurrent).toBe(false);
  await expect(
    reconcileMedications(f.doctor, {
      ...review(),
      patientId: f.patientId,
      basisFingerprint: w.basisFingerprint,
      state: "NO_CURRENT_MEDICATIONS",
      legacyAcknowledged: true,
    }),
  ).rejects.toThrow(/Resolve current/);
});
it("requires fresh legacy evidence and acknowledgement for reconciliation", async () => {
  const f = await problemFixture(owner),
    w = await longitudinalWorkspace(f.doctor, f.patientId);
  await expect(
    reconcileMedications(f.doctor, {
      ...review(),
      patientId: f.patientId,
      basisFingerprint: w.basisFingerprint,
      state: "RECONCILED",
      legacyAcknowledged: false,
    }),
  ).rejects.toThrow();
  await updateHistory(f.doctor, f.patientId, 0, "medications", {
    text: "Changed original medication narrative",
  });
  await expect(
    reconcileMedications(f.doctor, {
      ...review(),
      patientId: f.patientId,
      basisFingerprint: w.basisFingerprint,
      state: "RECONCILED",
      legacyAcknowledged: true,
    }),
  ).rejects.toThrow(/narrative changed/);
});
it("appends stopped/error revisions, validates dates and prevents matching current duplicates", async () => {
  const f = await problemFixture(owner);
  await saveLongitudinalEntry(f.doctor, entry(f));
  await expect(saveLongitudinalEntry(f.doctor, entry(f))).rejects.toThrow(/already recorded/);
  const p = (await longitudinalWorkspace(f.doctor, f.patientId)).medications[0];
  await expect(
    saveLongitudinalEntry(
      f.doctor,
      entry(f, "MEDICATION", {
        recordId: p.recordId,
        version: 1,
        fields: { ...med, startedOn: "2099-01-01" },
      }),
    ),
  ).rejects.toThrow(/future/);
  await saveLongitudinalEntry(
    f.doctor,
    entry(f, "MEDICATION", {
      recordId: p.recordId,
      version: 1,
      fields: { ...med, status: "STOPPED", stoppedOn: "2020-01-01" },
    }),
  );
  await saveLongitudinalEntry(
    f.doctor,
    entry(f, "MEDICATION", {
      recordId: p.recordId,
      version: 2,
      fields: { ...med, status: "ENTERED_IN_ERROR" },
    }),
  );
  await expect(
    saveLongitudinalEntry(f.doctor, entry(f, "MEDICATION", { recordId: p.recordId, version: 3 })),
  ).rejects.toThrow(/terminal/);
  expect((await longitudinalWorkspace(f.doctor, f.patientId)).revisions).toHaveLength(3);
});
it("keeps explicit signed medication/plan source text fixed and rejects foreign/stale sources", async () => {
  const f = await problemFixture(owner),
    w = await longitudinalWorkspace(f.doctor, f.patientId),
    s = w.sources.find((s) => s.field === "PLAN")!;
  await saveLongitudinalEntry(
    f.doctor,
    entry(f, "CARE_PLAN", {
      sourceEncounterId: s.encounterId,
      sourceField: s.field,
      sourceFingerprint: s.fingerprint,
    }),
  );
  expect(
    (await longitudinalWorkspace(f.doctor, f.patientId)).plans[0].sourceSnapshot,
  ).toMatchObject({ text: s.text });
  const medicationSource = w.sources.find((s) => s.field === "MEDICATIONS")!;
  await saveLongitudinalEntry(
    f.doctor,
    entry(f, "MEDICATION", {
      sourceEncounterId: medicationSource.encounterId,
      sourceField: medicationSource.field,
      sourceFingerprint: medicationSource.fingerprint,
    }),
  );
  expect(
    (await longitudinalWorkspace(f.doctor, f.patientId)).medications[0].sourceSnapshot,
  ).toMatchObject({ text: medicationSource.text });
  await expect(
    saveLongitudinalEntry(
      f.doctor,
      entry(f, "CARE_PLAN", {
        sourceEncounterId: s.encounterId,
        sourceField: s.field,
        sourceFingerprint: "a".repeat(64),
      }),
    ),
  ).rejects.toThrow(/Signed source/);
  const other = await problemFixture(owner);
  await expect(
    saveLongitudinalEntry(
      other.doctor,
      entry(other, "CARE_PLAN", {
        sourceEncounterId: s.encounterId,
        sourceField: s.field,
        sourceFingerprint: s.fingerprint,
      }),
    ),
  ).rejects.toThrow(/Signed source/);
});
it("does not create work from a follow-up date without explicit instruction", async () => {
  const f = await problemFixture(owner);
  await saveLongitudinalEntry(f.doctor, entry(f, "CARE_PLAN"));
  expect(await owner.workTask.count({ where: { patientId: f.patientId } })).toBe(0);
  expect((await longitudinalWorkspace(f.doctor, f.patientId)).plans[0].workTaskId).toBeNull();
});
it("atomically creates and synchronizes plan work with explicit owner, date, priority and completion", async () => {
  const f = await problemFixture(owner);
  await saveLongitudinalEntry(
    f.doctor,
    entry(f, "CARE_PLAN", { taskMode: "CREATE", assigneeId: f.technician.userId }),
  );
  let w = await longitudinalWorkspace(f.doctor, f.patientId),
    p = w.plans[0],
    t = w.tasks[0];
  expect(t).toMatchObject({
    visibility: "CLINICAL",
    dueOn: care.followUpOn,
    status: "OPEN",
    assigneeId: f.technician.userId,
  });
  await saveLongitudinalEntry(
    f.doctor,
    entry(f, "CARE_PLAN", {
      recordId: p.recordId,
      version: 1,
      fields: { ...care, status: "COMPLETED", followUpOn: "2026-12-20" },
      taskMode: "SYNC",
      taskVersion: t.version,
      taskStatus: "COMPLETED",
      priority: "HIGH",
      assigneeId: f.doctor.userId,
    }),
  );
  w = await longitudinalWorkspace(f.doctor, f.patientId);
  expect(w.tasks[0]).toMatchObject({
    id: t.id,
    version: 2,
    status: "COMPLETED",
    dueOn: "2026-12-20",
    priority: "HIGH",
    assigneeId: f.doctor.userId,
  });
  expect(w.plans[0].taskSnapshot).toMatchObject({ before: { version: 1 }, after: { version: 2 } });
  expect(await owner.workTaskEvent.count({ where: { taskId: t.id } })).toBe(2);
});
it("records an explicit KEEP choice without silently closing or rescheduling work", async () => {
  const f = await problemFixture(owner);
  await saveLongitudinalEntry(f.doctor, entry(f, "CARE_PLAN", { taskMode: "CREATE" }));
  const w = await longitudinalWorkspace(f.doctor, f.patientId),
    p = w.plans[0],
    before = await owner.workTask.findUniqueOrThrow({ where: { id: p.workTaskId! } });
  await saveLongitudinalEntry(
    f.doctor,
    entry(f, "CARE_PLAN", {
      recordId: p.recordId,
      version: 1,
      fields: { ...care, status: "CANCELLED", followUpOn: "" },
      taskMode: "KEEP",
      taskVersion: 1,
    }),
  );
  expect(await owner.workTask.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
  expect((await longitudinalWorkspace(f.doctor, f.patientId)).plans[0].taskDisposition).toBe(
    "KEEP",
  );
});
it("rejects stale task versions after independent clinical work changes", async () => {
  const f = await problemFixture(owner);
  await saveLongitudinalEntry(f.doctor, entry(f, "CARE_PLAN", { taskMode: "CREATE" }));
  const p = (await longitudinalWorkspace(f.doctor, f.patientId)).plans[0];
  await taskUpdate(f, p.workTaskId!, 1);
  await expect(
    saveLongitudinalEntry(
      f.doctor,
      entry(f, "CARE_PLAN", { recordId: p.recordId, version: 1, taskMode: "SYNC", taskVersion: 1 }),
    ),
  ).rejects.toThrow(/Linked work changed/);
  expect((await longitudinalWorkspace(f.doctor, f.patientId)).plans[0].version).toBe(1);
});
it("rolls back work and its audit/history when the related clinical revision fails", async () => {
  const f = await problemFixture(owner);
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await problemAccess(tx, f.doctor, true);
      const task = await saveWorkTaskTx(tx, f.doctor, {
        patientId: f.patientId,
        encounterId: "",
        visibility: "CLINICAL",
        operationKey: randomUUID(),
        version: 0,
        reason: "Synthetic rollback test",
        task: {
          title: care.title,
          note: care.description,
          assigneeId: "",
          dueOn: care.followUpOn,
          priority: "ROUTINE",
          status: "OPEN",
        },
      });
      const id = randomUUID();
      await tx.patientClinicalRevision.create({
        data: {
          id,
          recordId: id,
          practiceId: f.doctor.practiceId,
          patientId: f.patientId,
          kind: "CARE_PLAN",
          version: 1,
          payload: care,
          sourceField: "MEDICATIONS",
          sourceSnapshot: {},
          workTaskId: task.id,
          taskDisposition: "CREATE",
          taskSnapshot: {},
          reason: "Synthetic invalid revision",
          actorId: f.doctor.userId,
          actorName: f.doctor.name,
        },
      });
    }),
  ).rejects.toThrow();
  expect(await owner.workTask.count({ where: { patientId: f.patientId } })).toBe(0);
  expect(await owner.workTaskEvent.count({ where: { patientId: f.patientId } })).toBe(0);
});
it("rejects invalid dates, owner permissions and incompatible plan/task transitions", async () => {
  const f = await problemFixture(owner);
  await expect(
    saveLongitudinalEntry(
      f.doctor,
      entry(f, "CARE_PLAN", { taskMode: "CREATE", fields: { ...care, followUpOn: "" } }),
    ),
  ).rejects.toThrow(/date/);
  await expect(
    saveLongitudinalEntry(
      f.doctor,
      entry(f, "CARE_PLAN", { taskMode: "CREATE", assigneeId: f.desk.userId }),
    ),
  ).rejects.toThrow(/active staff/);
  await expect(
    saveLongitudinalEntry(
      f.doctor,
      entry(f, "CARE_PLAN", { taskMode: "CREATE", taskStatus: "COMPLETED" }),
    ),
  ).rejects.toThrow(/open task/);
  expect(await owner.patientClinicalRevision.count({ where: { patientId: f.patientId } })).toBe(0);
});
it("requires same-patient problem links and rejects links later marked in error", async () => {
  const f = await problemFixture(owner),
    other = await problemFixture(owner);
  const p = await savePatientProblem(other.doctor, {
    ...review(),
    patientId: other.patientId,
    problemId: "",
    version: 0,
    fields: {
      label: "Synthetic problem",
      code: "",
      eye: "OU",
      status: "ACTIVE",
      verification: "CONFIRMED",
      onsetOn: "",
      resolvedOn: "",
      notes: "",
    },
    sourceEncounterId: "",
    sourceField: "MANUAL",
    sourceFingerprint: "",
    reviewEncounterId: "",
  });
  await expect(
    saveLongitudinalEntry(
      f.doctor,
      entry(f, "CARE_PLAN", { fields: { ...care, relatedProblemId: p.id } }),
    ),
  ).rejects.toThrow(/current problem/);
  const problemFields = {
      label: "Local problem",
      code: "",
      eye: "OU",
      status: "ACTIVE",
      verification: "CONFIRMED",
      onsetOn: "",
      resolvedOn: "",
      notes: "",
    },
    d = {
      ...review(),
      patientId: f.patientId,
      problemId: "",
      version: 0,
      fields: problemFields,
      sourceEncounterId: "",
      sourceField: "MANUAL",
      sourceFingerprint: "",
      reviewEncounterId: "",
    };
  const local = await savePatientProblem(f.doctor, d);
  await saveLongitudinalEntry(
    f.doctor,
    entry(f, "CARE_PLAN", { fields: { ...care, relatedProblemId: local.id } }),
  );
  await savePatientProblem(f.doctor, {
    ...d,
    ...review(),
    problemId: local.id,
    version: 1,
    fields: { ...problemFields, status: "ENTERED_IN_ERROR" },
  });
  await expect(
    saveLongitudinalEntry(
      f.doctor,
      entry(f, "CARE_PLAN", { fields: { ...care, relatedProblemId: local.id } }),
    ),
  ).rejects.toThrow(/current problem/);
});
it("retains retry identity and rejects stale competing medication revisions", async () => {
  const f = await problemFixture(owner),
    d = entry(f),
    r = await saveLongitudinalEntry(f.doctor, d);
  expect(await saveLongitudinalEntry(f.doctor, d)).toEqual(r);
  const p = (await longitudinalWorkspace(f.doctor, f.patientId)).medications[0],
    rs = await Promise.allSettled(
      ["First", "Second"].map((notes) =>
        saveLongitudinalEntry(
          f.doctor,
          entry(f, "MEDICATION", { recordId: p.recordId, version: 1, fields: { ...med, notes } }),
        ),
      ),
    );
  expect(rs.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  await expect(
    saveLongitudinalEntry(f.doctor, { ...d, reason: "Different details" }),
  ).rejects.toThrow(/request key/);
});
it("enforces immutable clinician records, technician read-only, tenant/portal and revoked-role boundaries", async () => {
  const f = await problemFixture(owner),
    r = await saveLongitudinalEntry(f.doctor, entry(f));
  await expect(saveLongitudinalEntry(f.technician, entry(f))).rejects.toThrow();
  await expect(longitudinalWorkspace(f.desk, f.patientId)).rejects.toThrow();
  await expect(
    owner.patientClinicalRevision.update({ where: { id: r.id }, data: { reason: "Rewrite" } }),
  ).rejects.toThrow();
  await inPractice(f.doctor.practiceId, async (tx) => {
    await problemAccess(tx, f.doctor);
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
    expect(await tx.patientClinicalRevision.count()).toBe(0);
  });
  await owner.membership.updateMany({
    where: { practiceId: f.doctor.practiceId, userId: f.doctor.userId },
    data: { roles: ["TECHNICIAN"] },
  });
  await expect(saveLongitudinalEntry(f.doctor, entry(f))).rejects.toThrow(/access changed/);
});
it("includes clinical changes/reconciliation in Activity and complete record evidence", async () => {
  const f = await problemFixture(owner);
  await saveLongitudinalEntry(f.doctor, entry(f));
  await saveLongitudinalEntry(f.doctor, entry(f, "CARE_PLAN", { taskMode: "CREATE" }));
  const w = await longitudinalWorkspace(f.doctor, f.patientId);
  await reconcileMedications(f.doctor, {
    ...review(),
    patientId: f.patientId,
    basisFingerprint: w.basisFingerprint,
    state: "RECONCILED",
    legacyAcknowledged: true,
  });
  const a = await patientActivity(f.doctor, f.patientId, "changes");
  expect(
    a.items.some(
      (i) => i.action === "MEDICATION_CHANGED" && i.changes.some((c) => c.after === med.name),
    ),
  ).toBe(true);
  expect(a.items.some((i) => i.action === "CARE_PLAN_CHANGED")).toBe(true);
  expect(
    (await patientActivity(f.doctor, f.patientId, "reviews")).items.some(
      (i) => i.action === "MEDICATIONS_RECONCILED",
    ),
  ).toBe(true);
  const e = await longitudinalRecord(f.doctor, f.patientId);
  expect(e.reconciliations).toHaveLength(1);
  expect(e.revisions).toHaveLength(2);
  expect(e.tasks).toHaveLength(1);
  expect(
    await inPractice(f.doctor.practiceId, (tx) =>
      latestPatientChange(tx, f.doctor.practiceId, f.patientId),
    ),
  ).not.toBeNull();
});

it("allows an explicit cancellation of work when a plan is marked entered in error", async () => {
  const f = await problemFixture(owner);
  await saveLongitudinalEntry(f.doctor, entry(f, "CARE_PLAN", { taskMode: "CREATE" }));
  const p = (await longitudinalWorkspace(f.doctor, f.patientId)).plans[0];
  await saveLongitudinalEntry(
    f.doctor,
    entry(f, "CARE_PLAN", {
      recordId: p.recordId,
      version: 1,
      fields: { ...care, status: "ENTERED_IN_ERROR" },
      taskMode: "SYNC",
      taskVersion: 1,
      taskStatus: "CANCELLED",
    }),
  );
  expect((await longitudinalWorkspace(f.doctor, f.patientId)).tasks[0].status).toBe("CANCELLED");
});
