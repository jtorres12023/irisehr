import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { appendQuickPhrase, stepMeasurement } from "../src/lib/exam-entry";
import {
  createPatient,
  startEncounter,
  saveEncounter,
  signEncounter,
  createExamQuickPhrase,
  listExamQuickPhrases,
} from "../src/lib/services";
it("steps decimal readings exactly, including off-step values and explicit zero", () => {
  expect(stepMeasurement("-1.125", "0.25", 1)).toBe("-0.875");
  expect(stepMeasurement("−1.125", "0.125", -1)).toBe("-1.250");
  expect(stepMeasurement("+0.00", "0.25", -1)).toBe("-0.25");
  expect(stepMeasurement("0", "0.25", 1)).toBe("0.25");
  expect(stepMeasurement("0.100000000001", "0.01", 1)).toBe("0.110000000001");
  expect(stepMeasurement("179", "5", 1, 0, 180)).toBe("180");
  expect(stepMeasurement("0", "1", -1, 0)).toBe("0");
});
it("does not turn blank, unknown, partial or unsupported-precision entries into measurements", () => {
  for (const value of ["", " ", "Unknown", "Not assessed", "+", "-", "1e-3", "0.1234567890123"])
    expect(stepMeasurement(value, "0.25", 1)).toBeNull();
  expect(stepMeasurement("-1", "1", 1, 0)).toBeNull();
  expect(stepMeasurement("181", "1", -1, 0, 180)).toBeNull();
  expect(appendQuickPhrase("Existing note", "Personal phrase")).toBe(
    "Existing note\nPersonal phrase",
  );
  expect(appendQuickPhrase("", "Personal phrase")).toBe("Personal phrase");
});
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const a: Context = {
  userId: `phrases-${suffix}`,
  name: "Phrase Doctor",
  email: `${suffix}@example.test`,
  practiceId: `phrases-${suffix}`,
  practiceName: "Phrase Test",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["OPTOMETRIST"],
};
let encounterId: string, phraseId: string;
beforeAll(async () => {
  await owner.user.create({
    data: { id: a.userId, name: a.name, email: a.email, passwordHash: "unused" },
  });
  await owner.practice.create({
    data: { id: a.practiceId, name: a.practiceName, address: "Synthetic" },
  });
  await owner.membership.create({
    data: { userId: a.userId, practiceId: a.practiceId, roles: ["OPTOMETRIST"] },
  });
  const patient = await createPatient(a, {
    firstName: "Synthetic",
    lastName: suffix,
    dateOfBirth: "1990-01-02",
    phone: "",
    email: "",
    guardian: "",
    insurance: "",
    allergies: "Unknown",
    medications: "Unknown",
    medicalHistory: "",
    ocularHistory: "",
  });
  encounterId = (await startEncounter(a, { patientId: patient.id, template: "COMPREHENSIVE" })).id;
  phraseId = (
    await createExamQuickPhrase(a, {
      label: "Synthetic phrase",
      text: "Synthetic clinician-authored wording.",
      target: "plan",
    })
  ).id;
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
const findings = {
  complaint: "Synthetic review",
  assessment: "Synthetic assessment",
  plan: "Synthetic clinician-authored wording.",
  measuredAt: new Date().toISOString(),
};
const insertionId = randomUUID();
it("keeps phrase libraries personal and rejects unauthorized definitions and source spoofing", async () => {
  expect((await listExamQuickPhrases(a)).some((p) => p.id === phraseId)).toBe(true);
  expect(await listExamQuickPhrases({ ...a, userId: "another-clinician" })).toEqual([]);
  expect(await listExamQuickPhrases({ ...a, practiceId: "another-practice" })).toEqual([]);
  await expect(
    createExamQuickPhrase(
      { ...a, roles: ["FRONT_DESK"] },
      { label: "Bad", target: "plan", text: "Bad" },
    ),
  ).rejects.toThrow();
  await expect(
    saveEncounter(a, encounterId, 1, findings, "", "", [
      { id: randomUUID(), phraseId, target: "assessment", kind: "INSERT" },
    ]),
  ).rejects.toThrow("note field");
  await expect(
    saveEncounter({ ...a, userId: "another-clinician" }, encounterId, 1, findings, "", "", [
      { id: randomUUID(), phraseId, target: "plan", kind: "INSERT" },
    ]),
  ).rejects.toThrow();
  const row = await inPractice(a.practiceId, (tx) =>
    tx.encounter.findUniqueOrThrow({ where: { id: encounterId } }),
  );
  expect(row.version).toBe(1);
});
it("persists phrase operations atomically with drafts and records immutable server-derived provenance", async () => {
  await saveEncounter(a, encounterId, 1, findings, "", "", [
    { id: insertionId, phraseId, target: "plan", kind: "INSERT" },
  ]);
  const use = await inPractice(a.practiceId, (tx) =>
    tx.examPhraseUse.findUniqueOrThrow({ where: { id: insertionId } }),
  );
  expect(use).toMatchObject({
    actorId: a.userId,
    actorName: a.name,
    kind: "INSERT",
    target: "plan",
    snapshot: {
      label: "Synthetic phrase",
      text: "Synthetic clinician-authored wording.",
      version: 1,
    },
  });
  expect(
    await inPractice("wrong-practice", (tx) =>
      tx.examPhraseUse.findMany({ where: { encounterId } }),
    ),
  ).toEqual([]);
  await expect(owner.examPhraseUse.delete({ where: { id: insertionId } })).rejects.toThrow();
  await expect(
    owner.examQuickPhrase.update({ where: { id: phraseId }, data: { text: "Rewritten" } }),
  ).rejects.toThrow();
});
it("records undo and rejects repeated undo without overwriting the stored draft", async () => {
  await saveEncounter(a, encounterId, 2, { ...findings, plan: "Synthetic revised plan" }, "", "", [
    { id: randomUUID(), phraseId, target: "plan", kind: "UNDO", undoOf: insertionId },
  ]);
  await expect(
    saveEncounter(a, encounterId, 3, findings, "", "", [
      { id: randomUUID(), phraseId, target: "plan", kind: "UNDO", undoOf: insertionId },
    ]),
  ).rejects.toThrow("again");
  const row = await inPractice(a.practiceId, (tx) =>
    tx.encounter.findUniqueOrThrow({ where: { id: encounterId } }),
  );
  expect(row.version).toBe(3);
  expect(row.findings).toMatchObject({ plan: "Synthetic revised plan" });
});
it("preserves phrase source evidence at signing and prevents later changes", async () => {
  await signEncounter(a, encounterId, 3);
  const signed = await inPractice(a.practiceId, (tx) =>
    tx.encounter.findUniqueOrThrow({ where: { id: encounterId } }),
  );
  const snapshot = signed.signedSnapshot as { encounter: { phraseUses: unknown[] } };
  expect(snapshot.encounter.phraseUses).toHaveLength(2);
  await expect(saveEncounter(a, encounterId, 4, findings, "", "", [])).rejects.toThrow();
  await expect(
    inPractice(a.practiceId, (tx) =>
      tx.examPhraseUse.create({
        data: {
          id: randomUUID(),
          practiceId: a.practiceId,
          encounterId,
          phraseId,
          target: "plan",
          kind: "INSERT",
          snapshot: {},
          actorId: a.userId,
          actorName: a.name,
        },
      }),
    ),
  ).rejects.toThrow();
});
