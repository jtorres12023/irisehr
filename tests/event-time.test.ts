import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { createPatient, createAppointmentTx } from "../src/lib/services";
import { confirmAppointment } from "../src/lib/scheduling/service";
import { revisionTimeEvidenceTx, investigateRevisionTimeTx } from "../src/lib/timestamp-evidence";
import { eventStamp, interpretStoredEventTime } from "../src/lib/event-time";
const owner = makeClient(process.env.DIRECT_DATABASE_URL),
  suffix = randomUUID();
let ctx: Context, patientId: string, locationId: string;
beforeAll(async () => {
  const p = await owner.practice.create({
      data: { name: "Timestamp evidence test", address: "Fictional", timezone: "America/Boise" },
    }),
    u = await owner.user.create({
      data: { name: "Timestamp test actor", email: suffix + "@iris.test", passwordHash: "unused" },
    });
  await owner.membership.create({
    data: { practiceId: p.id, userId: u.id, roles: ["ADMIN", "OPTOMETRIST"] },
  });
  ctx = {
    practiceId: p.id,
    practiceName: p.name,
    timezone: p.timezone,
    address: p.address,
    userId: u.id,
    email: u.email,
    name: u.name,
    roles: ["ADMIN", "OPTOMETRIST"],
  };
  patientId = (
    await createPatient(ctx, {
      firstName: "Time",
      lastName: "Evidence",
      dateOfBirth: "1980-01-02",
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
  locationId = (
    await owner.location.create({
      data: { practiceId: p.id, name: "Test clinic", address: "Fictional" },
    })
  ).id;
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
it("formats proven instants with explicit clinic zone and seasonal abbreviations", () => {
  expect(eventStamp("2026-12-13T17:35:30.746Z", "America/Boise")).toContain("10:35:30 AM MST");
  expect(eventStamp("2026-07-01T16:35:30.746Z", "America/Boise")).toContain("10:35:30 AM MDT");
  expect(eventStamp("2026-12-13T17:35:30.746Z", "America/Boise")).toContain("America/Boise");
  expect(eventStamp("2026-12-13T17:35:30.746Z", "UTC")).toContain("5:35:30 PM UTC");
});
it("interprets documented wall times with milliseconds and rejects nonexistent or repeated DST minutes", () => {
  expect(interpretStoredEventTime("2026-12-13T10:35:30.746", "America/Boise").toISOString()).toBe(
    "2026-12-13T17:35:30.746Z",
  );
  expect(interpretStoredEventTime("2026-07-01T10:35:30.746", "America/Boise").toISOString()).toBe(
    "2026-07-01T16:35:30.746Z",
  );
  expect(() => interpretStoredEventTime("2026-03-08T02:30:00.000", "America/Boise")).toThrow(
    "does not exist",
  );
  expect(() => interpretStoredEventTime("2026-11-01T01:30:00.000", "America/Boise")).toThrow(
    "ambiguous",
  );
});
it("records consistent UTC evidence under UTC and Boise sessions without shifting scheduled times", async () => {
  for (const [zone, hour] of [
    ["UTC", 9],
    ["America/Boise", 10],
  ] as const) {
    const a = await inPractice(ctx.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('TimeZone',${zone},true)`;
      return createAppointmentTx(tx, ctx, {
        patientId,
        providerId: ctx.userId,
        locationId,
        startsAt: `2092-01-07T${hour + 7}:00:00Z`,
        duration: 30,
        reason: "Timestamp test",
        confirmed: true,
      });
    });
    const r = await owner.appointmentRevision.findFirstOrThrow({ where: { appointmentId: a.id } });
    const e = await owner.timestampEvidence.findFirstOrThrow({
      where: { sourceRecordId: r.id, sourceTable: "AppointmentRevision" },
    });
    expect(e.kind).toBe("UTC_CONTRACT");
    expect(e.interpretedAt!.toISOString()).toBe(r.createdAt.toISOString());
    expect(Math.abs(+a.confirmedAt! - +r.createdAt)).toBeLessThan(5000);
    expect(a.startsAt.toISOString()).toBe(`2092-01-07T${hour + 7}:00:00.000Z`);
    const view = await inPractice(ctx.practiceId, (tx) =>
      revisionTimeEvidenceTx(tx, ctx.practiceId, [r]),
    );
    expect(view[r.id].status).toBe("UTC_CONTRACT");
    const foreign = await inPractice("other-practice", (tx) =>
      tx.timestampEvidence.findMany({ where: { sourceRecordId: r.id } }),
    );
    expect(foreign).toEqual([]);
  }
});
it("later phone confirmation retains separate event time and unchanged appointment interval", async () => {
  const a = await inPractice(ctx.practiceId, (tx) =>
    createAppointmentTx(tx, ctx, {
      patientId,
      providerId: ctx.userId,
      locationId,
      startsAt: "2092-01-07T19:00:00Z",
      duration: 30,
      reason: "Later confirmation",
    }),
  );
  await new Promise((r) => setTimeout(r, 20));
  await confirmAppointment(ctx, a.id, a.version);
  const rows = await owner.appointmentRevision.findMany({
    where: { appointmentId: a.id },
    orderBy: { version: "asc" },
  });
  expect(rows).toHaveLength(2);
  expect(rows[1].createdAt.getTime()).toBeGreaterThan(rows[0].createdAt.getTime());
  expect((rows[0].after as Record<string, unknown>).confirmedAt).toBeNull();
  expect((rows[1].after as Record<string, unknown>).confirmedAt).toBeTruthy();
  expect(
    (await owner.appointment.findUniqueOrThrow({ where: { id: a.id } })).startsAt.toISOString(),
  ).toBe(a.startsAt.toISOString());
});
it("prevents runtime annotation writes and preserves metadata immutability", async () => {
  const e = await owner.timestampEvidence.findFirstOrThrow({
    where: { practiceId: ctx.practiceId },
  });
  await expect(
    inPractice(ctx.practiceId, (tx) =>
      tx.timestampEvidence.create({
        data: { ...e, id: randomUUID(), version: e.version + 1, supersedesId: e.id },
      }),
    ),
  ).rejects.toThrow();
  await expect(
    owner.timestampEvidence.update({ where: { id: e.id }, data: { reason: "Overwrite" } }),
  ).rejects.toThrow();
  await expect(owner.timestampEvidence.delete({ where: { id: e.id } })).rejects.toThrow();
});
it("owner investigation is hash-bound, append-only and replay-safe; stale inputs are rejected", async () => {
  const r = await owner.appointmentRevision.findFirstOrThrow({
      where: { practiceId: ctx.practiceId },
    }),
    prior = await owner.timestampEvidence.findFirstOrThrow({
      where: { sourceRecordId: r.id, sourceTable: "AppointmentRevision" },
      orderBy: { version: "desc" },
    });
  const input = {
    operationKey: randomUUID(),
    practiceId: ctx.practiceId,
    revisionId: r.id,
    expectedSourceHash: prior.sourceHash,
    expectedPreviousId: prior.id,
    basisZone: "UTC",
    reason: "Explicit owner consistency investigation for isolated test",
    evidence:
      "Independent test evidence establishes the source UTC convention; this appends a provenance interpretation without changing the original.",
    recordedBy: "Automated timestamp test",
  };
  const before = await owner.appointmentRevision.findUnique({ where: { id: r.id } });
  const preview = await owner.$transaction((tx) => investigateRevisionTimeTx(tx, input));
  expect(preview.applied).toBe(false);
  await expect(
    owner.$transaction((tx) =>
      investigateRevisionTimeTx(tx, { ...input, expectedSourceHash: "0".repeat(64) }, true),
    ),
  ).rejects.toThrow("changed");
  const applied = await owner.$transaction((tx) => investigateRevisionTimeTx(tx, input, true));
  expect(applied.applied).toBe(true);
  expect(
    (await owner.$transaction((tx) => investigateRevisionTimeTx(tx, input, true))).alreadyRecorded,
  ).toBe(true);
  await expect(
    owner.$transaction((tx) =>
      investigateRevisionTimeTx(
        tx,
        { ...input, evidence: "Changed evidence for same key must be rejected" },
        true,
      ),
    ),
  ).rejects.toThrow("reused");
  expect(await owner.appointmentRevision.findUnique({ where: { id: r.id } })).toEqual(before);
});
it("all reviewed instant defaults are explicitly UTC and legacy baselines do not infer offsets", async () => {
  const policies = await owner.eventTimestampPolicy.findMany();
  expect(policies).toHaveLength(106);
  const rows = await owner.$queryRaw<{ table_name: string; column_name: string }[]>(
    Prisma.sql`SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND data_type='timestamp without time zone' AND column_default ILIKE '%CURRENT_TIMESTAMP%' AND column_default NOT ILIKE '%TIME ZONE%'`,
  );
  expect(rows).toEqual([]);
  const unknown = await owner.timestampEvidence.findMany({
    where: { kind: "UNVERIFIED" },
    take: 10,
  });
  for (const e of unknown) {
    expect(e.interpretedAt).toBeNull();
    expect(e.basisZone).toBeNull();
  }
});
