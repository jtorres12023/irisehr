import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { type Context } from "../src/lib/auth";
import {
  createPatient,
  createAppointment,
  startEncounter,
  saveEncounter,
  signEncounter,
  addAddendum,
  issuePrescription,
  releasePrescription,
} from "../src/lib/services";

const suffix = randomUUID();
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
const a: Context = {
  userId: `doctor-${suffix}`,
  name: "Test Doctor",
  email: `${suffix}@example.test`,
  practiceId: `test-a-${suffix}`,
  practiceName: "Test A",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["ADMIN", "OPTOMETRIST"],
};
const b = { ...a, practiceId: `test-b-${suffix}` };
let patientA: string, patientB: string;
const patientInput = {
  firstName: "Synthetic",
  lastName: suffix,
  dateOfBirth: "1990-01-02",
  phone: "",
  email: "",
  guardian: "",
  insurance: "",
  allergies: "Unknown",
  medications: "None reported",
  medicalHistory: "",
  ocularHistory: "",
};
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
      data: { userId: a.userId, practiceId: ctx.practiceId, roles: ["ADMIN", "OPTOMETRIST"] },
    });
    await owner.location.create({
      data: {
        id: `${ctx.practiceId}-location`,
        practiceId: ctx.practiceId,
        name: "Test",
        address: "Synthetic",
      },
    });
  }
  patientA = (await createPatient(a, patientInput)).id;
  patientB = (await createPatient(b, patientInput)).id;
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});

describe("real PostgreSQL tenant isolation", () => {
  it("uses a non-owner runtime role without RLS bypass", async () => {
    const rows = await db.$queryRaw<
      { rolsuper: boolean; rolbypassrls: boolean }[]
    >`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user`;
    expect(rows[0]).toMatchObject({ rolsuper: false, rolbypassrls: false });
  });
  it("hides a patient in another tenant even without an application tenant filter", async () => {
    expect(
      await inPractice(a.practiceId, (tx) => tx.patient.findUnique({ where: { id: patientB } })),
    ).toBeNull();
  });
  it("fails closed without transaction tenant context", async () => {
    expect(await db.patient.count()).toBe(0);
  });
  it("does not leak tenant context across pooled/concurrent transactions", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => {
        const ctx = i % 2 ? a : b;
        return inPractice(ctx.practiceId, async (tx) =>
          (await tx.patient.findMany()).every((p) => p.practiceId === ctx.practiceId),
        );
      }),
    );
    expect(results.every(Boolean)).toBe(true);
    expect(await db.patient.count()).toBe(0);
  });
  it("blocks cross-tenant writes and relationship references", async () => {
    await expect(
      inPractice(a.practiceId, (tx) =>
        tx.patient.create({
          data: {
            practiceId: b.practiceId,
            mrn: "ILLEGAL",
            firstName: "X",
            lastName: "X",
            dateOfBirth: new Date("1990-01-01"),
          },
        }),
      ),
    ).rejects.toThrow();
    await expect(startEncounter(a, { patientId: patientB, template: "PROBLEM" })).rejects.toThrow(
      "Patient not found",
    );
  });
  it("records denied role operations without saving a chart", async () => {
    await expect(
      startEncounter({ ...a, roles: ["FRONT_DESK"] }, { patientId: patientA, template: "PROBLEM" }),
    ).rejects.toThrow("role");
    const event = await inPractice(a.practiceId, (tx) =>
      tx.auditEvent.findFirst({ where: { action: "ACCESS_DENIED" } }),
    );
    expect(event).not.toBeNull();
  });
});

describe("clinical state and concurrency", () => {
  it("detects duplicate patients unless explicitly confirmed", async () => {
    await expect(createPatient(a, patientInput)).rejects.toThrow("already exists");
    const duplicate = await createPatient(a, patientInput, true);
    expect(duplicate.id).not.toBe(patientA);
  });
  it("prevents simultaneous overlapping bookings", async () => {
    const input = {
      patientId: patientA,
      providerId: a.userId,
      locationId: `${a.practiceId}-location`,
      startsAt: "2090-02-01T16:00:00Z",
      duration: 30,
      reason: "Synthetic exam",
    };
    const results = await Promise.allSettled([
      createAppointment(a, input),
      createAppointment(a, input),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });
  it("handles stale autosaves, signed immutability, and addenda", async () => {
    const encounter = await startEncounter(a, { patientId: patientA, template: "COMPREHENSIVE" });
    const findings = {
      measuredAt: new Date().toISOString(),
      complaint: "Distance blur",
      assessment: "Synthetic myopia",
      plan: "Synthetic follow-up",
      sphereOD: "-1.25",
    };
    const version = await saveEncounter(a, encounter.id, 1, findings, "H52.13", "92014");
    await expect(
      saveEncounter(a, encounter.id, 1, { ...findings, sphereOD: "-2.00" }, "", ""),
    ).rejects.toThrow("changed");
    await signEncounter(a, encounter.id, version);
    const signed = await inPractice(a.practiceId, (tx) =>
      tx.encounter.findUniqueOrThrow({ where: { id: encounter.id } }),
    );
    expect(signed.signedPdf?.length).toBeGreaterThan(500);
    expect(signed.signedSnapshot).not.toBeNull();
    await expect(
      inPractice(a.practiceId, (tx) =>
        tx.encounter.update({ where: { id: encounter.id }, data: { diagnosis: "tampered" } }),
      ),
    ).rejects.toThrow();
    await expect(
      inPractice(a.practiceId, (tx) =>
        tx.measurement.updateMany({
          where: { encounterId: encounter.id },
          data: { value: "tampered" },
        }),
      ),
    ).rejects.toThrow();
    await expect(saveEncounter(a, encounter.id, version + 1, findings, "", "")).rejects.toThrow();
    await addAddendum(a, encounter.id, "Synthetic correction to the documented plan.");
    const after = await inPractice(a.practiceId, (tx) =>
      tx.encounter.findUniqueOrThrow({ where: { id: encounter.id }, include: { addenda: true } }),
    );
    expect(after.signedPdf).toEqual(signed.signedPdf);
    expect(after.signedSnapshot).toEqual(signed.signedSnapshot);
    expect(after.addenda).toHaveLength(1);
    await expect(
      inPractice(a.practiceId, (tx) =>
        tx.addendum.update({ where: { id: after.addenda[0].id }, data: { text: "tampered" } }),
      ),
    ).rejects.toThrow();
  });
  it("requires review content before signing", async () => {
    const encounter = await startEncounter(a, { patientId: patientA, template: "PROBLEM" });
    await expect(signEncounter(a, encounter.id, 1)).rejects.toThrow("required");
  });
  it("issues immutable prescriptions with exactly one release", async () => {
    const eye = {
      sphere: "-1.25",
      cylinder: "",
      axis: "",
      add: "",
      brand: "",
      baseCurve: "",
      diameter: "",
    };
    const rx = await issuePrescription(a, {
      patientId: patientA,
      kind: "SPECTACLE",
      expiresAt: "2090-01-01",
      medicalReason: "",
      parameters: { OD: eye, OS: eye, notes: "Synthetic" },
    });
    await releasePrescription(
      a,
      rx.id,
      "REFUSED",
      "Patient declined to sign; paper copy delivered. Synthetic.",
    );
    await expect(
      releasePrescription(a, rx.id, "ACKNOWLEDGED", "Duplicate release"),
    ).rejects.toThrow("already recorded");
    await expect(
      inPractice(a.practiceId, (tx) =>
        tx.prescription.update({ where: { id: rx.id }, data: { medicalReason: "tampered" } }),
      ),
    ).rejects.toThrow();
  });
  it("does not allow audit history to be altered", async () => {
    const event = await inPractice(a.practiceId, (tx) => tx.auditEvent.findFirstOrThrow());
    await expect(
      inPractice(a.practiceId, (tx) =>
        tx.auditEvent.update({ where: { id: event.id }, data: { action: "tampered" } }),
      ),
    ).rejects.toThrow();
  });
});
