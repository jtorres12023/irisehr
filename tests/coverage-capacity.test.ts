import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { createPatient, createAppointment } from "../src/lib/services";
import { saveWorkTask, workWorkspace } from "../src/lib/work/service";
import { saveStaffing, staffingWorkspace } from "../src/lib/staffing/service";
import { savePlanning } from "../src/lib/staffing/planning-service";
import { saveCapacity, capacityWorkspace } from "../src/lib/staffing/capacity-service";
import { shiftDay } from "../src/lib/scheduling/calendar";
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const doctor: Context = {
  userId: "cap-doctor-" + suffix,
  name: "Synthetic doctor",
  email: suffix + "@example.test",
  practiceId: "cap-" + suffix,
  practiceName: "Synthetic",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["ADMIN", "OPTOMETRIST"],
};
const admin: Context = { ...doctor, userId: "cap-admin-" + suffix, roles: ["ADMIN"] },
  tech: Context = { ...doctor, userId: "cap-tech-" + suffix, roles: ["TECHNICIAN"] },
  front: Context = { ...doctor, userId: "cap-front-" + suffix, roles: ["FRONT_DESK"] },
  other = { ...doctor, practiceId: "cap-other-" + suffix };
let locationId: string, secondLocation: string, techId: string, frontId: string;
let serial = 0;
const key = () => ({ operationKey: randomUUID(), reason: "Synthetic reviewed coverage change" });
const date = () => shiftDay("2040-01-02", serial++ * 7);
async function profile(duty: string, userId: string | null = null) {
  return (
    await saveStaffing(doctor, {
      kind: "PROFILE",
      displayName: "Synthetic coverage " + randomUUID(),
      userId,
      active: true,
      functionIds: [duty],
      locationIds: [locationId, secondLocation],
      version: 0,
      ...key(),
    })
  ).id;
}
async function coverage(day: string, staffId: string, duty: string, extra = {}) {
  return (
    await saveStaffing(doctor, {
      kind: "COVERAGE",
      staffId,
      functionId: duty,
      locationId,
      start: day + "T09:00",
      end: day + "T17:00",
      cancelled: false,
      version: 0,
      ...key(),
      ...extra,
    })
  ).id;
}
async function fixture() {
  const day = date(),
    duty = (
      await saveStaffing(doctor, {
        kind: "FUNCTION",
        name: "Duty " + randomUUID(),
        active: true,
        version: 0,
        ...key(),
      })
    ).id,
    staff = await profile(duty),
    relief = await profile(duty),
    source = await coverage(day, staff, duty),
    replacement = await coverage(day, relief, duty);
  return { day, duty, staff, relief, source, replacement };
}
async function action(day: string, input: Record<string, unknown>, ctx = doctor) {
  const w = await capacityWorkspace(ctx, { date: day });
  return saveCapacity(ctx, {
    date: day,
    sourceFingerprint: w.sourceFingerprint,
    reviewed: true,
    version: 0,
    ...key(),
    ...input,
  });
}
function br(f: Awaited<ReturnType<typeof fixture>>, extra = {}) {
  return {
    kind: "BREAK",
    coverageId: f.source,
    reliefId: f.replacement,
    start: f.day + "T12:00",
    end: f.day + "T12:30",
    cancelled: false,
    uncoveredAcknowledged: false,
    ...extra,
  };
}
async function target(f: Awaited<ReturnType<typeof fixture>>, minimum = 2, extra = {}) {
  return saveCapacity(doctor, {
    kind: "TARGET",
    functionId: f.duty,
    locationId,
    weekday: 0,
    startTime: "09:00",
    endTime: "17:00",
    minimum,
    active: true,
    version: 0,
    ...key(),
    ...extra,
  });
}
async function patient() {
  return createPatient(front, {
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
async function task(visibility = "CLINICAL", assigneeId = tech.userId) {
  const p = await patient(),
    input = {
      patientId: p.id,
      encounterId: "",
      visibility,
      version: 0,
      ...key(),
      task: {
        title: "Synthetic private follow-up",
        note: "Private clinical detail " + randomUUID(),
        assigneeId,
        dueOn: "2040-01-02",
        priority: "HIGH",
        status: "OPEN",
      },
    };
  const r = await saveWorkTask(doctor, input);
  return { id: r.id, patientId: p.id, input };
}
beforeAll(async () => {
  for (const practiceId of [doctor.practiceId, other.practiceId])
    await owner.practice.create({
      data: { id: practiceId, name: "Synthetic capacity", address: "Synthetic" },
    });
  for (const ctx of [doctor, admin, tech, front]) {
    await owner.user.create({
      data: {
        id: ctx.userId,
        name: ctx.name,
        email: ctx.userId + "@example.test",
        passwordHash: "unused",
      },
    });
    await owner.membership.create({
      data: { practiceId: ctx.practiceId, userId: ctx.userId, roles: ctx.roles },
    });
  }
  await owner.membership.create({
    data: { practiceId: other.practiceId, userId: doctor.userId, roles: doctor.roles },
  });
  locationId = (
    await owner.location.create({
      data: { practiceId: doctor.practiceId, name: "Main", address: "Synthetic" },
    })
  ).id;
  secondLocation = (
    await owner.location.create({
      data: { practiceId: doctor.practiceId, name: "Second", address: "Synthetic" },
    })
  ).id;
  const duty = (
    await saveStaffing(doctor, {
      kind: "FUNCTION",
      name: "Staffing",
      active: true,
      version: 0,
      ...key(),
    })
  ).id;
  techId = await profile(duty, tech.userId);
  frontId = await profile(duty, front.userId);
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
it("computes exact break gaps without counting existing relief twice", async () => {
  const f = await fixture();
  await target(f);
  expect((await capacityWorkspace(front, { date: f.day })).warnings).toHaveLength(0);
  await action(f.day, br(f));
  const w = await capacityWorkspace(front, { date: f.day });
  expect(w.warningCount).toBe(1);
  expect(w.warnings[0]).toMatchObject({
    minimum: 2,
    actual: 1,
    start: f.day + "T19:00:00.000Z",
    end: f.day + "T19:30:00.000Z",
  });
  expect(w.breaks[0].issues).toEqual([]);
  expect((await staffingWorkspace(front, { date: f.day })).capacity.warnings).toHaveLength(1);
});
it("accounts for partial unavailability only during its actual interval and ignores available preferences", async () => {
  const f = await fixture();
  await target(f);
  await savePlanning(doctor, {
    kind: "AVAILABILITY",
    staffId: f.staff,
    start: f.day + "T10:00",
    end: f.day + "T11:00",
    availability: "AVAILABLE",
    cancelled: false,
    version: 0,
    ...key(),
  });
  expect(
    (await capacityWorkspace(front, { date: f.day })).warnings.filter(
      (w) => w.functionId === f.duty,
    ),
  ).toHaveLength(0);
  await savePlanning(doctor, {
    kind: "AVAILABILITY",
    staffId: f.staff,
    start: f.day + "T12:00",
    end: f.day + "T13:00",
    availability: "UNAVAILABLE",
    cancelled: false,
    version: 0,
    ...key(),
  });
  const w = await capacityWorkspace(front, { date: f.day });
  const own = w.warnings.filter((w) => w.functionId === f.duty);
  expect(own).toHaveLength(1);
  expect(own[0].end).toBe(f.day + "T20:00:00.000Z");
  await expect(action(f.day, br(f))).rejects.toThrow("without approved leave");
});
it("requires uncovered-break acknowledgment, rejects out-of-shift bounds and preserves cancellation", async () => {
  const f = await fixture();
  await expect(action(f.day, br(f, { reliefId: null }))).rejects.toThrow("Acknowledge");
  await expect(
    action(f.day, br(f, { start: f.day + "T08:30", end: f.day + "T09:00" })),
  ).rejects.toThrow("fit eligible");
  const b = await action(f.day, br(f, { reliefId: null, uncoveredAcknowledged: true }));
  expect((await capacityWorkspace(front, { date: f.day })).breaks[0].issues).toContain(
    "No relief assigned",
  );
  await action(f.day, br(f, { id: b.id, version: 1, reliefId: null, cancelled: true }));
  expect((await capacityWorkspace(front, { date: f.day })).breaks[0].cancelled).toBe(true);
});
it("rejects wrong relief duty/location, same-person relief and simultaneous break relief", async () => {
  const f = await fixture(),
    third = await profile(f.duty),
    thirdShift = await coverage(f.day, third, f.duty, { locationId: secondLocation });
  await expect(action(f.day, br(f, { reliefId: thirdShift }))).rejects.toThrow("same duty");
  await expect(action(f.day, br(f, { reliefId: f.source }))).rejects.toThrow("another eligible");
  await action(f.day, br(f));
  await expect(
    action(
      f.day,
      br(f, { coverageId: f.replacement, reliefId: null, uncoveredAcknowledged: true }),
    ),
  ).rejects.toThrow("providing relief");
  const fourth = await profile(f.duty),
    fourthShift = await coverage(f.day, fourth, f.duty);
  await expect(action(f.day, br(f, { coverageId: fourthShift }))).rejects.toThrow(
    "covering another",
  );
});
it("serializes competing break requests and rejects stale sources with unchanged retry protection", async () => {
  const f = await fixture(),
    w = await capacityWorkspace(doctor, { date: f.day }),
    input = {
      ...br(f),
      date: f.day,
      sourceFingerprint: w.sourceFingerprint,
      reviewed: true,
      version: 0,
      ...key(),
    };
  const results = await Promise.allSettled([
    saveCapacity(doctor, input),
    saveCapacity(doctor, { ...input, ...key() }),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(await saveCapacity(doctor, input)).toMatchObject({ version: 1 });
  await expect(saveCapacity(doctor, { ...input, reason: "Different reason" })).rejects.toThrow(
    "request key",
  );
});
it("rejects overlapping target windows and preserves target history and inactive state", async () => {
  const f = await fixture(),
    t = await target(f);
  await expect(target(f)).rejects.toThrow("cannot overlap");
  await expect(target(f, 0)).rejects.toThrow();
  await expect(target(f, 2, { startTime: "17:00", endTime: "09:00" })).rejects.toThrow("closing");
  await saveCapacity(doctor, {
    kind: "TARGET",
    id: t.id,
    version: 1,
    functionId: f.duty,
    locationId,
    weekday: 0,
    startTime: "09:00",
    endTime: "17:00",
    minimum: 2,
    active: false,
    ...key(),
  });
  expect((await capacityWorkspace(doctor, { date: f.day, history: t.id })).historyCount).toBe(2);
  await expect(target(f, 2, { id: t.id, version: 1 })).rejects.toThrow("changed");
});
it("sets provider teams without granting roles and flags later revoked providers", async () => {
  const f = await fixture(),
    before = await owner.membership.findMany({ where: { practiceId: doctor.practiceId } });
  const t = await action(f.day, { kind: "TEAM", coverageId: f.source, providerId: doctor.userId });
  expect(
    (await capacityWorkspace(front, { date: f.day })).coverage.find((c) => c.id === f.source)
      ?.providerName,
  ).toBe(doctor.name);
  expect(await owner.membership.findMany({ where: { practiceId: doctor.practiceId } })).toEqual(
    before,
  );
  await expect(
    action(f.day, { kind: "TEAM", coverageId: f.replacement, providerId: front.userId }),
  ).rejects.toThrow("active optometrist");
  await expect(
    action(f.day, { kind: "TEAM", coverageId: f.replacement, providerId: doctor.userId }, front),
  ).rejects.toThrow("role");
  await owner.membership.update({
    where: { userId_practiceId: { userId: doctor.userId, practiceId: doctor.practiceId } },
    data: { active: false },
  });
  expect(
    (await capacityWorkspace(front, { date: f.day })).coverage.find((c) => c.id === f.source)
      ?.needsReview,
  ).toBe(true);
  await owner.membership.update({
    where: { userId_practiceId: { userId: doctor.userId, practiceId: doctor.practiceId } },
    data: { active: true },
  });
  await action(f.day, {
    kind: "TEAM",
    id: t.id,
    version: 1,
    coverageId: f.source,
    providerId: null,
  });
});
it("retains break records and warnings after shifts or relief eligibility change", async () => {
  const f = await fixture();
  await action(f.day, br(f));
  const p = await owner.staffProfile.findUniqueOrThrow({ where: { id: f.relief } });
  await saveStaffing(doctor, {
    kind: "PROFILE",
    id: p.id,
    version: p.version,
    displayName: p.displayName,
    userId: null,
    active: false,
    functionIds: p.functionIds,
    locationIds: p.locationIds,
    ...key(),
  });
  const w = await capacityWorkspace(front, { date: f.day });
  expect(w.breaks).toHaveLength(1);
  expect(w.breaks[0].issues).toContain("Relief needs review");
  expect((await staffingWorkspace(front, { date: f.day })).capacity.breakIssueCount).toBe(1);
});
it("reassigns only reviewed tasks and preserves source fields, status and attributed work history", async () => {
  const t = await task(),
    before = await owner.workTask.findUniqueOrThrow({ where: { id: t.id } }),
    input = {
      kind: "HANDOFF",
      from: techId,
      to: "",
      visibility: "CLINICAL",
      tasks: [{ id: t.id, version: 1 }],
      reviewed: true,
      ...key(),
    };
  await saveCapacity(doctor, input);
  const after = await owner.workTask.findUniqueOrThrow({ where: { id: t.id } });
  expect(after).toMatchObject({
    status: before.status,
    title: before.title,
    note: before.note,
    patientId: before.patientId,
    encounterId: before.encounterId,
    dueOn: before.dueOn,
    assigneeId: null,
    version: 2,
  });
  expect(await saveCapacity(doctor, input)).toHaveProperty("id");
  expect(
    (
      await workWorkspace(doctor, { scope: "UNASSIGNED", state: "ACTIVE", patient: t.patientId })
    ).tasks.some((x) => x.id === t.id),
  ).toBe(true);
  expect((await owner.workTaskEvent.findMany({ where: { taskId: t.id } })).at(-1)?.kind).toBe(
    "REASSIGNED",
  );
  await saveCapacity(doctor, {
    kind: "HANDOFF",
    from: "",
    to: techId,
    visibility: "CLINICAL",
    tasks: [{ id: t.id, version: 2 }],
    reviewed: true,
    ...key(),
  });
  const summary = await owner.staffingEvent.findFirstOrThrow({
    where: { operationKey: input.operationKey },
  });
  expect(JSON.stringify(summary)).not.toContain(before.note);
  expect(JSON.stringify(summary)).not.toContain(t.patientId);
});
it("keeps clinical tasks private from nonclinical managers and restricts clinical recipients", async () => {
  const t = await task();
  const w = await capacityWorkspace(admin, { from: techId, visibility: "CLINICAL" });
  expect(w.visibility).toBe("OPERATIONS");
  expect(w.tasks.some((x) => x.id === t.id)).toBe(false);
  await expect(
    saveCapacity(admin, {
      kind: "HANDOFF",
      from: techId,
      to: "",
      visibility: "CLINICAL",
      tasks: [{ id: t.id, version: 1 }],
      reviewed: true,
      ...key(),
    }),
  ).rejects.toThrow("role");
  await expect(
    saveCapacity(doctor, {
      kind: "HANDOFF",
      from: techId,
      to: frontId,
      visibility: "CLINICAL",
      tasks: [{ id: t.id, version: 1 }],
      reviewed: true,
      ...key(),
    }),
  ).rejects.toThrow("permitted");
  const op = await task("OPERATIONS", front.userId);
  await saveCapacity(front, {
    kind: "HANDOFF",
    from: frontId,
    to: techId,
    visibility: "OPERATIONS",
    tasks: [{ id: op.id, version: 1 }],
    reviewed: true,
    ...key(),
  });
  expect((await owner.workTask.findUniqueOrThrow({ where: { id: op.id } })).assigneeId).toBe(
    tech.userId,
  );
});
it("rolls back a whole handoff if one selected task is stale and serializes competing recipients", async () => {
  const a = await task(),
    b = await task();
  await saveWorkTask(doctor, {
    ...b.input,
    taskId: b.id,
    version: 1,
    ...key(),
    task: { ...b.input.task, title: "Changed task" },
  });
  await expect(
    saveCapacity(doctor, {
      kind: "HANDOFF",
      from: techId,
      to: "",
      visibility: "CLINICAL",
      tasks: [
        { id: a.id, version: 1 },
        { id: b.id, version: 1 },
      ],
      reviewed: true,
      ...key(),
    }),
  ).rejects.toThrow("changed");
  expect((await owner.workTask.findUniqueOrThrow({ where: { id: a.id } })).version).toBe(1);
  const input = {
      kind: "HANDOFF",
      from: techId,
      to: "",
      visibility: "CLINICAL",
      tasks: [{ id: a.id, version: 1 }],
      reviewed: true,
      ...key(),
    },
    r = await Promise.allSettled([
      saveCapacity(doctor, input),
      saveCapacity(doctor, { ...input, ...key() }),
    ]);
  expect(r.filter((r) => r.status === "fulfilled")).toHaveLength(1);
});
it("preserves completed work, unassigned queues and task ownership through staffing changes", async () => {
  const t = await task();
  await saveWorkTask(doctor, {
    ...t.input,
    taskId: t.id,
    version: 1,
    ...key(),
    task: { ...t.input.task, status: "COMPLETED" },
  });
  await expect(
    saveCapacity(doctor, {
      kind: "HANDOFF",
      from: techId,
      to: "",
      visibility: "CLINICAL",
      tasks: [{ id: t.id, version: 2 }],
      reviewed: true,
      ...key(),
    }),
  ).rejects.toThrow("changed");
  const open = await task();
  const p = await owner.staffProfile.findUniqueOrThrow({ where: { id: techId } });
  await saveStaffing(doctor, {
    kind: "PROFILE",
    id: p.id,
    version: p.version,
    displayName: p.displayName,
    userId: p.userId,
    active: false,
    functionIds: p.functionIds,
    locationIds: p.locationIds,
    ...key(),
  });
  expect((await owner.workTask.findUniqueOrThrow({ where: { id: open.id } })).assigneeId).toBe(
    tech.userId,
  );
  await saveCapacity(doctor, {
    kind: "HANDOFF",
    from: techId,
    to: "",
    visibility: "CLINICAL",
    tasks: [{ id: open.id, version: 1 }],
    reviewed: true,
    ...key(),
  });
  await saveStaffing(doctor, {
    kind: "PROFILE",
    id: p.id,
    version: p.version + 1,
    displayName: p.displayName,
    userId: p.userId,
    active: true,
    functionIds: p.functionIds,
    locationIds: p.locationIds,
    ...key(),
  });
});
it("handles target DST configuration safely and rejects ambiguous break instants", async () => {
  const f = await fixture();
  await target(f, 1, { weekday: 6, startTime: "02:30", endTime: "04:00" });
  const w = await capacityWorkspace(front, { date: "2035-03-11" });
  expect(
    w.warnings.some((a) => a.targetId && a.actual === null && a.message.includes("nonexistent")),
  ).toBe(true);
  await expect(
    action(f.day, br(f, { start: "2035-11-04T01:30", end: "2035-11-04T03:00" })),
  ).rejects.toThrow();
});
it("isolates capacity tables, roles, tenants and portal writes and protects record history", async () => {
  const f = await fixture(),
    b = await action(f.day, br(f));
  for (const table of ["CoverageTeam", "CoverageBreak", "CoverageTarget"]) {
    expect(
      await inPractice(other.practiceId, (tx) =>
        tx.$queryRawUnsafe(`SELECT * FROM "${table}" WHERE "practiceId"='${doctor.practiceId}'`),
      ),
    ).toEqual([]);
    expect(
      await inPractice(doctor.practiceId, async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
        return tx.$queryRawUnsafe(`SELECT * FROM "${table}"`);
      }),
    ).toEqual([]);
  }
  await expect(capacityWorkspace(other, { date: f.day, history: b.id })).rejects.toThrow(
    "unavailable",
  );
  await expect(capacityWorkspace(front, { date: f.day, history: b.id })).rejects.toThrow(
    "unavailable",
  );
  await expect(
    owner.coverageBreak.update({ where: { id: b.id }, data: { cancelled: true } }),
  ).rejects.toThrow();
  await expect(owner.coverageBreak.delete({ where: { id: b.id } })).rejects.toThrow();
  await expect(
    owner.staffingEvent.updateMany({ where: { entityId: b.id }, data: { reason: "Rewrite" } }),
  ).rejects.toThrow();
  await expect(
    inPractice(doctor.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
      return tx.coverageTeam.create({
        data: { practiceId: doctor.practiceId, coverageId: f.source, actorName: "Portal" },
      });
    }),
  ).rejects.toThrow();
});
it("paginates complete warnings, targets, breaks, team shifts and handoff tasks independently", async () => {
  const day = date();
  for (let i = 0; i < 21; i++) {
    const duty = (
      await saveStaffing(doctor, {
        kind: "FUNCTION",
        name: "Paging " + randomUUID(),
        active: true,
        version: 0,
        ...key(),
      })
    ).id;
    await saveCapacity(doctor, {
      kind: "TARGET",
      functionId: duty,
      locationId,
      weekday: 0,
      startTime: "09:00",
      endTime: "17:00",
      minimum: 1,
      active: true,
      version: 0,
      ...key(),
    });
    const staff = await profile(duty),
      shift = await coverage(day, staff, duty);
    await action(day, {
      kind: "BREAK",
      coverageId: shift,
      reliefId: null,
      start: day + "T12:00",
      end: day + "T12:30",
      cancelled: false,
      uncoveredAcknowledged: true,
    });
  }
  for (let i = 0; i < 21; i++) await task("OPERATIONS", front.userId);
  const a = await capacityWorkspace(doctor, { date: day, from: frontId }),
    b = await capacityWorkspace(doctor, {
      date: day,
      from: frontId,
      warningPage: "2",
      targetPage: "2",
      breakPage: "2",
      coveragePage: "2",
      taskPage: "2",
    });
  expect(a.warnings).toHaveLength(20);
  expect(b.warnings.length).toBeGreaterThan(0);
  expect(a.breaks).toHaveLength(20);
  expect(b.breaks).toHaveLength(1);
  expect(a.coverage).toHaveLength(20);
  expect(b.coverage).toHaveLength(1);
  expect(a.tasks).toHaveLength(20);
  expect(b.tasks).toHaveLength(1);
  expect(a.targets).toHaveLength(20);
  expect(b.targets.length).toBeGreaterThan(0);
});

it("can cancel a retained break after its source shift is moved without rewriting original break details", async () => {
  const f = await fixture(),
    b = await action(f.day, br(f)),
    before = await owner.coverageBreak.findUniqueOrThrow({ where: { id: b.id } }),
    c = await owner.coverageAssignment.findUniqueOrThrow({ where: { id: f.source } });
  await saveStaffing(doctor, {
    kind: "COVERAGE",
    id: c.id,
    version: c.version,
    staffId: c.staffId,
    functionId: c.functionId,
    locationId: c.locationId,
    start: shiftDay(f.day, 3) + "T09:00",
    end: shiftDay(f.day, 3) + "T17:00",
    cancelled: false,
    ...key(),
  });
  await action(
    f.day,
    br(f, {
      id: b.id,
      version: 1,
      cancelled: true,
      reliefId: null,
      start: f.day + "T13:00",
      end: f.day + "T13:30",
    }),
  );
  const after = await owner.coverageBreak.findUniqueOrThrow({ where: { id: b.id } });
  expect(after.cancelled).toBe(true);
  expect(after.startsAt).toEqual(before.startsAt);
  expect(after.endsAt).toEqual(before.endsAt);
  expect(after.reliefId).toBe(before.reliefId);
});

it("coverage changes preserve patient appointments and their confirmation/status", async () => {
  const f = await fixture(),
    p = await patient(),
    a = await createAppointment(front, {
      patientId: p.id,
      providerId: doctor.userId,
      locationId,
      startsAt: f.day + "T16:00:00.000Z",
      duration: 30,
      reason: "Synthetic appointment",
      confirmed: true,
      notificationChannels: [],
    });
  const before = await owner.appointment.findUniqueOrThrow({ where: { id: a.id } });
  await target(f);
  await action(f.day, br(f));
  await action(f.day, { kind: "TEAM", coverageId: f.source, providerId: doctor.userId });
  expect(await owner.appointment.findUniqueOrThrow({ where: { id: a.id } })).toEqual(before);
});

it("keeps a break bound to its original person when a shift is reassigned", async () => {
  const f = await fixture(),
    b = await action(f.day, br(f)),
    newStaff = await profile(f.duty),
    c = await owner.coverageAssignment.findUniqueOrThrow({ where: { id: f.source } });
  await target(f);
  await saveStaffing(doctor, {
    kind: "COVERAGE",
    id: c.id,
    version: c.version,
    staffId: newStaff,
    functionId: c.functionId,
    locationId: c.locationId,
    start: f.day + "T09:00",
    end: f.day + "T17:00",
    cancelled: false,
    ...key(),
  });
  const w = await capacityWorkspace(front, { date: f.day });
  expect(w.breaks[0].sourceStaffId).toBe(f.staff);
  expect(w.breaks[0].issues.join()).toContain("changed person");
  expect(w.warnings.filter((a) => a.functionId === f.duty)).toHaveLength(0);
  await expect(action(f.day, br(f, { id: b.id, version: 1 }))).rejects.toThrow("changed person");
  await expect(
    owner.coverageBreak.update({
      where: { id: b.id },
      data: { sourceStaffId: newStaff, version: 2 },
    }),
  ).rejects.toThrow();
  await action(f.day, br(f, { id: b.id, version: 1, cancelled: true }));
  expect((await owner.coverageBreak.findUniqueOrThrow({ where: { id: b.id } })).sourceStaffId).toBe(
    f.staff,
  );
});

it("flags relief identity changes and requires explicit review before accepting a new relief person", async () => {
  const f = await fixture(),
    b = await action(f.day, br(f)),
    newStaff = await profile(f.duty),
    c = await owner.coverageAssignment.findUniqueOrThrow({ where: { id: f.replacement } });
  await saveStaffing(doctor, {
    kind: "COVERAGE",
    id: c.id,
    version: c.version,
    staffId: newStaff,
    functionId: c.functionId,
    locationId: c.locationId,
    start: f.day + "T09:00",
    end: f.day + "T17:00",
    cancelled: false,
    ...key(),
  });
  const w = await capacityWorkspace(front, { date: f.day });
  expect(w.breaks[0].reliefStaffId).toBe(f.relief);
  expect(w.breaks[0].issues).toContain("Relief needs review");
  await action(f.day, br(f, { id: b.id, version: 1 }));
  const updated = await capacityWorkspace(front, { date: f.day });
  expect(updated.breaks[0].reliefStaffId).toBe(newStaff);
  expect(updated.breaks[0].issues).toEqual([]);
});
