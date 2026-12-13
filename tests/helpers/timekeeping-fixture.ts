import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { fromZonedTime } from "date-fns-tz";
import type { Context } from "../../src/lib/auth";
import { todayKey } from "../../src/lib/format";
import { shiftDay } from "../../src/lib/scheduling/calendar";
export const timeReview = () => ({
  operationKey: randomUUID(),
  reason: "Synthetic reviewed time evidence",
  reviewed: true,
});
export async function reviewedTimeFixture(owner: PrismaClient) {
  const p = await owner.practice.create({
      data: {
        id: "review-time-" + randomUUID(),
        name: "Synthetic timesheet practice",
        timezone: "America/Boise",
        address: "Synthetic",
      },
    }),
    location = await owner.location.create({
      data: { practiceId: p.id, name: "Main clinic", address: "Synthetic" },
    }),
    contexts = {} as Record<"employee" | "manager" | "admin", Context>;
  for (const [k, name, roles, manager] of [
    ["employee", "A Synthetic employee", [], false],
    ["manager", "M Synthetic manager", [], true],
    ["admin", "Z Synthetic administrator", ["ADMIN"], false],
  ] as const) {
    const u = await owner.user.create({
      data: {
        id: "review-" + k + "-" + randomUUID(),
        email: randomUUID() + "@example.test",
        name,
        passwordHash: "unused",
      },
    });
    await owner.membership.create({
      data: { practiceId: p.id, userId: u.id, roles: [...roles], timekeepingManager: manager },
    });
    await owner.staffProfile.create({
      data: {
        practiceId: p.id,
        userId: u.id,
        displayName: name,
        functionIds: [],
        locationIds: [location.id],
        actorName: "Synthetic fixture",
      },
    });
    contexts[k] = {
      userId: u.id,
      name,
      email: u.email,
      roles: [...roles],
      practiceId: p.id,
      practiceName: p.name,
      address: p.address,
      timezone: p.timezone,
    };
  }
  const day = shiftDay(todayKey(p.timezone), -1),
    start = fromZonedTime(day + "T09:00:00", p.timezone),
    end = fromZonedTime(day + "T17:00:00", p.timezone);
  return { ...contexts, day, start, end, locationId: location.id };
}
export async function recordedTimeShift(
  owner: PrismaClient,
  ctx: Context,
  locationId: string,
  start: Date,
  end?: Date,
) {
  const profile = await owner.staffProfile.findFirstOrThrow({
    where: { practiceId: ctx.practiceId, userId: ctx.userId },
  });
  return owner.$transaction(async (tx) => {
    let s = await tx.timeClockSession.create({
      data: {
        practiceId: ctx.practiceId,
        userId: ctx.userId,
        staffId: profile.id,
        staffName: profile.displayName,
        locationId,
        locationName: "Main clinic",
        timezone: ctx.timezone,
        startedAt: start,
        lastPunchAt: start,
      },
    });
    await tx.timeClockPunch.create({
      data: {
        practiceId: ctx.practiceId,
        userId: ctx.userId,
        sessionId: s.id,
        sequence: 1,
        kind: "CLOCK_IN",
        occurredAt: start,
        operationKey: randomUUID(),
        fingerprint: "a".repeat(64),
        actorName: ctx.name,
      },
    });
    if (end) {
      s = await tx.timeClockSession.update({
        where: { id: s.id },
        data: { status: "CLOSED", version: 2, endedAt: end, lastPunchAt: end },
      });
      await tx.timeClockPunch.create({
        data: {
          practiceId: ctx.practiceId,
          userId: ctx.userId,
          sessionId: s.id,
          sequence: 2,
          kind: "CLOCK_OUT",
          occurredAt: end,
          operationKey: randomUUID(),
          fingerprint: "b".repeat(64),
          actorName: ctx.name,
        },
      });
    }
    return s;
  });
}
