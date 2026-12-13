import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { saveStaffing, staffingWorkspace } from "../src/lib/staffing/service";
import { savePlanning, planningWorkspace } from "../src/lib/staffing/planning-service";
import type { PlannedShift } from "../src/lib/staffing/planning-contract";
import { shiftDay, period } from "../src/lib/scheduling/calendar";
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const admin: Context = {
  userId: "planning-admin-" + suffix,
  name: "Synthetic Manager",
  email: suffix + "@example.test",
  practiceId: "planning-" + suffix,
  practiceName: "Synthetic",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["ADMIN"],
};
const tech: Context = { ...admin, userId: "planning-tech-" + suffix, roles: ["TECHNICIAN"] },
  front: Context = { ...admin, userId: "planning-front-" + suffix, roles: ["FRONT_DESK"] },
  other = { ...admin, practiceId: "planning-other-" + suffix };
const key = () => ({ operationKey: randomUUID(), reason: "Synthetic reviewed planning change" });
let locationId: string,
  secondLocation: string,
  duty: string,
  techId: string,
  frontId: string,
  counter = 0;
const week = () => shiftDay("2040-01-02", counter++ * 7);
const shift = (weekOn: string, staffId = techId, patch = {}) => ({
  key: randomUUID(),
  staffId,
  functionId: duty,
  locationId,
  start: weekOn + "T09:00",
  end: weekOn + "T17:00",
  ...patch,
});
const draft = (weekOn: string, shifts: PlannedShift[], version = 0) =>
  savePlanning(admin, { kind: "DRAFT", weekOn, shifts, version, ...key() });
async function publish(weekOn: string, extra = {}) {
  const w = await planningWorkspace(admin, { week: weekOn });
  return savePlanning(admin, {
    kind: "PUBLISH",
    weekOn,
    version: w.roster!.version,
    sourceFingerprint: w.review!.fingerprint,
    reviewed: true,
    warningsAcknowledged: true,
    ...key(),
    ...extra,
  });
}
const request = (start: string, staffId = techId, ctx = tech) =>
  savePlanning(ctx, {
    kind: "LEAVE_REQUEST",
    staffId,
    start: start + "T09:00",
    end: start + "T17:00",
    note: "Private scheduling request " + randomUUID(),
    version: 0,
    ...key(),
  });
async function decide(id: string, decision = "APPROVED", ctx = admin, extra = {}) {
  const w = await planningWorkspace(ctx),
    l = w.leave.find((l) => l.id === id)!;
  return savePlanning(ctx, {
    kind: "LEAVE_DECISION",
    id,
    version: l.version,
    sourceFingerprint: l.review.fingerprint,
    decision,
    reviewed: true,
    conflictsAcknowledged: true,
    ...key(),
    ...extra,
  });
}
beforeAll(async () => {
  for (const practiceId of [admin.practiceId, other.practiceId])
    await owner.practice.create({
      data: { id: practiceId, name: "Synthetic planning", address: "Synthetic" },
    });
  for (const ctx of [admin, tech, front]) {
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
    data: { practiceId: other.practiceId, userId: admin.userId, roles: admin.roles },
  });
  locationId = (
    await owner.location.create({
      data: { practiceId: admin.practiceId, name: "Main", address: "Synthetic" },
    })
  ).id;
  secondLocation = (
    await owner.location.create({
      data: { practiceId: admin.practiceId, name: "Second", address: "Synthetic" },
    })
  ).id;
  duty = (
    await saveStaffing(admin, {
      kind: "FUNCTION",
      name: "Pretesting",
      active: true,
      version: 0,
      ...key(),
    })
  ).id;
  for (const ctx of [tech, front]) {
    const p = await saveStaffing(admin, {
      kind: "PROFILE",
      displayName: ctx.userId,
      userId: ctx.userId,
      active: true,
      functionIds: [duty],
      locationIds: [locationId, secondLocation],
      version: 0,
      ...key(),
    });
    if (ctx === tech) techId = p.id;
    else frontId = p.id;
  }
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
it("saves drafts without changing coverage and publishes explicit immutable revisions visible to staff", async () => {
  const day = week(),
    s = shift(day);
  await draft(day, [s]);
  expect((await staffingWorkspace(tech, { date: day })).roster).toHaveLength(0);
  const staffDraft = await planningWorkspace(tech, { week: day });
  expect(staffDraft.draft).toEqual([]);
  expect(staffDraft.review).toBeNull();
  expect(staffDraft.published).toBeNull();
  await publish(day);
  const w = await planningWorkspace(tech, { week: day });
  expect(w.published?.revision).toBe(1);
  expect(w.published?.timezone).toBe(admin.timezone);
  expect(w.published?.shifts[0].staffName).toBe(tech.userId);
  const a = (await staffingWorkspace(tech, { date: day })).roster[0];
  expect(a.rosterId).toBeTruthy();
  await expect(
    saveStaffing(admin, {
      kind: "COVERAGE",
      id: a.id,
      version: a.version,
      staffId: techId,
      functionId: duty,
      locationId,
      start: s.start,
      end: s.end,
      cancelled: true,
      ...key(),
    }),
  ).rejects.toThrow("weekly roster");
  await expect(
    owner.rosterPublication.updateMany({
      where: { rosterId: a.rosterId! },
      data: { actorName: "Rewrite" },
    }),
  ).rejects.toThrow();
});
it("templates are versioned, attributed and do not rewrite saved or published shifts", async () => {
  const day = week(),
    s = shift(day),
    input = {
      kind: "TEMPLATE",
      name: "Synthetic weekday " + randomUUID(),
      functionId: duty,
      locationId,
      weekdays: [0, 1, 2, 3, 4],
      startTime: "09:00",
      endTime: "17:00",
      active: true,
      version: 0,
      ...key(),
    };
  const t = await savePlanning(admin, input);
  await draft(day, [s]);
  await publish(day);
  await savePlanning(admin, { ...input, id: t.id, version: 1, startTime: "10:00", ...key() });
  const w = await planningWorkspace(admin, { week: day });
  expect(w.draft[0].start).toBe(s.start);
  expect(w.published?.shifts[0].start).toBe(s.start);
  await expect(savePlanning(admin, { ...input, id: t.id, version: 1, ...key() })).rejects.toThrow(
    "changed",
  );
  await expect(savePlanning(tech, input)).rejects.toThrow("role");
});
it("deduplicates draft/publication retries and rejects changed request keys", async () => {
  const day = week(),
    input = { kind: "DRAFT", weekOn: day, shifts: [shift(day)], version: 0, ...key() },
    a = await savePlanning(admin, input);
  expect(await savePlanning(admin, input)).toEqual(a);
  await expect(savePlanning(admin, { ...input, shifts: [] })).rejects.toThrow("request key");
  const w = await planningWorkspace(admin, { week: day }),
    p = {
      kind: "PUBLISH",
      weekOn: day,
      version: w.roster!.version,
      sourceFingerprint: w.review!.fingerprint,
      reviewed: true,
      warningsAcknowledged: true,
      ...key(),
    };
  const r = await savePlanning(admin, p);
  expect(await savePlanning(admin, p)).toEqual(r);
  expect(await owner.rosterPublication.count({ where: { rosterId: a.id } })).toBe(1);
});
it("serializes competing draft writes and rejects stale publication source after availability changes", async () => {
  const day = week(),
    s = shift(day);
  await draft(day, [s]);
  const r = await Promise.allSettled([draft(day, [s], 1), draft(day, [], 1)]);
  expect(r.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const w = await planningWorkspace(admin, { week: day });
  await savePlanning(tech, {
    kind: "AVAILABILITY",
    staffId: techId,
    start: day + "T08:00",
    end: day + "T18:00",
    availability: "UNAVAILABLE",
    cancelled: false,
    version: 0,
    ...key(),
  });
  await expect(
    savePlanning(admin, {
      kind: "PUBLISH",
      weekOn: day,
      version: w.roster!.version,
      sourceFingerprint: w.review!.fingerprint,
      reviewed: true,
      warningsAcknowledged: true,
      ...key(),
    }),
  ).rejects.toThrow("changed");
});
it("keeps conflicting drafts editable and blocks overlaps within the roster and across locations", async () => {
  const day = week();
  await draft(day, [shift(day), shift(day, techId, { locationId: secondLocation })]);
  expect((await planningWorkspace(admin, { week: day })).review?.blockers.join()).toContain(
    "overlapping draft",
  );
  await expect(publish(day)).rejects.toThrow("conflicts");
  const next = week(),
    s = shift(next);
  await saveStaffing(admin, {
    kind: "COVERAGE",
    staffId: techId,
    functionId: duty,
    locationId,
    start: s.start,
    end: s.end,
    version: 0,
    cancelled: false,
    ...key(),
  });
  await draft(next, [shift(next, techId, { locationId: secondLocation })]);
  await expect(publish(next)).rejects.toThrow("existing coverage");
});
it("publishes replacements atomically while retaining old revisions and cancelled shift history", async () => {
  const day = week(),
    s = shift(day),
    a = await draft(day, [s]);
  await publish(day);
  const old = (await staffingWorkspace(admin, { date: day })).roster[0];
  await draft(day, [{ ...s, start: day + "T10:00", end: day + "T18:00" }], 2);
  expect((await staffingWorkspace(admin, { date: day })).roster[0].startsAt).toBe(old.startsAt);
  await publish(day);
  const changed = (await staffingWorkspace(admin, { date: day })).roster[0];
  expect(changed.id).toBe(old.id);
  expect(changed.version).toBe(2);
  expect(
    (await planningWorkspace(tech, { week: day, revision: "1" })).published?.shifts[0].start,
  ).toBe(s.start);
  await draft(day, [], 4);
  await publish(day);
  expect((await staffingWorkspace(admin, { date: day })).roster).toHaveLength(0);
  expect((await owner.coverageAssignment.findUnique({ where: { id: old.id } }))?.cancelled).toBe(
    true,
  );
  expect(await owner.rosterPublication.count({ where: { rosterId: a.id } })).toBe(3);
});
it("requires acknowledgment for pending leave and explicit coverage review before approval", async () => {
  const day = week();
  await draft(day, [shift(day)]);
  const l = await request(day);
  await expect(publish(day, { warningsAcknowledged: false })).rejects.toThrow("pending leave");
  await publish(day);
  await expect(decide(l.id, "APPROVED", admin, { conflictsAcknowledged: false })).rejects.toThrow(
    "affected coverage",
  );
  await decide(l.id);
  const w = await staffingWorkspace(tech, { date: day });
  expect(w.roster).toHaveLength(1);
  expect(w.roster[0].needsReview).toBe(true);
  expect(w.unassigned).toContain("Pretesting");
  await expect(publish(day)).rejects.toThrow("approved leave");
  await decide(l.id, "CANCELLED");
  expect((await staffingWorkspace(tech, { date: day })).roster[0].needsReview).toBe(false);
});
it("rejects approval based on stale affected coverage and serializes publish/approval races", async () => {
  const day = week();
  await draft(day, [shift(day)]);
  const l = await request(day),
    w = await planningWorkspace(admin),
    row = w.leave.find((r) => r.id === l.id)!;
  await publish(day);
  await expect(
    savePlanning(admin, {
      kind: "LEAVE_DECISION",
      id: l.id,
      version: row.version,
      sourceFingerprint: row.review.fingerprint,
      decision: "APPROVED",
      reviewed: true,
      conflictsAcknowledged: true,
      ...key(),
    }),
  ).rejects.toThrow("changed");
  await decide(l.id);
  expect((await staffingWorkspace(admin, { date: day })).roster[0].needsReview).toBe(true);
  const next = week();
  await draft(next, [shift(next)]);
  const req = await request(next);
  const results = await Promise.allSettled([publish(next), decide(req.id)]);
  expect(results.some((r) => r.status === "fulfilled")).toBe(true);
  const cov = (await staffingWorkspace(admin, { date: next })).roster;
  if (cov.length) {
    const status = (await owner.staffLeave.findUniqueOrThrow({ where: { id: req.id } })).status;
    if (status === "APPROVED") expect(cov[0].needsReview).toBe(true);
    else {
      expect(status).toBe("REQUESTED");
      expect(cov[0].pendingLeave).toBe(true);
    }
  }
});
it("limits employee mutations and leave details to their own profile while managers see requests", async () => {
  const day = week(),
    l = await request(day);
  const manager = await planningWorkspace(admin),
    employee = await planningWorkspace(front, { staff: techId });
  expect(manager.leave.some((r) => r.id === l.id)).toBe(true);
  expect(employee.leave.some((r) => r.id === l.id)).toBe(false);
  await expect(planningWorkspace(front, { history: l.id })).rejects.toThrow("own");
  await expect(
    savePlanning(front, {
      kind: "AVAILABILITY",
      staffId: techId,
      start: day + "T09:00",
      end: day + "T17:00",
      availability: "UNAVAILABLE",
      cancelled: false,
      version: 0,
      ...key(),
    }),
  ).rejects.toThrow("own");
  await expect(decide(l.id, "APPROVED", tech)).rejects.toThrow("manager");
  await decide(l.id, "WITHDRAWN", tech);
  await expect(decide(l.id, "APPROVED")).rejects.toThrow("current status");
  expect(JSON.stringify(await planningWorkspace(front))).not.toContain(
    (await owner.staffLeave.findUniqueOrThrow({ where: { id: l.id } })).requestNote,
  );
});
it("preserves requested versus rejected/approved states and immutable request evidence", async () => {
  const day = week(),
    l = await request(day);
  await decide(l.id, "REJECTED");
  expect((await owner.staffLeave.findUniqueOrThrow({ where: { id: l.id } })).status).toBe(
    "REJECTED",
  );
  await expect(decide(l.id, "WITHDRAWN", tech)).rejects.toThrow("current status");
  await expect(
    owner.staffLeave.update({
      where: { id: l.id },
      data: { requestNote: "Overwritten", version: 3 },
    }),
  ).rejects.toThrow();
});
it("unavailability flags existing coverage and blocks new manual or published shifts without moving appointments", async () => {
  const day = week(),
    s = shift(day);
  await draft(day, [s]);
  await publish(day);
  const a = await savePlanning(tech, {
    kind: "AVAILABILITY",
    staffId: techId,
    start: day + "T08:00",
    end: day + "T18:00",
    availability: "UNAVAILABLE",
    cancelled: false,
    version: 0,
    ...key(),
  });
  expect((await staffingWorkspace(admin, { date: day })).roster[0].needsReview).toBe(true);
  await expect(publish(day)).rejects.toThrow("unavailability");
  await expect(
    saveStaffing(admin, {
      kind: "COVERAGE",
      staffId: techId,
      functionId: duty,
      locationId: secondLocation,
      start: s.start,
      end: s.end,
      version: 0,
      cancelled: false,
      ...key(),
    }),
  ).rejects.toThrow("unavailability");
  await savePlanning(tech, {
    kind: "AVAILABILITY",
    id: a.id,
    staffId: techId,
    start: day + "T08:00",
    end: day + "T18:00",
    availability: "UNAVAILABLE",
    cancelled: true,
    version: 1,
    ...key(),
  });
  expect((await staffingWorkspace(admin, { date: day })).roster[0].needsReview).toBe(false);
});
it("validates week identities, shift keys, duration, DST and scoped references", async () => {
  const day = week();
  await expect(draft(shiftDay(day, 1), [])).rejects.toThrow("Monday");
  await expect(
    draft(day, [shift(day, techId, { staffId: "other-practice-staff" })]),
  ).rejects.toThrow("practice");
  const a = shift(day);
  await expect(draft(day, [a, a])).rejects.toThrow("unique");
  await expect(draft(day, [{ ...a, end: shiftDay(day, 2) + "T17:00" }])).rejects.toThrow(
    "within 1",
  );
  const spring = period("2035-03-11", "week").start,
    fall = period("2035-11-04", "week").start;
  await expect(
    draft(spring, [
      shift("2035-03-11", techId, { start: "2035-03-11T02:30", end: "2035-03-11T04:00" }),
    ]),
  ).rejects.toThrow();
  await expect(
    draft(fall, [
      shift("2035-11-04", techId, { start: "2035-11-04T01:30", end: "2035-11-04T04:00" }),
    ]),
  ).rejects.toThrow();
});
it("isolates planning tables by practice and portal and protects versions and roster links", async () => {
  const tables = [
    "ShiftTemplate",
    "StaffRoster",
    "RosterPublication",
    "StaffAvailability",
    "StaffLeave",
  ];
  for (const table of tables) {
    expect(
      await inPractice(other.practiceId, (tx) =>
        tx.$queryRawUnsafe(`SELECT * FROM "${table}" WHERE "practiceId"='${admin.practiceId}'`),
      ),
    ).toEqual([]);
    expect(
      await inPractice(admin.practiceId, async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
        return tx.$queryRawUnsafe(`SELECT * FROM "${table}"`);
      }),
    ).toEqual([]);
  }
  const day = week(),
    r = await draft(day, [shift(day)]);
  await publish(day);
  await expect(
    owner.staffRoster.update({ where: { id: r.id }, data: { draft: [] } }),
  ).rejects.toThrow();
  await expect(owner.staffRoster.delete({ where: { id: r.id } })).rejects.toThrow();
  const a = await owner.coverageAssignment.findFirstOrThrow({ where: { rosterId: r.id } });
  await expect(
    owner.coverageAssignment.update({
      where: { id: a.id },
      data: { rosterId: null, shiftKey: null, version: a.version + 1 },
    }),
  ).rejects.toThrow();
  await expect(planningWorkspace(other, { week: day, revision: "1" })).rejects.toThrow(
    "unavailable",
  );
  await expect(
    inPractice(admin.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
      return tx.staffRoster.create({
        data: { practiceId: admin.practiceId, weekOn: week(), draft: [], actorName: "Portal" },
      });
    }),
  ).rejects.toThrow();
});
it("paginates leave, availability, publication and private history independently", async () => {
  const day = week();
  for (let i = 0; i < 21; i++) {
    await request(day);
    await savePlanning(tech, {
      kind: "AVAILABILITY",
      staffId: techId,
      start: day + "T18:00",
      end: day + "T19:00",
      availability: "AVAILABLE",
      cancelled: false,
      version: 0,
      ...key(),
    });
  }
  await draft(day, []);
  for (let i = 0; i < 21; i++) await publish(day);
  const one = await planningWorkspace(tech, { week: day }),
    two = await planningWorkspace(tech, {
      week: day,
      leavePage: "2",
      availabilityPage: "2",
      publicationPage: "2",
    });
  expect(one.leave).toHaveLength(20);
  expect(two.leave.length).toBeGreaterThan(0);
  expect(one.availability).toHaveLength(20);
  expect(two.availability).toHaveLength(1);
  expect(one.publications).toHaveLength(20);
  expect(two.publications).toHaveLength(1);
  expect(one.leave.some((a) => two.leave.some((b) => b.id === a.id))).toBe(false);
  const roster = (await planningWorkspace(admin, { week: day })).roster!;
  const history = await planningWorkspace(admin, {
    week: day,
    history: roster.id,
    historyPage: "2",
  });
  expect(history.historyCount).toBe(22);
  expect(history.history).toHaveLength(2);
});
it("rejects revoked practice membership before planner reads or writes", async () => {
  await owner.membership.update({
    where: { userId_practiceId: { userId: tech.userId, practiceId: tech.practiceId } },
    data: { active: false },
  });
  await expect(planningWorkspace(tech)).rejects.toThrow("access changed");
  await expect(request(week())).rejects.toThrow("access changed");
  await owner.membership.update({
    where: { userId_practiceId: { userId: tech.userId, practiceId: tech.practiceId } },
    data: { active: true },
  });
});

it("invalidates publication review when the practice timezone changes", async () => {
  const day = week();
  await draft(day, [shift(day)]);
  const w = await planningWorkspace(admin, { week: day });
  await expect(
    savePlanning(
      { ...admin, timezone: "America/Los_Angeles" },
      {
        kind: "PUBLISH",
        weekOn: day,
        version: w.roster!.version,
        sourceFingerprint: w.review!.fingerprint,
        reviewed: true,
        warningsAcknowledged: true,
        ...key(),
      },
    ),
  ).rejects.toThrow("changed");
  await publish(day);
  const historical = await planningWorkspace(
    { ...admin, timezone: "America/Los_Angeles" },
    { week: day },
  );
  expect(historical.published?.timezone).toBe(admin.timezone);
  expect(historical.published?.shifts[0].start).toBe(day + "T09:00");
});
