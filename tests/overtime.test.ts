import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { hash } from "../src/lib/accounting/sources";
import { saveOvertimePolicy } from "../src/lib/time-clock/overtime-service";
import { overtimeEvidence } from "../src/lib/time-clock/overtime-source";
import { HOUR_MS as H, WEEK_MS as W, weekStart } from "../src/lib/time-clock/overtime-contract";
import {
  reviewAccess,
  createTimeSheet,
  previewTimeSheet,
  changeTimeSheet,
} from "../src/lib/time-clock/review-service";
import { timeReviewSource, workedTimeEvidence } from "../src/lib/time-clock/review-source";
import {
  saveHoliday,
  adoptPayCategories,
  requestPayEntry,
  decidePayEntry,
} from "../src/lib/time-clock/pay-service";
import { payTimeWorkspace } from "../src/lib/time-clock/pay-workspace";
import {
  recordedTimeShift,
  reviewedTimeFixture,
  timeReview as review,
} from "./helpers/timekeeping-fixture";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
const iso = (n: number) => new Date(n).toISOString();
async function fixture() {
  const f = await reviewedTimeFixture(owner);
  const anchor = weekStart(Date.now(), Date.parse("1970-01-05T00:00:00Z")) - 2 * W;
  return {
    ...f,
    anchor,
    from: iso(anchor).slice(0, 10),
    through: iso(anchor + W - 1).slice(0, 10),
  };
}
type F = Awaited<ReturnType<typeof fixture>>;
function policy(f: F, extra = {}) {
  return {
    ...review(),
    userId: f.employee.userId,
    version: 0,
    effectiveAt: iso(f.anchor),
    anchorAt: iso(f.anchor),
    timezone: "UTC",
    employerName: "Synthetic employer",
    scopeConfirmed: true,
    locationIds: [f.locationId],
    eligibility: "ELIGIBLE",
    breakTreatment: "UNPAID",
    warningHours: 36,
    ...extra,
  };
}
async function shifts(f: F, hours: number[], offset = 0, location = f.locationId) {
  for (const [i, h] of hours.entries())
    await recordedTimeShift(
      owner,
      f.employee,
      location,
      new Date(f.anchor + offset + i * 24 * H + 9 * H),
      new Date(f.anchor + offset + i * 24 * H + (9 + h) * H),
    );
}
async function source(f: F) {
  return inPractice(f.employee.practiceId, async (tx) => {
    await reviewAccess(tx, f.employee);
    return timeReviewSource(tx, f.employee.practiceId, f.employee.userId, iso(Date.now()));
  });
}
async function evidence(f: F, from = f.anchor, to = f.anchor + W) {
  return overtimeEvidence(await source(f), iso(from), iso(to), iso(Date.now()));
}
async function approve(f: F, from = f.from, through = f.through) {
  const s = await createTimeSheet(f.employee, {
    ...review(),
    userId: f.employee.userId,
    from,
    through,
  });
  for (const [ctx, version, kind] of [
    [f.employee, 1, "SUBMIT"],
    [f.manager, 2, "APPROVE"],
  ] as const) {
    const p = await previewTimeSheet(ctx, { sheetId: s.id, version });
    await changeTimeSheet(ctx, {
      ...review(),
      sheetId: s.id,
      version,
      kind,
      previewFingerprint: p.fingerprint,
    });
  }
  return s;
}
it("classifies 45 actual hours once into 40 regular plus five overtime with source pieces", async () => {
  const f = await fixture();
  await saveOvertimePolicy(f.manager, policy(f));
  await shifts(f, [9, 9, 9, 9, 9]);
  const e = await evidence(f);
  expect(e.payrollReady).toBe(true);
  expect(e.regularMs).toBe(40 * H);
  expect(e.overtimeMs).toBe(5 * H);
  expect(e.weeks[0].pieces.at(-1)).toMatchObject({ regularMs: 4 * H, overtimeMs: 5 * H });
  expect(e.warnings[0]).toContain("40-hour threshold reached");
});
it("keeps 36 work plus eight approved PTO out of the weekly overtime counter", async () => {
  const f = await fixture();
  await saveOvertimePolicy(f.manager, policy(f));
  await shifts(f, [9, 9, 9, 9]);
  await adoptPayCategories(f.manager, review());
  const w = await payTimeWorkspace(f.employee);
  const r = await requestPayEntry(f.employee, {
    ...review(),
    userId: f.employee.userId,
    mode: "ENTRY",
    supersedesId: "",
    categoryId: w.eligibleCategories.find((c) => c.code === "PTO")!.id,
    locationId: f.locationId,
    timezone: f.employee.timezone,
    startedAt: iso(f.anchor + 4 * 24 * H + 16 * H),
    endedAt: iso(f.anchor + 5 * 24 * H),
    holidayId: "",
    leaveId: "",
    workedSourceKey: "",
    basisFingerprint: w.basisFingerprint,
  });
  await decidePayEntry(f.manager, { ...review(), entryId: r.id, kind: "APPROVED" });
  await decidePayEntry(f.employee, { ...review(), entryId: r.id, kind: "ACKNOWLEDGED" });
  const e = await evidence(f);
  expect(e.regularMs).toBe(36 * H);
  expect(e.overtimeMs).toBe(0);
  expect(e.weeks[0].pay.paidNonWorkedMs).toBe(8 * H);
  expect(e.warnings[0]).toContain("Approaching");
});
it("aggregates authorized employer clinics instead of restarting the count per clinic", async () => {
  const f = await fixture(),
    l = await owner.location.create({
      data: { practiceId: f.employee.practiceId, name: "Second", address: "Synthetic" },
    });
  await owner.staffProfile.updateMany({
    where: { practiceId: f.employee.practiceId, userId: f.employee.userId },
    data: { locationIds: [f.locationId, l.id], version: { increment: 1 } },
  });
  await saveOvertimePolicy(f.manager, policy(f, { locationIds: [f.locationId, l.id] }));
  await shifts(f, [9, 9, 9]);
  await shifts(f, [9, 9], 3 * 24 * H, l.id);
  expect((await evidence(f)).overtimeMs).toBe(5 * H);
});
it("splits a week across pay periods without restarting its counter or double-counting hours", async () => {
  const f = await fixture();
  await saveOvertimePolicy(f.manager, policy(f));
  await shifts(f, [9, 9, 9, 9, 9]);
  const a = await evidence(f, f.anchor, f.anchor + 4 * 24 * H),
    b = await evidence(f, f.anchor + 4 * 24 * H, f.anchor + W);
  expect(a.regularMs).toBe(36 * H);
  expect(a.overtimeMs).toBe(0);
  expect(b.regularMs).toBe(4 * H);
  expect(b.overtimeMs).toBe(5 * H);
  expect(a.weeks[0].rows.length).toBe(5);
  expect(b.weeks[0].rows.length).toBe(5);
});
it("does not average hours across weeks", async () => {
  const f = await fixture();
  await saveOvertimePolicy(f.manager, policy(f));
  await shifts(f, [9, 9, 9, 9, 9]);
  await shifts(f, [5], W);
  const e = await evidence(f, f.anchor, f.anchor + 2 * W);
  expect(e.regularMs).toBe(45 * H);
  expect(e.overtimeMs).toBe(5 * H);
  expect(e.weeks).toHaveLength(2);
});
it("counts reviewed paid breaks but preserves original work and break evidence", async () => {
  const f = await fixture();
  await saveOvertimePolicy(f.manager, policy(f, { breakTreatment: "PAID" }));
  await shifts(f, [9, 9, 9, 9, 9]);
  const s = await source(f),
    row = s.rows[0],
    start = Date.parse(row.startedAt);
  row.punches = [
    row.punches[0],
    {
      ...row.punches[0],
      id: "break-start",
      sequence: 2,
      kind: "BREAK_START",
      occurredAt: iso(start + H),
    },
    {
      ...row.punches[0],
      id: "break-end",
      sequence: 3,
      kind: "BREAK_END",
      occurredAt: iso(start + 2 * H),
    },
    { ...row.punches.at(-1)!, sequence: 4 },
  ];
  const paid = overtimeEvidence(s, iso(f.anchor), iso(f.anchor + W), iso(Date.now()));
  expect(paid.weeks[0].workMs).toBe(44 * H);
  expect(paid.paidBreakMs).toBe(H);
  expect(paid.overtimeMs).toBe(5 * H);
  s.policies[0].breakTreatment = "UNPAID";
  const unpaid = overtimeEvidence(s, iso(f.anchor), iso(f.anchor + W), iso(Date.now()));
  expect(unpaid.paidBreakMs).toBe(0);
  expect(unpaid.overtimeMs).toBe(4 * H);
});
it("keeps fixed 168-hour UTC boundaries across DST and clips cross-week sources", async () => {
  const f = await fixture();
  await saveOvertimePolicy(f.manager, policy(f));
  await shifts(f, [2]);
  const s = await source(f),
    anchor = Date.parse("2026-03-02T07:00:00Z");
  s.policies[0] = {
    ...s.policies[0],
    anchorAt: iso(anchor),
    effectiveAt: iso(anchor),
    timezone: "America/Boise",
  };
  const r = s.rows[0];
  r.startedAt = "2026-03-09T06:00:00Z";
  r.endedAt = "2026-03-09T09:00:00Z";
  r.punches = [
    { ...r.punches[0], occurredAt: r.startedAt },
    { ...r.punches.at(-1)!, occurredAt: r.endedAt },
  ];
  const e = overtimeEvidence(s, iso(anchor), iso(anchor + 2 * W), "2026-03-20T00:00:00Z");
  expect(e.weeks.map((w) => Date.parse(w.endsAt) - Date.parse(w.startsAt))).toEqual([W, W]);
  expect(e.weeks[0].workMs).toBe(H);
  expect(e.weeks[1].workMs).toBe(2 * H);
});
it("flags unresolved eligibility, breaks, employer scope and excluded locations instead of assuming zero", async () => {
  const f = await fixture();
  await saveOvertimePolicy(
    f.manager,
    policy(f, { eligibility: "UNKNOWN", breakTreatment: "UNREVIEWED", scopeConfirmed: false }),
  );
  await shifts(f, [8]);
  const s = await source(f);
  s.policies[0].locationIds = [];
  const e = overtimeEvidence(s, iso(f.anchor), iso(f.anchor + W), iso(Date.now()));
  expect(e.payrollReady).toBe(false);
  expect(e.issues.map((x) => x.code)).toEqual(
    expect.arrayContaining([
      "ELIGIBILITY_REVIEW",
      "BREAK_POLICY",
      "EMPLOYER_SCOPE",
      "LOCATION_SCOPE",
    ]),
  );
});
it("allows attendance-only review while keeping unassigned payroll hours explicitly unclassified", async () => {
  const f = await fixture();
  await shifts(f, [8]);
  const s = await source(f),
    e = workedTimeEvidence(
      s,
      f.employee.practiceId,
      f.employee.userId,
      f.from,
      f.through,
      "UTC",
      iso(Date.now()),
    );
  expect(e.issues).toHaveLength(0);
  expect(e.overtime.payrollReady).toBe(false);
  expect(e.overtime.regularMs).toBeNull();
  await approve(f);
});
it("requires complete weeks and resolves pending time outside the selected period", async () => {
  const f = await fixture();
  await saveOvertimePolicy(f.manager, policy(f));
  await shifts(f, [8]);
  const s = await source(f);
  const current = weekStart(Date.now(), f.anchor);
  s.policies[0].effectiveAt = iso(current);
  s.policies[0].anchorAt = iso(current);
  expect(
    overtimeEvidence(s, iso(current), iso(current + W), iso(Date.now())).issues.some(
      (i) => i.code === "WORKWEEK_INCOMPLETE",
    ),
  ).toBe(true);
  s.policies[0].effectiveAt = iso(f.anchor);
  s.policies[0].anchorAt = iso(f.anchor);
  s.rows[0].acknowledged = false;
  const e = overtimeEvidence(
    s,
    iso(f.anchor + 4 * 24 * H),
    iso(f.anchor + 5 * 24 * H),
    iso(Date.now()),
  );
  expect(e.issues.some((i) => i.code === "WEEK_ACKNOWLEDGEMENT")).toBe(true);
});
it("supports explicit reviewed exemption without inventing overtime eligibility", async () => {
  const f = await fixture();
  await saveOvertimePolicy(f.manager, policy(f, { eligibility: "EXEMPT" }));
  await shifts(f, [9, 9, 9, 9, 9]);
  const e = await evidence(f);
  expect(e.regularMs).toBe(45 * H);
  expect(e.overtimeMs).toBe(0);
  expect(e.weeks[0].eligibleMs).toBe(0);
  expect(e.payrollReady).toBe(true);
});
it("preserves earlier evidence when future policy versions are added and rejects stale versions", async () => {
  const f = await fixture();
  const d = policy(f);
  await saveOvertimePolicy(f.manager, d);
  await shifts(f, [9]);
  const before = hash(await evidence(f));
  await saveOvertimePolicy(
    f.manager,
    policy(f, { version: 1, effectiveAt: iso(f.anchor + W), breakTreatment: "PAID" }),
  );
  expect(hash(await evidence(f))).toBe(before);
  await expect(saveOvertimePolicy(f.manager, policy(f, { version: 1 }))).rejects.toThrow(/changed/);
});
it("rejects midweek policy starts and anchor resets that would split established weeks", async () => {
  const f = await fixture();
  await expect(
    saveOvertimePolicy(f.manager, policy(f, { effectiveAt: iso(f.anchor + H) })),
  ).rejects.toThrow(/168-hour/);
  await saveOvertimePolicy(f.manager, policy(f));
  await expect(
    saveOvertimePolicy(
      f.manager,
      policy(f, { version: 1, effectiveAt: iso(f.anchor + W + H), anchorAt: iso(f.anchor + H) }),
    ),
  ).rejects.toThrow(/prior workweeks/);
});
it("freezes complete-week dependencies and protects earlier hours outside an approved partial period", async () => {
  const f = await fixture();
  await saveOvertimePolicy(f.manager, policy(f));
  await shifts(f, [9, 9, 9, 9, 9]);
  const friday = iso(f.anchor + 4 * 24 * H).slice(0, 10),
    s = await approve(f, friday, friday);
  const stored = await owner.timeSheet.findUniqueOrThrow({ where: { id: s.id } });
  expect((stored.snapshot as any).overtime.overtimeMs).toBe(5 * H);
  await expect(
    recordedTimeShift(
      owner,
      f.employee,
      f.locationId,
      new Date(f.anchor + 24 * H + H),
      new Date(f.anchor + 24 * H + 2 * H),
    ),
  ).rejects.toThrow(/dependent workweek/);
  await expect(
    saveOvertimePolicy(f.manager, policy(f, { version: 1, breakTreatment: "PAID" })),
  ).rejects.toThrow(/Reopen/);
  await changeTimeSheet(f.manager, {
    ...review(),
    sheetId: s.id,
    version: 3,
    kind: "REOPEN",
    previewFingerprint: "",
  });
  await saveOvertimePolicy(f.manager, policy(f, { version: 1, breakTreatment: "PAID" }));
  const old = await owner.timeSheetEvent.findFirstOrThrow({
    where: { sheetId: s.id, kind: "APPROVE" },
  });
  expect(old.snapshot).toEqual(stored.snapshot);
});
it("requires manager authority, current membership and practice-local location ownership", async () => {
  const f = await fixture();
  await expect(saveOvertimePolicy(f.employee, policy(f))).rejects.toThrow(/manager/);
  const other = await fixture();
  await expect(
    saveOvertimePolicy(f.manager, policy(f, { locationIds: [other.locationId] })),
  ).rejects.toThrow(/locations/);
  await owner.membership.update({
    where: { userId_practiceId: { practiceId: f.manager.practiceId, userId: f.manager.userId } },
    data: { timekeepingManager: false },
  });
  await expect(saveOvertimePolicy(f.manager, policy(f))).rejects.toThrow(/manager/);
});
it("enforces immutable policy rows, personal RLS and portal isolation", async () => {
  const f = await fixture(),
    p = await saveOvertimePolicy(f.manager, policy(f));
  await expect(
    owner.timePayPolicy.update({ where: { id: p.id }, data: { reason: "Attempt mutation" } }),
  ).rejects.toThrow();
  await inPractice(f.employee.practiceId, async (tx) => {
    await reviewAccess(tx, f.employee);
    expect(await tx.timePayPolicy.count()).toBe(1);
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic-portal',true)`;
    expect(await tx.timePayPolicy.count()).toBe(0);
  });
  await inPractice(f.employee.practiceId, async (tx) => {
    await reviewAccess(tx, f.admin);
    expect(await tx.timePayPolicy.count()).toBe(0);
  });
});

it("blocks assigned unresolved policies from submission instead of freezing misleading zero overtime", async () => {
  const f = await fixture();
  await saveOvertimePolicy(f.manager, policy(f, { eligibility: "UNSUPPORTED" }));
  await shifts(f, [8]);
  const sheet = await createTimeSheet(f.employee, {
    ...review(),
    userId: f.employee.userId,
    from: f.from,
    through: f.through,
  });
  const preview = await previewTimeSheet(f.employee, { sheetId: sheet.id, version: 1 });
  expect(preview.overtime.payrollReady).toBe(false);
  expect(preview.issues.some((i) => i.code === "ELIGIBILITY_REVIEW")).toBe(true);
  await expect(
    changeTimeSheet(f.employee, {
      ...review(),
      sheetId: sheet.id,
      version: 1,
      kind: "SUBMIT",
      previewFingerprint: preview.fingerprint,
    }),
  ).rejects.toThrow(/workweek policy exceptions/);
});
it("protects holiday recognition outside a partial approved sheet but within its full-week evidence", async () => {
  const f = await fixture();
  await saveOvertimePolicy(f.manager, policy(f));
  await shifts(f, [9, 9, 9, 9, 9]);
  const friday = iso(f.anchor + 4 * 24 * H).slice(0, 10);
  await approve(f, friday, friday);
  await expect(
    saveHoliday(f.manager, {
      ...review(),
      calendarCode: "CLINIC",
      day: f.from,
      version: 0,
      name: "Earlier holiday recognition",
      active: true,
      defaultMinutes: 480,
      eligibleUserIds: [],
    }),
  ).rejects.toThrow(/Reopen/);
});
