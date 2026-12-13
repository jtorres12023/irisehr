import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { problemFixture } from "./helpers/problem-fixture";
import {
  savePatientProblem,
  reviewPatientProblems,
  problemWorkspace,
  problemAccess,
  patientProblemRecord,
} from "../src/lib/problems/service";
import { problemFields } from "../src/lib/problems/contract";
import { patientActivity, latestPatientChange } from "../src/lib/patient-activity";
import { startEncounter } from "../src/lib/services";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
type F = Awaited<ReturnType<typeof problemFixture>>;
const review = () => ({
  operationKey: randomUUID(),
  reason: "Synthetic explicit clinician review",
  reviewed: true,
});
const fields = {
  label: "Synthetic dry eye",
  code: "",
  eye: "OU",
  status: "ACTIVE",
  verification: "CONFIRMED",
  onsetOn: "",
  resolvedOn: "",
  notes: "Synthetic persistent problem",
};
const input = (f: F, extra = {}) => ({
  ...review(),
  patientId: f.patientId,
  problemId: "",
  version: 0,
  fields,
  sourceEncounterId: "",
  sourceField: "MANUAL",
  sourceFingerprint: "",
  reviewEncounterId: "",
  ...extra,
});
it("keeps signed encounter findings separate until explicit promotion and preserves original signed records", async () => {
  const f = await problemFixture(owner),
    before = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } }),
    w = await problemWorkspace(f.doctor, f.patientId);
  expect(w.current).toHaveLength(0);
  expect(w.reviewCurrent).toBe(false);
  const source = w.sources.find((s) => s.field === "ASSESSMENT")!;
  await savePatientProblem(
    f.doctor,
    input(f, {
      sourceEncounterId: source.encounterId,
      sourceField: source.field,
      sourceFingerprint: source.fingerprint,
    }),
  );
  const after = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } });
  expect(after).toEqual(before);
  const p = (await problemWorkspace(f.doctor, f.patientId)).current[0];
  expect(p.sourceSnapshot).toMatchObject({ text: source.text, encounterId: f.encounterId });
});
it("supports manual entries, unknown laterality and suspected status without inferred codes", async () => {
  const f = await problemFixture(owner);
  await savePatientProblem(
    f.doctor,
    input(f, { fields: { ...fields, eye: "UNKNOWN", verification: "SUSPECTED" } }),
  );
  const p = (await problemWorkspace(f.technician, f.patientId)).current[0];
  expect(p).toMatchObject({
    code: "",
    eye: "UNKNOWN",
    verification: "SUSPECTED",
    sourceEncounterId: null,
    sourceSnapshot: {},
  });
});
it("appends resolve/reactivate/correction revisions with attribution and terminal entered-in-error history", async () => {
  const f = await problemFixture(owner),
    r = await savePatientProblem(f.doctor, input(f));
  let w = await problemWorkspace(f.doctor, f.patientId),
    p = w.current[0];
  await savePatientProblem(
    f.doctor,
    input(f, {
      problemId: p.problemId,
      version: 1,
      fields: { ...fields, status: "RESOLVED", resolvedOn: "2020-01-02" },
      reviewEncounterId: f.encounterId,
    }),
  );
  await savePatientProblem(
    f.doctor,
    input(f, {
      problemId: p.problemId,
      version: 2,
      fields: { ...fields, label: "Corrected dry eye", status: "ACTIVE" },
    }),
  );
  await savePatientProblem(
    f.doctor,
    input(f, {
      problemId: p.problemId,
      version: 3,
      fields: { ...fields, status: "ENTERED_IN_ERROR" },
    }),
  );
  w = await problemWorkspace(f.doctor, f.patientId);
  expect(w.revisions).toHaveLength(4);
  expect(w.revisions.find((x) => x.id === r.id)?.label).toBe(fields.label);
  await expect(
    savePatientProblem(f.doctor, input(f, { problemId: p.problemId, version: 4 })),
  ).rejects.toThrow(/marked in error/);
});
it("rejects stale edits and preserves a single winner for competing revisions", async () => {
  const f = await problemFixture(owner);
  await savePatientProblem(f.doctor, input(f));
  const p = (await problemWorkspace(f.doctor, f.patientId)).current[0];
  const rs = await Promise.allSettled(
    ["One", "Two"].map((label) =>
      savePatientProblem(
        f.doctor,
        input(f, { problemId: p.problemId, version: 1, fields: { ...fields, label } }),
      ),
    ),
  );
  expect(rs.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect((await problemWorkspace(f.doctor, f.patientId)).revisions).toHaveLength(2);
});
it("retries unchanged operations once and rejects altered retry payloads", async () => {
  const f = await problemFixture(owner),
    d = input(f),
    r = await savePatientProblem(f.doctor, d);
  expect(await savePatientProblem(f.doctor, d)).toEqual(r);
  await expect(savePatientProblem(f.doctor, { ...d, reason: "Different reason" })).rejects.toThrow(
    /request key/,
  );
  expect((await problemWorkspace(f.doctor, f.patientId)).revisions).toHaveLength(1);
});
it("prevents duplicate active descriptions or codes with the same laterality", async () => {
  const f = await problemFixture(owner);
  await savePatientProblem(f.doctor, input(f, { fields: { ...fields, code: "DEMO" } }));
  await expect(
    savePatientProblem(
      f.doctor,
      input(f, { fields: { ...fields, label: "Other label", code: "demo" } }),
    ),
  ).rejects.toThrow(/already exists/);
  await savePatientProblem(f.doctor, input(f, { fields: { ...fields, eye: "OD" } }));
  expect((await problemWorkspace(f.doctor, f.patientId)).current).toHaveLength(2);
});
it("distinguishes unreviewed, reviewed-no-active and changed-since-review states", async () => {
  const f = await problemFixture(owner),
    w = await problemWorkspace(f.doctor, f.patientId);
  await reviewPatientProblems(f.doctor, {
    ...review(),
    patientId: f.patientId,
    basisFingerprint: w.basisFingerprint,
    state: "NO_ACTIVE_PROBLEMS",
  });
  expect((await problemWorkspace(f.doctor, f.patientId)).reviewCurrent).toBe(true);
  await savePatientProblem(f.doctor, input(f));
  const n = await problemWorkspace(f.doctor, f.patientId);
  expect(n.reviewCurrent).toBe(false);
  await expect(
    reviewPatientProblems(f.doctor, {
      ...review(),
      patientId: f.patientId,
      basisFingerprint: w.basisFingerprint,
      state: "REVIEWED",
    }),
  ).rejects.toThrow(/changed/);
  await expect(
    reviewPatientProblems(f.doctor, {
      ...review(),
      patientId: f.patientId,
      basisFingerprint: n.basisFingerprint,
      state: "NO_ACTIVE_PROBLEMS",
    }),
  ).rejects.toThrow(/Resolve active/);
});
it("validates dates/status and rejects future clinical dates", async () => {
  const f = await problemFixture(owner);
  expect(problemFields.safeParse({ ...fields, resolvedOn: "2020-01-01" }).success).toBe(false);
  expect(
    problemFields.safeParse({
      ...fields,
      status: "RESOLVED",
      onsetOn: "2020-02-02",
      resolvedOn: "2020-01-01",
    }).success,
  ).toBe(false);
  await expect(
    savePatientProblem(f.doctor, input(f, { fields: { ...fields, onsetOn: "2099-01-01" } })),
  ).rejects.toThrow(/future/);
});
it("rejects draft, foreign-patient and stale signed source evidence", async () => {
  const f = await problemFixture(owner),
    other = await problemFixture(owner),
    draft = await startEncounter(f.doctor, { patientId: f.patientId, template: "COMPREHENSIVE" });
  await expect(
    savePatientProblem(
      f.doctor,
      input(f, { sourceField: "DIAGNOSIS", sourceEncounterId: draft.id }),
    ),
  ).rejects.toThrow(/signed/);
  const s = (await problemWorkspace(other.doctor, other.patientId)).sources[0];
  await expect(
    savePatientProblem(
      f.doctor,
      input(f, {
        sourceField: s.field,
        sourceEncounterId: s.encounterId,
        sourceFingerprint: s.fingerprint,
      }),
    ),
  ).rejects.toThrow(/signed/);
  const own = (await problemWorkspace(f.doctor, f.patientId)).sources[0];
  await expect(
    savePatientProblem(
      f.doctor,
      input(f, {
        sourceField: own.field,
        sourceEncounterId: own.encounterId,
        sourceFingerprint: "a".repeat(64),
      }),
    ),
  ).rejects.toThrow(/Source evidence changed/);
});
it("enforces clinical write/read permissions, current roles and portal/tenant isolation", async () => {
  const f = await problemFixture(owner),
    other = await problemFixture(owner);
  await expect(savePatientProblem(f.technician, input(f))).rejects.toThrow();
  await expect(problemWorkspace(f.desk, f.patientId)).rejects.toThrow();
  await expect(problemWorkspace(other.doctor, f.patientId)).rejects.toThrow(/Patient/);
  await inPractice(f.doctor.practiceId, async (tx) => {
    await problemAccess(tx, f.doctor);
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
    expect(await tx.patientProblemRevision.count()).toBe(0);
  });
  await owner.membership.updateMany({
    where: { userId: f.doctor.userId, practiceId: f.doctor.practiceId },
    data: { roles: ["TECHNICIAN"] },
  });
  await expect(savePatientProblem(f.doctor, input(f))).rejects.toThrow(/access changed/);
});
it("retains immutable database history and rejects forged signed-source provenance", async () => {
  const f = await problemFixture(owner),
    r = await savePatientProblem(f.doctor, input(f)),
    p = await owner.patientProblemRevision.findUniqueOrThrow({ where: { id: r.id } });
  await expect(
    owner.patientProblemRevision.update({ where: { id: r.id }, data: { notes: "Rewrite" } }),
  ).rejects.toThrow();
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await problemAccess(tx, f.doctor, true);
      const id = randomUUID();
      await tx.patientProblemRevision.create({
        data: {
          ...p,
          id,
          problemId: id,
          label: "Forged",
          sourceEncounterId: f.encounterId,
          sourceField: "DIAGNOSIS",
          sourceSnapshot: {
            text: "Invented text",
            encounterId: f.encounterId,
            encounterVersion: 3,
            field: "DIAGNOSIS",
          },
        },
      });
    }),
  ).rejects.toThrow(/exact signed/);
});
it("includes problem changes in patient activity, last-update stamps and complete export evidence", async () => {
  const f = await problemFixture(owner);
  await savePatientProblem(f.doctor, input(f));
  const a = await patientActivity(f.doctor, f.patientId, "changes");
  expect(
    a.items
      .find((i) => i.action === "PATIENT_PROBLEM_CHANGED")
      ?.changes.some((c) => c.after === fields.label),
  ).toBe(true);
  const stamp = await inPractice(f.doctor.practiceId, (tx) =>
    latestPatientChange(tx, f.doctor.practiceId, f.patientId),
  );
  expect(stamp?.name).toBe(f.doctor.name);
  const e = await patientProblemRecord(f.doctor, f.patientId);
  expect(e.revisions).toHaveLength(1);
  expect(e.current[0].label).toBe(fields.label);
});
