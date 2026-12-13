import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import {
  createPatient,
  updateHistory,
  startEncounter,
  saveEncounter,
  signEncounter,
} from "../src/lib/services";
import { historySchemas, readPatientHistory } from "../src/lib/patient-history";

const suffix = randomUUID();
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
const ctx: Context = {
  userId: `history-${suffix}`,
  name: "Synthetic Reviewer",
  email: `${suffix}@example.test`,
  practiceId: `history-${suffix}`,
  practiceName: "History Test",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["OPTOMETRIST"],
};
let patientId: string;
const family = {
  status: "PRESENT",
  notes: "Synthetic",
  entries: [{ condition: "Glaucoma", relative: "Mother", notes: "Reported by patient" }],
};
const eyeEvents = {
  status: "PRESENT",
  notes: "",
  entries: [
    {
      kind: "SURGERY",
      description: "Synthetic cataract surgery",
      eye: "OD",
      date: "2020-01-02",
      provider: "Synthetic provider",
      notes: "",
    },
  ],
};
beforeAll(async () => {
  await owner.user.create({
    data: { id: ctx.userId, email: ctx.email, name: ctx.name, passwordHash: "unused" },
  });
  await owner.practice.create({
    data: { id: ctx.practiceId, name: ctx.practiceName, address: "Synthetic" },
  });
  await owner.membership.create({
    data: { userId: ctx.userId, practiceId: ctx.practiceId, roles: ["OPTOMETRIST"] },
  });
  patientId = (
    await createPatient(ctx, {
      firstName: "History",
      lastName: suffix,
      dateOfBirth: "1990-01-02",
      phone: "",
      email: "",
      guardian: "",
      insurance: "",
      allergies: "Penicillin — rash (legacy)",
      medications: "Legacy medications",
      medicalHistory: "Legacy medical history",
      ocularHistory: "Legacy ocular history",
    })
  ).id;
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
it("preserves legacy notes without treating them as reconciled", async () => {
  const patient = await inPractice(ctx.practiceId, (tx) =>
    tx.patient.findUniqueOrThrow({ where: { id: patientId } }),
  );
  const history = readPatientHistory(patient);
  expect(history.sections.allergies).toMatchObject({
    status: "NOT_REVIEWED",
    notes: "Penicillin — rash (legacy)",
    entries: [],
  });
  expect(history.reviews).toEqual({});
  expect(history.sections.medications.text).toBe("Legacy medications");
});
it("validates mutually exclusive allergy states and historical events", () => {
  expect(
    historySchemas.allergies.safeParse({ status: "NONE", entries: [], notes: "Penicillin rash" })
      .success,
  ).toBe(false);
  expect(
    historySchemas.allergies.safeParse({ status: "PRESENT", entries: [], notes: "" }).success,
  ).toBe(false);
  expect(
    historySchemas.allergies.safeParse({ status: "UNKNOWN", entries: [], notes: "Patient unsure" })
      .success,
  ).toBe(true);
  expect(
    historySchemas.eyeEvents.safeParse({
      ...eyeEvents,
      entries: [{ ...eyeEvents.entries[0], date: "2099-01-02" }],
    }).success,
  ).toBe(false);
  expect(
    historySchemas.eyeEvents.safeParse({
      ...eyeEvents,
      entries: [{ ...eyeEvents.entries[0], eye: "RIGHT" }],
    }).success,
  ).toBe(false);
});
it("records attributed family history revisions while retaining unrelated legacy data", async () => {
  expect(await updateHistory(ctx, patientId, 0, "familyHistory", family)).toBe(1);
  const patient = await inPractice(ctx.practiceId, (tx) =>
    tx.patient.findUniqueOrThrow({ where: { id: patientId }, include: { historyRevisions: true } }),
  );
  expect(patient.allergies).toBe("Penicillin — rash (legacy)");
  expect(patient.medications).toBe("Legacy medications");
  expect(readPatientHistory(patient).reviews.familyHistory).toMatchObject({
    reviewerId: ctx.userId,
    reviewerName: ctx.name,
  });
  expect(patient.historyRevisions[0]).toMatchObject({
    section: "familyHistory",
    kind: "UPDATE",
    reviewerId: ctx.userId,
    before: { status: "NOT_REVIEWED", entries: [], notes: "" },
    after: family,
  });
});
it("rejects stale edits, unauthorized users, forged reviewer metadata, and wrong-practice requests", async () => {
  await expect(
    updateHistory(ctx, patientId, 0, "medications", { text: "Stale overwrite" }),
  ).rejects.toThrow("another session");
  await expect(
    updateHistory({ ...ctx, roles: ["FRONT_DESK"] }, patientId, 1, "familyHistory", family),
  ).rejects.toThrow();
  await expect(
    updateHistory(
      { ...ctx, practiceId: "different-practice" },
      patientId,
      1,
      "familyHistory",
      family,
    ),
  ).rejects.toThrow("Patient not found");
  await expect(
    updateHistory(ctx, patientId, 1, "familyHistory", { ...family, reviewerName: "Forged" }),
  ).rejects.toThrow();
  await expect(updateHistory(ctx, patientId, 1, "eyeEvents", undefined, true)).rejects.toThrow();
});
it("records no-change reviews without altering section contents", async () => {
  expect(await updateHistory(ctx, patientId, 1, "familyHistory", undefined, true)).toBe(2);
  const revision = await inPractice(ctx.practiceId, (tx) =>
    tx.patientHistoryRevision.findFirstOrThrow({ where: { patientId, version: 2 } }),
  );
  expect(revision.kind).toBe("REVIEW");
  expect(revision.before).toEqual(revision.after);
});
it("keeps revisions append-only and isolated by database policy", async () => {
  expect(
    await inPractice("other", (tx) => tx.patientHistoryRevision.findMany({ where: { patientId } })),
  ).toEqual([]);
  expect(await db.patientHistoryRevision.findMany({ where: { patientId } })).toEqual([]);
  const revision = await inPractice(ctx.practiceId, (tx) =>
    tx.patientHistoryRevision.findFirstOrThrow({ where: { patientId } }),
  );
  await expect(
    inPractice(ctx.practiceId, (tx) =>
      tx.patientHistoryRevision.update({
        where: { id: revision.id },
        data: { reviewerName: "Tampered" },
      }),
    ),
  ).rejects.toThrow();
  await expect(
    owner.patientHistoryRevision.delete({ where: { id: revision.id } }),
  ).rejects.toThrow();
});
it("rejects simultaneous updates rather than losing one section", async () => {
  const results = await Promise.allSettled([
    updateHistory(ctx, patientId, 2, "medications", { text: "Concurrent medication update" }),
    updateHistory(ctx, patientId, 2, "eyeEvents", eyeEvents),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
});
it("preserves structured history at signing when current history later changes", async () => {
  await updateHistory(ctx, patientId, 3, "eyeEvents", eyeEvents);
  await updateHistory(ctx, patientId, 4, "allergies", {
    status: "PRESENT",
    notes: "",
    entries: [{ substance: "Penicillin", reaction: "Rash", severity: "MILD" }],
  });
  const encounter = await startEncounter(ctx, { patientId, template: "COMPREHENSIVE" });
  const version = await saveEncounter(
    ctx,
    encounter.id,
    encounter.version,
    {
      complaint: "Synthetic review",
      assessment: "Synthetic assessment",
      plan: "Synthetic plan",
      measuredAt: new Date().toISOString(),
    },
    "",
    "",
  );
  await signEncounter(ctx, encounter.id, version);
  const before = await inPractice(ctx.practiceId, (tx) =>
    tx.encounter.findUniqueOrThrow({ where: { id: encounter.id } }),
  );
  expect((before.signedSnapshot as any).patient.history.sections.eyeEvents).toEqual(eyeEvents);
  expect((before.signedSnapshot as any).patient.history.sections.familyHistory).toEqual(family);
  await updateHistory(ctx, patientId, 5, "allergies", { status: "NONE", notes: "", entries: [] });
  const after = await inPractice(ctx.practiceId, (tx) =>
    tx.encounter.findUniqueOrThrow({ where: { id: encounter.id } }),
  );
  expect(after.signedSnapshot).toEqual(before.signedSnapshot);
  expect(Buffer.from(after.signedPdf!)).toEqual(Buffer.from(before.signedPdf!));
});
