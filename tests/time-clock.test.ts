import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { can, type Context } from "../src/lib/auth";
import { clockDurations, type Punch } from "../src/lib/time-clock/contract";
import {
  punchClock,
  timeClockWorkspace,
  clockAccess,
  clockNow,
} from "../src/lib/time-clock/service";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
const ps = (input: [string, string][]): Punch[] =>
  input.map(([kind, occurredAt], i) => ({
    id: String(i),
    sequence: i + 1,
    kind,
    occurredAt,
    actorName: "Synthetic employee",
  }));
it("keeps actual work and break milliseconds distinct without rounding", () => {
  const t = clockDurations(
    ps([
      ["CLOCK_IN", "2026-06-15T15:00:00.100Z"],
      ["BREAK_START", "2026-06-15T16:00:00.200Z"],
      ["BREAK_END", "2026-06-15T16:15:00.300Z"],
      ["CLOCK_OUT", "2026-06-15T17:00:00.400Z"],
    ]),
    "2026-06-15T18:00:00Z",
  );
  expect(t).toEqual({ workMs: 6300200, breakMs: 900100, elapsedMs: 7200300, state: "CLOSED" });
});
it("handles spring/fall DST using elapsed instants rather than wall-clock subtraction", () => {
  const spring = clockDurations(
      ps([
        ["CLOCK_IN", "2026-03-08T08:30:00Z"],
        ["CLOCK_OUT", "2026-03-08T09:30:00Z"],
      ]),
      "2026-03-09T00:00:00Z",
    ),
    fall = clockDurations(
      ps([
        ["CLOCK_IN", "2026-11-01T07:30:00Z"],
        ["CLOCK_OUT", "2026-11-01T09:30:00Z"],
      ]),
      "2026-11-02T00:00:00Z",
    );
  expect(spring.workMs).toBe(3600000);
  expect(fall.workMs).toBe(7200000);
});
it("clips an overnight shift to a clinic day and closes a recorded break explicitly at clock-out", () => {
  const punches = ps([
      ["CLOCK_IN", "2026-06-15T04:00:00Z"],
      ["BREAK_START", "2026-06-15T05:30:00Z"],
      ["CLOCK_OUT", "2026-06-15T07:00:00Z"],
    ]),
    t = clockDurations(
      punches,
      "2026-06-15T08:00:00Z",
      "2026-06-15T06:00:00Z",
      "2026-06-16T06:00:00Z",
    );
  expect(t.workMs).toBe(0);
  expect(t.breakMs).toBe(3600000);
});
it("rejects missing, duplicate, out-of-order and future punch evidence", () => {
  for (const p of [
    ps([["BREAK_START", "2026-06-15T01:00:00Z"]]),
    ps([
      ["CLOCK_IN", "2026-06-15T02:00:00Z"],
      ["CLOCK_OUT", "2026-06-15T01:00:00Z"],
    ]),
    ps([["CLOCK_IN", "2027-06-15T01:00:00Z"]]),
    [{ ...ps([["CLOCK_IN", "2026-06-15T01:00:00Z"]])[0], sequence: 2 }],
  ])
    expect(() => clockDurations(p, "2026-06-15T08:00:00Z")).toThrow();
});
async function fixture(roles: Context["roles"] = ["FRONT_DESK"]) {
  const p = await owner.practice.create({
      data: {
        id: "clock-" + randomUUID(),
        name: "Synthetic time clock",
        timezone: "America/Boise",
        address: "Synthetic",
      },
    }),
    user = await owner.user.create({
      data: {
        id: "clock-user-" + randomUUID(),
        name: "Synthetic employee",
        email: randomUUID() + "@example.test",
        passwordHash: "unused",
      },
    });
  await owner.membership.create({ data: { practiceId: p.id, userId: user.id, roles } });
  const l = await owner.location.create({
      data: { practiceId: p.id, name: "Main", address: "Synthetic" },
    }),
    l2 = await owner.location.create({
      data: { practiceId: p.id, name: "Annex", address: "Synthetic" },
    }),
    profile = await owner.staffProfile.create({
      data: {
        practiceId: p.id,
        userId: user.id,
        displayName: "Synthetic employee",
        functionIds: [],
        locationIds: [l.id, l2.id],
        actorName: "Synthetic manager",
      },
    }),
    ctx: Context = {
      practiceId: p.id,
      practiceName: p.name,
      address: p.address,
      timezone: p.timezone,
      userId: user.id,
      name: user.name,
      email: user.email,
      roles,
    };
  return { ctx, profile, locationId: l.id, secondLocation: l2.id };
}
type F = Awaited<ReturnType<typeof fixture>>;
const startInput = (f: F) => ({
  operationKey: randomUUID(),
  kind: "CLOCK_IN",
  sessionId: "",
  version: 0,
  profileId: f.profile.id,
  profileVersion: f.profile.version,
  locationId: f.locationId,
  timezone: f.ctx.timezone,
});
async function start(f: F) {
  return punchClock(f.ctx, startInput(f));
}
async function action(f: F, kind: string, extra = {}) {
  const w = await timeClockWorkspace(f.ctx);
  return punchClock(f.ctx, {
    operationKey: randomUUID(),
    kind,
    sessionId: w.current!.id,
    version: w.current!.version,
    timezone: f.ctx.timezone,
    ...extra,
  });
}
it("records an attributed shift with breaks and an explicit clock-out from break", async () => {
  const f = await fixture(),
    r = await start(f);
  await action(f, "BREAK_START");
  await action(f, "BREAK_END");
  await action(f, "BREAK_START");
  await action(f, "CLOCK_OUT");
  const w = await timeClockWorkspace(f.ctx, { shift: r.id });
  expect(w.current).toBeNull();
  expect(w.selected?.status).toBe("CLOSED");
  expect(w.selected?.punches.map((p) => p.kind)).toEqual([
    "CLOCK_IN",
    "BREAK_START",
    "BREAK_END",
    "BREAK_START",
    "CLOCK_OUT",
  ]);
  expect(w.selected?.punches.every((p) => p.actorName === f.ctx.name)).toBe(true);
  expect(w.selected!.workMs + w.selected!.breakMs).toBe(
    Date.parse(w.selected!.endedAt!) - Date.parse(w.selected!.startedAt),
  );
});
it("deduplicates unchanged retries and rejects a reused key for different location details", async () => {
  const f = await fixture(),
    d = startInput(f),
    a = await punchClock(f.ctx, d);
  expect(await punchClock(f.ctx, d)).toEqual(a);
  await expect(punchClock(f.ctx, { ...d, locationId: f.secondLocation })).rejects.toThrow(
    /different/,
  );
  expect(await owner.timeClockSession.count({ where: { userId: f.ctx.userId } })).toBe(1);
  expect(await owner.timeClockPunch.count({ where: { userId: f.ctx.userId } })).toBe(1);
});
it("serializes competing clock-ins and stale next actions from multiple tabs", async () => {
  const f = await fixture(),
    results = await Promise.allSettled([start(f), start(f)]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const w = await timeClockWorkspace(f.ctx),
    d = {
      kind: "BREAK_START",
      sessionId: w.current!.id,
      version: w.current!.version,
      timezone: f.ctx.timezone,
    },
    next = await Promise.allSettled([
      punchClock(f.ctx, { ...d, operationKey: randomUUID() }),
      punchClock(f.ctx, { ...d, operationKey: randomUUID() }),
    ]);
  expect(next.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect((await timeClockWorkspace(f.ctx)).current?.version).toBe(2);
});
it("allows a staff-only account without granting patient or accounting permissions", async () => {
  const f = await fixture([]);
  expect(can(f.ctx, "patients")).toBe(false);
  expect(can(f.ctx, "accounting")).toBe(false);
  await start(f);
  expect((await timeClockWorkspace(f.ctx)).current?.status).toBe("WORKING");
});
it("keeps time history personal even from another administrator and enforces tenant and portal boundaries", async () => {
  const f = await fixture(),
    other = await fixture(["ADMIN"]),
    r = await start(f);
  await owner.membership.create({
    data: { practiceId: f.ctx.practiceId, userId: other.ctx.userId, roles: ["ADMIN"] },
  });
  const admin = { ...other.ctx, practiceId: f.ctx.practiceId, practiceName: f.ctx.practiceName };
  expect((await timeClockWorkspace(admin)).historyCount).toBe(0);
  await expect(timeClockWorkspace(admin, { shift: r.id })).rejects.toThrow(/unavailable/);
  await inPractice(f.ctx.practiceId, async (tx) => {
    await clockAccess(tx, admin);
    expect(await tx.timeClockPunch.count()).toBe(0);
    await tx.$executeRaw`SELECT set_config('app.time_clock_user_id',${f.ctx.userId},true)`;
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
    expect(await tx.timeClockPunch.count()).toBe(0);
    await expect(clockAccess(tx, f.ctx)).rejects.toThrow(/portal/);
  });
});
it("requires current account/membership and an eligible linked staff location", async () => {
  const f = await fixture();
  await expect(
    punchClock(f.ctx, { ...startInput(f), locationId: "foreign-location" }),
  ).rejects.toThrow(/profile|eligible/);
  await owner.membership.update({
    where: { userId_practiceId: { userId: f.ctx.userId, practiceId: f.ctx.practiceId } },
    data: { active: false },
  });
  await expect(start(f)).rejects.toThrow(/access changed/);
  await expect(timeClockWorkspace(f.ctx)).rejects.toThrow(/access changed/);
});
it("preserves an open shift when staff eligibility changes and permits an explicit finish", async () => {
  const f = await fixture();
  await start(f);
  await owner.staffProfile.update({
    where: { id: f.profile.id },
    data: { active: false, version: 2, actorName: "Synthetic manager" },
  });
  await action(f, "CLOCK_OUT");
  expect((await timeClockWorkspace(f.ctx)).current).toBeNull();
  await expect(start(f)).rejects.toThrow(/profile/);
});
it("prevents one person opening simultaneous shifts in different practices", async () => {
  const f = await fixture(),
    other = await fixture(),
    ctx = { ...other.ctx, userId: f.ctx.userId, name: f.ctx.name, email: f.ctx.email };
  await owner.membership.create({
    data: { practiceId: ctx.practiceId, userId: ctx.userId, roles: ctx.roles },
  });
  await owner.staffProfile.create({
    data: {
      practiceId: ctx.practiceId,
      userId: ctx.userId,
      displayName: ctx.name,
      functionIds: [],
      locationIds: [other.locationId],
      actorName: "Synthetic manager",
    },
  });
  await start(f);
  const p = await owner.staffProfile.findFirstOrThrow({
    where: { practiceId: ctx.practiceId, userId: ctx.userId },
  });
  await expect(
    punchClock(ctx, { ...startInput(other), profileId: p.id, profileVersion: p.version }),
  ).rejects.toThrow(/already recorded|practice where/);
});
it("rejects client timestamps, fake target employees, invalid transitions and stale timezone", async () => {
  const f = await fixture();
  await expect(punchClock(f.ctx, { ...startInput(f), occurredAt: "2020-01-01" })).rejects.toThrow();
  await expect(punchClock(f.ctx, { ...startInput(f), userId: "someone-else" })).rejects.toThrow();
  await start(f);
  await expect(action(f, "BREAK_END")).rejects.toThrow(/state/);
  await owner.practice.update({ where: { id: f.ctx.practiceId }, data: { timezone: "UTC" } });
  await expect(action(f, "CLOCK_OUT")).rejects.toThrow(/timezone/);
  const ctx = { ...f.ctx, timezone: "UTC" },
    w = await timeClockWorkspace(ctx);
  expect(w.current?.timezone).toBe("America/Boise");
  await punchClock(ctx, {
    operationKey: randomUUID(),
    kind: "CLOCK_OUT",
    sessionId: w.current!.id,
    version: w.current!.version,
    timezone: "UTC",
  });
});
it("rejects direct history tampering and session changes without their original punch", async () => {
  const f = await fixture(),
    r = await start(f),
    p = await owner.timeClockPunch.findFirstOrThrow({ where: { sessionId: r.id } });
  await expect(
    owner.timeClockPunch.update({ where: { id: p.id }, data: { actorName: "Changed" } }),
  ).rejects.toThrow();
  await expect(owner.timeClockPunch.delete({ where: { id: p.id } })).rejects.toThrow();
  await expect(
    owner.timeClockSession.update({
      where: { id: r.id },
      data: { status: "BREAK", version: 2, lastPunchAt: p.occurredAt },
    }),
  ).rejects.toThrow(/original attributed punch/);
  await expect(
    owner.timeClockSession.update({
      where: { id: r.id },
      data: { status: "CLOSED", version: 2, lastPunchAt: p.occurredAt, endedAt: null },
    }),
  ).rejects.toThrow();
  await expect(owner.timeClockSession.delete({ where: { id: r.id } })).rejects.toThrow();
});
async function recordedShift(f: F, events: [string, Date][]) {
  return owner.$transaction(async (tx) => {
    let session = await tx.timeClockSession.create({
      data: {
        practiceId: f.ctx.practiceId,
        userId: f.ctx.userId,
        staffId: f.profile.id,
        staffName: f.profile.displayName,
        locationId: f.locationId,
        locationName: "Main",
        timezone: f.ctx.timezone,
        startedAt: events[0][1],
        lastPunchAt: events[0][1],
      },
    });
    for (let i = 0; i < events.length; i++) {
      const [kind, occurredAt] = events[i];
      if (i)
        session = await tx.timeClockSession.update({
          where: { id: session.id },
          data: {
            version: i + 1,
            status: kind === "CLOCK_OUT" ? "CLOSED" : kind === "BREAK_START" ? "BREAK" : "WORKING",
            lastPunchAt: occurredAt,
            ...(kind === "CLOCK_OUT" ? { endedAt: occurredAt } : {}),
          },
        });
      await tx.timeClockPunch.create({
        data: {
          practiceId: f.ctx.practiceId,
          userId: f.ctx.userId,
          sessionId: session.id,
          sequence: i + 1,
          kind,
          occurredAt,
          operationKey: randomUUID(),
          fingerprint: "a".repeat(64),
          actorName: f.ctx.name,
        },
      });
    }
    return session;
  });
}
it("keeps long-open shifts explicit and retains review flags after a later clock-out", async () => {
  const f = await fixture(),
    s = await recordedShift(f, [["CLOCK_IN", new Date(Date.now() - 18 * 3600000)]]),
    before = await timeClockWorkspace(f.ctx);
  expect(before.current?.needsReview).toBe(true);
  expect(before.current?.endedAt).toBeNull();
  await action(f, "CLOCK_OUT");
  expect((await timeClockWorkspace(f.ctx, { shift: s.id })).selected?.needsReview).toBe(true);
});
it("filters overlapping overnight shifts while retaining complete personal punch history", async () => {
  const f = await fixture(),
    s = await recordedShift(f, [
      ["CLOCK_IN", new Date("2026-06-15T04:00:00Z")],
      ["BREAK_START", new Date("2026-06-15T05:00:00Z")],
      ["BREAK_END", new Date("2026-06-15T06:30:00Z")],
      ["CLOCK_OUT", new Date("2026-06-15T07:00:00Z")],
    ]),
    w = await timeClockWorkspace(f.ctx, { from: "2026-06-15", through: "2026-06-15", shift: s.id });
  expect(w.historyCount).toBe(1);
  expect(w.selected?.workMs).toBe(5400000);
  expect(w.selected?.breakMs).toBe(5400000);
  expect(w.selected?.punches).toHaveLength(4);
  expect(
    (await timeClockWorkspace(f.ctx, { from: "2026-06-16", through: "2026-06-16" })).historyCount,
  ).toBe(0);
});
it("paginates personal shift history without omitting original punches on the selected shift", async () => {
  const f = await fixture();
  for (let i = 0; i < 21; i++) {
    const start = new Date(Date.UTC(2026, 5, 1, i + 6, 0));
    await recordedShift(f, [
      ["CLOCK_IN", start],
      ["CLOCK_OUT", new Date(+start + 1000)],
    ]);
  }
  const a = await timeClockWorkspace(f.ctx, { from: "2026-06-01", through: "2026-06-02" }),
    b = await timeClockWorkspace(f.ctx, { from: "2026-06-01", through: "2026-06-02", page: "2" });
  expect(a.history).toHaveLength(20);
  expect(b.history).toHaveLength(1);
  expect(a.historyCount).toBe(21);
  expect(b.history[0].punches).toHaveLength(2);
});

it("reads server UTC instants independently of the database connection timezone", async () => {
  const stamp = await clockNow(owner),
    rows = await owner.$queryRaw<
      { epochMs: bigint }[]
    >`SELECT (extract(epoch from clock_timestamp())*1000)::bigint AS "epochMs"`;
  expect(Math.abs(+stamp - Number(rows[0].epochMs))).toBeLessThan(5000);
});
