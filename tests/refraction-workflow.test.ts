import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import {
  createPatient,
  startEncounter,
  saveEncounter,
  signEncounter,
  issuePrescription,
  listStartingPoints,
} from "../src/lib/services";
import { registerConnection, receiveImport, acceptImport } from "../src/lib/instruments/service";
import { simulatedObjectiveResult, adapters } from "../src/lib/instruments/adapters";
import { instrumentEnvelopeSchema } from "../src/lib/instruments/contract";
import {
  startingPointValues,
  selectedStartingPoint,
  canUndoStartingPoint,
  examPrescriptionValues,
  type StartingPointEvent,
} from "../src/lib/refraction-workflow";

it("supports versioned K data with precise powers and explicit units while retaining v1", () => {
  const value = simulatedObjectiveResult("objective");
  expect(
    adapters.JSON.parse(JSON.stringify(value)).refraction.eyes.OD?.keratometry?.flat.powerD,
  ).toBe("43.125");
  expect(instrumentEnvelopeSchema.safeParse({ ...value, schemaVersion: 1 }).success).toBe(false);
  value.refraction.eyes.OD!.keratometry!.flat.powerD = "45";
  expect(instrumentEnvelopeSchema.safeParse(value).success).toBe(false);
  expect(
    adapters.CSV.parse(
      "schemaVersion,messageId,stage,cylinderConvention,eye,sphere,kFlatD,kFlatAxis,kSteepD,kSteepAxis\n2,k-csv,OBJECTIVE,MINUS,OD,-1.125,43.125,180,44.0,90",
    ).refraction.eyes.OD?.keratometry?.steep.axisDeg,
  ).toBe(90);
  expect(() =>
    adapters.CSV.parse(
      "messageId,stage,cylinderConvention,eye,sphere,kFlatD,kSteepD\nk-legacy,OBJECTIVE,MINUS,OD,-1,43,44",
    ),
  ).toThrow();
});
it("copies supplied objective fields only and preserves exact values, near add and missing eye data", () => {
  const source = simulatedObjectiveResult("copy").refraction;
  delete source.eyes.OS;
  delete source.eyes.OD!.cylinder;
  delete source.eyes.OD!.axis;
  const values = startingPointValues(source);
  expect(values).toEqual({
    cylinderConvention: "MINUS",
    sphereOD: "-1.125",
    kFlatOD: "43.125",
    kSteepOD: "44.00",
  });
  expect(() => selectedStartingPoint(source, ["sphereOD"])).toThrow("convention");
  expect(() => selectedStartingPoint(source, ["sphereOS", "cylinderConvention"])).toThrow(
    "supplied",
  );
  expect(canUndoStartingPoint({ sphereOD: "-1.125" }, { after: { sphereOD: "-1.125" } })).toBe(
    true,
  );
  expect(canUndoStartingPoint({ sphereOD: "-1.25" }, { after: { sphereOD: "-1.125" } })).toBe(
    false,
  );
  expect(() => examPrescriptionValues({ sphereOD: "-1" }, ["OD"], false)).toThrow("convention");
  expect(() =>
    examPrescriptionValues(
      { sphereOD: "-1", cylinderOD: ".5", cylinderConvention: "MINUS" },
      ["OD"],
      false,
    ),
  ).toThrow();
});
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const ctx: Context = {
  userId: `workflow-${suffix}`,
  name: "Synthetic Workflow Doctor",
  email: `${suffix}@example.test`,
  practiceId: `workflow-${suffix}`,
  practiceName: "Workflow Test",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["ADMIN", "OPTOMETRIST"],
};
let patientId: string, encounterId: string, recordId: string, otherEncounterId: string;
const base = {
  complaint: "Synthetic",
  assessment: "Synthetic",
  plan: "Synthetic",
  measuredAt: new Date().toISOString(),
};
let event: StartingPointEvent;
const rx = (pid = patientId) => ({
  patientId: pid,
  kind: "SPECTACLE",
  expiresAt: "2030-01-01",
  medicalReason: "",
  parameters: {
    OD: {
      sphere: "-1.00",
      cylinder: "-0.50",
      axis: "180",
      add: "",
      brand: "",
      baseCurve: "",
      diameter: "",
    },
    OS: {
      sphere: "-1.50",
      cylinder: "-0.25",
      axis: "175",
      add: "",
      brand: "",
      baseCurve: "",
      diameter: "",
    },
    notes: "Synthetic",
  },
});
beforeAll(async () => {
  await owner.user.create({
    data: { id: ctx.userId, name: ctx.name, email: ctx.email, passwordHash: "unused" },
  });
  await owner.practice.create({
    data: { id: ctx.practiceId, name: ctx.practiceName, address: "Synthetic" },
  });
  await owner.membership.create({
    data: { userId: ctx.userId, practiceId: ctx.practiceId, roles: ctx.roles },
  });
  patientId = (
    await createPatient(ctx, {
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
    })
  ).id;
  encounterId = (await startEncounter(ctx, { patientId, template: "COMPREHENSIVE" })).id;
  otherEncounterId = (await startEncounter(ctx, { patientId, template: "COMPREHENSIVE" })).id;
  const connection = await registerConnection(ctx, {
    name: "Synthetic Objective",
    manufacturer: "Test",
    model: "K2",
    kind: "SIMULATOR",
  });
  const batch = (
    await receiveImport(
      ctx,
      connection.id,
      JSON.stringify(simulatedObjectiveResult(suffix)),
      "JSON",
    )
  ).batch;
  recordId = (
    await acceptImport(ctx, batch.id, {
      patientId,
      encounterId,
      expectedVersion: 1,
      identityConfirmed: true,
      unknownTimeConfirmed: false,
      note: "Synthetic review",
    })
  ).id;
  event = {
    id: randomUUID(),
    kind: "APPLY",
    refractionId: recordId,
    keys: [
      "sphereOD",
      "cylinderOD",
      "axisOD",
      "sphereOS",
      "cylinderOS",
      "axisOS",
      "kFlatOD",
      "kSteepOD",
      "cylinderConvention",
    ],
    before: {
      sphereOD: "",
      cylinderOD: "",
      axisOD: "",
      sphereOS: "",
      cylinderOS: "",
      axisOS: "",
      kFlatOD: "",
      kSteepOD: "",
      cylinderConvention: "",
    },
  };
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
const copied = () =>
  selectedStartingPoint(simulatedObjectiveResult("values").refraction, event.keys);
it("scopes source records to their encounter and rolls back invalid and stale saves", async () => {
  await expect(saveEncounter(ctx, otherEncounterId, 1, base, "", "", [], [event])).rejects.toThrow(
    "encounter",
  );
  await expect(
    saveEncounter({ ...ctx, practiceId: "other" }, encounterId, 2, base, "", "", [], [event]),
  ).rejects.toThrow();
  await expect(saveEncounter(ctx, encounterId, 1, base, "", "", [], [event])).rejects.toThrow(
    "changed",
  );
  await saveEncounter(ctx, encounterId, 2, { ...base, ...copied() }, "", "", [], [event]);
  const history = await listStartingPoints(ctx, encounterId);
  expect(history).toHaveLength(1);
  expect(history[0]).toMatchObject({
    operationId: event.id,
    sourceName: "Synthetic Objective",
    after: { sphereOD: "-1.125", kFlatOD: "43.125" },
  });
  await expect(owner.auditEvent.delete({ where: { id: history[0].id } })).rejects.toThrow();
  expect(await listStartingPoints({ ...ctx, practiceId: "other" }, encounterId)).toEqual([]);
});
it("records undo atomically, rejects duplicate undo, and keeps the original reviewed readings", async () => {
  const undo = {
    id: randomUUID(),
    kind: "UNDO",
    refractionId: recordId,
    keys: event.keys,
    before: copied(),
    undoOf: event.id,
  };
  await saveEncounter(ctx, encounterId, 3, { ...base, ...event.before }, "", "", [], [undo]);
  await expect(
    saveEncounter(ctx, encounterId, 4, base, "", "", [], [{ ...undo, id: randomUUID() }]),
  ).rejects.toThrow("again");
  expect(await listStartingPoints(ctx, encounterId)).toHaveLength(2);
  expect(
    (await owner.refractionRecord.findUniqueOrThrow({ where: { id: recordId } })).measurements,
  ).toMatchObject({ eyes: { OD: { sphere: "-1.125" } } });
  event = { ...event, id: randomUUID() };
  await saveEncounter(ctx, encounterId, 4, { ...base, ...copied() }, "", "", [], [event]);
  // Clinical refinement remains separate from the copied source.
  await saveEncounter(ctx, encounterId, 5, { ...base, ...copied(), sphereOD: "-1.00" }, "", "");
});
it("validates handoff patient/version/type, preserves copied and final values, and freezes source at signing", async () => {
  await expect(
    saveEncounter(
      ctx,
      encounterId,
      6,
      { ...base, ...event.before },
      "",
      "",
      [],
      [
        {
          id: randomUUID(),
          kind: "UNDO",
          refractionId: recordId,
          keys: event.keys,
          before: copied(),
          undoOf: event.id,
        },
      ],
    ),
  ).rejects.toThrow("changed after the copy");
  const source = { encounterId, version: 6, eyes: ["OD", "OS"], includeAdd: false, reviewed: true };
  await expect(issuePrescription(ctx, rx(), { ...source, version: 5 })).rejects.toThrow("changed");
  await expect(issuePrescription(ctx, { ...rx(), patientId: "wrong" }, source)).rejects.toThrow();
  await expect(
    issuePrescription(ctx, rx(), { ...source, encounterId: otherEncounterId, version: 1 }),
  ).rejects.toThrow("convention");
  await expect(issuePrescription(ctx, rx(), { ...source, reviewed: false })).rejects.toThrow();
  const issued = await issuePrescription(ctx, rx(), source);
  expect(issued.issuedSnapshot).toMatchObject({
    examSource: {
      encounterId,
      version: 6,
      copied: { "OD.sphere": "-1.00" },
      reviewerId: ctx.userId,
    },
  });
  await signEncounter(ctx, encounterId, 6);
  const signed = await owner.encounter.findUniqueOrThrow({ where: { id: encounterId } });
  expect(signed.signedSnapshot).toMatchObject({
    startingPoints: expect.arrayContaining([
      expect.objectContaining({ operationId: event.id, after: { ...copied() } }),
    ]),
  });
  await expect(saveEncounter(ctx, encounterId, 7, base, "", "", [], [event])).rejects.toThrow();
});
