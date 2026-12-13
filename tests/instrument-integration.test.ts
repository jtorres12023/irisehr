import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { randomUUID, createHash } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { createPatient, startEncounter, saveEncounter, signEncounter } from "../src/lib/services";
import {
  registerConnection,
  mintCredential,
  revokeCredential,
  receiveImport,
  acceptImport,
  rejectImport,
  recordManualRefraction,
  disableConnection,
} from "../src/lib/instruments/service";
import { simulatedResult } from "../src/lib/instruments/adapters";
import type { InstrumentEnvelope } from "../src/lib/instruments/contract";
import { POST } from "../src/app/api/v1/instrument-results/route";

const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const a: Context = {
  userId: `import-doctor-${suffix}`,
  name: "Synthetic Import Doctor",
  email: `${suffix}@example.test`,
  practiceId: `import-a-${suffix}`,
  practiceName: "Synthetic A",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["ADMIN", "OPTOMETRIST"],
};
const b = { ...a, practiceId: `import-b-${suffix}` };
let patientId: string,
  otherPatientId: string,
  deviceId: string,
  otherDeviceId: string,
  token: string;
const receipt = async (envelope = simulatedResult(randomUUID())) =>
  (await receiveImport(a, deviceId, JSON.stringify(envelope), "JSON")).batch;
const draft = () => startEncounter(a, { patientId, template: "COMPREHENSIVE" });
const review = (encounterId: string, version = 1) => ({
  patientId,
  encounterId,
  expectedVersion: version,
  identityConfirmed: true,
  unknownTimeConfirmed: false,
  note: "Synthetic identity and laterality reviewed.",
});
const post = (body: unknown, bearer = token, connectionId = deviceId) =>
  POST(
    new Request("http://127.0.0.1/api/v1/instrument-results", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bearer}`,
        "X-Iris-Connection-Id": connectionId,
      },
      body: JSON.stringify(body),
    }),
  );
beforeAll(async () => {
  expect(new URL(process.env.DATABASE_URL!).pathname).toBe("/iris_test");
  await owner.user.create({
    data: { id: a.userId, email: a.email, name: a.name, passwordHash: "unused" },
  });
  for (const ctx of [a, b]) {
    await owner.practice.create({
      data: { id: ctx.practiceId, name: ctx.practiceName, address: "Synthetic" },
    });
    await owner.membership.create({
      data: { userId: ctx.userId, practiceId: ctx.practiceId, roles: ctx.roles },
    });
  }
  const input = {
    firstName: "Synthetic",
    lastName: "Import",
    dateOfBirth: "1990-01-02",
    phone: "",
    email: "",
    guardian: "",
    insurance: "",
    allergies: "Unknown",
    medications: "Unknown",
    medicalHistory: "",
    ocularHistory: "",
  };
  patientId = (await createPatient(a, input)).id;
  otherPatientId = (await createPatient(b, input)).id;
  deviceId = (
    await registerConnection(a, {
      name: "Synthetic refractor",
      manufacturer: "Test",
      model: "v1",
      kind: "SIMULATOR",
    })
  ).id;
  otherDeviceId = (
    await registerConnection(b, {
      name: "Other synthetic refractor",
      manufacturer: "Test",
      model: "v1",
      kind: "SIMULATOR",
    })
  ).id;
  token = await mintCredential(a, deviceId);
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});

describe("instrument ingress and tenant boundaries", () => {
  it("authenticates only ingest credentials bound to their connection", async () => {
    expect((await post(simulatedResult("auth"), "invalid")).status).toBe(401);
    expect((await post(simulatedResult("auth"), token, otherDeviceId)).status).toBe(403);
    const stored = await owner.connectorCredential.findFirstOrThrow({
      where: { connectionId: deviceId },
    });
    expect(stored.tokenHash).not.toBe(token);
    expect(stored.tokenHash).toMatch(/^[a-f0-9]{64}$/);
  });
  it("deduplicates retried delivery but preserves distinct measurement events", async () => {
    const message = simulatedResult(randomUUID());
    const first = await post(message),
      body = await first.json();
    expect(first.status).toBe(202);
    const second = await post({
      refraction: message.refraction,
      patient: message.patient,
      messageId: message.messageId,
      schemaVersion: 1,
    });
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ importId: body.importId, duplicate: true });
    message.refraction.eyes.OD!.sphere = "-2.00";
    expect((await post(message)).status).toBe(409);
    expect((await post({ ...message, messageId: randomUUID() })).status).toBe(202);
  });
  it("retains invalid payloads as errors without creating clinical records", async () => {
    const response = await post({ ...simulatedResult(randomUUID()), practiceId: b.practiceId });
    expect(response.status).toBe(422);
    const body = await response.json();
    const row = await inPractice(a.practiceId, (tx) =>
      tx.instrumentImport.findUniqueOrThrow({ where: { id: body.importId } }),
    );
    expect(row.status).toBe("ERROR");
    expect(row.normalized).toBeNull();
    expect(row.rawPayload).toContain(b.practiceId);
    await expect(acceptImport(a, row.id, review((await draft()).id))).rejects.toThrow("pending");
  });
  it("enforces tenant RLS on devices, imports, and refraction records", async () => {
    const batch = await receipt();
    expect(
      await inPractice(b.practiceId, (tx) =>
        tx.instrumentImport.findUnique({ where: { id: batch.id } }),
      ),
    ).toBeNull();
    expect(
      await inPractice(b.practiceId, (tx) =>
        tx.deviceConnection.findUnique({ where: { id: deviceId } }),
      ),
    ).toBeNull();
    await expect(
      receiveImport(a, otherDeviceId, JSON.stringify(simulatedResult(randomUUID())), "JSON"),
    ).rejects.toThrow("connection");
    expect(await db.instrumentImport.count()).toBe(0);
  });
  it("serializes concurrent identical deliveries into one import", async () => {
    const raw = JSON.stringify(simulatedResult(randomUUID()));
    const results = await Promise.all([
      receiveImport(a, deviceId, raw, "JSON"),
      receiveImport(a, deviceId, raw, "JSON"),
    ]);
    expect(results[0].batch.id).toBe(results[1].batch.id);
    expect(results.filter((r) => r.duplicate)).toHaveLength(1);
  });
});

describe("clinician review and immutable refractions", () => {
  it("requires clinical authority, identity confirmation, and a matching draft", async () => {
    const batch = await receipt(),
      encounter = await draft();
    await expect(
      acceptImport({ ...a, roles: ["TECHNICIAN"] }, batch.id, review(encounter.id)),
    ).rejects.toThrow("role");
    await expect(
      acceptImport(a, batch.id, { ...review(encounter.id), identityConfirmed: false }),
    ).rejects.toThrow();
    await expect(
      acceptImport(a, batch.id, { ...review(encounter.id), patientId: otherPatientId }),
    ).rejects.toThrow("draft");
    expect(
      await inPractice(a.practiceId, (tx) =>
        tx.refractionRecord.count({ where: { importId: batch.id } }),
      ),
    ).toBe(0);
  });
  it("preserves unknown measurement times and requires explicit acknowledgment", async () => {
    const value = simulatedResult(randomUUID());
    value.refraction.measuredAt = null;
    value.refraction.sourceLocalTime = "2026-11-28 09:15";
    const batch = await receipt(value),
      encounter = await draft();
    await expect(acceptImport(a, batch.id, review(encounter.id))).rejects.toThrow("unknown");
    const record = await acceptImport(a, batch.id, {
      ...review(encounter.id),
      unknownTimeConfirmed: true,
    });
    expect(record.measuredAt).toBeNull();
    expect((record.measurements as InstrumentEnvelope["refraction"]).sourceLocalTime).toBe(
      "2026-11-28 09:15",
    );
    expect(record.recordedAt).toBeInstanceOf(Date);
  });
  it("adds a separate record, advances the version, and never creates a prescription", async () => {
    const encounter = await draft(),
      batch = await receipt();
    const count = await inPractice(a.practiceId, (tx) => tx.prescription.count());
    const record = await acceptImport(a, batch.id, review(encounter.id));
    const after = await inPractice(a.practiceId, (tx) =>
      tx.encounter.findUniqueOrThrow({ where: { id: encounter.id } }),
    );
    expect(after.findings).toEqual(encounter.findings);
    expect(after.version).toBe(2);
    expect((record.measurements as InstrumentEnvelope["refraction"]).eyes.OD?.sphere).toBe(
      "-1.125",
    );
    await expect(
      saveEncounter(a, encounter.id, 1, { measuredAt: new Date().toISOString() }, "", ""),
    ).rejects.toThrow("changed");
    expect(await inPractice(a.practiceId, (tx) => tx.prescription.count())).toBe(count);
    expect(
      await inPractice(b.practiceId, (tx) =>
        tx.refractionRecord.findUnique({ where: { id: record.id } }),
      ),
    ).toBeNull();
  });
  it("allows exactly one acceptance under concurrent review", async () => {
    const batch = await receipt(),
      encounter = await draft();
    const results = await Promise.allSettled([
      acceptImport(a, batch.id, review(encounter.id)),
      acceptImport(a, batch.id, review(encounter.id)),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      await inPractice(a.practiceId, (tx) =>
        tx.refractionRecord.count({ where: { importId: batch.id } }),
      ),
    ).toBe(1);
  });
  it("does not attach readings to a draft that changed after review", async () => {
    const batch = await receipt(),
      encounter = await draft();
    await saveEncounter(
      a,
      encounter.id,
      1,
      { measuredAt: new Date().toISOString(), complaint: "Another session edited this chart." },
      "",
      "",
    );
    await expect(acceptImport(a, batch.id, review(encounter.id))).rejects.toThrow(
      "version changed",
    );
    const state = await inPractice(a.practiceId, async (tx) => ({
      batch: await tx.instrumentImport.findUniqueOrThrow({ where: { id: batch.id } }),
      count: await tx.refractionRecord.count({ where: { importId: batch.id } }),
    }));
    expect(state.batch.status).toBe("PENDING");
    expect(state.count).toBe(0);
  });
  it("serializes signing against import acceptance without an incomplete signed snapshot", async () => {
    const batch = await receipt(),
      encounter = await draft();
    const version = await saveEncounter(
      a,
      encounter.id,
      1,
      {
        measuredAt: new Date().toISOString(),
        complaint: "Synthetic concurrency review",
        assessment: "Synthetic findings",
        plan: "Synthetic plan",
      },
      "",
      "",
    );
    const results = await Promise.allSettled([
      acceptImport(a, batch.id, review(encounter.id, version)),
      signEncounter(a, encounter.id, version),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const e = await inPractice(a.practiceId, (tx) =>
      tx.encounter.findUniqueOrThrow({
        where: { id: encounter.id },
        include: { refractions: true },
      }),
    );
    if (e.status === "SIGNED") {
      expect(e.refractions).toHaveLength(0);
      expect((e.signedSnapshot as { refractions: unknown[] }).refractions).toHaveLength(0);
    } else {
      expect(e.refractions).toHaveLength(1);
      expect(e.version).toBe(version + 1);
    }
  });
  it("freezes refractions into signed snapshots and prevents post-sign insertion", async () => {
    const batch = await receipt(),
      encounter = await draft();
    const record = await acceptImport(a, batch.id, review(encounter.id));
    const version = await saveEncounter(
      a,
      encounter.id,
      2,
      {
        measuredAt: new Date().toISOString(),
        complaint: "Synthetic blur",
        assessment: "Synthetic refraction review",
        plan: "Synthetic follow-up",
      },
      "",
      "",
    );
    await signEncounter(a, encounter.id, version);
    const signed = await inPractice(a.practiceId, (tx) =>
      tx.encounter.findUniqueOrThrow({ where: { id: encounter.id } }),
    );
    expect((signed.signedSnapshot as { refractions: { id: string }[] }).refractions[0].id).toBe(
      record.id,
    );
    expect(signed.signedPdf?.length).toBeGreaterThan(1000);
    await expect(
      inPractice(a.practiceId, (tx) =>
        tx.refractionRecord.update({ where: { id: record.id }, data: { reviewNote: "Tamper" } }),
      ),
    ).rejects.toThrow();
    await expect(
      inPractice(a.practiceId, (tx) =>
        tx.refractionRecord.create({
          data: {
            practiceId: a.practiceId,
            patientId,
            encounterId: encounter.id,
            stage: "SUBJECTIVE",
            measurements: {},
            source: {},
            reviewedBy: a.userId,
            reviewerName: a.name,
          },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      inPractice(a.practiceId, (tx) =>
        tx.instrumentImport.update({ where: { id: batch.id }, data: { rawPayload: "Tamper" } }),
      ),
    ).rejects.toThrow();
  });
  it("supports unilateral manual refraction as a separately reviewed record", async () => {
    const encounter = await draft();
    const r = await recordManualRefraction(a, {
      patientId,
      encounterId: encounter.id,
      expectedVersion: 1,
      unknownTimeConfirmed: true,
      refraction: {
        stage: "LENSOMETRY",
        cylinderConvention: "PLUS",
        measuredAt: null,
        eyes: { OD: { sphere: "+1.00", cylinder: "+0.50", axis: 90 } },
      },
    });
    expect((r.measurements as InstrumentEnvelope["refraction"]).eyes.OS).toBeUndefined();
    expect(r.importId).toBeNull();
    expect(r.source).toMatchObject({ kind: "MANUAL" });
  });
  it("retains rejection reasons and prevents decision or original-payload edits", async () => {
    const batch = await receipt();
    await rejectImport(a, batch.id, "Synthetic identity mismatch.");
    await expect(acceptImport(a, batch.id, review((await draft()).id))).rejects.toThrow("pending");
    await expect(
      inPractice(a.practiceId, (tx) =>
        tx.instrumentImport.update({
          where: { id: batch.id },
          data: { reviewNote: "Rewrite reason" },
        }),
      ),
    ).rejects.toThrow();
  });
  it("revokes expired or disabled connection access at ingress", async () => {
    const local = await registerConnection(a, {
      name: "Disposable test source",
      manufacturer: "Test",
      model: "v1",
      kind: "GENERIC",
    });
    const credential = await mintCredential(a, local.id);
    const row = await owner.connectorCredential.findFirstOrThrow({
      where: { connectionId: local.id },
    });
    await revokeCredential(a, row.id);
    expect((await post(simulatedResult(randomUUID()), credential, local.id)).status).toBe(401);
    const expired = await mintCredential(a, local.id);
    await owner.connectorCredential.update({
      where: { tokenHash: createHash("sha256").update(expired).digest("hex") },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await post(simulatedResult(randomUUID()), expired, local.id)).status).toBe(401);
    const fresh = await mintCredential(a, local.id);
    await disableConnection(a, local.id);
    expect((await post(simulatedResult(randomUUID()), fresh, local.id)).status).toBe(401);
  });
});
