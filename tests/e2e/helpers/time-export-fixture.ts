import "../support/environment";
import "dotenv/config";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { payrollFixture, approvePayrollSheet } from "../../helpers/payroll-fixture";
import { timeReview } from "../../helpers/timekeeping-fixture";
import { changeTimeSheet } from "../../../src/lib/time-clock/review-service";
import type { Context } from "../../../src/lib/auth";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  if (process.argv[2] === "revise") {
    const sheet = await owner.timeSheet.findUniqueOrThrow({ where: { id: process.argv[3] } }),
      practice = await owner.practice.findUniqueOrThrow({ where: { id: sheet.practiceId } });
    const ctx = async (id: string): Promise<Context> => {
      const u = await owner.user.findUniqueOrThrow({ where: { id } }),
        m = await owner.membership.findUniqueOrThrow({
          where: { userId_practiceId: { userId: id, practiceId: practice.id } },
        });
      return {
        userId: id,
        name: u.name,
        email: u.email,
        roles: m.roles,
        practiceId: practice.id,
        practiceName: practice.name,
        address: practice.address,
        timezone: practice.timezone,
      };
    };
    const f = { employee: await ctx(sheet.userId), manager: await ctx(process.argv[4]) };
    await changeTimeSheet(f.manager, {
      ...timeReview(),
      sheetId: sheet.id,
      version: sheet.version,
      kind: "REOPEN",
      previewFingerprint: "",
    });
    await approvePayrollSheet(f, sheet.id, sheet.version + 1);
    console.log(JSON.stringify({ revised: true }));
  } else if (process.argv[2] === "schedule") {
    const profile = await owner.staffProfile.findFirstOrThrow({
        where: { userId: process.argv[3] },
      }),
      sheet = await owner.timeSheet.findFirstOrThrow({
        where: { userId: profile.userId!, practiceId: profile.practiceId },
      }),
      source = sheet.snapshot as any;
    const fn = await owner.staffFunction.create({
      data: {
        practiceId: profile.practiceId,
        name: "Synthetic export test duty",
        actorName: "Synthetic manager",
      },
    });
    const start = source.rows[0].startedAt;
    await owner.coverageAssignment.create({
      data: {
        practiceId: profile.practiceId,
        staffId: profile.id,
        functionId: fn.id,
        locationId: profile.locationIds[0],
        startsAt: new Date(start),
        endsAt: new Date(Date.parse(start) + 3600000),
        actorName: "Synthetic manager",
      },
    });
    console.log(JSON.stringify({ changed: true }));
  } else {
    const f = await payrollFixture(owner);
    for (const ctx of [f.employee, f.manager])
      await owner.user.update({
        where: { id: ctx.userId },
        data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
      });
    console.log(
      JSON.stringify({
        employee: f.employee.email,
        manager: f.manager.email,
        employeeId: f.employee.userId,
        managerId: f.manager.userId,
        from: f.from,
        through: f.through,
        sheetId: f.sheetId,
      }),
    );
  }
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
