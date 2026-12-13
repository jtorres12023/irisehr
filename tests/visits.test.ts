import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import {
  createPatient,
  startEncounter,
  createAppointment,
  appointmentStatus,
  signEncounter,
} from "../src/lib/services";
import { saveWorkTask, workWorkspace, workTaskDetail } from "../src/lib/work/service";
import { patientActivity } from "../src/lib/patient-activity";
import {
  appointmentWorkspace,
  changeAppointment,
  closureWorkspace,
  changeClosure,
} from "../src/lib/visits/service";
import { blankClosure, type ClosureItems } from "../src/lib/visits/contract";
import { localInstant, shiftDay } from "../src/lib/scheduling/calendar";
import { confirmAppointment, blockSchedule } from "../src/lib/scheduling/service";
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const base = {
  name: "Synthetic Worker",
  practiceId: `closure-${suffix}`,
  practiceName: "Work Tests",
  address: "Synthetic",
  timezone: "America/Boise",
};
const doctor: Context = {
  ...base,
  userId: `doctor-${suffix}`,
  email: `doctor-${suffix}@example.test`,
  roles: ["OPTOMETRIST", "ADMIN"],
};
const tech: Context = {
  ...base,
  userId: `tech-${suffix}`,
  email: `tech-${suffix}@example.test`,
  roles: ["TECHNICIAN"],
};
const front: Context = {
  ...base,
  userId: `front-${suffix}`,
  email: `front-${suffix}@example.test`,
  roles: ["FRONT_DESK"],
};
const admin: Context = {
  ...base,
  userId: `admin-${suffix}`,
  email: `admin-${suffix}@example.test`,
  roles: ["ADMIN"],
};
const other = { ...doctor, practiceId: `other-${suffix}` };
beforeAll(async () => {
  for (const practiceId of [doctor.practiceId, other.practiceId])
    await owner.practice.create({
      data: { id: practiceId, name: "Synthetic Work", address: "Synthetic" },
    });
  for (const ctx of [doctor, tech, front, admin]) {
    await owner.user.create({
      data: { id: ctx.userId, name: ctx.name, email: ctx.email, passwordHash: "unused" },
    });
    await owner.membership.create({
      data: { practiceId: ctx.practiceId, userId: ctx.userId, roles: ctx.roles },
    });
  }
  await owner.membership.create({
    data: { practiceId: other.practiceId, userId: doctor.userId, roles: doctor.roles },
  });
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function patient(ctx = doctor) {
  return createPatient(ctx, {
    firstName: "Synthetic",
    lastName: randomUUID(),
    dateOfBirth: "1990-01-01",
    phone: "",
    email: "",
    guardian: "",
    insurance: "",
    allergies: "Unknown",
    medications: "Unknown",
    medicalHistory: "",
    ocularHistory: "",
  });
}
let locationId: string,
  counter = 0;
beforeAll(async () => {
  locationId = (
    await owner.location.create({
      data: { practiceId: doctor.practiceId, name: "Synthetic checkout", address: "Synthetic" },
    })
  ).id;
});
function start(future = true) {
  return shiftDay(future ? "2035-01-01" : "2025-01-06", counter++ * 7) + "T09:00";
}
async function fixture(future = false, notices = false) {
  const p = await patient();
  await owner.patient.update({
    where: { id: p.id },
    data: { phone: "+12085550123", email: "synthetic@example.test" },
  });
  const a = await createAppointment(front, {
    patientId: p.id,
    providerId: doctor.userId,
    locationId,
    startsAt: localInstant(start(future), doctor.timezone).toISOString(),
    duration: 30,
    reason: "Synthetic visit",
    confirmed: true,
    notificationChannels: notices ? ["EMAIL"] : [],
    notificationConsent: notices,
  });
  return { p, a };
}
async function move(id: string, localStartsAt = start(), extra = {}) {
  const w = await appointmentWorkspace(front, id);
  return {
    appointmentId: id,
    version: w.appointment.version,
    operationKey: randomUUID(),
    operation: "RESCHEDULE",
    reason: "Patient requested a synthetic change",
    reviewed: true,
    providerId: doctor.userId,
    locationId,
    localStartsAt,
    duration: 30,
    visitReason: "Synthetic moved visit",
    ...extra,
  };
}
async function attendance(id: string, operation = "NO_SHOW") {
  const w = await appointmentWorkspace(front, id);
  return {
    appointmentId: id,
    version: w.appointment.version,
    operationKey: randomUUID(),
    operation,
    reason: "Synthetic attendance verified",
    reviewed: true,
  };
}
async function encounter() {
  const f = await fixture();
  const e = await startEncounter(doctor, {
    patientId: f.p.id,
    appointmentId: f.a.id,
    template: "COMPREHENSIVE",
  });
  return { ...f, e };
}
function done(): ClosureItems {
  const d = blankClosure();
  for (const k of Object.keys(d) as (keyof ClosureItems)[]) d[k].status = "DONE";
  return d;
}
async function checkout(id: string, operation = "SAVE", extra = {}) {
  const w = await closureWorkspace(front, id);
  return {
    encounterId: id,
    version: w.row?.version || 0,
    sourceFingerprint: w.sourceFingerprint,
    operationKey: randomUUID(),
    operation,
    reason: "Synthetic checkout review",
    items: w.items,
    reviewed: false,
    unresolvedAcknowledged: false,
    ...extra,
  };
}
async function sign(id: string) {
  await owner.encounter.update({
    where: { id },
    data: {
      findings: {
        complaint: "Synthetic complaint",
        assessment: "Synthetic assessment",
        plan: "Synthetic follow-up",
      },
    },
  });
  const e = await owner.encounter.findUniqueOrThrow({ where: { id } });
  await signEncounter(doctor, id, e.version);
}
it("records versioned booking evidence with actual actor and original time", async () => {
  const { a } = await fixture();
  const w = await appointmentWorkspace(front, a.id);
  expect(w.revisionCount).toBe(1);
  expect(w.revisions[0].actorId).toBe(front.userId);
  expect(w.revisions[0].kind).toBe("CREATED");
  expect(JSON.stringify(w.revisions[0].after)).toContain(a.startsAt.toISOString());
});
it("records no-shows only after start and preserves correction and preview suppression", async () => {
  const f = await fixture(false, true),
    notice = await owner.appointmentNotice.findFirstOrThrow({ where: { appointmentId: f.a.id } });
  await changeAppointment(front, await attendance(f.a.id));
  let w = await appointmentWorkspace(front, f.a.id);
  expect(w.appointment.status).toBe("NO_SHOW");
  expect(w.appointment.confirmedAt).toBeNull();
  expect(
    (await owner.appointmentNotice.findUniqueOrThrow({ where: { id: notice.id } })).status,
  ).toBe("SUPPRESSED");
  await changeAppointment(front, await attendance(f.a.id, "RESTORE_NO_SHOW"));
  w = await appointmentWorkspace(front, f.a.id);
  expect(w.appointment.status).toBe("SCHEDULED");
  expect(w.revisionCount).toBe(3);
  expect(w.revisions[1].kind).toBe("NO_SHOW");
  const future = await fixture(true);
  await expect(changeAppointment(front, await attendance(future.a.id))).rejects.toThrow(
    "after its start",
  );
});
it("reschedules atomically with original snapshots and clears stale confirmations/messages", async () => {
  const { a } = await fixture(false, true),
    d = await move(a.id),
    before = await owner.appointmentNotice.findFirstOrThrow({ where: { appointmentId: a.id } });
  const r = await changeAppointment(front, d);
  expect(await changeAppointment(front, d)).toEqual(r);
  await expect(changeAppointment(front, { ...d, reason: "Different intent" })).rejects.toThrow(
    "different details",
  );
  const w = await appointmentWorkspace(front, a.id);
  expect(w.appointment.version).toBe(2);
  expect(w.appointment.confirmedAt).toBeNull();
  expect(w.revisionCount).toBe(2);
  expect(JSON.stringify(w.revisions[0].before)).toContain(a.startsAt.toISOString());
  expect(JSON.stringify(w.revisions[0].after)).toContain(d.visitReason);
  const notice = await owner.appointmentNotice.findUniqueOrThrow({ where: { id: before.id } });
  expect(notice.status).toBe("SUPPRESSED");
  expect(notice.body).toBe(before.body);
  await expect(changeAppointment(front, { ...d, operationKey: randomUUID() })).rejects.toThrow(
    "changed",
  );
  await expect(appointmentStatus(front, a.id, "CHECKED_IN", a.version)).rejects.toThrow(
    "no longer",
  );
  await expect(confirmAppointment(front, a.id, a.version)).rejects.toThrow();
});
it("serializes rescheduling against a competing booking and rolls back conflicts", async () => {
  const f = await fixture(false, true),
    otherPatient = await patient(),
    destination = start(),
    d = await move(f.a.id, destination);
  const result = await Promise.allSettled([
    changeAppointment(front, d),
    createAppointment(front, {
      patientId: otherPatient.id,
      providerId: doctor.userId,
      locationId,
      startsAt: localInstant(destination, doctor.timezone).toISOString(),
      duration: 30,
      reason: "Competing synthetic visit",
      requireAvailability: true,
    }),
  ]);
  expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  if (result[0].status === "rejected") {
    expect((await appointmentWorkspace(front, f.a.id)).revisionCount).toBe(1);
    expect(
      (await owner.appointmentNotice.findFirstOrThrow({ where: { appointmentId: f.a.id } })).status,
    ).toBe("NOT_CONFIGURED");
  }
});
it("enforces provider hours, time off, patient conflicts, location scope and DST validation", async () => {
  const f = await fixture(),
    target = start(),
    p = await patient();
  await createAppointment(front, {
    patientId: p.id,
    providerId: doctor.userId,
    locationId,
    startsAt: localInstant(target, doctor.timezone).toISOString(),
    duration: 30,
    reason: "Synthetic conflict",
  });
  await expect(changeAppointment(front, await move(f.a.id, target))).rejects.toThrow("overlaps");
  await expect(
    changeAppointment(front, await move(f.a.id, start().slice(0, 10) + "T22:00")),
  ).rejects.toThrow("working hours");
  const blocked = start();
  await blockSchedule(front, {
    providerId: doctor.userId,
    startsAt: blocked,
    endsAt: blocked.slice(0, 10) + "T10:00",
    label: "Synthetic time off",
  });
  await expect(changeAppointment(front, await move(f.a.id, blocked))).rejects.toThrow("blocked");
  await expect(changeAppointment(front, await move(f.a.id, "2026-03-08T02:30"))).rejects.toThrow(
    "does not exist",
  );
  await expect(
    changeAppointment(front, await move(f.a.id, start(), { locationId: "foreign" })),
  ).rejects.toThrow("valid patient");
});
it("protects started visits and concurrent attendance changes from rescheduling/no-show", async () => {
  const { a, e } = await encounter();
  await expect(changeAppointment(front, await move(a.id))).rejects.toThrow("has an encounter");
  await expect(changeAppointment(front, await attendance(a.id))).rejects.toThrow(
    "has an encounter",
  );
  const f = await fixture(),
    d = await attendance(f.a.id);
  const result = await Promise.allSettled([
    changeAppointment(front, d),
    startEncounter(doctor, { patientId: f.p.id, appointmentId: f.a.id, template: "PROBLEM" }),
  ]);
  expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect((await owner.encounter.findUniqueOrThrow({ where: { id: e.id } })).status).toBe("DRAFT");
});
it("restoring a mistaken no-show rechecks conflicts instead of double booking", async () => {
  const f = await fixture();
  await changeAppointment(front, await attendance(f.a.id));
  const p = await patient();
  await createAppointment(front, {
    patientId: p.id,
    providerId: doctor.userId,
    locationId,
    startsAt: f.a.startsAt.toISOString(),
    duration: 30,
    reason: "Replacement booking",
  });
  await expect(
    changeAppointment(front, await attendance(f.a.id, "RESTORE_NO_SHOW")),
  ).rejects.toThrow("overlaps");
});
it("keeps signing separate from departure and requires explicit checkout review", async () => {
  const { a, e } = await encounter();
  await sign(e.id);
  expect((await owner.appointment.findUniqueOrThrow({ where: { id: a.id } })).status).toBe(
    "IN_PROGRESS",
  );
  expect((await closureWorkspace(front, e.id)).row).toBeNull();
  await expect(
    changeClosure(front, await checkout(e.id, "CLOSE", { items: done() })),
  ).rejects.toThrow("Confirm review");
  await changeClosure(front, await checkout(e.id, "CLOSE", { items: done(), reviewed: true }));
  expect((await owner.appointment.findUniqueOrThrow({ where: { id: a.id } })).status).toBe(
    "COMPLETED",
  );
  expect((await closureWorkspace(front, e.id)).row?.state).toBe("CLOSED");
});
it("acknowledges unfinished work without completing charts/tasks and keeps checkout visible", async () => {
  const { p, a, e } = await encounter(),
    t = await saveWorkTask(doctor, {
      patientId: p.id,
      encounterId: e.id,
      visibility: "CLINICAL",
      version: 0,
      operationKey: randomUUID(),
      reason: "Synthetic ongoing action",
      task: {
        title: "Private synthetic follow-up",
        note: "Clinical material stays private",
        assigneeId: doctor.userId,
        dueOn: "2026-11-29",
        priority: "HIGH",
        status: "OPEN",
      },
    });
  await expect(
    changeClosure(front, await checkout(e.id, "CLOSE", { reviewed: true })),
  ).rejects.toThrow("Acknowledge");
  await changeClosure(
    front,
    await checkout(e.id, "CLOSE", { reviewed: true, unresolvedAcknowledged: true }),
  );
  expect((await workTaskDetail(doctor, t.id)).task.status).toBe("OPEN");
  expect((await owner.encounter.findUniqueOrThrow({ where: { id: e.id } })).status).toBe("DRAFT");
  expect(
    (await workWorkspace(front, { scope: "TEAM", patient: p.id })).checkouts.map((c) => c.id),
  ).toContain(e.id);
  expect((await owner.appointment.findUniqueOrThrow({ where: { id: a.id } })).status).toBe(
    "COMPLETED",
  );
  expect(JSON.stringify(await closureWorkspace(front, e.id))).not.toContain(
    "Clinical material stays private",
  );
  await changeClosure(front, await checkout(e.id, "REOPEN"));
  expect((await owner.appointment.findUniqueOrThrow({ where: { id: a.id } })).status).toBe(
    "COMPLETED",
  );
});
it("rejects stale checkout sources and competing edits while making unchanged retries safe", async () => {
  const { e } = await encounter(),
    d = await checkout(e.id);
  await Promise.all([changeClosure(front, d), changeClosure(front, d)]);
  expect((await closureWorkspace(front, e.id)).eventCount).toBe(1);
  const a = await checkout(e.id),
    b = { ...a, operationKey: randomUUID() };
  const result = await Promise.allSettled([changeClosure(front, a), changeClosure(front, b)]);
  expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const stale = await checkout(e.id);
  await sign(e.id);
  await expect(changeClosure(front, stale)).rejects.toThrow("changed");
});
it("limits writes to scheduling roles and blocks cross-practice/portal data", async () => {
  const { p, a, e } = await encounter();
  await expect(changeClosure(tech, await checkout(e.id))).rejects.toThrow("role");
  const f = await fixture();
  await expect(changeAppointment(tech, await attendance(f.a.id))).rejects.toThrow("role");
  await expect(appointmentWorkspace(other, a.id)).rejects.toThrow("not found");
  await expect(closureWorkspace(other, e.id)).rejects.toThrow("not found");
  await changeClosure(front, await checkout(e.id));
  const w = await closureWorkspace(tech, e.id);
  expect(w.patient).not.toHaveProperty("billingVersion");
  expect(JSON.stringify(w)).not.toContain("findings");
  const hidden = await inPractice(doctor.practiceId, async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${p.id},true)`;
    return [
      await tx.appointmentRevision.count(),
      await tx.visitClosure.count(),
      await tx.closureEvent.count(),
    ];
  });
  expect(hidden).toEqual([0, 0, 0]);
});
it("preserves immutable histories, activity links and complete pagination", async () => {
  const { p, a, e } = await encounter();
  for (let i = 0; i < 22; i++)
    await changeClosure(front, await checkout(e.id, "SAVE", { reason: `Synthetic progress ${i}` }));
  const w = await closureWorkspace(front, e.id);
  expect(w.eventCount).toBe(22);
  expect((await closureWorkspace(front, e.id, 2)).events).toHaveLength(2);
  await expect(
    owner.closureEvent.update({
      where: { id: w.events[0].id },
      data: { reason: "Alter original" },
    }),
  ).rejects.toThrow();
  const aw = await appointmentWorkspace(front, a.id);
  await expect(
    owner.appointmentRevision.update({
      where: { id: aw.revisions[0].id },
      data: { reason: "Alter original" },
    }),
  ).rejects.toThrow();
  expect(
    (await patientActivity(doctor, p.id)).items.some((a) => a.action === "VISIT_CLOSURE_SAVE"),
  ).toBe(true);
});
