import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { can } from "../src/lib/auth";
import { timeClockWorkspace, punchClock, clockAccess } from "../src/lib/time-clock/service";
import { timesheetWorkspace } from "../src/lib/time-clock/review-workspace";
import {
  requestTimeCorrection,
  decideTimeCorrection,
  createTimeSheet,
  previewTimeSheet,
  changeTimeSheet,
  grantTimekeepingManager,
  reviewAccess,
} from "../src/lib/time-clock/review-service";
import { correctedIntervals } from "../src/lib/time-clock/review-contract";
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
const fixture = () => reviewedTimeFixture(owner);
type F = Awaited<ReturnType<typeof fixture>>;
async function proposal(f: F, sessionId = "", extra = {}) {
  const w = await timesheetWorkspace(f.employee),
    d = {
      ...review(),
      userId: f.employee.userId,
      sessionId,
      supersedesId: "",
      locationId: f.locationId,
      timezone: f.employee.timezone,
      startedAt: f.start.toISOString(),
      endedAt: f.end.toISOString(),
      breaks: [],
      basisFingerprint: w.basisFingerprint,
      ...extra,
    };
  return { ...(await requestTimeCorrection(f.employee, d)), d };
}
async function decide(f: F, id: string, kind = "APPROVED") {
  return decideTimeCorrection(kind === "ACKNOWLEDGED" ? f.employee : f.manager, {
    ...review(),
    correctionId: id,
    kind,
  });
}
async function sheet(f: F) {
  return createTimeSheet(f.employee, {
    ...review(),
    userId: f.employee.userId,
    from: f.day,
    through: f.day,
  });
}
async function step(f: F, id: string, version: number, kind: string) {
  const p = ["SUBMIT", "APPROVE"].includes(kind)
    ? await previewTimeSheet(kind === "SUBMIT" ? f.employee : f.manager, { sheetId: id, version })
    : null;
  return changeTimeSheet(kind === "SUBMIT" ? f.employee : f.manager, {
    ...review(),
    sheetId: id,
    version,
    kind,
    previewFingerprint: p?.fingerprint || "",
  });
}
it("normalizes correction intervals and rejects ambiguous/nonexistent local times and invalid breaks", () => {
  expect(
    correctedIntervals(
      {
        startedAt: "2026-06-15T09:00",
        endedAt: "2026-06-15T17:00",
        timezone: "America/Boise",
        breaks: [],
      },
      "2026-07-01T00:00:00Z",
    ).startedAt,
  ).toBe("2026-06-15T15:00:00.000Z");
  for (const start of ["2026-03-08T02:30", "2026-11-01T01:30"])
    expect(() =>
      correctedIntervals(
        { startedAt: start, endedAt: "2026-11-02T12:00", timezone: "America/Boise", breaks: [] },
        "2026-11-03T00:00:00Z",
      ),
    ).toThrow();
  expect(() =>
    correctedIntervals(
      {
        startedAt: "2026-06-15T09:00",
        endedAt: "2026-06-15T17:00",
        timezone: "America/Boise",
        breaks: [{ startsAt: "2026-06-15T08:00", endsAt: "2026-06-15T10:00" }],
      },
      "2026-07-01T00:00:00Z",
    ),
  ).toThrow();
});
it("records requests, independent decisions and employee acknowledgement without changing original punches", async () => {
  const f = await fixture(),
    s = await recordedTimeShift(owner, f.employee, f.locationId, f.start, f.end),
    p = await proposal(f, s.id, {
      breaks: [
        {
          startsAt: new Date(+f.start + 3 * 3600000).toISOString(),
          endsAt: new Date(+f.start + 3.5 * 3600000).toISOString(),
        },
      ],
    });
  await decide(f, p.id);
  let w = await timesheetWorkspace(f.employee);
  expect(w.rows[0].workMs).toBe(7.5 * 3600000);
  expect(w.rows[0].acknowledged).toBe(false);
  await decide(f, p.id, "ACKNOWLEDGED");
  w = await timesheetWorkspace(f.employee);
  expect(w.rows[0].acknowledged).toBe(true);
  expect(await owner.timeClockPunch.count({ where: { sessionId: s.id } })).toBe(2);
  expect((await owner.timeClockSession.findUniqueOrThrow({ where: { id: s.id } })).endedAt).toEqual(
    f.end,
  );
});
it("resolves a missing clock-out with an approved interval and releases the original open slot", async () => {
  const f = await fixture(),
    s = await recordedTimeShift(owner, f.employee, f.locationId, f.start),
    p = await proposal(f, s.id);
  await decide(f, p.id);
  const raw = await owner.timeClockSession.findUniqueOrThrow({ where: { id: s.id } });
  expect(raw.status).toBe("WORKING");
  expect(raw.endedAt).toBeNull();
  expect(raw.resolutionId).toBe(p.id);
  expect(await owner.timeClockPunch.count({ where: { sessionId: s.id } })).toBe(1);
  const w = await timeClockWorkspace(f.employee);
  expect(w.current).toBeNull();
  expect(w.history[0].workMs).toBe(8 * 3600000);
  const profile = await owner.staffProfile.findFirstOrThrow({
    where: { practiceId: f.employee.practiceId, userId: f.employee.userId },
  });
  await punchClock(f.employee, {
    kind: "CLOCK_IN",
    operationKey: randomUUID(),
    sessionId: "",
    version: 0,
    timezone: f.employee.timezone,
    profileId: profile.id,
    profileVersion: profile.version,
    locationId: f.locationId,
  });
  expect((await timeClockWorkspace(f.employee)).current).not.toBeNull();
});
it("submits and approves frozen timesheets, requires reopening before corrections and retains old approvals", async () => {
  const f = await fixture();
  await recordedTimeShift(owner, f.employee, f.locationId, f.start, f.end);
  const s = await sheet(f);
  await step(f, s.id, 1, "SUBMIT");
  await step(f, s.id, 2, "APPROVE");
  const old = await owner.timeSheetEvent.findFirstOrThrow({
      where: { sheetId: s.id, kind: "APPROVE" },
    }),
    raw = await owner.timeClockSession.findFirstOrThrow({
      where: { practiceId: f.employee.practiceId, userId: f.employee.userId },
    }),
    p = await proposal(f, raw.id, { endedAt: new Date(+f.end - 3600000).toISOString() });
  await expect(decide(f, p.id)).rejects.toThrow(/Reopen|approved timesheet/);
  await step(f, s.id, 3, "REOPEN");
  await decide(f, p.id);
  await decide(f, p.id, "ACKNOWLEDGED");
  await step(f, s.id, 4, "SUBMIT");
  await step(f, s.id, 5, "APPROVE");
  expect(
    (await owner.timeSheetEvent.findUniqueOrThrow({ where: { id: old.id } })).snapshot,
  ).toEqual(old.snapshot);
  const w = await timesheetWorkspace(f.employee, { sheet: s.id });
  expect(w.sheet?.savedEvidence.workMs).toBe(7 * 3600000);
  expect(w.sheet?.events.map((e) => e.kind)).toEqual([
    "APPROVE",
    "SUBMIT",
    "REOPEN",
    "APPROVE",
    "SUBMIT",
    "CREATE",
  ]);
});
it("blocks unacknowledged, open and pending evidence without treating it as approved hours", async () => {
  const f = await fixture(),
    s = await sheet(f),
    p = await proposal(f);
  let preview = await previewTimeSheet(f.employee, { sheetId: s.id, version: 1 });
  expect(preview.issues.some((i) => i.code === "PENDING_CORRECTION")).toBe(true);
  await decide(f, p.id);
  preview = await previewTimeSheet(f.employee, { sheetId: s.id, version: 1 });
  expect(preview.issues.some((i) => i.code === "ACKNOWLEDGEMENT_REQUIRED")).toBe(true);
  await expect(step(f, s.id, 1, "SUBMIT")).rejects.toThrow(/Resolve/);
  await decide(f, p.id, "ACKNOWLEDGED");
  await step(f, s.id, 1, "SUBMIT");
});
it("rejects stale proposals and stale submitted evidence and allows an attributed return", async () => {
  const f = await fixture(),
    p = await proposal(f);
  await recordedTimeShift(
    owner,
    f.employee,
    f.locationId,
    new Date(+f.end + 3600000),
    new Date(+f.end + 7200000),
  );
  await expect(decide(f, p.id)).rejects.toThrow(/changed after/);
  await decide(f, p.id, "REJECTED");
  const s = await sheet(f);
  await step(f, s.id, 1, "SUBMIT");
  const q = await proposal(f);
  await decide(f, q.id);
  await decide(f, q.id, "ACKNOWLEDGED");
  await expect(step(f, s.id, 2, "APPROVE")).rejects.toThrow(/submitted evidence changed/);
  await step(f, s.id, 2, "RETURN");
  await step(f, s.id, 3, "SUBMIT");
  await step(f, s.id, 4, "APPROVE");
});
it("prevents correction overlap, stale competing approvals and employee self-approval", async () => {
  const f = await fixture(),
    a = await proposal(f),
    b = await proposal(f);
  const result = await Promise.allSettled([decide(f, a.id), decide(f, b.id)]);
  expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const accepted = result[0].status === "fulfilled" ? a : b;
  await decide(f, accepted.id, "ACKNOWLEDGED");
  const overlap = await proposal(f);
  await expect(decide(f, overlap.id)).rejects.toThrow(/overlaps/);
  await grantTimekeepingManager(f.admin, {
    ...review(),
    userId: f.employee.userId,
    version: 1,
    enabled: true,
  });
  await expect(
    decideTimeCorrection(f.employee, { ...review(), correctionId: overlap.id, kind: "APPROVED" }),
  ).rejects.toThrow(/Another authorized manager/);
});
it("keeps manager access independent of clinical roles and revokes it immediately", async () => {
  const f = await fixture();
  expect(can(f.manager, "patients")).toBe(false);
  await timesheetWorkspace(f.manager, { employee: f.employee.userId }, true);
  await expect(
    timesheetWorkspace(f.employee, { employee: f.manager.userId }, true),
  ).rejects.toThrow(/manager/);
  await grantTimekeepingManager(f.admin, {
    ...review(),
    userId: f.manager.userId,
    version: 1,
    enabled: false,
  });
  await expect(
    timesheetWorkspace(f.manager, { employee: f.employee.userId }, true),
  ).rejects.toThrow(/manager/);
  await expect(
    grantTimekeepingManager(f.manager, {
      ...review(),
      userId: f.employee.userId,
      version: 1,
      enabled: true,
    }),
  ).rejects.toThrow();
});
it("enforces personal, tenant and portal visibility and denies manager acknowledgement for an employee", async () => {
  const f = await fixture(),
    other = await fixture(),
    p = await proposal(f);
  await expect(
    decideTimeCorrection(other.manager, { ...review(), correctionId: p.id, kind: "APPROVED" }),
  ).rejects.toThrow(/unavailable/);
  await decide(f, p.id);
  await expect(
    decideTimeCorrection(f.manager, { ...review(), correctionId: p.id, kind: "ACKNOWLEDGED" }),
  ).rejects.toThrow();
  await inPractice(f.employee.practiceId, async (tx) => {
    await clockAccess(tx, f.manager);
    expect(await tx.timeCorrection.count()).toBe(0);
    await reviewAccess(tx, f.manager, f.employee.userId, true);
    expect(await tx.timeCorrection.count()).toBe(1);
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
    expect(await tx.timeCorrection.count()).toBe(0);
  });
});
it("deduplicates reviewed writes and preserves immutable proposals, decisions and review history", async () => {
  const f = await fixture(),
    p = await proposal(f);
  expect(await requestTimeCorrection(f.employee, p.d)).toEqual({ id: p.id });
  await decide(f, p.id);
  await expect(
    owner.timeCorrection.update({ where: { id: p.id }, data: { reason: "Changed" } }),
  ).rejects.toThrow();
  await expect(
    owner.timeCorrectionEvent.deleteMany({ where: { correctionId: p.id } }),
  ).rejects.toThrow();
  const s = await sheet(f);
  await expect(
    owner.timeSheet.update({ where: { id: s.id }, data: { state: "SUBMITTED", version: 2 } }),
  ).rejects.toThrow();
  await expect(owner.timeSheet.delete({ where: { id: s.id } })).rejects.toThrow();
});
it("preserves approved correction revisions and requires acknowledgement of the latest replacement", async () => {
  const f = await fixture(),
    a = await proposal(f);
  await decide(f, a.id);
  await decide(f, a.id, "ACKNOWLEDGED");
  const b = await proposal(f, "", {
    supersedesId: a.id,
    endedAt: new Date(+f.end - 3600000).toISOString(),
  });
  await decide(f, b.id);
  let w = await timesheetWorkspace(f.employee);
  expect(w.rows).toHaveLength(1);
  expect(w.rows[0].workMs).toBe(7 * 3600000);
  expect(w.rows[0].acknowledged).toBe(false);
  await decide(f, b.id, "ACKNOWLEDGED");
  w = await timesheetWorkspace(f.employee);
  expect(w.corrections.filter((c) => c.state === "APPROVED")).toHaveLength(2);
  expect(w.rows[0].correctionId).toBe(b.id);
});
it("rejects direct writes into approved time and preserves exact employee-submitted evidence", async () => {
  const f = await fixture();
  await recordedTimeShift(owner, f.employee, f.locationId, f.start, f.end);
  const s = await sheet(f);
  await step(f, s.id, 1, "SUBMIT");
  await inPractice(f.employee.practiceId, async (tx) => {
    await reviewAccess(tx, f.manager, f.employee.userId, true);
    await expect(
      tx.timeSheet.update({
        where: { id: s.id },
        data: {
          state: "APPROVED",
          version: 3,
          fingerprint: "0".repeat(64),
          actorId: f.manager.userId,
          actorName: f.manager.name,
        },
      }),
    ).rejects.toThrow(/exact employee/);
  });
  await step(f, s.id, 2, "APPROVE");
  const profile = await owner.staffProfile.findFirstOrThrow({
    where: { practiceId: f.employee.practiceId, userId: f.employee.userId },
  });
  await expect(
    owner.timeClockSession.create({
      data: {
        practiceId: f.employee.practiceId,
        userId: f.employee.userId,
        staffId: profile.id,
        staffName: profile.displayName,
        locationId: f.locationId,
        locationName: "Main clinic",
        timezone: f.employee.timezone,
        startedAt: new Date(+f.start - 3600000),
        lastPunchAt: new Date(+f.start - 3600000),
      },
    }),
  ).rejects.toThrow(/Reopen/);
});
it("bounds period ranges, rejects overlap and prevents current-day approval", async () => {
  const f = await fixture(),
    w = await timesheetWorkspace(f.employee),
    s = await sheet(f);
  await expect(sheet(f)).rejects.toThrow(/overlap/);
  await expect(
    createTimeSheet(f.employee, {
      ...review(),
      userId: f.employee.userId,
      from: "2026-01-01",
      through: "2026-03-01",
    }),
  ).rejects.toThrow(/1–31/);
  const t = await createTimeSheet(f.employee, {
    ...review(),
    userId: f.employee.userId,
    from: w.today,
    through: w.today,
  });
  await step(f, t.id, 1, "SUBMIT");
  await expect(step(f, t.id, 2, "APPROVE")).rejects.toThrow(/elapsed/);
  expect((await owner.timeSheet.findUniqueOrThrow({ where: { id: s.id } })).state).toBe("DRAFT");
});
it("withdraws employee requests and blocks delegated access after membership deactivation", async () => {
  const f = await fixture(),
    p = await proposal(f);
  await decideTimeCorrection(f.employee, { ...review(), correctionId: p.id, kind: "WITHDRAWN" });
  expect((await timesheetWorkspace(f.employee)).corrections[0].state).toBe("WITHDRAWN");
  await expect(decide(f, p.id)).rejects.toThrow(/state changed/);
  await owner.membership.update({
    where: { userId_practiceId: { practiceId: f.manager.practiceId, userId: f.manager.userId } },
    data: { active: false },
  });
  await expect(
    timesheetWorkspace(f.manager, { employee: f.employee.userId }, true),
  ).rejects.toThrow(/access changed/);
});
