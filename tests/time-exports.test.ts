import { randomUUID } from "node:crypto";
import { it, expect, afterAll } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import {
  previewTimeReport,
  captureTimeExport,
  downloadTimeExport,
  timeExportWorkspace,
} from "../src/lib/time-clock/export-service";
import { categoryTotals } from "../src/lib/time-clock/export-source";
import { checksum, timeExportFiles } from "../src/lib/time-clock/export-artifacts";
import { saveOvertimePolicy } from "../src/lib/time-clock/overtime-service";
import {
  saveHoliday,
  savePayCategory,
  adoptPayCategories,
  requestPayEntry,
  decidePayEntry,
} from "../src/lib/time-clock/pay-service";
import { payTimeWorkspace } from "../src/lib/time-clock/pay-workspace";
import {
  requestTimeCorrection,
  decideTimeCorrection,
  createTimeSheet,
  changeTimeSheet,
  reviewAccess,
} from "../src/lib/time-clock/review-service";
import { payrollFixture, approvePayrollSheet } from "./helpers/payroll-fixture";
import { timeReview as review, recordedTimeShift } from "./helpers/timekeeping-fixture";
import { shiftDay } from "../src/lib/scheduling/calendar";
const owner = makeClient(process.env.DIRECT_DATABASE_URL),
  H = 3600000;
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
type F = Awaited<ReturnType<typeof payrollFixture>>;
const selection = (f: F, extra = {}) => ({
  from: f.from,
  through: f.through,
  timezone: f.employee.timezone,
  employeeIds: [f.employee.userId],
  ...extra,
});
async function capture(f: F, extra = {}) {
  const p = await previewTimeReport(f.manager, selection(f));
  const d = {
    ...selection(f),
    ...review(),
    previewFingerprint: p.previewFingerprint,
    supersedesId: p.latest?.id || "",
    ...extra,
  };
  return { ...(await captureTimeExport(f.manager, d)), d, p };
}
it("reconciles 45 approved hours into 40 regular/five overtime with employee and clinic dimensions", async () => {
  const f = await payrollFixture(owner),
    p = await previewTimeReport(f.manager, selection(f));
  expect(p.ready).toBe(true);
  expect(p.employees[0]).toMatchObject({
    recordedWorkMs: 45 * H,
    effectiveWorkMs: 45 * H,
    approvedWorkMs: 45 * H,
    scheduledMs: null,
    scheduleStatus: "NO_RECORDED_SCHEDULE",
  });
  expect(categoryTotals(p.categoryRows)).toMatchObject({
    regularMs: 40 * H,
    overtimeMs: 5 * H,
    paidCategoryMs: 45 * H,
  });
  expect(p.employees[0].locations[0].categories.overtimeMs).toBe(5 * H);
  expect(p.categoryRows.every((r) => r.approvalEventId && r.policyId && r.locationId)).toBe(true);
});
it("captures immutable artifacts, exact milliseconds and byte-identical repeat downloads with checksums", async () => {
  const f = await payrollFixture(owner),
    c = await capture(f),
    a = await downloadTimeExport(f.manager, c.id),
    b = await downloadTimeExport(f.manager, c.id);
  expect(Buffer.from(a.bytes)).toEqual(Buffer.from(b.bytes));
  const files = unzipSync(a.bytes),
    manifest = JSON.parse(strFromU8(files["manifest.json"]));
  expect(manifest.version).toBe(1);
  for (const e of manifest.files) {
    expect(checksum(strFromU8(files[e.name]))).toBe(e.sha256);
    expect(files[e.name].length).toBe(e.bytes);
  }
  expect(strFromU8(files["categories.csv"])).toContain('"18000000","5.00000000"');
  expect(strFromU8(files["comparison.csv"])).toContain('"ALL_CLINICS"');
  expect(await owner.timePayrollExportSheet.count({ where: { exportId: c.id } })).toBe(1);
  await expect(
    owner.timePayrollExport.update({ where: { id: c.id }, data: { reason: "Attempt rewrite" } }),
  ).rejects.toThrow();
});
it("retries the same operation once and rejects duplicate unchanged captures", async () => {
  const f = await payrollFixture(owner),
    c = await capture(f);
  expect(await captureTimeExport(f.manager, c.d)).toEqual({ id: c.id });
  await expect(capture(f)).rejects.toThrow(/already has a saved export/);
  await expect(captureTimeExport(f.manager, { ...c.d, reason: "Changed request" })).rejects.toThrow(
    /different timekeeping/,
  );
});
it("blocks draft, missing-date and unclassified approvals instead of exporting partial/zero categories", async () => {
  const f = await payrollFixture(owner, { approve: false }),
    p = await previewTimeReport(f.manager, selection(f));
  expect(p.ready).toBe(false);
  expect(p.blockers.some((b) => b.code === "UNAPPROVED_PERIOD")).toBe(true);
  await expect(capture(f)).rejects.toThrow(/Resolve/);
  const u = await payrollFixture(owner, { policy: false });
  expect(
    (await previewTimeReport(u.manager, selection(u))).blockers.some(
      (b) => b.code === "UNCLASSIFIED_APPROVAL",
    ),
  ).toBe(true);
  const g = await payrollFixture(owner);
  expect(
    (
      await previewTimeReport(g.manager, selection(g, { through: shiftDay(g.through, 1) }))
    ).blockers.some((b) => b.code === "MISSING_APPROVAL"),
  ).toBe(true);
});
it("requires full timesheet coverage and does not silently clip an approval for export", async () => {
  const f = await payrollFixture(owner);
  const p = await previewTimeReport(
    f.manager,
    selection(f, { from: shiftDay(f.from, 4), through: shiftDay(f.from, 4) }),
  );
  expect(p.ready).toBe(false);
  expect(p.blockers.some((b) => b.code === "APPROVAL_COVERAGE")).toBe(true);
  expect(p.employees[0].categories).toMatchObject({ regularMs: 4 * H, overtimeMs: 5 * H });
});
it("rejects stale preview after staffing evidence changes and leaves a frozen schedule comparison", async () => {
  const f = await payrollFixture(owner),
    p = await previewTimeReport(f.manager, selection(f));
  const fn = await owner.staffFunction.create({
    data: { practiceId: f.employee.practiceId, name: "Synthetic duty", actorName: f.manager.name },
  });
  await owner.coverageAssignment.create({
    data: {
      practiceId: f.employee.practiceId,
      staffId: (
        await owner.staffProfile.findFirstOrThrow({
          where: { practiceId: f.employee.practiceId, userId: f.employee.userId },
        })
      ).id,
      functionId: fn.id,
      locationId: f.locationId,
      startsAt: new Date(f.anchor + 9 * H),
      endsAt: new Date(f.anchor + 17 * H),
      actorName: f.manager.name,
    },
  });
  await expect(
    captureTimeExport(f.manager, {
      ...selection(f),
      ...review(),
      supersedesId: "",
      previewFingerprint: p.previewFingerprint,
    }),
  ).rejects.toThrow(/changed/);
  const c = await capture(f);
  expect(c.p.employees[0].scheduledMs).toBe(8 * H);
  const frozen = await downloadTimeExport(f.manager, c.id, "comparison");
  await owner.coverageAssignment.updateMany({
    where: { practiceId: f.employee.practiceId },
    data: { cancelled: true, version: { increment: 1 } },
  });
  expect(Buffer.from((await downloadTimeExport(f.manager, c.id, "comparison")).bytes)).toEqual(
    Buffer.from(frozen.bytes),
  );
});
it("retains prior exports after reopening and makes a linked new version from reapproved evidence", async () => {
  const f = await payrollFixture(owner),
    c = await capture(f),
    before = await downloadTimeExport(f.manager, c.id);
  await changeTimeSheet(f.manager, {
    ...review(),
    sheetId: f.sheetId,
    version: 3,
    kind: "REOPEN",
    previewFingerprint: "",
  });
  expect((await timeExportWorkspace(f.manager, { export: c.id })).selected?.needsRevision).toBe(
    true,
  );
  await expect(capture(f)).rejects.toThrow(/Resolve/);
  await approvePayrollSheet(f, f.sheetId, 4);
  const n = await capture(f);
  expect(n.id).not.toBe(c.id);
  const stored = await owner.timePayrollExport.findUniqueOrThrow({ where: { id: n.id } });
  expect(stored).toMatchObject({ version: 2, supersedesId: c.id, groupId: c.id });
  expect(Buffer.from((await downloadTimeExport(f.manager, c.id)).bytes)).toEqual(
    Buffer.from(before.bytes),
  );
  expect((await timeExportWorkspace(f.manager, { export: c.id })).selected?.latest?.id).toBe(n.id);
});
it("blocks overlapping employee/date batches with a different selection", async () => {
  const f = await payrollFixture(owner);
  await capture(f);
  const p = await previewTimeReport(f.manager, selection(f, { through: shiftDay(f.through, 1) }));
  expect(p.blockers.some((b) => b.code === "DUPLICATE_BATCH")).toBe(true);
});
it("keeps CSV cells formula-safe and preserves quoted Unicode names", async () => {
  const f = await payrollFixture(owner);
  await owner.staffProfile.updateMany({
    where: { practiceId: f.employee.practiceId, userId: f.employee.userId },
    data: { displayName: ' =SUM(1,2) "Zoë"', version: { increment: 1 } },
  });
  const c = await capture(f),
    r = await downloadTimeExport(f.manager, c.id, "categories");
  expect(strFromU8(r.bytes)).toContain('"\' =SUM(1,2) ""Zoë"""');
});
it("denies ordinary staff, revoked managers, other practices and portal access", async () => {
  const f = await payrollFixture(owner),
    c = await capture(f),
    other = await payrollFixture(owner);
  await expect(previewTimeReport(f.employee, selection(f))).rejects.toThrow(/manager/);
  await expect(downloadTimeExport(f.employee, c.id)).rejects.toThrow(/manager/);
  await expect(downloadTimeExport(other.manager, c.id)).rejects.toThrow(/unavailable/);
  await inPractice(f.manager.practiceId, async (tx) => {
    await reviewAccess(tx, f.manager, f.manager.userId, true);
    expect(await tx.timePayrollExport.count()).toBe(1);
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
    expect(await tx.timePayrollExport.count()).toBe(0);
  });
  await owner.membership.updateMany({
    where: { practiceId: f.manager.practiceId, userId: f.manager.userId },
    data: { timekeepingManager: false },
  });
  await expect(downloadTimeExport(f.manager, c.id)).rejects.toThrow(/manager/);
});
it("blocks invalid date/timezone/employee selections and source bounds", async () => {
  const f = await payrollFixture(owner);
  await expect(previewTimeReport(f.manager, selection(f, { timezone: "UTC" }))).rejects.toThrow(
    /timezone/,
  );
  await expect(
    previewTimeReport(f.manager, selection(f, { through: shiftDay(f.from, 31) })),
  ).rejects.toThrow(/31/);
  await expect(previewTimeReport(f.manager, selection(f, { employeeIds: [] }))).rejects.toThrow();
  const other = await payrollFixture(owner);
  await expect(
    previewTimeReport(f.manager, selection(f, { employeeIds: [other.employee.userId] })),
  ).rejects.toThrow(/linked/);
});
it("exports reviewed zero-hour periods explicitly without inventing nonzero rows", async () => {
  const f = await payrollFixture(owner, { hours: [] }),
    c = await capture(f);
  expect(c.p.ready).toBe(true);
  expect(c.p.categoryRows).toHaveLength(0);
  expect(c.p.employees[0].categories.paidCategoryMs).toBe(0);
  expect(
    strFromU8((await downloadTimeExport(f.manager, c.id, "categories")).bytes).split("\r\n"),
  ).toHaveLength(2);
});

async function payEntry(f: F, code: string, start: number, end: number, extra = {}) {
  const w = await payTimeWorkspace(f.employee),
    category = w.eligibleCategories.find((c) => c.code === code)!;
  const r = await requestPayEntry(f.employee, {
    ...review(),
    userId: f.employee.userId,
    mode: "ENTRY",
    supersedesId: "",
    categoryId: category.id,
    locationId: f.locationId,
    timezone: f.employee.timezone,
    startedAt: new Date(start).toISOString(),
    endedAt: new Date(end).toISOString(),
    holidayId: "",
    leaveId: "",
    workedSourceKey: "",
    basisFingerprint: w.basisFingerprint,
    ...extra,
  });
  await decidePayEntry(f.manager, { ...review(), entryId: r.id, kind: "APPROVED" });
  await decidePayEntry(f.employee, { ...review(), entryId: r.id, kind: "ACKNOWLEDGED" });
  return r;
}
it("exports separate paid leave/unpaid categories with their frozen historical mappings", async () => {
  const f = await payrollFixture(owner, { hours: [9, 9, 9, 9], approve: false });
  await adoptPayCategories(f.manager, review());
  await payEntry(f, "PTO", f.anchor + 4 * 86400000 + 9 * H, f.anchor + 4 * 86400000 + 17 * H);
  await payEntry(f, "SICK", f.anchor + 5 * 86400000 + 9 * H, f.anchor + 5 * 86400000 + 11 * H);
  await payEntry(f, "UNPAID", f.anchor + 5 * 86400000 + 11 * H, f.anchor + 5 * 86400000 + 13 * H);
  await approvePayrollSheet(f, f.sheetId, 1);
  const w = await payTimeWorkspace(f.manager, { employee: f.employee.userId }, true),
    pto = w.categories.find((c) => c.code === "PTO")!;
  await savePayCategory(f.manager, {
    ...review(),
    code: pto.code,
    version: pto.version,
    name: pto.name,
    payrollCode: "PTO_FUTURE",
    active: true,
    eligibility: "ALL_ACTIVE",
    eligibleUserIds: [],
  });
  const c = await capture(f);
  expect(c.p.employees[0].categories).toMatchObject({
    regularMs: 36 * H,
    overtimeMs: 0,
    ptoMs: 8 * H,
    sickMs: 2 * H,
    unpaidMs: 2 * H,
    paidCategoryMs: 46 * H,
  });
  expect(c.p.categoryRows.find((r) => r.category === "PTO")?.payrollCode).toBe("PTO");
});
it("exports holiday worked and premium designations as information without duplicate paid hours", async () => {
  const f = await payrollFixture(owner, { approve: false });
  await adoptPayCategories(f.manager, review());
  const holiday = await saveHoliday(f.manager, {
    ...review(),
    calendarCode: "CLINIC",
    day: f.from,
    version: 0,
    name: "Synthetic worked holiday",
    active: true,
    defaultMinutes: 480,
    eligibleUserIds: [],
  });
  const w = await payTimeWorkspace(f.employee);
  await payEntry(f, "HOLIDAY_WORK_PREMIUM", f.anchor + 9 * H, f.anchor + 10 * H, {
    holidayId: holiday.id,
    workedSourceKey: w.worked[0].sourceKey,
  });
  await approvePayrollSheet(f, f.sheetId, 1);
  const c = await capture(f);
  expect(c.p.employees[0].categories).toMatchObject({
    paidCategoryMs: 45 * H,
    holidayWorkedMs: 9 * H,
    premiumMs: H,
  });
  expect(c.p.categoryRows.find((r) => r.category === "HOLIDAY_WORKED")?.treatment).toBe(
    "INFORMATIONAL",
  );
  expect(c.p.categoryRows.find((r) => r.category === "HOLIDAY_WORK_PREMIUM")?.treatment).toBe(
    "DESIGNATION",
  );
});
it("keeps authoritative millisecond durations rather than rounding clock evidence", async () => {
  const f = await payrollFixture(owner, { hours: [], approve: false });
  await recordedTimeShift(
    owner,
    f.employee,
    f.locationId,
    new Date(f.anchor + 9 * H),
    new Date(f.anchor + 10 * H + 1234),
  );
  await approvePayrollSheet(f, f.sheetId, 1);
  const c = await capture(f);
  expect(c.p.employees[0].categories.regularMs).toBe(H + 1234);
  expect(c.p.categoryRows[0].durationMs).toBe(H + 1234);
});
it("blocks the entire multi-employee export if one selected employee lacks approval", async () => {
  const f = await payrollFixture(owner),
    p = await previewTimeReport(
      f.manager,
      selection(f, { employeeIds: [f.employee.userId, f.manager.userId] }),
    );
  expect(p.ready).toBe(false);
  expect(p.employees).toHaveLength(2);
  expect(
    p.blockers.some((b) => b.userId === f.manager.userId && b.code === "MISSING_APPROVAL"),
  ).toBe(true);
});
it("serializes competing capture requests into one export version", async () => {
  const f = await payrollFixture(owner),
    p = await previewTimeReport(f.manager, selection(f));
  const rs = await Promise.allSettled(
    [1, 2].map(() =>
      captureTimeExport(f.manager, {
        ...selection(f),
        ...review(),
        previewFingerprint: p.previewFingerprint,
        supersedesId: "",
      }),
    ),
  );
  expect(rs.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(await owner.timePayrollExport.count({ where: { practiceId: f.manager.practiceId } })).toBe(
    1,
  );
});
it("database guards reject missing approval links and later appended source references", async () => {
  const f = await payrollFixture(owner),
    p = await previewTimeReport(f.manager, selection(f)),
    id = randomUUID(),
    meta = {
      id,
      groupId: id,
      version: 1,
      supersedesId: null,
      createdAt: new Date().toISOString(),
      actorId: f.manager.userId,
      actorName: f.manager.name,
      reason: "Synthetic rejected direct export",
    };
  await expect(
    owner.$transaction(async (tx) => {
      await reviewAccess(tx, f.manager, f.manager.userId, true);
      await tx.timePayrollExport.create({
        data: {
          ...meta,
          createdAt: new Date(meta.createdAt),
          practiceId: f.manager.practiceId,
          selectionKey: p.selectionKey,
          from: f.from,
          through: f.through,
          timezone: f.employee.timezone,
          employeeIds: [f.employee.userId],
          fingerprint: p.fingerprint,
          snapshot: JSON.parse(JSON.stringify(p)),
          files: timeExportFiles(p, meta),
        },
      });
    }),
  ).rejects.toThrow(/approval reference/);
  const c = await capture(f),
    ref = await owner.timePayrollExportSheet.findFirstOrThrow({ where: { exportId: c.id } });
  await expect(
    inPractice(f.manager.practiceId, async (tx) => {
      await reviewAccess(tx, f.manager, f.manager.userId, true);
      await tx.timePayrollExportSheet.create({
        data: {
          practiceId: f.manager.practiceId,
          exportId: c.id,
          userId: f.employee.userId,
          sheetId: f.sheetId,
          sheetVersion: 999,
          approvalEventId: ref.approvalEventId,
          fingerprint: ref.fingerprint,
        },
      });
    }),
  ).rejects.toThrow(/immutable export evidence/);
});

it("reconciles policy-paid break allocations without paying the work interval twice", async () => {
  const f = await payrollFixture(owner, { approve: false });
  await saveOvertimePolicy(f.manager, {
    ...review(),
    userId: f.employee.userId,
    version: 1,
    effectiveAt: new Date(f.anchor).toISOString(),
    anchorAt: new Date(f.anchor).toISOString(),
    timezone: f.employee.timezone,
    employerName: "Synthetic employer",
    scopeConfirmed: true,
    locationIds: [f.locationId],
    eligibility: "ELIGIBLE",
    breakTreatment: "PAID",
    warningHours: 36,
  });
  const w = await import("../src/lib/time-clock/review-workspace").then((m) =>
      m.timesheetWorkspace(f.employee),
    ),
    r = w.rows[0];
  const c = await requestTimeCorrection(f.employee, {
    ...review(),
    userId: f.employee.userId,
    sessionId: r.sessionId,
    supersedesId: "",
    locationId: f.locationId,
    timezone: f.employee.timezone,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    breaks: [
      {
        startsAt: new Date(Date.parse(r.startedAt) + H).toISOString(),
        endsAt: new Date(Date.parse(r.startedAt) + 2 * H).toISOString(),
      },
    ],
    basisFingerprint: w.basisFingerprint,
  });
  await decideTimeCorrection(f.manager, { ...review(), correctionId: c.id, kind: "APPROVED" });
  await decideTimeCorrection(f.employee, { ...review(), correctionId: c.id, kind: "ACKNOWLEDGED" });
  await approvePayrollSheet(f, f.sheetId, 1);
  const e = await capture(f);
  expect(e.p.employees[0]).toMatchObject({
    recordedWorkMs: 45 * H,
    effectiveWorkMs: 44 * H,
    approvedWorkMs: 44 * H,
    approvedBreakMs: H,
    categories: { regularMs: 40 * H, overtimeMs: 5 * H, paidBreakMs: H, paidCategoryMs: 45 * H },
  });
  expect(
    e.p.categoryRows.filter((r) => r.component === "BREAK").reduce((n, r) => n + r.durationMs, 0),
  ).toBe(H);
});
it("includes every selected employee's exact approval in a complete multi-employee batch", async () => {
  const f = await payrollFixture(owner);
  await saveOvertimePolicy(f.admin, {
    ...review(),
    userId: f.manager.userId,
    version: 0,
    effectiveAt: new Date(f.anchor).toISOString(),
    anchorAt: new Date(f.anchor).toISOString(),
    timezone: f.employee.timezone,
    employerName: "Synthetic employer",
    scopeConfirmed: true,
    locationIds: [f.locationId],
    eligibility: "ELIGIBLE",
    breakTreatment: "UNPAID",
    warningHours: 36,
  });
  await recordedTimeShift(
    owner,
    f.manager,
    f.locationId,
    new Date(f.anchor + 9 * H),
    new Date(f.anchor + 17 * H),
  );
  const sheet = await createTimeSheet(f.manager, {
    ...review(),
    userId: f.manager.userId,
    from: f.from,
    through: f.through,
  });
  await approvePayrollSheet({ ...f, employee: f.manager, manager: f.admin }, sheet.id, 1);
  const d = selection(f, { employeeIds: [f.employee.userId, f.manager.userId] }),
    p = await previewTimeReport(f.manager, d);
  expect(p.ready).toBe(true);
  const e = await captureTimeExport(f.manager, {
    ...d,
    ...review(),
    previewFingerprint: p.previewFingerprint,
    supersedesId: "",
  });
  expect(await owner.timePayrollExportSheet.count({ where: { exportId: e.id } })).toBe(2);
  expect(categoryTotals(p.categoryRows).paidCategoryMs).toBe(53 * H);
});
