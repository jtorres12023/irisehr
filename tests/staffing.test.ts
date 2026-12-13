import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { saveStaffing, staffingWorkspace } from "../src/lib/staffing/service";
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const manager: Context = {
  userId: "staff-admin-" + suffix,
  name: "Synthetic manager",
  email: suffix + "@example.test",
  practiceId: "staff-" + suffix,
  practiceName: "Synthetic",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["ADMIN"],
};
const tech: Context = { ...manager, userId: "staff-tech-" + suffix, roles: ["TECHNICIAN"] };
const other: Context = { ...manager, practiceId: "staff-other-" + suffix };
let locationId: string, secondLocation: string, fn: string;
const key = () => ({ operationKey: randomUUID(), reason: "Synthetic reviewed staffing change" });
const profileInput = (extra = {}) => ({
  kind: "PROFILE",
  version: 0,
  displayName: "Synthetic worker " + randomUUID(),
  userId: null,
  active: true,
  functionIds: [fn],
  locationIds: [locationId, secondLocation],
  ...key(),
  ...extra,
});
const coverage = (staffId: string, extra = {}) => ({
  kind: "COVERAGE",
  version: 0,
  staffId,
  functionId: fn,
  locationId,
  start: "2035-01-01T09:00",
  end: "2035-01-01T17:00",
  cancelled: false,
  ...key(),
  ...extra,
});
async function staff(extra = {}) {
  return (await saveStaffing(manager, profileInput(extra))).id;
}
beforeAll(async () => {
  for (const practiceId of [manager.practiceId, other.practiceId])
    await owner.practice.create({
      data: { id: practiceId, name: "Synthetic staffing", address: "Synthetic" },
    });
  for (const c of [manager, tech]) {
    await owner.user.create({
      data: {
        id: c.userId,
        name: c.name,
        email: c.userId + "@example.test",
        passwordHash: "unused",
      },
    });
    await owner.membership.create({
      data: { practiceId: c.practiceId, userId: c.userId, roles: c.roles },
    });
  }
  await owner.membership.create({
    data: { practiceId: other.practiceId, userId: manager.userId, roles: manager.roles },
  });
  locationId = (
    await owner.location.create({
      data: { practiceId: manager.practiceId, name: "Main", address: "Synthetic" },
    })
  ).id;
  secondLocation = (
    await owner.location.create({
      data: { practiceId: manager.practiceId, name: "Second", address: "Synthetic" },
    })
  ).id;
  fn = (
    await saveStaffing(manager, {
      kind: "FUNCTION",
      name: "Synthetic pretesting",
      active: true,
      version: 0,
      ...key(),
    })
  ).id;
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
it("links optional staff identity without changing login permissions and exposes own coverage", async () => {
  const before = await owner.membership.findUnique({
    where: { userId_practiceId: { userId: tech.userId, practiceId: tech.practiceId } },
  });
  const id = await staff({ userId: tech.userId });
  await saveStaffing(manager, coverage(id));
  const w = await staffingWorkspace(tech, { date: "2035-01-01", scope: "MINE" });
  expect(w.manager).toBe(false);
  expect(w.roster.every((a) => a.staffId === id)).toBe(true);
  expect(w.roster).toHaveLength(1);
  expect(w.profiles.find((s) => s.id === id)?.self).toBe(true);
  expect(w.profiles.find((s) => s.id === id)).not.toHaveProperty("userId");
  expect(w.accounts).toEqual([]);
  expect(w.events).toEqual([]);
  expect(
    (
      await owner.membership.findUnique({
        where: { userId_practiceId: { userId: tech.userId, practiceId: tech.practiceId } },
      })
    )?.roles,
  ).toEqual(before?.roles);
  await expect(saveStaffing(tech, profileInput())).rejects.toThrow("role");
});
it("deduplicates exact retries, rejects conflicting keys and stale profile edits", async () => {
  const d = profileInput(),
    a = await saveStaffing(manager, d);
  expect(await saveStaffing(manager, d)).toEqual(a);
  await expect(saveStaffing(manager, { ...d, displayName: "Changed" })).rejects.toThrow(
    "request key",
  );
  const edit = { ...d, id: a.id, version: 1, ...key(), displayName: "Reviewed update" };
  await saveStaffing(manager, edit);
  await expect(saveStaffing(manager, { ...edit, ...key() })).rejects.toThrow("changed");
  const event = await owner.staffingEvent.findFirst({
    where: { entityId: a.id },
    orderBy: { createdAt: "desc" },
  });
  expect(event?.actorName).toBe(manager.name);
});
it("serializes competing profile updates and competing overlapping coverage", async () => {
  const d = profileInput(),
    s = await saveStaffing(manager, d);
  const r = await Promise.allSettled([
    saveStaffing(manager, { ...d, id: s.id, version: 1, ...key(), displayName: "One" }),
    saveStaffing(manager, { ...d, id: s.id, version: 1, ...key(), displayName: "Two" }),
  ]);
  expect(r.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const results = await Promise.allSettled([
    saveStaffing(manager, coverage(s.id)),
    saveStaffing(manager, coverage(s.id, { locationId: secondLocation })),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
});
it("rejects overlap across locations but permits adjacent duty blocks and preserves cancellation history", async () => {
  const id = await staff(),
    d = coverage(id),
    a = await saveStaffing(manager, d);
  await expect(
    saveStaffing(
      manager,
      coverage(id, {
        locationId: secondLocation,
        start: "2035-01-01T16:00",
        end: "2035-01-01T18:00",
      }),
    ),
  ).rejects.toThrow("overlapping");
  await saveStaffing(manager, coverage(id, { start: "2035-01-01T17:00", end: "2035-01-01T18:00" }));
  await saveStaffing(manager, { ...d, id: a.id, version: 1, cancelled: true, ...key() });
  expect(
    (await staffingWorkspace(manager, { date: "2035-01-01", history: a.id })).events,
  ).toHaveLength(2);
  await saveStaffing(manager, coverage(id));
});
it("validates local time, duration, nonexistent and ambiguous DST times", async () => {
  const id = await staff();
  for (const extra of [
    { end: "2035-01-01T08:00" },
    { end: "2035-01-03T17:00" },
    { start: "2035-03-11T02:30", end: "2035-03-11T04:00" },
    { start: "2035-11-04T01:30", end: "2035-11-04T04:00" },
  ])
    await expect(saveStaffing(manager, coverage(id, extra))).rejects.toThrow();
  await expect(staffingWorkspace(manager, { date: "2035-02-30" })).rejects.toThrow();
});
it("validates practice, linked accounts, staff eligibility and function uniqueness", async () => {
  const alien = (
    await owner.location.create({
      data: { practiceId: other.practiceId, name: "Other", address: "Synthetic" },
    })
  ).id;
  await expect(staff({ locationIds: [alien] })).rejects.toThrow("practice");
  await expect(staff({ userId: "missing" })).rejects.toThrow("active account");
  await expect(staff({ userId: tech.userId })).rejects.toThrow("already has");
  const id = await staff({ functionIds: [] });
  await expect(saveStaffing(manager, coverage(id))).rejects.toThrow("eligible");
  await expect(
    saveStaffing(manager, {
      kind: "FUNCTION",
      name: "SYNTHETIC PRETESTING",
      active: true,
      version: 0,
      ...key(),
    }),
  ).rejects.toThrow("already exists");
  await expect(saveStaffing(other, coverage(id, { locationId: alien }))).rejects.toThrow(
    "eligible",
  );
  await expect(staffingWorkspace(other, { staff: id })).rejects.toThrow("unavailable");
});
it("marks existing coverage for review after employment changes without revoking access or deleting assignments", async () => {
  const d = profileInput(),
    p = await saveStaffing(manager, d),
    a = await saveStaffing(manager, coverage(p.id));
  await saveStaffing(manager, { ...d, id: p.id, version: 1, active: false, ...key() });
  const w = await staffingWorkspace(manager, { date: "2035-01-01", inactive: "yes" });
  expect(w.roster.find((r) => r.id === a.id)?.needsReview).toBe(true);
  await expect(
    saveStaffing(manager, coverage(p.id, { start: "2035-01-02T09:00", end: "2035-01-02T17:00" })),
  ).rejects.toThrow("eligible");
  // Cancellation remains possible after staff become ineligible.
  await saveStaffing(manager, { ...coverage(p.id), id: a.id, version: 1, cancelled: true });
});
it("marks revoked linked accounts for review and rejects stale access contexts", async () => {
  await owner.membership.update({
    where: { userId_practiceId: { userId: tech.userId, practiceId: tech.practiceId } },
    data: { active: false },
  });
  await expect(staffingWorkspace(tech)).rejects.toThrow("access changed");
  const w = await staffingWorkspace(manager, { date: "2035-01-01" });
  expect(w.profiles.find((s) => s.self === false && s.userId === tech.userId)?.eligible).toBe(
    false,
  );
  const existing = await owner.staffProfile.findUniqueOrThrow({
    where: { practiceId_userId: { practiceId: manager.practiceId, userId: tech.userId } },
  });
  await saveStaffing(
    manager,
    profileInput({
      id: existing.id,
      version: existing.version,
      userId: tech.userId,
      displayName: existing.displayName,
      active: false,
    }),
  );
  await saveStaffing(
    manager,
    profileInput({
      id: existing.id,
      version: existing.version + 1,
      userId: tech.userId,
      displayName: existing.displayName,
      active: true,
    }),
  );
  await owner.membership.update({
    where: { userId_practiceId: { userId: tech.userId, practiceId: tech.practiceId } },
    data: { active: true },
  });
});
it("preserves immutable staff account links, event snapshots and versioned records", async () => {
  const d = profileInput(),
    p = await saveStaffing(manager, d);
  await expect(
    saveStaffing(manager, { ...d, id: p.id, version: 1, userId: manager.userId, ...key() }),
  ).rejects.toThrow("cannot be changed");
  await expect(
    owner.staffProfile.update({ where: { id: p.id }, data: { displayName: "Bypass version" } }),
  ).rejects.toThrow();
  await expect(
    owner.staffingEvent.updateMany({ where: { entityId: p.id }, data: { reason: "Rewritten" } }),
  ).rejects.toThrow();
  await expect(owner.staffProfile.delete({ where: { id: p.id } })).rejects.toThrow();
});
it("isolates tenant and portal database reads and denies portal writes", async () => {
  expect(
    await inPractice(other.practiceId, (tx) =>
      tx.staffProfile.count({ where: { practiceId: manager.practiceId } }),
    ),
  ).toBe(0);
  for (const table of ["StaffProfile", "StaffFunction", "CoverageAssignment", "StaffingEvent"]) {
    const rows = await inPractice(manager.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
      return tx.$queryRawUnsafe<unknown[]>(`SELECT * FROM "${table}"`);
    });
    expect(rows).toEqual([]);
  }
  await expect(
    inPractice(manager.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
      return tx.staffFunction.create({
        data: { practiceId: manager.practiceId, name: "Portal function", actorName: "Portal" },
      });
    }),
  ).rejects.toThrow();
});
it("paginates profile change history independently and retains all before/after evidence", async () => {
  const d = profileInput(),
    p = await saveStaffing(manager, d);
  for (let v = 1; v <= 21; v++)
    await saveStaffing(manager, {
      ...d,
      id: p.id,
      version: v,
      displayName: "Version " + v,
      ...key(),
    });
  const first = await staffingWorkspace(manager, { staff: p.id }),
    second = await staffingWorkspace(manager, { staff: p.id, historyPage: "2" });
  expect(first.eventCount).toBe(22);
  expect(first.events).toHaveLength(20);
  expect(second.events).toHaveLength(2);
  expect(second.events.some((e) => first.events.some((a) => a.id === e.id))).toBe(false);
  expect(await staffingWorkspace(tech, { history: p.id })).toMatchObject({
    eventCount: 0,
    events: [],
  });
});
it("paginates daily coverage and directory independently without hiding uncovered duties on later pages", async () => {
  const duty = (
    await saveStaffing(manager, {
      kind: "FUNCTION",
      name: "Later page duty",
      active: true,
      version: 0,
      ...key(),
    })
  ).id;
  for (let i = 0; i < 21; i++) {
    const id = await staff({
      displayName: "Pagination worker " + String(i).padStart(2, "0"),
      functionIds: [duty],
    });
    await saveStaffing(
      manager,
      coverage(id, { functionId: duty, start: "2036-01-01T09:00", end: "2036-01-01T17:00" }),
    );
  }
  const first = await staffingWorkspace(manager, { date: "2036-01-01", q: "Pagination worker" }),
    second = await staffingWorkspace(manager, {
      date: "2036-01-01",
      q: "Pagination worker",
      page: "2",
      rosterPage: "2",
    });
  expect(first.directoryCount).toBe(21);
  expect(first.directoryIds).toHaveLength(20);
  expect(second.directoryIds).toHaveLength(1);
  expect(first.rosterCount).toBe(21);
  expect(second.roster).toHaveLength(1);
  expect(first.unassigned).not.toContain("Later page duty");
  expect(second.directoryIds.some((id) => first.directoryIds.includes(id))).toBe(false);
});
it("retains overnight assignments on both clinic dates and flags retired duties", async () => {
  const duty = (
    await saveStaffing(manager, {
      kind: "FUNCTION",
      name: "Overnight duty",
      active: true,
      version: 0,
      ...key(),
    })
  ).id;
  const id = await staff({ functionIds: [duty] }),
    a = await saveStaffing(
      manager,
      coverage(id, { functionId: duty, start: "2037-01-01T22:00", end: "2037-01-02T02:00" }),
    );
  for (const date of ["2037-01-01", "2037-01-02"])
    expect((await staffingWorkspace(manager, { date })).roster.some((r) => r.id === a.id)).toBe(
      true,
    );
  await saveStaffing(manager, {
    kind: "FUNCTION",
    id: duty,
    version: 1,
    name: "Overnight duty",
    active: false,
    ...key(),
  });
  expect(
    (await staffingWorkspace(manager, { date: "2037-01-01" })).roster.find((r) => r.id === a.id)
      ?.needsReview,
  ).toBe(true);
  await expect(
    saveStaffing(
      manager,
      coverage(id, { functionId: duty, start: "2037-01-03T09:00", end: "2037-01-03T17:00" }),
    ),
  ).rejects.toThrow("active job function");
});
