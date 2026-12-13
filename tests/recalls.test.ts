import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { problemFixture } from "./helpers/problem-fixture";
import { saveLongitudinalEntry } from "../src/lib/longitudinal/service";
import {
  saveRecallEntry,
  recallWorkspace,
  recallInbox,
  recordRecallContact,
  openingSuggestions,
  bookRecallOpening,
  recallAccess,
  recallRecordTx,
} from "../src/lib/recalls/service";
import { createAppointment, appointmentStatus } from "../src/lib/services";
import { blockSchedule } from "../src/lib/scheduling/service";
import { localInstant, shiftDay } from "../src/lib/scheduling/calendar";
import { changeAppointment } from "../src/lib/visits/service";
import type { Preferences } from "../src/lib/recalls/contract";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
let monday = "2030-01-01";
while (new Date(monday + "T12:00Z").getUTCDay() !== 1) monday = shiftDay(monday, 1);
async function fixture() {
  const f = await problemFixture(owner),
    location = await owner.location.create({
      data: { practiceId: f.doctor.practiceId, name: "Synthetic clinic", address: "Synthetic" },
    });
  const planInput = {
    operationKey: randomUUID(),
    patientId: f.patientId,
    recordId: "",
    version: 0,
    kind: "CARE_PLAN",
    sourceEncounterId: "",
    sourceField: "MANUAL",
    sourceFingerprint: "",
    reason: "Synthetic clinical follow-up",
    reviewed: true,
    fields: {
      title: "Private clinical plan title",
      description: "Private diagnosis and care-plan narrative must never reach reception",
      status: "ACTIVE",
      followUpOn: monday,
      relatedProblemId: "",
    },
    taskMode: "NONE",
    taskVersion: 0,
    assigneeId: "",
    taskStatus: "OPEN",
    priority: "ROUTINE",
  };
  const plan = await saveLongitudinalEntry(f.doctor, planInput);
  return { ...f, locationId: location.id, planId: plan.id, planInput };
}
type F = Awaited<ReturnType<typeof fixture>>;
const pref = (extra: Partial<Preferences> = {}) => ({
  fromOn: monday,
  throughOn: shiftDay(monday, 60),
  weekdays: [1, 2, 3, 4, 5],
  start: "09:00",
  end: "17:00",
  duration: 30,
  providerId: "",
  locationId: "",
  targetAppointmentId: "",
  ...extra,
});
async function command(f: F, kind = "WAITLIST", id = "", action = "CREATE") {
  const w = await recallWorkspace(f.doctor, f.patientId, id || undefined),
    s = w.selected,
    plan = w.plans.find((p) => p.recordId === f.planId);
  return {
    operationKey: randomUUID(),
    patientId: f.patientId,
    recordId: id,
    version: s?.row.version ?? 0,
    basisFingerprint: s?.basisFingerprint ?? "0".repeat(64),
    reason: "Synthetic explicit scheduling review",
    reviewed: true,
    action,
    kind,
    label: "Approved follow-up scheduling",
    preferences: s?.preferences ?? pref(),
    carePlanId:
      kind === "RECALL" && ["CREATE", "REVIEW_SOURCE"].includes(action) ? plan!.recordId : "",
    sourceFingerprint:
      kind === "RECALL" && ["CREATE", "REVIEW_SOURCE"].includes(action)
        ? plan!.basisFingerprint
        : "",
  };
}
const opening = (f: F, extra = {}) => ({
  providerId: f.doctor.userId,
  locationId: f.locationId,
  localStartsAt: monday + "T09:00",
  minutes: 30,
  cancellationId: "",
  ...extra,
});
async function bookCommand(f: F, id: string, o = opening(f)) {
  const w = await openingSuggestions(f.desk, o),
    m = w.matches.find((m) => m.row.recordId === id);
  if (!m) throw new Error("Expected matching request");
  return {
    operationKey: randomUUID(),
    patientId: f.patientId,
    recordId: id,
    version: m.row.version,
    basisFingerprint: m.basisFingerprint,
    opening: w.opening,
    openingFingerprint: w.openingFingerprint,
    reason: "Patient accepts the reviewed appointment time",
    reviewed: true,
    patientConfirmed: true,
  };
}
async function contact(f: F, id: string) {
  const s = (await recallWorkspace(f.desk, f.patientId, id)).selected!;
  return {
    operationKey: randomUUID(),
    patientId: f.patientId,
    recordId: id,
    version: s.row.version,
    basisFingerprint: s.basisFingerprint,
    channel: "PHONE",
    outcome: "NO_ANSWER",
    nextOn: monday,
    reason: "Recorded actual manual attempt",
    reviewed: true,
  };
}
it("releases a clinician-reviewed dated recall without creating an appointment, changing a care plan or copying private notes", async () => {
  const f = await fixture(),
    before = await owner.patientClinicalRevision.findMany({ where: { patientId: f.patientId } }),
    r = await saveRecallEntry(f.doctor, await command(f, "RECALL"));
  expect(await owner.appointment.count({ where: { patientId: f.patientId } })).toBe(0);
  expect(
    await owner.patientClinicalRevision.findMany({ where: { patientId: f.patientId } }),
  ).toEqual(before);
  const w = await recallWorkspace(f.desk, f.patientId, r.id);
  expect(w.selected!.row.dueOn!.toISOString().slice(0, 10)).toBe(monday);
  expect(w.plans).toEqual([]);
  expect(JSON.stringify(w)).not.toContain("Private diagnosis");
  expect(JSON.stringify(w)).not.toContain("Private clinical plan title");
  await inPractice(f.desk.practiceId, async (tx) => {
    await recallAccess(tx, f.desk);
    expect(await tx.recallClinicalSource.findMany()).toEqual([]);
    expect(await tx.patientClinicalRevision.findMany()).toEqual([]);
  });
});
it("allows reception to manage patient waitlists but reserves clinical handoff creation for the clinician", async () => {
  const f = await fixture(),
    d = await command(f, "RECALL");
  await expect(saveRecallEntry(f.desk, d)).rejects.toThrow("role");
  await expect(saveRecallEntry(f.technician, await command(f))).rejects.toThrow("role");
  const r = await saveRecallEntry(f.desk, await command(f));
  expect((await recallWorkspace(f.technician, f.patientId, r.id)).selected!.row.kind).toBe(
    "WAITLIST",
  );
});
it("matches a current request by date, weekday, full daily window, provider, location and visit length", async () => {
  const f = await fixture(),
    r = await saveRecallEntry(f.desk, await command(f));
  expect((await openingSuggestions(f.desk, opening(f))).matches).toHaveLength(1);
  expect((await openingSuggestions(f.desk, opening(f, { minutes: 15 }))).matches).toEqual([]);
  expect(
    (
      await openingSuggestions(
        f.desk,
        opening(f, { localStartsAt: shiftDay(monday, 5) + "T09:00" }),
      )
    ).matches,
  ).toEqual([]);
  expect(
    (await openingSuggestions(f.desk, opening(f, { localStartsAt: monday + "T16:45" }))).matches,
  ).toEqual([]);
  await saveRecallEntry(f.desk, {
    ...(await command(f, "WAITLIST", r.id, "UPDATE")),
    preferences: pref({ start: "10:00" }),
  });
  expect((await openingSuggestions(f.desk, opening(f))).matches).toEqual([]);
});
it("suggests without holding an opening and books one atomic native appointment only after explicit patient acceptance", async () => {
  const f = await fixture(),
    r = await saveRecallEntry(f.desk, await command(f)),
    d = await bookCommand(f, r.id);
  expect(await owner.appointment.count({ where: { patientId: f.patientId } })).toBe(0);
  await expect(bookRecallOpening(f.desk, { ...d, patientConfirmed: false })).rejects.toThrow();
  await bookRecallOpening(f.desk, d);
  const s = (await recallWorkspace(f.desk, f.patientId, r.id)).selected!,
    a = await owner.appointment.findUniqueOrThrow({ where: { id: s.row.appointmentId! } });
  expect(s.row).toMatchObject({ state: "BOOKED", patientConfirmed: true });
  expect(a.confirmedAt).not.toBeNull();
  expect(await owner.appointmentRevision.count({ where: { appointmentId: a.id } })).toBe(1);
  expect(await bookRecallOpening(f.desk, d)).toEqual({ id: r.id });
  expect(await owner.appointment.count({ where: { patientId: f.patientId } })).toBe(1);
});
it("rechecks a stale opening and rolls back all recall evidence if a competing booking wins", async () => {
  const f = await fixture(),
    r = await saveRecallEntry(f.desk, await command(f)),
    d = await bookCommand(f, r.id);
  await createAppointment(f.doctor, {
    patientId: f.patientId,
    providerId: f.doctor.userId,
    locationId: f.locationId,
    startsAt: localInstant(monday + "T09:00", f.doctor.timezone).toISOString(),
    duration: 30,
    reason: "Competing native booking",
    requireAvailability: true,
  });
  await expect(bookRecallOpening(f.desk, d)).rejects.toThrow("overlaps");
  expect((await recallWorkspace(f.desk, f.patientId, r.id)).selected!.row.version).toBe(1);
  expect(await owner.recallRevision.count({ where: { recordId: r.id } })).toBe(1);
});
it("moves an existing waitlisted appointment earlier with preserved rescheduling and renewed confirmation evidence", async () => {
  const f = await fixture(),
    old = await createAppointment(f.desk, {
      patientId: f.patientId,
      providerId: f.doctor.userId,
      locationId: f.locationId,
      startsAt: localInstant(shiftDay(monday, 7) + "T10:00", f.doctor.timezone).toISOString(),
      duration: 30,
      reason: "Original booking",
      notificationChannels: [],
      confirmed: true,
    }),
    r = await saveRecallEntry(f.desk, {
      ...(await command(f)),
      preferences: pref({ targetAppointmentId: old.id }),
    });
  await bookRecallOpening(f.desk, await bookCommand(f, r.id));
  const a = await owner.appointment.findUniqueOrThrow({ where: { id: old.id } });
  expect(a.startsAt.toISOString()).toBe(
    localInstant(monday + "T09:00", f.doctor.timezone).toISOString(),
  );
  expect(a.confirmedAt).not.toBeNull();
  expect(await owner.appointment.count({ where: { patientId: f.patientId } })).toBe(1);
  expect(
    (
      await owner.appointmentRevision.findMany({
        where: { appointmentId: a.id },
        orderBy: { version: "asc" },
      })
    ).map((r) => r.kind),
  ).toEqual(["CREATED", "RESCHEDULE", "CONFIRMED"]);
});
it("will not suggest moving a scheduled waitlist visit later", async () => {
  const f = await fixture(),
    old = await createAppointment(f.desk, {
      patientId: f.patientId,
      providerId: f.doctor.userId,
      locationId: f.locationId,
      startsAt: localInstant(monday + "T10:00", f.doctor.timezone).toISOString(),
      duration: 30,
      reason: "Existing booking",
    });
  await saveRecallEntry(f.desk, {
    ...(await command(f)),
    preferences: pref({ targetAppointmentId: old.id }),
  });
  expect(
    (
      await openingSuggestions(
        f.desk,
        opening(f, { localStartsAt: shiftDay(monday, 1) + "T09:00" }),
      )
    ).matches,
  ).toEqual([]);
});
it("records independent contact outcomes and callback dates without booking, confirmation or silent closure", async () => {
  const f = await fixture(),
    r = await saveRecallEntry(f.desk, await command(f)),
    d = await contact(f, r.id);
  await recordRecallContact(f.desk, { ...d, outcome: "DECLINED" });
  const s = (await recallWorkspace(f.desk, f.patientId, r.id)).selected!;
  expect(s.row.state).toBe("ACTIVE");
  expect(s.contacts[0]).toMatchObject({ outcome: "DECLINED", note: d.reason });
  expect(await owner.appointment.count({ where: { patientId: f.patientId } })).toBe(0);
  await expect(recordRecallContact(f.desk, { ...d, outcome: "REACHED" })).rejects.toThrow(
    "request key",
  );
});
it("marks changed clinician sources for review and blocks booking until a fresh explicit handoff", async () => {
  const f = await fixture(),
    r = await saveRecallEntry(f.doctor, await command(f, "RECALL")),
    d = await bookCommand(f, r.id);
  await saveLongitudinalEntry(f.doctor, {
    ...f.planInput,
    operationKey: randomUUID(),
    recordId: f.planId,
    version: 1,
    fields: { ...f.planInput.fields, description: "Updated private clinical assessment" },
  });
  expect((await recallInbox(f.desk)).counts.attention).toBe(1);
  await expect(bookRecallOpening(f.desk, d)).rejects.toThrow("changed");
  expect((await openingSuggestions(f.desk, opening(f))).matches).toEqual([]);
  await saveRecallEntry(f.doctor, await command(f, "RECALL", r.id, "REVIEW_SOURCE"));
  expect((await openingSuggestions(f.desk, opening(f))).matches).toHaveLength(1);
});
it("does not allow a recall preference window before the clinician's date or duplicate open recall handoffs", async () => {
  const f = await fixture(),
    d = await command(f, "RECALL");
  await expect(
    saveRecallEntry(f.doctor, { ...d, preferences: pref({ fromOn: shiftDay(monday, -1) }) }),
  ).rejects.toThrow("precede");
  await saveRecallEntry(f.doctor, d);
  await expect(saveRecallEntry(f.doctor, { ...d, operationKey: randomUUID() })).rejects.toThrow(
    "already exists",
  );
});
it("retains canceled booking evidence and returns lost bookings to visible work until reviewed", async () => {
  const f = await fixture(),
    r = await saveRecallEntry(f.desk, await command(f));
  await bookRecallOpening(f.desk, await bookCommand(f, r.id));
  const s = (await recallWorkspace(f.desk, f.patientId, r.id)).selected!;
  await appointmentStatus(f.desk, s.row.appointmentId!, "CANCELLED", s.appointment!.version);
  expect((await recallWorkspace(f.desk, f.patientId, r.id)).selected!.effective).toBe(
    "BOOKING_LOST",
  );
  expect((await recallInbox(f.desk)).counts.open).toBe(1);
  await saveRecallEntry(f.desk, await command(f, "WAITLIST", r.id, "REOPEN"));
  expect((await recallWorkspace(f.desk, f.patientId, r.id)).selected!.row.state).toBe("ACTIVE");
  expect(await owner.appointment.count({ where: { patientId: f.patientId } })).toBe(1);
});
it("binds cancellation suggestions to the current canceled appointment version", async () => {
  const f = await fixture(),
    cancelled = await createAppointment(f.desk, {
      patientId: f.patientId,
      providerId: f.doctor.userId,
      locationId: f.locationId,
      startsAt: localInstant(monday + "T09:00", f.doctor.timezone).toISOString(),
      duration: 30,
      reason: "Cancelled visit",
    });
  await appointmentStatus(f.desk, cancelled.id, "CANCELLED", 1);
  const r = await saveRecallEntry(f.desk, await command(f)),
    d = await bookCommand(f, r.id, opening(f, { cancellationId: cancelled.id })),
    a = await owner.appointment.findUniqueOrThrow({ where: { id: cancelled.id } });
  await changeAppointment(f.desk, {
    operation: "RESCHEDULE",
    appointmentId: a.id,
    version: a.version,
    operationKey: randomUUID(),
    reason: "Restore cancellation at another time",
    reviewed: true,
    providerId: f.doctor.userId,
    locationId: f.locationId,
    localStartsAt: monday + "T11:00",
    duration: 30,
    visitReason: "Moved canceled visit",
  });
  await expect(bookRecallOpening(f.desk, d)).rejects.toThrow("Cancellation opening changed");
});
it("rejects stale preference/contact reviews and changed retry keys while preserving originals", async () => {
  const f = await fixture(),
    d = await command(f),
    r = await saveRecallEntry(f.desk, d);
  expect(await saveRecallEntry(f.desk, d)).toEqual(r);
  await expect(saveRecallEntry(f.desk, { ...d, label: "Changed request" })).rejects.toThrow(
    "request key",
  );
  const edit = await command(f, "WAITLIST", r.id, "UPDATE"),
    c = await contact(f, r.id);
  await recordRecallContact(f.desk, c);
  await expect(saveRecallEntry(f.desk, edit)).rejects.toThrow("entry changed");
  expect((await recallWorkspace(f.desk, f.patientId, r.id)).selected!.contacts).toHaveLength(1);
});
it("serializes two bookings of the same opening so only one request can win", async () => {
  const f = await fixture(),
    a = await saveRecallEntry(f.desk, await command(f)),
    b = await saveRecallEntry(f.desk, await command(f)),
    one = await bookCommand(f, a.id),
    two = await bookCommand(f, b.id),
    out = await Promise.allSettled([
      bookRecallOpening(f.desk, one),
      bookRecallOpening(f.desk, two),
    ]);
  expect(out.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(await owner.appointment.count({ where: { patientId: f.patientId } })).toBe(1);
});
it("enforces provider time-off and allows a shorter visit before a later occupied part of a larger opening", async () => {
  const f = await fixture(),
    r = await saveRecallEntry(f.desk, await command(f));
  await createAppointment(f.desk, {
    patientId: f.patientId,
    providerId: f.doctor.userId,
    locationId: f.locationId,
    startsAt: localInstant(monday + "T09:45", f.doctor.timezone).toISOString(),
    duration: 15,
    reason: "Later occupied segment",
  });
  expect((await openingSuggestions(f.desk, opening(f, { minutes: 60 }))).matches).toHaveLength(1);
  await blockSchedule(f.doctor, {
    providerId: f.doctor.userId,
    locationId: f.locationId,
    startsAt: monday + "T09:00",
    endsAt: monday + "T09:30",
    label: "Time off",
  });
  expect((await openingSuggestions(f.desk, opening(f))).matches).toEqual([]);
});
it("denies foreign patient/practice entries, revoked staff roles and all portal entry points", async () => {
  const f = await fixture(),
    g = await fixture(),
    r = await saveRecallEntry(f.desk, await command(f));
  await expect(recallWorkspace(g.doctor, g.patientId, r.id)).rejects.toThrow("unavailable");
  await expect(
    saveRecallEntry(g.doctor, {
      ...(await command(f, "WAITLIST", r.id, "UPDATE")),
      patientId: g.patientId,
    }),
  ).rejects.toThrow("unavailable");
  await expect(recallWorkspace({ ...f.desk, roles: ["OPTOMETRIST"] }, f.patientId)).rejects.toThrow(
    "access changed",
  );
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${f.patientId},true)`;
      await recallAccess(tx, f.doctor);
    }),
  ).rejects.toThrow("Staff access");
});
it("exports immutable operational history and clinical-only source provenance with Activity source links", async () => {
  const f = await fixture(),
    r = await saveRecallEntry(f.doctor, await command(f, "RECALL"));
  await recordRecallContact(f.desk, await contact(f, r.id));
  const clinical = await inPractice(f.doctor.practiceId, (tx) =>
      recallRecordTx(tx, f.doctor, f.patientId),
    ),
    desk = await inPractice(f.desk.practiceId, (tx) => recallRecordTx(tx, f.desk, f.patientId));
  expect(clinical.clinicalSources).toHaveLength(1);
  expect(desk).not.toHaveProperty("clinicalSources");
  expect(desk.contacts).toHaveLength(1);
  await expect(
    owner.recallRevision.updateMany({
      where: { recordId: r.id },
      data: { label: "Edited original" },
    }),
  ).rejects.toThrow();
  const { patientActivity } = await import("../src/lib/patient-activity");
  expect(
    (await patientActivity(f.doctor, f.patientId, "changes")).items.some(
      (i) => i.action === "RECALL_CREATE" && i.href?.endsWith(`entry=${r.id}`),
    ),
  ).toBe(true);
});
it("keeps all raw recall tables and source projections unavailable in portal scope", async () => {
  const f = await fixture(),
    r = await saveRecallEntry(f.doctor, await command(f, "RECALL"));
  await recordRecallContact(f.desk, await contact(f, r.id));
  await inPractice(f.doctor.practiceId, async (tx) => {
    await recallAccess(tx, f.doctor);
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${f.patientId},true)`;
    expect(await tx.recallRevision.findMany()).toEqual([]);
    expect(await tx.recallContact.findMany()).toEqual([]);
    expect(await tx.recallClinicalSource.findMany()).toEqual([]);
    expect(
      await tx.$queryRaw`SELECT recall_clinical_plans(${f.doctor.practiceId},${f.patientId}) AS data`,
    ).toEqual([]);
  });
});
it("rolls back a newly created native appointment when its paired recall snapshot is invalid", async () => {
  const { createAppointmentTx } = await import("../src/lib/services"),
    { snapshotAppointment } = await import("../src/lib/recalls/contract");
  const f = await fixture(),
    r = await saveRecallEntry(f.desk, await command(f)),
    row = await owner.recallRevision.findFirstOrThrow({ where: { recordId: r.id } });
  await expect(
    inPractice(f.desk.practiceId, async (tx) => {
      await recallAccess(tx, f.desk, "write");
      const a = await createAppointmentTx(tx, f.desk, {
        patientId: f.patientId,
        providerId: f.doctor.userId,
        locationId: f.locationId,
        startsAt: localInstant(monday + "T09:00", f.doctor.timezone).toISOString(),
        duration: 30,
        reason: "Synthetic atomic rollback",
        requireAvailability: true,
      });
      await tx.recallRevision.create({
        data: {
          ...row,
          id: randomUUID(),
          version: 2,
          action: "BOOK",
          state: "BOOKED",
          patientConfirmed: true,
          appointmentId: a.id,
          preferences: { ...pref(), targetAppointmentId: a.id },
          appointmentSnapshot: { ...snapshotAppointment(a), startsAt: "2031-01-01T00:00:00.000Z" },
          operationKey: randomUUID(),
        },
      });
    }),
  ).rejects.toThrow("current matching appointment");
  expect(await owner.appointment.count({ where: { patientId: f.patientId } })).toBe(0);
  expect(await owner.recallRevision.count({ where: { recordId: r.id } })).toBe(1);
});
it("retains an existing booking for review when a clinician changes the recommended follow-up date", async () => {
  const f = await fixture(),
    r = await saveRecallEntry(f.doctor, await command(f, "RECALL"));
  await bookRecallOpening(f.desk, await bookCommand(f, r.id));
  const before = await owner.appointment.findMany({ where: { patientId: f.patientId } }),
    later = shiftDay(monday, 7);
  await saveLongitudinalEntry(f.doctor, {
    ...f.planInput,
    operationKey: randomUUID(),
    recordId: f.planId,
    version: 1,
    fields: { ...f.planInput.fields, followUpOn: later },
  });
  const d = await command(f, "RECALL", r.id, "REVIEW_SOURCE");
  await saveRecallEntry(f.doctor, { ...d, preferences: { ...d.preferences, fromOn: later } });
  const s = (await recallWorkspace(f.desk, f.patientId, r.id)).selected!;
  expect(s.sourceStatus).toBe("CURRENT");
  expect(s.effective).toBe("BOOKING_CHANGED");
  expect(await owner.appointment.findMany({ where: { patientId: f.patientId } })).toEqual(before);
  expect((await recallInbox(f.desk)).counts.attention).toBe(1);
});
