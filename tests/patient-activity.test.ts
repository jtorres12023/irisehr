import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { audit, type Context } from "../src/lib/auth";
import {
  createPatient,
  updatePatientDetails,
  updateHistory,
  startEncounter,
  saveEncounter,
  signEncounter,
} from "../src/lib/services";
import { detailsFromPatient } from "../src/lib/patient-details";
import {
  patientActivity,
  latestPatientChange,
  historyUpdateStamps,
} from "../src/lib/patient-activity";
const suffix = randomUUID();
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
const a: Context = {
  userId: `activity-${suffix}`,
  name: "Activity Reviewer",
  email: `${suffix}@example.test`,
  practiceId: `activity-a-${suffix}`,
  practiceName: "Activity A",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["OPTOMETRIST"],
};
const b = { ...a, practiceId: `activity-b-${suffix}` };
const input = {
  firstName: "Synthetic",
  lastName: suffix,
  dateOfBirth: "1990-01-02",
  phone: "",
  email: "",
  guardian: "",
  insurance: "",
  allergies: "Unknown",
  medications: "Not reviewed",
  medicalHistory: "",
  ocularHistory: "",
};
let patientId: string, otherId: string;
beforeAll(async () => {
  await owner.user.create({
    data: { id: a.userId, email: a.email, name: a.name, passwordHash: "unused" },
  });
  for (const ctx of [a, b]) {
    await owner.practice.create({
      data: { id: ctx.practiceId, name: ctx.practiceName, address: "Synthetic" },
    });
    await owner.membership.create({
      data: { userId: a.userId, practiceId: ctx.practiceId, roles: ["OPTOMETRIST"] },
    });
  }
  patientId = (await createPatient(a, input)).id;
  otherId = (await createPatient(b, input)).id;
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
it("records demographic before/after revisions with server attribution and rejects stale edits", async () => {
  const patient = await inPractice(a.practiceId, (tx) =>
    tx.patient.findUniqueOrThrow({ where: { id: patientId } }),
  );
  expect(
    await updatePatientDetails(a, patientId, 0, {
      ...detailsFromPatient(patient),
      phone: "555-0102",
    }),
  ).toEqual({ version: 1, changed: true });
  const revision = await inPractice(a.practiceId, (tx) =>
    tx.patientDetailsRevision.findFirstOrThrow({ where: { patientId } }),
  );
  expect(revision).toMatchObject({
    actorId: a.userId,
    actorName: a.name,
    before: { phone: "" },
    after: { phone: "555-0102" },
  });
  await expect(updatePatientDetails(a, patientId, 0, detailsFromPatient(patient))).rejects.toThrow(
    "another session",
  );
  await expect(
    updatePatientDetails(a, patientId, 1, { ...detailsFromPatient(patient), actorName: "Forged" }),
  ).rejects.toThrow();
  await expect(updatePatientDetails(b, patientId, 1, detailsFromPatient(patient))).rejects.toThrow(
    "Patient not found",
  );
});
it("allows front desk detail updates without granting clinical activity access", async () => {
  const patient = await inPractice(a.practiceId, (tx) =>
    tx.patient.findUniqueOrThrow({ where: { id: patientId } }),
  );
  await updatePatientDetails({ ...a, roles: ["FRONT_DESK"] }, patientId, 1, {
    ...detailsFromPatient(patient),
    guardian: "Synthetic guardian",
  });
  await expect(patientActivity({ ...a, roles: ["FRONT_DESK"] }, patientId)).rejects.toThrow("role");
});
it("does not turn no-op saves, reviews or access into data update timestamps", async () => {
  const patient = await inPractice(a.practiceId, (tx) =>
    tx.patient.findUniqueOrThrow({ where: { id: patientId } }),
  );
  const original = await inPractice(a.practiceId, (tx) =>
    latestPatientChange(tx, a.practiceId, patientId),
  );
  expect(await updatePatientDetails(a, patientId, 2, detailsFromPatient(patient))).toEqual({
    version: 2,
    changed: false,
  });
  await updateHistory(a, patientId, 0, "medications", { text: "Not reviewed" });
  expect(
    await inPractice(a.practiceId, (tx) => historyUpdateStamps(tx, a.practiceId, patientId)),
  ).toEqual({});
  await patientActivity(a, patientId, "access");
  expect(
    await inPractice(a.practiceId, (tx) => latestPatientChange(tx, a.practiceId, patientId)),
  ).toEqual(original);
  const reviews = await patientActivity(a, patientId, "reviews");
  expect(reviews.items.some((item) => item.action === "HISTORY_REVIEWED")).toBe(true);
  await updateHistory(a, patientId, 1, "medications", { text: "Synthetic medications" });
  const stamps = await inPractice(a.practiceId, (tx) =>
    historyUpdateStamps(tx, a.practiceId, patientId),
  );
  await updateHistory(a, patientId, 2, "medications", undefined, true);
  expect(
    await inPractice(a.practiceId, (tx) => historyUpdateStamps(tx, a.practiceId, patientId)),
  ).toEqual(stamps);
});
it("aggregates related clinical events, field differences, and isolates another patient", async () => {
  const encounter = await startEncounter(a, { patientId, template: "COMPREHENSIVE" });
  await saveEncounter(
    a,
    encounter.id,
    encounter.version,
    {
      measuredAt: new Date().toISOString(),
      complaint: "Synthetic",
      assessment: "Synthetic",
      plan: "Synthetic",
    },
    "",
    "",
  );
  await inPractice(a.practiceId, async (tx) => {
    const document = await tx.document.create({
      data: {
        practiceId: a.practiceId,
        patientId,
        name: "Synthetic.pdf",
        mimeType: "application/pdf",
        storageKey: `activity-${suffix}`,
        sha256: "0".repeat(64),
        size: 10,
      },
    });
    await audit(tx, a, "DOCUMENT_QUARANTINED", "Document", document.id);
    const prescription = await tx.prescription.create({
      data: {
        practiceId: a.practiceId,
        patientId,
        kind: "SPECTACLE",
        parameters: {},
        providerId: a.userId,
        providerName: a.name,
        expiresAt: new Date("2030-01-01"),
      },
    });
    await audit(tx, a, "PRESCRIPTION_ISSUED", "Prescription", prescription.id);
  });
  const activity = await patientActivity(a, patientId, "changes");
  expect(
    activity.items.some(
      (item) => item.action === "ENCOUNTER_SAVED" && item.href === `/encounters/${encounter.id}`,
    ),
  ).toBe(true);
  expect(
    activity.items.find(
      (item) =>
        item.action === "PATIENT_DETAILS_UPDATED" &&
        item.changes.some((change) => change.label === "Phone"),
    )?.changes,
  ).toContainEqual({ label: "Phone", before: "Not provided", after: "555-0102" });
  expect(activity.items.every((item) => item.category === "changes")).toBe(true);
  expect(activity.items.some((item) => item.action === "DOCUMENT_QUARANTINED")).toBe(true);
  expect(activity.items.some((item) => item.action === "PRESCRIPTION_ISSUED")).toBe(true);
  const other = await patientActivity(b, otherId, "changes");
  expect(other.items.some((item) => item.action === "ENCOUNTER_SAVED")).toBe(false);
  await expect(patientActivity(a, otherId)).rejects.toThrow("Patient not found");
  expect(
    await inPractice(b.practiceId, (tx) =>
      tx.patientActivityLink.findMany({ where: { patientId } }),
    ),
  ).toEqual([]);
});
it("protects revision and activity links against update/delete and rejects duplicate identities", async () => {
  const revision = await inPractice(a.practiceId, (tx) =>
    tx.patientDetailsRevision.findFirstOrThrow({ where: { patientId } }),
  );
  await expect(
    owner.patientDetailsRevision.delete({ where: { id: revision.id } }),
  ).rejects.toThrow();
  const link = await inPractice(a.practiceId, (tx) =>
    tx.patientActivityLink.findFirstOrThrow({ where: { patientId } }),
  );
  await expect(
    owner.patientActivityLink.delete({ where: { eventId: link.eventId } }),
  ).rejects.toThrow();
  const duplicate = await createPatient(a, { ...input, lastName: `Duplicate-${suffix}` });
  const patient = await inPractice(a.practiceId, (tx) =>
    tx.patient.findUniqueOrThrow({ where: { id: patientId } }),
  );
  const data = { ...detailsFromPatient(patient), lastName: duplicate.lastName };
  await expect(updatePatientDetails(a, patientId, 2, data)).rejects.toThrow("already exists");
  expect((await updatePatientDetails(a, patientId, 2, data, true)).changed).toBe(true);
});
it("paginates stably while new access events are appended", async () => {
  await inPractice(a.practiceId, async (tx) => {
    for (let i = 0; i < 55; i++) await audit(tx, a, "CHART_VIEWED", "Patient", patientId);
  });
  const first = await patientActivity(a, patientId, "access");
  expect(first.items).toHaveLength(50);
  expect(first.nextCursor).not.toBeNull();
  const second = await patientActivity(a, patientId, "access", first.nextCursor!);
  expect(second.items.length).toBeGreaterThan(0);
  const ids = new Set(first.items.map((item) => item.id));
  expect(second.items.some((item) => ids.has(item.id))).toBe(false);
  await expect(patientActivity(a, patientId, "access", "invalid")).rejects.toThrow("cursor");
});
it("demographic corrections do not rewrite signed snapshots or stored PDFs", async () => {
  const encounter = await startEncounter(a, { patientId, template: "COMPREHENSIVE" });
  const version = await saveEncounter(
    a,
    encounter.id,
    encounter.version,
    {
      complaint: "Synthetic",
      assessment: "Synthetic",
      plan: "Synthetic",
      measuredAt: new Date().toISOString(),
    },
    "",
    "",
  );
  await signEncounter(a, encounter.id, version);
  const signed = await inPractice(a.practiceId, (tx) =>
    tx.encounter.findUniqueOrThrow({ where: { id: encounter.id } }),
  );
  const patient = await inPractice(a.practiceId, (tx) =>
    tx.patient.findUniqueOrThrow({ where: { id: patientId } }),
  );
  await updatePatientDetails(a, patientId, 3, {
    ...detailsFromPatient(patient),
    firstName: "Corrected",
  });
  const after = await inPractice(a.practiceId, (tx) =>
    tx.encounter.findUniqueOrThrow({ where: { id: encounter.id } }),
  );
  expect(after.signedSnapshot).toEqual(signed.signedSnapshot);
  expect(Buffer.from(after.signedPdf!)).toEqual(Buffer.from(signed.signedPdf!));
});
