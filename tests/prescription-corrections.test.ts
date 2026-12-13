import { workWorkspace } from "../src/lib/work/service";
import { closureWorkspace, changeClosure } from "../src/lib/visits/service";
import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { problemFixture } from "./helpers/problem-fixture";
import { issuePrescription, releasePrescription } from "../src/lib/services";
import { correctPrescription } from "../src/lib/prescriptions/corrections";
import {
  prescriptionBasis,
  patientPrescriptionRecord,
  rxAccess,
} from "../src/lib/prescriptions/lifecycle";
import { patientChart } from "../src/lib/queries";
import { patientActivity } from "../src/lib/patient-activity";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
let f: Awaited<ReturnType<typeof problemFixture>>;
const parameters = {
  OD: { sphere: "-1.00", cylinder: "", axis: "", add: "", brand: "", baseCurve: "", diameter: "" },
  OS: { sphere: "-1.25", cylinder: "", axis: "", add: "", brand: "", baseCurve: "", diameter: "" },
  notes: "Original instructions",
};
const replacement = {
  expiresAt: "2030-01-01",
  medicalReason: "",
  parameters: {
    ...parameters,
    OD: { ...parameters.OD, sphere: "-1.50" },
    notes: "Corrected instructions",
  },
};
async function issue() {
  return issuePrescription(f.doctor, {
    patientId: f.patientId,
    kind: "SPECTACLE",
    expiresAt: "2030-01-01",
    medicalReason: "",
    parameters,
  });
}
async function command(id: string, kind: "VOID" | "REPLACE" = "VOID") {
  const row = await owner.prescription.findUniqueOrThrow({
    where: { id },
    include: { release: true },
  });
  return {
    prescriptionId: id,
    operationKey: randomUUID(),
    basisFingerprint: prescriptionBasis(row),
    reason: "Synthetic reviewed correction",
    reviewed: true,
    kind,
    ...(kind === "REPLACE" ? { replacement } : {}),
  };
}
beforeAll(async () => {
  f = await problemFixture(owner);
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
it("replaces a released prescription while protecting its values, snapshot and original release", async () => {
  const old = await issue();
  await releasePrescription(f.desk, old.id, "ACKNOWLEDGED", "Synthetic scan reference");
  const before = await owner.prescription.findUniqueOrThrow({
    where: { id: old.id },
    include: { release: true },
  });
  const result = await correctPrescription(f.doctor, await command(old.id, "REPLACE"));
  expect(
    await owner.prescription.findUniqueOrThrow({
      where: { id: old.id },
      include: { release: true },
    }),
  ).toEqual(before);
  const child = await owner.prescription.findUniqueOrThrow({
    where: { id: result.replacementId! },
    include: { release: true },
  });
  expect(child.parameters).toEqual(replacement.parameters);
  expect(child.release).toBeNull();
  expect(child.providerId).toBe(f.doctor.userId);
  const record = await patientPrescriptionRecord(f.doctor, f.patientId);
  expect(record.states[old.id]).toBe("SUPERSEDED");
  expect(record.states[child.id]).toBe("CURRENT");
  expect(record.corrections.find((c) => c.prescriptionId === old.id)).toMatchObject({
    actorId: f.doctor.userId,
    reason: "Synthetic reviewed correction",
    replacementId: child.id,
  });
});
it("voids the replacement, retains a navigable chain, and prevents further correction", async () => {
  const old = await issue(),
    r = await correctPrescription(f.doctor, await command(old.id, "REPLACE"));
  await correctPrescription(f.doctor, await command(r.replacementId!));
  const record = await patientPrescriptionRecord(f.doctor, f.patientId);
  expect(record.states[r.replacementId!]).toBe("VOIDED");
  expect(record.states[old.id]).toBe("SUPERSEDED");
  await expect(correctPrescription(f.doctor, await command(old.id))).rejects.toThrow(
    /already corrected/,
  );
  await expect(
    releasePrescription(f.desk, r.replacementId!, "REFUSED", "Synthetic refusal"),
  ).rejects.toThrow(/current/);
});
it("does not implicitly supersede independently issued prescriptions", async () => {
  const a = await issue(),
    b = await issue(),
    record = await patientPrescriptionRecord(f.doctor, f.patientId);
  expect(record.states[a.id]).toBe("CURRENT");
  expect(record.states[b.id]).toBe("CURRENT");
});
it("replays a retry without duplicate issuance and rejects a changed retry payload", async () => {
  const old = await issue(),
    input = await command(old.id, "REPLACE");
  const results = await Promise.all([
    correctPrescription(f.doctor, input),
    correctPrescription(f.doctor, input),
  ]);
  expect(results[0]).toEqual(results[1]);
  await expect(
    correctPrescription(f.doctor, { ...input, reason: "A different reason" }),
  ).rejects.toThrow(/retry key/);
  expect(await owner.prescriptionCorrection.count({ where: { prescriptionId: old.id } })).toBe(1);
});
it("allows only one competing correction", async () => {
  const old = await issue(),
    a = await command(old.id, "REPLACE"),
    b = await command(old.id);
  const results = await Promise.allSettled([
    correctPrescription(f.doctor, a),
    correctPrescription(f.doctor, b),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(await owner.prescriptionCorrection.count({ where: { prescriptionId: old.id } })).toBe(1);
});
it("requires review again when release evidence changes", async () => {
  const old = await issue(),
    input = await command(old.id);
  await releasePrescription(f.desk, old.id, "REFUSED", "Synthetic refusal after preview");
  await expect(correctPrescription(f.doctor, input)).rejects.toThrow(/evidence changed/);
  await correctPrescription(f.doctor, await command(old.id));
});
it("serializes release against a racing correction", async () => {
  const old = await issue(),
    input = await command(old.id);
  const results = await Promise.allSettled([
    correctPrescription(f.doctor, input),
    releasePrescription(f.desk, old.id, "REFUSED", "Synthetic concurrent refusal"),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
});
it("rolls back invalid replacements and leaves the original usable", async () => {
  const old = await issue(),
    count = await owner.prescription.count({ where: { patientId: f.patientId } });
  await expect(
    correctPrescription(f.doctor, {
      ...(await command(old.id, "REPLACE")),
      replacement: {
        ...replacement,
        parameters: { ...parameters, OD: { ...parameters.OD, sphere: "invalid" } },
      },
    }),
  ).rejects.toThrow();
  expect(await owner.prescription.count({ where: { patientId: f.patientId } })).toBe(count);
  expect((await patientPrescriptionRecord(f.doctor, f.patientId)).states[old.id]).toBe("CURRENT");
});
it("requires explicit review, reason and original patient/type identity", async () => {
  const old = await issue(),
    input = await command(old.id);
  for (const change of [
    { reviewed: false },
    { reason: " " },
    { patientId: "wrong" },
    { kind: "REPLACE", replacement: { ...replacement, kind: "CONTACT_LENS" } },
  ])
    await expect(correctPrescription(f.doctor, { ...input, ...change })).rejects.toThrow();
});
it("rejects technicians, desk, revoked memberships and other practices", async () => {
  const old = await issue(),
    input = await command(old.id);
  await expect(correctPrescription(f.technician, input)).rejects.toThrow();
  await expect(correctPrescription(f.desk, input)).rejects.toThrow();
  const other = await problemFixture(owner);
  await expect(correctPrescription(other.doctor, input)).rejects.toThrow(/not found/);
  await owner.membership.update({
    where: {
      userId_practiceId: { practiceId: other.doctor.practiceId, userId: other.doctor.userId },
    },
    data: { active: false },
  });
  await expect(correctPrescription(other.doctor, input)).rejects.toThrow(/access changed/);
});
it("blocks portal sessions and hides clinical correction reasons from front desk", async () => {
  const old = await issue();
  await correctPrescription(f.doctor, await command(old.id));
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${f.patientId},true)`;
      await rxAccess(tx, f.doctor);
    }),
  ).rejects.toThrow(/Staff access/);
  const visible = await inPractice(f.desk.practiceId, async (tx) => {
    await rxAccess(tx, f.desk, "patients");
    return {
      events: await tx.prescriptionCorrection.findMany(),
      states: await tx.prescriptionDisposition.findMany(),
    };
  });
  expect(visible.events).toHaveLength(0);
  expect(visible.states.some((s) => s.prescriptionId === old.id)).toBe(true);
});
it("keeps corrections, dispositions, releases and issued records immutable", async () => {
  const old = await issue();
  await correctPrescription(f.doctor, await command(old.id));
  await expect(
    owner.prescription.update({ where: { id: old.id }, data: { medicalReason: "Altered" } }),
  ).rejects.toThrow();
  const event = await owner.prescriptionCorrection.findFirstOrThrow({
    where: { prescriptionId: old.id },
  });
  await expect(
    owner.prescriptionCorrection.update({ where: { id: event.id }, data: { reason: "Altered" } }),
  ).rejects.toThrow();
  await expect(owner.prescriptionDisposition.delete({ where: { id: event.id } })).rejects.toThrow();
});
it("rejects a direct correction without its atomic disposition", async () => {
  const old = await issue();
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await rxAccess(tx, f.doctor, "sign");
      await tx.prescriptionCorrection.create({
        data: {
          id: randomUUID(),
          practiceId: f.doctor.practiceId,
          patientId: f.patientId,
          prescriptionId: old.id,
          kind: "VOID",
          reason: "Direct bypass attempt",
          basisFingerprint: "a".repeat(64),
          actorId: f.doctor.userId,
          actorName: f.doctor.name,
        },
      });
    }),
  ).rejects.toThrow(/atomic disposition/);
});
it("marks expired prescriptions separately and blocks release", async () => {
  const base = await issue(),
    { id: _id, ...data } = base;
  const expired = await owner.prescription.create({
    data: {
      ...data,
      parameters: parameters,
      issuedSnapshot: {},
      expiresAt: new Date("2020-01-01"),
    },
  });
  expect((await patientPrescriptionRecord(f.doctor, f.patientId)).states[expired.id]).toBe(
    "EXPIRED",
  );
  await expect(
    releasePrescription(f.desk, expired.id, "REFUSED", "Synthetic refusal"),
  ).rejects.toThrow(/current/);
  await correctPrescription(f.doctor, await command(expired.id, "REPLACE"));
});
it("exposes correction states in the chart and attributed change activity", async () => {
  const old = await issue();
  await correctPrescription(f.doctor, await command(old.id));
  const chart = await patientChart(f.doctor, f.patientId);
  expect(chart!.prescriptions.find((r) => r.id === old.id)!.state).toBe("VOIDED");
  const activity = await patientActivity(f.doctor, f.patientId, "changes");
  expect(JSON.stringify(activity)).toContain("PRESCRIPTION_VOIDED");
});

it("enforces patient and type identity even for direct database inserts", async () => {
  const original = await issue(),
    other = await problemFixture(owner);
  const attempt = (patientId: string, replacementId?: string) =>
    inPractice(f.doctor.practiceId, async (tx) => {
      await rxAccess(tx, f.doctor, "sign");
      await tx.prescriptionCorrection.create({
        data: {
          id: randomUUID(),
          practiceId: f.doctor.practiceId,
          patientId,
          prescriptionId: original.id,
          replacementId,
          kind: replacementId ? "REPLACE" : "VOID",
          reason: "Synthetic invalid relationship attempt",
          basisFingerprint: "a".repeat(64),
          actorId: f.doctor.userId,
          actorName: f.doctor.name,
        },
      });
    });
  await expect(attempt(other.patientId)).rejects.toThrow();
  const contact = await issuePrescription(f.doctor, {
    patientId: f.patientId,
    kind: "CONTACT_LENS",
    expiresAt: "2030-01-01",
    medicalReason: "",
    parameters: {
      ...parameters,
      OD: { ...parameters.OD, brand: "Synthetic brand", baseCurve: "8.6", diameter: "14.2" },
      OS: { ...parameters.OS, brand: "Synthetic brand", baseCurve: "8.6", diameter: "14.2" },
    },
  });
  await expect(attempt(f.patientId, contact.id)).rejects.toThrow(/same patient and type/);
});
it("retains contact lens validation and issues a separate final replacement", async () => {
  const eye = { ...parameters.OD, brand: "Synthetic brand", baseCurve: "8.6", diameter: "14.2" };
  const original = await issuePrescription(f.doctor, {
    patientId: f.patientId,
    kind: "CONTACT_LENS",
    expiresAt: "2030-01-01",
    medicalReason: "",
    parameters: { OD: eye, OS: eye, notes: "" },
  });
  await expect(
    correctPrescription(f.doctor, { ...(await command(original.id, "REPLACE")), replacement }),
  ).rejects.toThrow();
  const r = await correctPrescription(f.doctor, {
    ...(await command(original.id, "REPLACE")),
    replacement: {
      ...replacement,
      parameters: {
        OD: { ...eye, sphere: "-2.00" },
        OS: eye,
        notes: "Reviewed contact lens correction",
      },
    },
  });
  expect(
    (await owner.prescription.findUniqueOrThrow({ where: { id: r.replacementId! } })).kind,
  ).toBe("CONTACT_LENS");
});
it("treats the expiration date as inclusive and blocks direct release of a voided record", async () => {
  const original = await issue(),
    { id: _id, ...data } = original;
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: f.doctor.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const boundary = await owner.prescription.create({
    data: {
      ...data,
      parameters,
      issuedSnapshot: {},
      expiresAt: new Date(today + "T00:00:00.000Z"),
    },
  });
  expect((await patientPrescriptionRecord(f.doctor, f.patientId)).states[boundary.id]).toBe(
    "CURRENT",
  );
  await releasePrescription(f.desk, boundary.id, "REFUSED", "Synthetic boundary refusal");
  await correctPrescription(f.doctor, await command(original.id));
  await expect(
    inPractice(f.desk.practiceId, async (tx) => {
      await rxAccess(tx, f.desk, "patients");
      await tx.prescriptionRelease.create({
        data: {
          practiceId: f.desk.practiceId,
          prescriptionId: original.id,
          witnessId: f.desk.userId,
          outcome: "REFUSED",
          acknowledgment: "Direct bypass attempt",
        },
      });
    }),
  ).rejects.toThrow(/current prescriptions/);
});

it("checkout counts only current unreleased prescriptions after replacements and voids", async () => {
  const separate = await problemFixture(owner);
  const source = await issuePrescription(separate.doctor, {
    patientId: separate.patientId,
    kind: "SPECTACLE",
    expiresAt: "2030-01-01",
    medicalReason: "",
    parameters,
  });
  expect(
    (await closureWorkspace(separate.desk, separate.encounterId)).summary.unreleasedPrescriptions,
  ).toBe(1);
  const workspace = await closureWorkspace(separate.desk, separate.encounterId);
  await changeClosure(separate.desk, {
    encounterId: separate.encounterId,
    version: 0,
    operationKey: randomUUID(),
    operation: "CLOSE",
    sourceFingerprint: workspace.sourceFingerprint,
    reason: "Reviewed synthetic departure",
    reviewed: true,
    unresolvedAcknowledged: true,
    items: {
      followUp: { status: "DONE", note: "" },
      documents: { status: "DONE", note: "" },
      billing: { status: "DONE", note: "" },
    },
  });
  expect(
    (
      await workWorkspace(separate.desk, { scope: "TEAM", patient: separate.patientId })
    ).checkouts.map((c) => c.id),
  ).toContain(separate.encounterId);
  const input = { ...(await command(source.id, "REPLACE")) };
  const r = await correctPrescription(separate.doctor, input);
  expect(
    (await closureWorkspace(separate.desk, separate.encounterId)).summary.unreleasedPrescriptions,
  ).toBe(1);
  await correctPrescription(separate.doctor, await command(r.replacementId!));
  expect(
    (await closureWorkspace(separate.desk, separate.encounterId)).summary.unreleasedPrescriptions,
  ).toBe(0);
  expect(
    (
      await workWorkspace(separate.desk, { scope: "TEAM", patient: separate.patientId })
    ).checkouts.map((c) => c.id),
  ).not.toContain(separate.encounterId);
});
