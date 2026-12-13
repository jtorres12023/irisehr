import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { can } from "../src/lib/auth";
import { payInterval } from "../src/lib/time-clock/pay-contract";
import {
  adoptPayCategories,
  savePayCategory,
  saveHoliday,
  requestPayEntry,
  decidePayEntry,
} from "../src/lib/time-clock/pay-service";
import { payTimeWorkspace } from "../src/lib/time-clock/pay-workspace";
import { timesheetWorkspace } from "../src/lib/time-clock/review-workspace";
import {
  createTimeSheet,
  previewTimeSheet,
  changeTimeSheet,
  reviewAccess,
} from "../src/lib/time-clock/review-service";
import { clockAccess } from "../src/lib/time-clock/service";
import {
  reviewedTimeFixture,
  recordedTimeShift,
  timeReview as review,
} from "./helpers/timekeeping-fixture";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function fixture() {
  const f = await reviewedTimeFixture(owner);
  await adoptPayCategories(f.manager, review());
  return f;
}
type F = Awaited<ReturnType<typeof fixture>>;
async function request(f: F, code = "PTO", extra = {}) {
  const w = await payTimeWorkspace(f.employee),
    category = w.eligibleCategories.find((c) => c.code === code)!;
  const d = {
    ...review(),
    mode: "ENTRY",
    userId: f.employee.userId,
    supersedesId: "",
    categoryId: category.id,
    locationId: f.locationId,
    timezone: f.employee.timezone,
    startedAt: f.start.toISOString(),
    endedAt: f.end.toISOString(),
    holidayId: "",
    leaveId: "",
    workedSourceKey: "",
    basisFingerprint: w.basisFingerprint,
    ...extra,
  };
  return { ...(await requestPayEntry(f.employee, d)), d };
}
const decide = (f: F, id: string, kind = "APPROVED") =>
  decidePayEntry(kind === "ACKNOWLEDGED" ? f.employee : f.manager, {
    ...review(),
    entryId: id,
    kind,
  });
async function holiday(f: F, calendarCode = "CLINIC") {
  return saveHoliday(f.manager, {
    ...review(),
    calendarCode,
    day: f.day,
    version: 0,
    name: "Synthetic clinic holiday",
    active: true,
    defaultMinutes: 480,
    eligibleUserIds: [],
  });
}
async function createSheet(f: F) {
  return createTimeSheet(f.employee, {
    ...review(),
    userId: f.employee.userId,
    from: f.day,
    through: f.day,
  });
}
async function step(f: F, id: string, version: number, kind: string) {
  const ctx = kind === "SUBMIT" ? f.employee : f.manager,
    p = kind === "REOPEN" ? null : await previewTimeSheet(ctx, { sheetId: id, version });
  return changeTimeSheet(ctx, {
    ...review(),
    sheetId: id,
    version,
    kind,
    previewFingerprint: p?.fingerprint || "",
  });
}
it("uses whole-minute partial-day intervals, rejects overnight credits and handles explicit DST offsets", () => {
  expect(
    payInterval("2026-06-15T09:00", "2026-06-15T13:00", "America/Boise", "2026-06-15").minutes,
  ).toBe(240);
  expect(
    payInterval(
      "2026-11-01T01:30:00-06:00",
      "2026-11-01T01:30:00-07:00",
      "America/Boise",
      "2026-11-01",
    ).minutes,
  ).toBe(60);
  for (const [a, b] of [
    ["2026-06-15T23:00", "2026-06-16T01:00"],
    ["2026-06-15T09:00", "2026-06-15T09:00"],
    ["2026-06-15T09:00:00Z", "2026-06-15T09:00:30Z"],
  ])
    expect(() => payInterval(a, b, "America/Boise", "2026-06-15")).toThrow();
});
it("keeps partial-day PTO separate from actual work and freezes approved category totals", async () => {
  const f = await fixture();
  await recordedTimeShift(
    owner,
    f.employee,
    f.locationId,
    f.start,
    new Date(+f.start + 4 * 3600000),
  );
  const e = await request(f, "PTO", { startedAt: new Date(+f.start + 4 * 3600000).toISOString() });
  await decide(f, e.id);
  await decide(f, e.id, "ACKNOWLEDGED");
  const s = await createSheet(f),
    p = await previewTimeSheet(f.employee, { sheetId: s.id, version: 1 });
  expect(p.workMs).toBe(4 * 3600000);
  expect(p.pay.paidNonWorkedMs).toBe(4 * 3600000);
  expect(p.pay.totals.PTO).toBe(4 * 3600000);
  expect(p.pay.leaveBalances).toBe("UNTRACKED");
  await step(f, s.id, 1, "SUBMIT");
  await step(f, s.id, 2, "APPROVE");
  expect(
    (await timesheetWorkspace(f.employee, { sheet: s.id })).sheet?.savedEvidence.pay
      .paidNonWorkedMs,
  ).toBe(4 * 3600000);
});
it("requires employee acknowledgement and independent review without granting clinical permissions", async () => {
  const f = await fixture(),
    e = await request(f, "SICK"),
    s = await createSheet(f);
  expect(can(f.manager, "patients")).toBe(false);
  await decide(f, e.id);
  await expect(step(f, s.id, 1, "SUBMIT")).rejects.toThrow(/Resolve/);
  await expect(
    decidePayEntry(f.manager, { ...review(), entryId: e.id, kind: "ACKNOWLEDGED" }),
  ).rejects.toThrow();
  await decide(f, e.id, "ACKNOWLEDGED");
  await step(f, s.id, 1, "SUBMIT");
});
it("rejects overlapping credits and work and detects conflicting clock evidence recorded after approval", async () => {
  const f = await fixture();
  await recordedTimeShift(owner, f.employee, f.locationId, f.start, f.end);
  const e = await request(f);
  await expect(decide(f, e.id)).rejects.toThrow(/overlaps/);
  const g = await fixture(),
    a = await request(g);
  await decide(g, a.id);
  await decide(g, a.id, "ACKNOWLEDGED");
  const duplicate = await request(g, "SICK");
  await expect(decide(g, duplicate.id)).rejects.toThrow(/overlaps/);
  await recordedTimeShift(owner, g.employee, g.locationId, g.start, g.end);
  const w = await payTimeWorkspace(g.employee);
  expect(w.issues.some((i) => i.code === "PAY_WORK_OVERLAP")).toBe(true);
});
it("recognizes holiday work once across calendars and keeps premiums non-additive", async () => {
  const f = await fixture();
  await recordedTimeShift(owner, f.employee, f.locationId, f.start, f.end);
  const h = await holiday(f);
  await holiday(f, "SECOND");
  const source = await timesheetWorkspace(f.employee),
    e = await request(f, "HOLIDAY_WORK_PREMIUM", {
      holidayId: h.id,
      workedSourceKey: source.rows[0].sourceKey,
    });
  await decide(f, e.id);
  await decide(f, e.id, "ACKNOWLEDGED");
  const s = await createSheet(f),
    p = await previewTimeSheet(f.employee, { sheetId: s.id, version: 1 });
  expect(p.workMs).toBe(8 * 3600000);
  expect(p.pay.holidayWorkedMs).toBe(8 * 3600000);
  expect(p.pay.holidayPremiumMs).toBe(8 * 3600000);
  expect(p.pay.paidNonWorkedMs).toBe(0);
  const off = await request(f, "HOLIDAY", { holidayId: h.id });
  await expect(decide(f, off.id)).rejects.toThrow(/overlaps/);
});
it("requires holiday/calendar eligibility and freezes reviewed payroll mappings after category revisions", async () => {
  const f = await fixture();
  await expect(request(f, "HOLIDAY")).rejects.toThrow(/eligible current holiday/);
  const e = await request(f);
  await decide(f, e.id);
  await decide(f, e.id, "ACKNOWLEDGED");
  const s = await createSheet(f),
    before = await previewTimeSheet(f.employee, { sheetId: s.id, version: 1 }),
    w = await payTimeWorkspace(f.manager, { employee: f.employee.userId }, true),
    c = w.categories.find((c) => c.code === "PTO")!;
  await savePayCategory(f.manager, {
    ...review(),
    code: c.code,
    version: c.version,
    name: "Revised PTO",
    payrollCode: "PTO_NEW",
    active: true,
    eligibility: "ALL_ACTIVE",
    eligibleUserIds: [],
  });
  const after = await previewTimeSheet(f.employee, { sheetId: s.id, version: 1 });
  expect(after.fingerprint).toBe(before.fingerprint);
  expect(after.pay.entries[0].configSnapshot.category.payrollCode).toBe("PTO");
  expect(
    (await payTimeWorkspace(f.employee)).eligibleCategories.find((c) => c.code === "PTO")
      ?.payrollCode,
  ).toBe("PTO_NEW");
});
it("rejects stale requests and concurrent duplicate approvals without losing immutable decisions", async () => {
  const f = await fixture(),
    e = await request(f),
    results = await Promise.allSettled([decide(f, e.id), decide(f, e.id)]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(await owner.timePayEvent.count({ where: { entryId: e.id, kind: "APPROVED" } })).toBe(1);
  const next = await request(f, "UNPAID"),
    h = await holiday(f);
  expect(h.id).toBeTruthy();
  await expect(decide(f, next.id)).rejects.toThrow(/changed after/);
  expect(await requestPayEntry(f.employee, e.d)).toEqual({ id: e.id });
});
it("voids through a reviewed replacement, blocks locked-period changes and preserves the prior approval", async () => {
  const f = await fixture(),
    e = await request(f);
  await decide(f, e.id);
  await decide(f, e.id, "ACKNOWLEDGED");
  const s = await createSheet(f);
  await step(f, s.id, 1, "SUBMIT");
  await step(f, s.id, 2, "APPROVE");
  const old = await owner.timeSheetEvent.findFirstOrThrow({
      where: { sheetId: s.id, kind: "APPROVE" },
    }),
    w = await payTimeWorkspace(f.employee),
    v = await requestPayEntry(f.employee, {
      ...review(),
      mode: "VOID",
      userId: f.employee.userId,
      supersedesId: e.id,
      basisFingerprint: w.basisFingerprint,
    });
  await expect(decide(f, v.id)).rejects.toThrow(/Reopen/);
  await step(f, s.id, 3, "REOPEN");
  await decide(f, v.id);
  await decide(f, v.id, "ACKNOWLEDGED");
  await step(f, s.id, 4, "SUBMIT");
  await step(f, s.id, 5, "APPROVE");
  expect(
    (await timesheetWorkspace(f.employee, { sheet: s.id })).sheet?.savedEvidence.pay
      .paidNonWorkedMs,
  ).toBe(0);
  expect(
    (await owner.timeSheetEvent.findUniqueOrThrow({ where: { id: old.id } })).snapshot,
  ).toEqual(old.snapshot);
});
it("links only approved own leave and never turns scheduling leave into paid hours automatically", async () => {
  const f = await fixture(),
    profile = await owner.staffProfile.findFirstOrThrow({
      where: { practiceId: f.employee.practiceId, userId: f.employee.userId },
    }),
    leave = await owner.staffLeave.create({
      data: {
        practiceId: f.employee.practiceId,
        staffId: profile.id,
        startsAt: f.start,
        endsAt: f.end,
        status: "APPROVED",
        requestNote: "Private leave reason",
        actorName: f.manager.name,
      },
    });
  const s = await createSheet(f);
  expect(
    (await previewTimeSheet(f.employee, { sheetId: s.id, version: 1 })).pay.paidNonWorkedMs,
  ).toBe(0);
  const e = await request(f, "SICK", { leaveId: leave.id });
  await decide(f, e.id);
  await decide(f, e.id, "ACKNOWLEDGED");
  await step(f, s.id, 1, "SUBMIT");
  await step(f, s.id, 2, "APPROVE");
  await expect(
    owner.staffLeave.update({
      where: { id: leave.id },
      data: { status: "CANCELLED", version: 2, actorName: f.manager.name },
    }),
  ).rejects.toThrow(/Reopen/);
  await step(f, s.id, 3, "REOPEN");
  await owner.staffLeave.update({
    where: { id: leave.id },
    data: { status: "CANCELLED", version: 2, actorName: f.manager.name },
  });
  expect(
    (await payTimeWorkspace(f.employee)).issues.some((i) => i.code === "LINKED_LEAVE_CHANGED"),
  ).toBe(true);
  const source = await payTimeWorkspace(f.employee);
  expect(JSON.stringify(source)).not.toContain("Private leave reason");
});
it("enforces personal/manager/tenant/portal boundaries and immutable pay evidence", async () => {
  const f = await fixture(),
    g = await fixture(),
    e = await request(f);
  await expect(payTimeWorkspace(f.employee, { employee: f.manager.userId }, true)).rejects.toThrow(
    /manager/,
  );
  await expect(
    decidePayEntry(g.manager, { ...review(), entryId: e.id, kind: "APPROVED" }),
  ).rejects.toThrow(/unavailable/);
  await inPractice(f.employee.practiceId, async (tx) => {
    await clockAccess(tx, f.manager);
    expect(await tx.timePayEntry.count()).toBe(0);
    await reviewAccess(tx, f.manager, f.employee.userId, true);
    expect(await tx.timePayEntry.count()).toBe(1);
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
    expect(await tx.timePayEntry.count()).toBe(0);
  });
  await expect(
    owner.timePayEntry.update({ where: { id: e.id }, data: { reason: "Rewrite" } }),
  ).rejects.toThrow();
  await decide(f, e.id);
  await expect(owner.timePayEvent.deleteMany({ where: { entryId: e.id } })).rejects.toThrow();
});
it("protects reviewed category versions, selected eligibility and approved holiday dates", async () => {
  const f = await fixture(),
    w = await payTimeWorkspace(f.manager, { employee: f.employee.userId }, true),
    c = w.categories.find((c) => c.code === "PTO")!;
  await savePayCategory(f.manager, {
    ...review(),
    code: c.code,
    version: c.version,
    name: c.name,
    payrollCode: c.payrollCode,
    active: true,
    eligibility: "SELECTED",
    eligibleUserIds: [f.manager.userId],
  });
  expect(
    (await payTimeWorkspace(f.employee)).eligibleCategories.some((c) => c.code === "PTO"),
  ).toBe(false);
  await expect(
    savePayCategory(f.manager, {
      ...review(),
      code: c.code,
      version: c.version,
      name: c.name,
      payrollCode: c.payrollCode,
      active: false,
      eligibility: "ALL_ACTIVE",
      eligibleUserIds: [],
    }),
  ).rejects.toThrow(/changed/);
  const h = await holiday(f),
    s = await createSheet(f);
  await step(f, s.id, 1, "SUBMIT");
  await step(f, s.id, 2, "APPROVE");
  await expect(
    saveHoliday(f.manager, {
      ...review(),
      calendarCode: "CLINIC",
      day: f.day,
      version: 1,
      name: "Revised holiday",
      active: false,
      defaultMinutes: 480,
      eligibleUserIds: [],
    }),
  ).rejects.toThrow(/Reopen/);
  expect(h.id).toBeTruthy();
});
it("rejects direct approval of non-worked time overlapping a real shift", async () => {
  const f = await fixture();
  await recordedTimeShift(owner, f.employee, f.locationId, f.start, f.end);
  const e = await request(f);
  await inPractice(f.employee.practiceId, async (tx) => {
    await reviewAccess(tx, f.manager, f.employee.userId, true);
    await expect(
      tx.timePayEvent.create({
        data: {
          practiceId: f.employee.practiceId,
          userId: f.employee.userId,
          entryId: e.id,
          kind: "APPROVED",
          reason: "Synthetic bypass attempt",
          actorId: f.manager.userId,
          actorName: f.manager.name,
        },
      }),
    ).rejects.toThrow(/overlaps effective clock/);
  });
});
it("excludes corrected breaks from holiday premiums at both service and database boundaries", async () => {
  const f = await fixture();
  await recordedTimeShift(owner, f.employee, f.locationId, f.start, f.end);
  const w = await timesheetWorkspace(f.employee),
    r = await (
      await import("../src/lib/time-clock/review-service")
    ).requestTimeCorrection(f.employee, {
      ...review(),
      userId: f.employee.userId,
      sessionId: w.rows[0].sessionId,
      supersedesId: "",
      locationId: f.locationId,
      timezone: f.employee.timezone,
      startedAt: f.start.toISOString(),
      endedAt: f.end.toISOString(),
      breaks: [
        {
          startsAt: new Date(+f.start + 3 * 3600000).toISOString(),
          endsAt: new Date(+f.start + 3.5 * 3600000).toISOString(),
        },
      ],
      basisFingerprint: w.basisFingerprint,
    });
  const decideCorrection = (await import("../src/lib/time-clock/review-service"))
    .decideTimeCorrection;
  await decideCorrection(f.manager, { ...review(), correctionId: r.id, kind: "APPROVED" });
  await decideCorrection(f.employee, { ...review(), correctionId: r.id, kind: "ACKNOWLEDGED" });
  const h = await holiday(f),
    source = await timesheetWorkspace(f.employee),
    e = await request(f, "HOLIDAY_WORK_PREMIUM", {
      holidayId: h.id,
      workedSourceKey: source.rows[0].sourceKey,
    });
  await expect(decide(f, e.id)).rejects.toThrow(/excluding breaks/);
  await inPractice(f.employee.practiceId, async (tx) => {
    await reviewAccess(tx, f.manager, f.employee.userId, true);
    await expect(
      tx.timePayEvent.create({
        data: {
          practiceId: f.employee.practiceId,
          userId: f.employee.userId,
          entryId: e.id,
          kind: "APPROVED",
          reason: "Synthetic premium bypass",
          actorId: f.manager.userId,
          actorName: f.manager.name,
        },
      }),
    ).rejects.toThrow(/excluding breaks/);
  });
});
it("requires acknowledgement of a replacement moved outside the original period without retaining its old hours", async () => {
  const f = await fixture(),
    e = await request(f);
  await decide(f, e.id);
  await decide(f, e.id, "ACKNOWLEDGED");
  const s = await createSheet(f),
    n = await request(f, "PTO", {
      supersedesId: e.id,
      startedAt: new Date(+f.start + 86400000).toISOString(),
      endedAt: new Date(+f.end + 86400000).toISOString(),
    });
  await decide(f, n.id);
  let p = await previewTimeSheet(f.employee, { sheetId: s.id, version: 1 });
  expect(p.pay.paidNonWorkedMs).toBe(0);
  expect(p.issues.some((i) => i.code === "PAY_ACK_REQUIRED")).toBe(true);
  expect(p.pay.entries.map((e) => e.id)).toContain(n.id);
  await decide(f, n.id, "ACKNOWLEDGED");
  p = await previewTimeSheet(f.employee, { sheetId: s.id, version: 1 });
  expect(p.issues).toHaveLength(0);
});
it("keeps unpaid leave separate and prevents managers approving their own hour entries", async () => {
  const f = await fixture(),
    e = await request(f, "UNPAID", { endedAt: new Date(+f.start + 4 * 3600000).toISOString() });
  await decide(f, e.id);
  await decide(f, e.id, "ACKNOWLEDGED");
  const s = await createSheet(f),
    p = await previewTimeSheet(f.employee, { sheetId: s.id, version: 1 });
  expect(p.pay.unpaidNonWorkedMs).toBe(4 * 3600000);
  expect(p.pay.paidNonWorkedMs).toBe(0);
  await (
    await import("../src/lib/time-clock/review-service")
  ).grantTimekeepingManager(f.admin, {
    ...review(),
    userId: f.employee.userId,
    version: 1,
    enabled: true,
  });
  const other = await request(f, "SICK", {
    startedAt: new Date(+f.start + 5 * 3600000).toISOString(),
  });
  await expect(
    decidePayEntry(f.employee, { ...review(), entryId: other.id, kind: "APPROVED" }),
  ).rejects.toThrow(/Another authorized manager/);
});
